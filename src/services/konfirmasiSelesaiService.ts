import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../data/deliveryStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import { loadPenjualanFromStorage, savePenjualanToStorage } from '../data/penjualanStorage';
import { loadSetoranPenagihanFromStorage } from '../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage, saveTandaTerimaToStorage } from '../data/tandaTerimaStorage';
import { AuthSession } from '../types/auth';
import {
  DeliveryItem,
  isDeliveryConfirmedSelesai,
  isLinkedFromFakturMenyusul,
  isMergedDelivery,
} from '../types/delivery';
import { makeFakturPendingKey } from '../types/fakturPending';
import {
  isPenjualanConfirmedSelesai,
  isPenjualanFMLocked,
  isPenjualanTTLocked,
  PenjualanItem,
} from '../types/penjualan';
import { computePelunasanTotal, SetoranPenagihanItem } from '../types/setoranPenagihan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import {
  isTandaTerimaConfirmedSelesai,
  TandaTerimaItem,
  TT_STATUS_AKTIF,
  TT_STATUS_FINAL_SIAP_KIRIM,
} from '../types/tandaTerima';
import { getDeliverySjLabel } from '../utils/fakturMenyusulSync';
import { formatNominal } from '../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../utils/partialInvoice';
import { recordAuditLog } from './auditLogService';

export type KonfirmasiEntityType = 'tanda-terima' | 'faktur-menyusul' | 'penjualan';

/**
 * Returns true if a parent Penjualan invoice (`noFaktur`) requires manual
 * "Konfirmasi Selesai" (either via checkbox in Form ADD/Edit Tanda Terima
 * or via the Beranda Monitoring & Peringatan panel):
 * - Any invoice with Tanda Terima allocation (`ttCount > 0`)
 * - Any invoice linked to Faktur Menyusul / Surat Jalan (`sjCount > 0`)
 */
export function requiresManualKonfirmasiSelesai(params: {
  ttCount: number;
  ttTotalManual: number;
  nilaiFaktur: number;
  sjCount: number;
}): boolean {
  if (params.sjCount > 0) return true;
  if (params.ttCount > 0) return true;
  return false;
}

export interface LockedInvoiceLookup {
  lockedPenjualanIds: Set<string>;
  lockedFakturKeys: Set<string>;
  reasonByFakturKey: Map<string, string>;
}

/**
 * Compute all parent invoice IDs and normalized invoice keys that are LOCKED
 * specifically for NEW Tanda Terima creation/editing (`isTTLocked: true`).
 *
 * IMPORTANT: This lock ONLY hides invoices from Tanda Terima pickers (mode Faktur & Rekap).
 * It NEVER blocks Input Pengantaran / Delivery or Faktur Menyusul linking.
 */
export function buildTTLockedInvoiceLookup(params?: {
  penjualanList?: PenjualanItem[];
  tandaTerimaList?: TandaTerimaItem[];
}): LockedInvoiceLookup {
  const penjualanList = params?.penjualanList ?? loadPenjualanFromStorage();
  const tandaTerimaList = params?.tandaTerimaList ?? loadTandaTerimaFromStorage();

  const lockedPenjualanIds = new Set<string>();
  const lockedFakturKeys = new Set<string>();
  const reasonByFakturKey = new Map<string, string>();

  const lockFaktur = (penjualanId: string | undefined, noFaktur: string | undefined, reason: string) => {
    if (penjualanId && penjualanId.trim()) {
      lockedPenjualanIds.add(penjualanId.trim());
    }
    const fk = normInvoiceKey(noFaktur);
    if (fk && fk !== '-') {
      lockedFakturKeys.add(fk);
      if (!reasonByFakturKey.has(fk)) {
        reasonByFakturKey.set(fk, reason);
      }
    }
  };

  // Compute active TT allocations so orphan/stale flags on Penjualan with 0 active TT NEVER hide an invoice!
  const allocationMap = buildInvoiceAllocationMap(penjualanList, tandaTerimaList);
  const activeTTById = new Set<string>();
  const activeTTByFaktur = new Set<string>();

  tandaTerimaList.forEach((tt) => {
    if (tt.penjualanId && tt.penjualanId.trim()) {
      activeTTById.add(tt.penjualanId.trim());
    }
    const fk = normInvoiceKey(tt.noFaktur);
    if (fk && fk !== '-') {
      activeTTByFaktur.add(fk);
    }
  });

  penjualanList.forEach((inv) => {
    const stLower = (inv.status || '').trim().toLowerCase();
    if (stLower === 'retur full') {
      lockFaktur(inv.id, inv.noFaktur, 'No Faktur berstatus Retur Full');
      return;
    }

    const fk = normInvoiceKey(inv.noFaktur);
    const alloc = allocationMap.get(inv.id);
    const hasActiveTT =
      (alloc?.entries.length ?? 0) > 0 ||
      activeTTById.has(inv.id) ||
      Boolean(fk && fk !== '-' && activeTTByFaktur.has(fk));

    // If ZERO active Tanda Terima exist for this invoice, ignore any stale Selesai/lock flag so it immediately reappears!
    if (!hasActiveTT) return;

    const sisaNominal = alloc?.sisaNominal ?? Math.max(0, Number(inv.jumlah) || 0);
    if (sisaNominal <= 0 && isPenjualanTTLocked(inv)) {
      lockFaktur(inv.id, inv.noFaktur, 'No Faktur sudah ditandai Final TT / Selesai pada Tanda Terima');
    }
  });

  tandaTerimaList.forEach((tt) => {
    if (!isTandaTerimaConfirmedSelesai(tt)) return;
    const fk = normInvoiceKey(tt.noFaktur);
    const linkedInv = penjualanList.find(
      (inv) =>
        (tt.penjualanId && inv.id === tt.penjualanId) ||
        (fk && fk !== '-' && normInvoiceKey(inv.noFaktur) === fk)
    );
    const alloc = linkedInv ? allocationMap.get(linkedInv.id) : undefined;
    // If parent invoice still has remaining unallocated balance > 0 (e.g. another TT piece was deleted), do NOT lock!
    if (alloc && alloc.sisaNominal > 0) return;

    lockFaktur(
      tt.penjualanId ?? linkedInv?.id,
      tt.noFaktur,
      `Tanda Terima ${tt.noTandaTerima} sudah dicentang Selesai`
    );
  });

  return { lockedPenjualanIds, lockedFakturKeys, reasonByFakturKey };
}

export function isInvoiceTTLocked(
  inv: Pick<
    PenjualanItem,
    | 'id'
    | 'noFaktur'
    | 'isTTLocked'
    | 'isConfirmedSelesai'
    | 'isConfirmedFaktur'
    | 'ttSelesai'
    | 'isSelesai'
    | 'isTandaTerimaSelesai'
    | 'status'
  >,
  lookup: LockedInvoiceLookup
): boolean {
  if ((inv.status || '').trim().toLowerCase() === 'retur full') return true;
  if (inv.id && lookup.lockedPenjualanIds.has(inv.id)) return true;
  const fk = normInvoiceKey(inv.noFaktur);
  return Boolean(fk && fk !== '-' && lookup.lockedFakturKeys.has(fk));
}

/**
 * Compute all parent invoice IDs and normalized invoice keys that are LOCKED
 * specifically for NEW Faktur Menyusul (Delivery) linking (`isFMLocked: true`).
 *
 * Strictly controlled ONLY by "Konfirmasi Selesai" on Faktur Menyusul in Beranda
 * (or legacy FM Delivery confirmed flag) — NEVER triggered by Tanda Terima `isTTLocked`.
 */
export function buildFMLockedInvoiceLookup(params?: {
  penjualanList?: PenjualanItem[];
  deliveryList?: DeliveryItem[];
}): LockedInvoiceLookup {
  const penjualanList = params?.penjualanList ?? loadPenjualanFromStorage();
  const deliveryList = params?.deliveryList ?? loadDeliveryFromStorage();

  const lockedPenjualanIds = new Set<string>();
  const lockedFakturKeys = new Set<string>();
  const reasonByFakturKey = new Map<string, string>();

  const lockFaktur = (penjualanId: string | undefined, noFaktur: string | undefined, reason: string) => {
    if (penjualanId && penjualanId.trim()) {
      lockedPenjualanIds.add(penjualanId.trim());
    }
    const fk = normInvoiceKey(noFaktur);
    if (fk && fk !== '-') {
      lockedFakturKeys.add(fk);
      if (!reasonByFakturKey.has(fk)) {
        reasonByFakturKey.set(fk, reason);
      }
    }
  };

  penjualanList.forEach((inv) => {
    if (isPenjualanFMLocked(inv)) {
      lockFaktur(inv.id, inv.noFaktur, 'Faktur Menyusul sudah dikonfirmasi Selesai di Beranda');
    }
  });

  deliveryList.forEach((dlv) => {
    if (isLinkedFromFakturMenyusul(dlv) && isDeliveryConfirmedSelesai(dlv)) {
      const sj = getDeliverySjLabel(dlv);
      const reason = sj
        ? `Faktur Menyusul (SJ ${sj}) sudah dikonfirmasi Selesai`
        : 'Faktur Menyusul (Delivery) sudah dikonfirmasi Selesai';
      lockFaktur(dlv.penjualanId, dlv.noFaktur, reason);
      if (dlv.merged_into_faktur) {
        dlv.merged_into_faktur
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .forEach((part) => lockFaktur(dlv.penjualanId, part, reason));
      }
    }
  });

  return { lockedPenjualanIds, lockedFakturKeys, reasonByFakturKey };
}

export function isInvoiceFMLocked(
  inv: Pick<PenjualanItem, 'id' | 'noFaktur' | 'isFMLocked'>,
  lookup: LockedInvoiceLookup
): boolean {
  if (isPenjualanFMLocked(inv)) return true;
  if (inv.id && lookup.lockedPenjualanIds.has(inv.id)) return true;
  const fk = normInvoiceKey(inv.noFaktur);
  return Boolean(fk && fk !== '-' && lookup.lockedFakturKeys.has(fk));
}

/**
 * Legacy alias preserved for Tanda Terima callers; delegates to `buildTTLockedInvoiceLookup`.
 */
export function buildLockedInvoiceLookup(params?: {
  penjualanList?: PenjualanItem[];
  tandaTerimaList?: TandaTerimaItem[];
  deliveryList?: DeliveryItem[];
}): LockedInvoiceLookup {
  return buildTTLockedInvoiceLookup({
    penjualanList: params?.penjualanList,
    tandaTerimaList: params?.tandaTerimaList,
  });
}

export function isInvoiceLockedAsSelesai(
  inv: Pick<
    PenjualanItem,
    'id' | 'noFaktur' | 'isTTLocked' | 'isConfirmedSelesai' | 'isConfirmedFaktur' | 'status'
  >,
  lookup: LockedInvoiceLookup
): boolean {
  return isInvoiceTTLocked(inv, lookup);
}

/**
 * Determine whether a Tanda Terima row has reached payment settlement (`sisa <= 0`)
 * via Setoran Pengantaran / Setoran Penagihan.
 */
function buildTandaTerimaPaymentSettledSet(
  tandaTerimaList: TandaTerimaItem[],
  deliveryList: DeliveryItem[],
  setoranPengantaranList: SetoranPengantaranItem[],
  setoranPenagihanList: SetoranPenagihanItem[]
): Set<string> {
  const settledTTIds = new Set<string>();
  const spByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranPengantaranList.forEach((sp) => {
    if (sp.deliveryId) spByDeliveryId.set(sp.deliveryId, sp);
  });

  const pgByDeliveryId = new Map<string, SetoranPenagihanItem[]>();
  setoranPenagihanList.forEach((pg) => {
    if (!pg.deliveryId) return;
    const arr = pgByDeliveryId.get(pg.deliveryId) ?? [];
    arr.push(pg);
    pgByDeliveryId.set(pg.deliveryId, arr);
  });

  const deliveriesByTTId = new Map<string, DeliveryItem[]>();
  const deliveriesByTTFakturKey = new Map<string, DeliveryItem[]>();

  deliveryList.forEach((dlv) => {
    if (dlv.tandaTerimaId) {
      const arr = deliveriesByTTId.get(dlv.tandaTerimaId) ?? [];
      arr.push(dlv);
      deliveriesByTTId.set(dlv.tandaTerimaId, arr);
    }
    const noTT = normInvoiceKey(dlv.noTandaTerima);
    const fk = normInvoiceKey(dlv.noFaktur);
    if (noTT && noTT !== '-' && fk && fk !== '-') {
      const composite = `${noTT}::${fk}`;
      const arr = deliveriesByTTFakturKey.get(composite) ?? [];
      arr.push(dlv);
      deliveriesByTTFakturKey.set(composite, arr);
    }
  });

  tandaTerimaList.forEach((tt) => {
    const noTT = normInvoiceKey(tt.noTandaTerima);
    const fk = normInvoiceKey(tt.noFaktur);
    const composite = noTT && noTT !== '-' && fk && fk !== '-' ? `${noTT}::${fk}` : '';
    const linkedDeliveries =
      deliveriesByTTId.get(tt.id) ?? (composite ? deliveriesByTTFakturKey.get(composite) : undefined) ?? [];

    if (linkedDeliveries.length === 0) return;

    const allSettled = linkedDeliveries.every((dlv) => {
      const sp = spByDeliveryId.get(dlv.id);
      if (!sp) return false;
      const saldo = computeSetoranSaldo(sp);
      if (saldo > 0) return false;
      if ((Number(sp.pending) || 0) > 0) return false;
      const kredit = Math.max(0, Number(sp.kredit) || 0);
      if (kredit > 0) {
        const paid = (pgByDeliveryId.get(dlv.id) ?? []).reduce(
          (sum, pg) => sum + computePelunasanTotal(pg),
          0
        );
        if (kredit - paid > 0) return false;
      }
      return true;
    });

    if (allSettled) {
      settledTTIds.add(tt.id);
    }
  });

  return settledTTIds;
}

/**
 * Aggregated per-parent-invoice (`noFaktur` Penjualan) row for Beranda Monitoring & Peringatan.
 * Strictly 1 row per parent `noFaktur` — never renders individual `skppf_tanda_terima` rows.
 */
export interface ParentFakturKonfirmasiItem {
  penjualan: PenjualanItem;
  noFaktur: string;
  tglFaktur: string;
  noRekap: string;
  namaToko: string;
  divisi: string;
  nilaiFaktur: number;
  // Tanda Terima summary
  ttCount: number;
  ttTotalManual: number;
  ttSisaAlokasi: number;
  ttExcessNominal: number;
  ttAllSettled: boolean;
  // Faktur Menyusul (Delivery / SJ) summary
  sjCount: number;
  sjLabels: string[];
  sjAllSettled: boolean;
  // Trigger reasons for Tab 1 (special cases only)
  triggeredByTT: boolean;
  triggeredByFM: boolean;
  specialReasons: string[];
  // Human-readable summary strings
  ringkasanTautan: string;
  // Confirmation audit metadata (Tab 2)
  confirmedSelesaiAt: string;
  confirmedSelesaiBy: string;
}

export interface KonfirmasiSelesaiDashboardData {
  /** Tab 1: Parent `noFaktur` invoices ready for manual Konfirmasi Selesai (1 row per `noFaktur`) */
  pendingParentFakturs: ParentFakturKonfirmasiItem[];
  /** Tab 2: Parent `noFaktur` invoices already confirmed Selesai (1 row per `noFaktur`, newest first) */
  confirmedParentFakturs: ParentFakturKonfirmasiItem[];
  /** Total badge count for Tab 1 */
  totalPendingCount: number;
  /** Set of Tanda Terima IDs currently eligible to show the module-level Konfirmasi Selesai button */
  eligibleTandaTerimaIds: Set<string>;
}

function buildRingkasanTautan(params: {
  ttCount: number;
  ttTotalManual: number;
  nilaiFaktur: number;
  sjCount: number;
}): string {
  const parts: string[] = [];
  if (params.ttCount > 0) {
    parts.push(
      `${params.ttCount} Tanda Terima (Total Manual: Rp ${formatNominal(params.ttTotalManual)} vs Faktur: Rp ${formatNominal(params.nilaiFaktur)})`
    );
  }
  if (params.sjCount > 0) {
    parts.push(`${params.sjCount} SJ Tertaut`);
  }
  return parts.join(' · ') || 'Faktur Penjualan Induk';
}

/**
 * Build parent-invoice (`noFaktur`) queue (Tab 1) and confirmed history (Tab 2)
 * for Beranda Monitoring & Peringatan, plus module-level eligibility lookup.
 */
export function buildKonfirmasiSelesaiDashboardData(params?: {
  penjualanList?: PenjualanItem[];
  tandaTerimaList?: TandaTerimaItem[];
  deliveryList?: DeliveryItem[];
  setoranPengantaranList?: SetoranPengantaranItem[];
  setoranPenagihanList?: SetoranPenagihanItem[];
}): KonfirmasiSelesaiDashboardData {
  const penjualanList = params?.penjualanList ?? loadPenjualanFromStorage();
  const tandaTerimaList = params?.tandaTerimaList ?? loadTandaTerimaFromStorage();
  const deliveryList = params?.deliveryList ?? loadDeliveryFromStorage();
  const setoranPengantaranList =
    params?.setoranPengantaranList ?? loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = params?.setoranPenagihanList ?? loadSetoranPenagihanFromStorage();
  const pendingStatusMap = loadFakturPendingStatusMap();

  const allocationById = buildInvoiceAllocationMap(penjualanList, tandaTerimaList);
  const allocationByFaktur = new Map<string, ReturnType<typeof allocationById.get>>();
  allocationById.forEach((info) => {
    const fk = normInvoiceKey(info.penjualan.noFaktur);
    if (fk && fk !== '-' && !allocationByFaktur.has(fk)) {
      allocationByFaktur.set(fk, info);
    }
  });

  const paymentSettledTTIds = buildTandaTerimaPaymentSettledSet(
    tandaTerimaList,
    deliveryList,
    setoranPengantaranList,
    setoranPenagihanList
  );

  // Module-level TT eligibility (used by TandaTerimaModule)
  const eligibleTandaTerimaIds = new Set<string>();
  tandaTerimaList.forEach((tt) => {
    const linked =
      (tt.penjualanId ? allocationById.get(tt.penjualanId) : undefined) ??
      allocationByFaktur.get(normInvoiceKey(tt.noFaktur));
    const jumlahFaktur = linked ? linked.jumlahFaktur : Math.max(0, Number(tt.jumlahFaktur) || 0);
    const jumlahManual = Math.max(0, Number(tt.jumlahManual) || 0);
    const sisaAlokasi = linked ? linked.sisaNominal : Math.max(0, jumlahFaktur - jumlahManual);
    const excessNominal = linked ? linked.excessNominal : Math.max(0, jumlahManual - jumlahFaktur);
    const isPaymentSettled = paymentSettledTTIds.has(tt.id);

    if (jumlahManual > 0 && (sisaAlokasi <= 0 || excessNominal > 0 || isPaymentSettled)) {
      eligibleTandaTerimaIds.add(tt.id);
    }
  });

  // Index Setoran Pengantaran & Penagihan by deliveryId to inspect FM delivery status
  const spByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranPengantaranList.forEach((sp) => {
    if (sp.deliveryId) spByDeliveryId.set(sp.deliveryId, sp);
  });

  const pgByDeliveryId = new Map<string, SetoranPenagihanItem[]>();
  setoranPenagihanList.forEach((pg) => {
    if (!pg.deliveryId) return;
    const arr = pgByDeliveryId.get(pg.deliveryId) ?? [];
    arr.push(pg);
    pgByDeliveryId.set(pg.deliveryId, arr);
  });

  const reloadedSourceDeliveryIds = new Set<string>();
  deliveryList.forEach((dlv) => {
    if (dlv.reloadedFromDeliveryId) {
      reloadedSourceDeliveryIds.add(dlv.reloadedFromDeliveryId);
    }
  });

  // Group linked Faktur Menyusul deliveries by parent invoice key & penjualanId
  const fmByFaktur = new Map<string, DeliveryItem[]>();
  const fmByPenjualanId = new Map<string, DeliveryItem[]>();

  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return;
    if (dlv.penjualanId) {
      const arr = fmByPenjualanId.get(dlv.penjualanId) ?? [];
      arr.push(dlv);
      fmByPenjualanId.set(dlv.penjualanId, arr);
    }
    const fk = normInvoiceKey(dlv.noFaktur);
    if (fk && fk !== '-') {
      const arr = fmByFaktur.get(fk) ?? [];
      arr.push(dlv);
      fmByFaktur.set(fk, arr);
    }
    if (dlv.merged_into_faktur) {
      dlv.merged_into_faktur
        .split(',')
        .map((part) => normInvoiceKey(part))
        .filter((part) => part && part !== '-')
        .forEach((part) => {
          const arr = fmByFaktur.get(part) ?? [];
          arr.push(dlv);
          fmByFaktur.set(part, arr);
        });
    }
  });

  const pendingParentFakturs: ParentFakturKonfirmasiItem[] = [];
  const confirmedParentFakturs: ParentFakturKonfirmasiItem[] = [];
  const seenFakturKeys = new Set<string>();

  penjualanList.forEach((inv) => {
    const fk = normInvoiceKey(inv.noFaktur);
    if (!fk || fk === '-') return;
    // Guarantee strictly 1 row per parent `noFaktur`
    if (seenFakturKeys.has(fk)) return;
    seenFakturKeys.add(fk);

    const alloc = allocationById.get(inv.id) ?? allocationByFaktur.get(fk);
    const ttEntries = alloc?.entries ?? [];
    const ttCount = ttEntries.length;
    const nilaiFaktur = Math.max(0, Number(inv.jumlah) || 0);
    const ttTotalManual = alloc?.allocatedManual ?? 0;
    const ttSisaAlokasi = alloc?.sisaNominal ?? Math.max(0, nilaiFaktur - ttTotalManual);
    const ttExcessNominal = alloc?.excessNominal ?? Math.max(0, ttTotalManual - nilaiFaktur);
    const ttAllSettled =
      ttCount > 0 && ttEntries.every((tt) => paymentSettledTTIds.has(tt.id));

    // Deduplicate linked Faktur Menyusul deliveries for this parent invoice
    const fmMap = new Map<string, DeliveryItem>();
    (fmByPenjualanId.get(inv.id) ?? []).forEach((d) => fmMap.set(d.id, d));
    (fmByFaktur.get(fk) ?? []).forEach((d) => fmMap.set(d.id, d));
    const fmEntries = Array.from(fmMap.values());
    const sjCount = fmEntries.length;

    const sjLabelSet = new Set<string>();
    fmEntries.forEach((d) => {
      const lbl = getDeliverySjLabel(d);
      if (lbl) {
        lbl
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => sjLabelSet.add(s));
      }
    });
    const sjLabels = Array.from(sjLabelSet);

    // Check whether linked Faktur Menyusul deliveries have any unresolved pending goods
    const primaryFmEntries = fmEntries.filter((d) => !isMergedDelivery(d));
    const hasActivePendingFM = primaryFmEntries.some((d) => {
      const sp = spByDeliveryId.get(d.id);
      if (!sp || (Number(sp.pending) || 0) <= 0) return false;
      if (reloadedSourceDeliveryIds.has(d.id)) return false;
      const pKey = makeFakturPendingKey(sp.noFaktur, sp.tglSetor);
      const status = pendingStatusMap[pKey]?.status ?? 'Masih Pending';
      return status !== 'Selesai';
    });

    const sjAllSettled =
      primaryFmEntries.length > 0 &&
      primaryFmEntries.every((d) => {
        const sp = spByDeliveryId.get(d.id);
        if (!sp) return false;
        if (computeSetoranSaldo(sp) > 0) return false;
        if ((Number(sp.pending) || 0) > 0) return false;
        const kredit = Math.max(0, Number(sp.kredit) || 0);
        if (kredit > 0) {
          const paid = (pgByDeliveryId.get(d.id) ?? []).reduce(
            (sum, pg) => sum + computePelunasanTotal(pg),
            0
          );
          if (kredit - paid > 0) return false;
        }
        return true;
      });

    // Trigger rules for Tab 1 ("Perlu Konfirmasi Selesai"):
    // 1) ANY parent `noFaktur` whose Tanda Terima allocation has reached Sisa Alokasi <= 0
    //    (exact match OR exceeding invoice value) AND has NOT yet been checked `Selesai`
    //    during ADD/Edit Tanda Terima or in Beranda.
    // 2) ANY parent `noFaktur` linked to Faktur Menyusul (SJ) without active pending goods
    //    that has NOT yet been confirmed `Selesai`.
    const triggeredByTT =
      ttCount > 0 &&
      ttTotalManual > 0 &&
      (ttTotalManual >= nilaiFaktur || ttSisaAlokasi <= 0);
    const triggeredByFM = sjCount > 0 && !hasActivePendingFM;

    const specialReasons: string[] = [];
    if (ttCount > 1) specialReasons.push('Faktur Pecahan Multi-TT');
    if (ttExcessNominal > 0) specialReasons.push('Nilai Lebih / Bonus');
    if (triggeredByTT && ttCount === 1 && ttExcessNominal === 0) {
      specialReasons.push('Sisa Alokasi Rp 0 (Belum Centang Selesai)');
    }
    if (sjCount > 0) specialReasons.push('Faktur Susulan (SJ)');

    const ringkasanTautan = buildRingkasanTautan({
      ttCount,
      ttTotalManual,
      nilaiFaktur,
      sjCount,
    });

    const summaryItem: ParentFakturKonfirmasiItem = {
      penjualan: inv,
      noFaktur: inv.noFaktur,
      tglFaktur: inv.tglFaktur,
      noRekap: inv.noRekap || '-',
      namaToko: inv.namaToko || '-',
      divisi: inv.divisi || '-',
      nilaiFaktur,
      ttCount,
      ttTotalManual,
      ttSisaAlokasi,
      ttExcessNominal,
      ttAllSettled,
      sjCount,
      sjLabels,
      sjAllSettled,
      triggeredByTT,
      triggeredByFM,
      specialReasons,
      ringkasanTautan,
      confirmedSelesaiAt: inv.confirmedSelesaiAt || inv.tglFaktur || '',
      confirmedSelesaiBy: inv.confirmedSelesaiBy || 'Admin',
    };

    if (isPenjualanConfirmedSelesai(inv)) {
      confirmedParentFakturs.push(summaryItem);
      return;
    }

    // Exclude brand-new unpulled invoices and still-partial invoices (Sisa Alokasi > 0) without SJ.
    if (!triggeredByTT && !triggeredByFM) return;

    pendingParentFakturs.push(summaryItem);
  });

  // Sort Tab 1: excess/over-allocated & newest tglFaktur first
  pendingParentFakturs.sort((a, b) => {
    if ((a.ttExcessNominal > 0) !== (b.ttExcessNominal > 0)) {
      return a.ttExcessNominal > 0 ? -1 : 1;
    }
    return (b.tglFaktur || '').localeCompare(a.tglFaktur || '');
  });

  // Sort Tab 2: most recently confirmed first
  confirmedParentFakturs.sort((a, b) =>
    (b.confirmedSelesaiAt || '').localeCompare(a.confirmedSelesaiAt || '')
  );

  return {
    pendingParentFakturs,
    confirmedParentFakturs,
    totalPendingCount: pendingParentFakturs.length,
    eligibleTandaTerimaIds,
  };
}

function resolveActorName(actor: AuthSession | null | undefined): string {
  return actor?.namaLengkap?.trim() || actor?.username?.trim() || 'Admin';
}

/**
 * Confirm or undo "Selesai" on a Tanda Terima record.
 * Syncs with Firestore `{ merge: true }` via `saveTandaTerimaToStorage` and logs to `skppf_audit_logs`.
 */
export function setTandaTerimaConfirmedSelesai(params: {
  tandaTerimaId: string;
  confirmed: boolean;
  actor: AuthSession | null;
  currentList?: TandaTerimaItem[];
}): { updatedList: TandaTerimaItem[]; target?: TandaTerimaItem } {
  const list = params.currentList ?? loadTandaTerimaFromStorage();
  const target = list.find((r) => r.id === params.tandaTerimaId);
  if (!target) return { updatedList: list };

  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();

  const updatedList: TandaTerimaItem[] = list.map((row) => {
    if (row.id !== params.tandaTerimaId) return row;
    if (params.confirmed) {
      return {
        ...row,
        isConfirmedSelesai: true,
        isConfirmedTT: true,
        isTTLocked: true,
        status: TT_STATUS_FINAL_SIAP_KIRIM,
        confirmedSelesaiAt: nowIso,
        confirmedSelesaiBy: actorName,
      };
    }
    return {
      ...row,
      isConfirmedSelesai: false,
      isConfirmedTT: false,
      isTTLocked: false,
      status: TT_STATUS_AKTIF,
      confirmedSelesaiAt: undefined,
      confirmedSelesaiBy: undefined,
    };
  });

  saveTandaTerimaToStorage(updatedList);
  void recordAuditLog({
    modul: 'Tanda Terima',
    aksi: 'EDIT',
    referensi: `${target.noTandaTerima} / ${target.noFaktur} (${target.namaToko})`,
    ringkasanPerubahan: params.confirmed
      ? `Konfirmasi Tanda Terima Final TT / Siap Kirim (Manual: Rp ${formatNominal(target.jumlahManual)} vs Faktur: Rp ${formatNominal(target.jumlahFaktur)}; siap dijadwalkan di Delivery)`
      : `Batalkan Final TT / Siap Kirim Tanda Terima → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
  });

  return { updatedList, target };
}

/**
 * Confirm or undo "Selesai" on a linked Faktur Menyusul Delivery record.
 * Syncs with Firestore `{ merge: true }` via `saveDeliveryToStorage` and logs to `skppf_audit_logs`.
 */
export function setDeliveryConfirmedSelesai(params: {
  deliveryId: string;
  confirmed: boolean;
  actor: AuthSession | null;
  currentList?: DeliveryItem[];
}): { updatedList: DeliveryItem[]; target?: DeliveryItem } {
  const list = params.currentList ?? loadDeliveryFromStorage();
  const target = list.find((r) => r.id === params.deliveryId);
  if (!target) return { updatedList: list };

  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();
  const sjLabel = getDeliverySjLabel(target);

  const updatedList: DeliveryItem[] = list.map((row) => {
    if (row.id !== params.deliveryId) return row;
    if (params.confirmed) {
      return {
        ...row,
        isConfirmedSelesai: true,
        status: 'Selesai',
        confirmedSelesaiAt: nowIso,
        confirmedSelesaiBy: actorName,
      };
    }
    return {
      ...row,
      isConfirmedSelesai: false,
      status: 'Aktif / Berjalan',
      confirmedSelesaiAt: undefined,
      confirmedSelesaiBy: undefined,
    };
  });

  saveDeliveryToStorage(updatedList);
  void recordAuditLog({
    modul: 'Delivery',
    aksi: 'EDIT',
    referensi: `${target.noFaktur}${sjLabel ? ` / SJ ${sjLabel}` : ''} (${target.namaToko})`,
    ringkasanPerubahan: params.confirmed
      ? `Konfirmasi manual Faktur Menyusul selesai (Nilai: Rp ${formatNominal(target.jumlah)}; No Faktur dikunci)`
      : `Batalkan Konfirmasi Selesai Faktur Menyusul: Selesai → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
  });

  return { updatedList, target };
}

/**
 * Confirm or undo "Selesai" on a parent Penjualan invoice (`noFaktur`).
 * Syncs with Firestore `{ merge: true }` via `savePenjualanToStorage` and logs to `skppf_audit_logs`.
 *
 * When undoing (`confirmed: false`), also clears any child Tanda Terima or linked Faktur Menyusul
 * confirmation flags tied to the same `noFaktur` so the parent invoice number is guaranteed unlocked
 * across all Tanda Terima and Delivery pickers immediately.
 */
export function setPenjualanConfirmedSelesai(params: {
  penjualanId: string;
  confirmed: boolean;
  actor: AuthSession | null;
  currentList?: PenjualanItem[];
  totalTT?: number;
  ringkasanTautan?: string;
  /** Set true when confirming a Faktur Menyusul entry in Beranda so FM linking is locked separately */
  lockFakturMenyusul?: boolean;
  /** Set true when confirming a Tanda Terima entry in Beranda so TT creation is locked */
  lockTandaTerima?: boolean;
}): { updatedList: PenjualanItem[]; target?: PenjualanItem } {
  const list = params.currentList ?? loadPenjualanFromStorage();
  const target = list.find((r) => r.id === params.penjualanId);
  if (!target) return { updatedList: list };

  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();
  const targetFakturKey = normInvoiceKey(target.noFaktur);

  const ttList = loadTandaTerimaFromStorage();
  const dlvList = loadDeliveryFromStorage();

  let resolvedTotalTT = params.totalTT;
  const alloc = buildInvoiceAllocationMap(list, ttList).get(target.id);
  if (resolvedTotalTT === undefined) {
    resolvedTotalTT = alloc?.allocatedManual ?? 0;
  }

  const hasLinkedTT = (alloc?.entries.length ?? 0) > 0;
  const hasLinkedFM = dlvList.some((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return false;
    const mergedKeys = (dlv.merged_into_faktur ?? '')
      .split(',')
      .map((p) => normInvoiceKey(p))
      .filter(Boolean);
    return (
      dlv.penjualanId === target.id ||
      (targetFakturKey !== '' &&
        targetFakturKey !== '-' &&
        (normInvoiceKey(dlv.noFaktur) === targetFakturKey ||
          mergedKeys.includes(targetFakturKey)))
    );
  });

  const shouldLockTT = params.lockTandaTerima ?? hasLinkedTT;
  const shouldLockFM = params.lockFakturMenyusul ?? hasLinkedFM;

  const allocationMap = buildInvoiceAllocationMap(list, ttList);
  const updatedList: PenjualanItem[] = list.map((row) => {
    const isMatch =
      row.id === params.penjualanId ||
      (targetFakturKey !== '' &&
        targetFakturKey !== '-' &&
        normInvoiceKey(row.noFaktur) === targetFakturKey);
    if (!isMatch) return row;
    if ((row.status || '').trim().toLowerCase() === 'retur full') return row;

    const rowAlloc = allocationMap.get(row.id);
    const nilaiFaktur = Math.max(0, Math.round(Number(row.jumlah) || 0));
    const alokasiTT = Math.max(0, Math.round(rowAlloc?.allocatedManual ?? 0));
    const sisaSaldoTT = Math.max(0, nilaiFaktur - alokasiTT);
    const excessTT = Math.max(0, alokasiTT - nilaiFaktur);
    const rowHasTT = (rowAlloc?.entries.length ?? 0) > 0;

    if (params.confirmed) {
      return {
        ...row,
        isConfirmedSelesai: true,
        isConfirmedFaktur: true,
        ttSelesai: shouldLockTT ? true : row.ttSelesai,
        isSelesai: true,
        isTandaTerimaSelesai: shouldLockTT ? true : row.isTandaTerimaSelesai,
        isTTLocked: shouldLockTT ? true : row.isTTLocked,
        isFMLocked: shouldLockFM ? true : row.isFMLocked,
        status: shouldLockTT && !shouldLockFM ? TT_STATUS_FINAL_SIAP_KIRIM : 'Selesai',
        alokasiTT,
        sisaSaldoTT,
        sisaAlokasi: sisaSaldoTT,
        sisaSaldo: sisaSaldoTT,
        excessTT,
        confirmedSelesaiAt: nowIso,
        confirmedSelesaiBy: actorName,
      };
    }
    return {
      ...row,
      isConfirmedSelesai: false,
      isConfirmedFaktur: false,
      ttSelesai: false,
      isSelesai: false,
      isTandaTerimaSelesai: false,
      isTTLocked: false,
      isFMLocked: false,
      status: !rowHasTT ? 'Open' : sisaSaldoTT > 0 ? 'Sebagian TT' : TT_STATUS_AKTIF,
      alokasiTT,
      sisaSaldoTT,
      sisaAlokasi: sisaSaldoTT,
      sisaSaldo: sisaSaldoTT,
      excessTT,
      confirmedSelesaiAt: undefined,
      confirmedSelesaiBy: undefined,
    };
  });

  savePenjualanToStorage(updatedList);

  // Sync child Tanda Terima rows for the same parent `noFaktur` in BOTH directions
  {
    let ttChanged = false;
    const nextTT = ttList.map((tt) => {
      const sameParent =
        tt.penjualanId === target.id ||
        (targetFakturKey !== '' &&
          targetFakturKey !== '-' &&
          normInvoiceKey(tt.noFaktur) === targetFakturKey);
      if (!sameParent) return tt;

      if (params.confirmed) {
        if (
          isTandaTerimaConfirmedSelesai(tt) &&
          tt.isTTLocked === true &&
          tt.status === TT_STATUS_FINAL_SIAP_KIRIM
        ) {
          return tt;
        }
        ttChanged = true;
        return {
          ...tt,
          isConfirmedSelesai: true,
          isConfirmedTT: true,
          isTTLocked: true,
          status: TT_STATUS_FINAL_SIAP_KIRIM,
          confirmedSelesaiAt: nowIso,
          confirmedSelesaiBy: actorName,
        };
      }

      if (
        !isTandaTerimaConfirmedSelesai(tt) &&
        !tt.isTTLocked &&
        tt.status === TT_STATUS_AKTIF
      ) {
        return tt;
      }
      ttChanged = true;
      return {
        ...tt,
        isConfirmedSelesai: false,
        isConfirmedTT: false,
        isTTLocked: false,
        status: TT_STATUS_AKTIF,
        confirmedSelesaiAt: undefined,
        confirmedSelesaiBy: undefined,
      };
    });
    if (ttChanged) {
      saveTandaTerimaToStorage(nextTT);
    }
  }

  // Sync linked Faktur Menyusul Delivery rows ONLY when FM lock applies or on Undo
  if (shouldLockFM || !params.confirmed) {
    let dlvChanged = false;
    const nextDlv = dlvList.map((dlv) => {
      if (!isLinkedFromFakturMenyusul(dlv)) return dlv;
      const mergedKeys = (dlv.merged_into_faktur ?? '')
        .split(',')
        .map((p) => normInvoiceKey(p))
        .filter(Boolean);
      const sameParent =
        dlv.penjualanId === target.id ||
        (targetFakturKey !== '' &&
          targetFakturKey !== '-' &&
          (normInvoiceKey(dlv.noFaktur) === targetFakturKey ||
            mergedKeys.includes(targetFakturKey)));
      if (!sameParent) return dlv;

      if (params.confirmed && shouldLockFM) {
        if (isDeliveryConfirmedSelesai(dlv)) return dlv;
        dlvChanged = true;
        return {
          ...dlv,
          isConfirmedSelesai: true,
          status: 'Selesai',
          confirmedSelesaiAt: nowIso,
          confirmedSelesaiBy: actorName,
        };
      }

      if (!params.confirmed && isDeliveryConfirmedSelesai(dlv)) {
        dlvChanged = true;
        return {
          ...dlv,
          isConfirmedSelesai: false,
          status: 'Aktif / Berjalan',
          confirmedSelesaiAt: undefined,
          confirmedSelesaiBy: undefined,
        };
      }
      return dlv;
    });
    if (dlvChanged) {
      saveDeliveryToStorage(nextDlv);
    }
  }

  const detailStr = params.ringkasanTautan
    ? params.ringkasanTautan
    : `Total TT: Rp ${formatNominal(resolvedTotalTT)} vs Faktur: Rp ${formatNominal(target.jumlah)}`;

  void recordAuditLog({
    modul: 'Penjualan',
    aksi: 'EDIT',
    referensi: `${target.noFaktur} (${target.namaToko})`,
    ringkasanPerubahan: params.confirmed
      ? `Konfirmasi manual Nomor Induk selesai (${detailStr}; kunci: ${[shouldLockTT ? 'Tanda Terima' : '', shouldLockFM ? 'Faktur Menyusul' : ''].filter(Boolean).join(' & ') || 'Selesai'})`
      : `Batalkan Konfirmasi Selesai Nomor Induk: Selesai → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
  });

  return { updatedList, target };
}

export interface TandaTerimaFakturSelesaiDecision {
  penjualanId?: string;
  noFaktur: string;
  confirmed: boolean;
}

/**
 * Batch-synchronize per-invoice `Status Selesai` checkboxes from Form ADD or Form Edit Tanda Terima
 * onto parent `skppf_penjualan` documents AND sibling `skppf_tanda_terima` rows sharing the same `noFaktur`.
 *
 * Guarantees immediate consistency across:
 * - Form ADD / Edit pickers (locked when `confirmed === true`)
 * - Beranda Tab 1 ("Perlu Konfirmasi Selesai") & Tab 2 ("Sudah Dikonfirmasi Selesai")
 * - Tab "Tanda Terima Belum Selesai"
 * - Tutup Buku Periode cleanup rules
 */
export function syncTandaTerimaSelesaiFlagsToParents(params: {
  decisions: TandaTerimaFakturSelesaiDecision[];
  noTandaTerima: string;
  actor: AuthSession | null;
  currentTandaTerimaList?: TandaTerimaItem[];
  logAudit?: boolean;
}): {
  updatedTandaTerimaList: TandaTerimaItem[];
  updatedPenjualanList: PenjualanItem[];
  confirmedFakturs: string[];
  unconfirmedFakturs: string[];
} {
  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();

  // Deduplicate decisions by normalized faktur key (if any decision for a faktur is true, honor latest decision)
  const decisionByPenjualanId = new Map<string, boolean>();
  const decisionByFakturKey = new Map<string, { confirmed: boolean; noFaktur: string }>();

  params.decisions.forEach((d) => {
    const fk = normInvoiceKey(d.noFaktur);
    if (d.penjualanId && d.penjualanId.trim()) {
      decisionByPenjualanId.set(d.penjualanId.trim(), d.confirmed);
    }
    if (fk && fk !== '-') {
      decisionByFakturKey.set(fk, { confirmed: d.confirmed, noFaktur: d.noFaktur.trim() });
    }
  });

  const confirmedFakturs: string[] = [];
  const unconfirmedFakturs: string[] = [];

  // 1. Update parent `skppf_penjualan` with clamped non-negative balance & Final TT / Open / Sebagian TT status
  const penjualanList = loadPenjualanFromStorage();
  const ttSource = params.currentTandaTerimaList ?? loadTandaTerimaFromStorage();
  const allocationMap = buildInvoiceAllocationMap(penjualanList, ttSource);

  let penjualanChanged = false;
  const updatedPenjualanList: PenjualanItem[] = penjualanList.map((inv) => {
    const fk = normInvoiceKey(inv.noFaktur);
    const hasPidDecision = decisionByPenjualanId.has(inv.id);
    const fkDecision = fk && fk !== '-' ? decisionByFakturKey.get(fk) : undefined;
    if (!hasPidDecision && !fkDecision) return inv;
    if ((inv.status || '').trim().toLowerCase() === 'retur full') return inv;

    const targetConfirmed = hasPidDecision
      ? Boolean(decisionByPenjualanId.get(inv.id))
      : Boolean(fkDecision?.confirmed);

    const alloc = allocationMap.get(inv.id);
    const nilaiFaktur = Math.max(0, Math.round(Number(inv.jumlah) || 0));
    const alokasiTT = Math.max(0, Math.round(alloc?.allocatedManual ?? 0));
    const sisaSaldoTT = Math.max(0, nilaiFaktur - alokasiTT);
    const excessTT = Math.max(0, alokasiTT - nilaiFaktur);
    const ttCount = alloc?.entries.length ?? 0;

    if (targetConfirmed) {
      const nextStatus = TT_STATUS_FINAL_SIAP_KIRIM;
      const alreadyMatching =
        inv.isConfirmedSelesai === true &&
        inv.isConfirmedFaktur === true &&
        inv.ttSelesai === true &&
        inv.isSelesai === true &&
        inv.isTandaTerimaSelesai === true &&
        inv.isTTLocked === true &&
        inv.status === nextStatus &&
        inv.alokasiTT === alokasiTT &&
        inv.sisaSaldoTT === sisaSaldoTT &&
        inv.sisaAlokasi === sisaSaldoTT &&
        inv.sisaSaldo === sisaSaldoTT &&
        inv.excessTT === excessTT;
      if (alreadyMatching) return inv;

      penjualanChanged = true;
      if (!isPenjualanConfirmedSelesai(inv) || inv.isTTLocked !== true) {
        confirmedFakturs.push(inv.noFaktur);
      }
      return {
        ...inv,
        isConfirmedSelesai: true,
        isConfirmedFaktur: true,
        ttSelesai: true,
        isSelesai: true,
        isTandaTerimaSelesai: true,
        // Strictly set Tanda Terima lock ONLY — NEVER set isFMLocked here so Delivery remains open
        isTTLocked: true,
        status: nextStatus,
        alokasiTT,
        sisaSaldoTT,
        sisaAlokasi: sisaSaldoTT,
        sisaSaldo: sisaSaldoTT,
        excessTT,
        confirmedSelesaiAt: inv.confirmedSelesaiAt || nowIso,
        confirmedSelesaiBy: inv.confirmedSelesaiBy || actorName,
      };
    }

    // Unlocking TT: preserve FM confirmation only if isFMLocked is explicitly true
    const keepFM = isPenjualanFMLocked(inv);
    const nextStatus = keepFM
      ? inv.status || 'Selesai'
      : ttCount === 0
        ? 'Open'
        : sisaSaldoTT > 0
          ? 'Sebagian TT'
          : TT_STATUS_AKTIF;
    const nextConfirmed = keepFM ? true : false;

    const alreadyMatching =
      inv.isTTLocked === false &&
      inv.ttSelesai === false &&
      inv.isTandaTerimaSelesai === false &&
      inv.isSelesai === nextConfirmed &&
      inv.isConfirmedSelesai === nextConfirmed &&
      inv.isConfirmedFaktur === nextConfirmed &&
      inv.status === nextStatus &&
      inv.alokasiTT === alokasiTT &&
      inv.sisaSaldoTT === sisaSaldoTT &&
      inv.sisaAlokasi === sisaSaldoTT &&
      inv.sisaSaldo === sisaSaldoTT &&
      inv.excessTT === excessTT;
    if (alreadyMatching) return inv;

    penjualanChanged = true;
    if (isPenjualanConfirmedSelesai(inv) || inv.isTTLocked === true) {
      unconfirmedFakturs.push(inv.noFaktur);
    }
    return {
      ...inv,
      isConfirmedSelesai: nextConfirmed,
      isConfirmedFaktur: nextConfirmed,
      ttSelesai: false,
      isSelesai: nextConfirmed,
      isTandaTerimaSelesai: false,
      isTTLocked: false,
      status: nextStatus,
      alokasiTT,
      sisaSaldoTT,
      sisaAlokasi: sisaSaldoTT,
      sisaSaldo: sisaSaldoTT,
      excessTT,
      confirmedSelesaiAt: keepFM ? inv.confirmedSelesaiAt : undefined,
      confirmedSelesaiBy: keepFM ? inv.confirmedSelesaiBy : undefined,
    };
  });

  if (penjualanChanged) {
    savePenjualanToStorage(updatedPenjualanList);
  }

  // 2. Sync sibling `skppf_tanda_terima` rows belonging to the same parent `noFaktur`
  let ttChanged = false;
  const updatedTandaTerimaList: TandaTerimaItem[] = ttSource.map((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    const hasPidDecision = Boolean(tt.penjualanId && decisionByPenjualanId.has(tt.penjualanId));
    const fkDecision = fk && fk !== '-' ? decisionByFakturKey.get(fk) : undefined;
    if (!hasPidDecision && !fkDecision) return tt;

    const targetConfirmed = hasPidDecision
      ? Boolean(decisionByPenjualanId.get(tt.penjualanId!))
      : Boolean(fkDecision?.confirmed);

    if (targetConfirmed) {
      const alreadyMatching =
        tt.isConfirmedSelesai === true &&
        tt.isConfirmedTT === true &&
        tt.isTTLocked === true &&
        tt.status === TT_STATUS_FINAL_SIAP_KIRIM;
      if (alreadyMatching) return tt;

      ttChanged = true;
      return {
        ...tt,
        isConfirmedSelesai: true,
        isConfirmedTT: true,
        isTTLocked: true,
        status: TT_STATUS_FINAL_SIAP_KIRIM,
        confirmedSelesaiAt: tt.confirmedSelesaiAt || nowIso,
        confirmedSelesaiBy: tt.confirmedSelesaiBy || actorName,
      };
    }

    const alreadyMatching =
      tt.isConfirmedSelesai === false &&
      tt.isConfirmedTT === false &&
      tt.isTTLocked === false &&
      tt.status === TT_STATUS_AKTIF;
    if (alreadyMatching) return tt;

    ttChanged = true;
    return {
      ...tt,
      isConfirmedSelesai: false,
      isConfirmedTT: false,
      isTTLocked: false,
      status: TT_STATUS_AKTIF,
      confirmedSelesaiAt: undefined,
      confirmedSelesaiBy: undefined,
    };
  });

  if (ttChanged) {
    saveTandaTerimaToStorage(updatedTandaTerimaList);
  }

  if (params.logAudit !== false && (confirmedFakturs.length > 0 || unconfirmedFakturs.length > 0)) {
    const parts: string[] = [];
    if (confirmedFakturs.length > 0) {
      parts.push(
        `Final TT / Siap Kirim (${confirmedFakturs.length} faktur: ${confirmedFakturs.slice(0, 5).join(', ')}${confirmedFakturs.length > 5 ? ', ...' : ''})`
      );
    }
    if (unconfirmedFakturs.length > 0) {
      parts.push(
        `Dibuka kembali (${unconfirmedFakturs.length} faktur: ${unconfirmedFakturs.slice(0, 5).join(', ')}${unconfirmedFakturs.length > 5 ? ', ...' : ''})`
      );
    }
    void recordAuditLog({
      modul: 'Tanda Terima',
      aksi: 'EDIT',
      referensi: params.noTandaTerima || 'Sinkronisasi Status TT',
      ringkasanPerubahan: `Sinkronisasi Status Tanda Terima ke Nomor Induk Penjualan: ${parts.join(' | ')}`,
    });
  }

  return {
    updatedTandaTerimaList,
    updatedPenjualanList,
    confirmedFakturs,
    unconfirmedFakturs,
  };
}

export interface PenjualanTTRecalculationResult {
  totalScanned: number;
  totalPenjualanUpdated: number;
  unlockedToOpen: number;
  updatedToPartial: number;
  updatedToFinalTT: number;
  updatedToAktif: number;
  normalizedTTStatusCount: number;
  unlockedFakturs: string[];
  updatedPenjualanList: PenjualanItem[];
  updatedTandaTerimaList: TandaTerimaItem[];
}

/**
 * Deterministic reconciliation between `skppf_penjualan` and active `skppf_tanda_terima`:
 * - Guarantees `sisaSaldoTT = Math.max(0, nilaiFaktur - alokasiTT)` (never negative!) while
 *   keeping any excess manual amount intact on the Rekap TT document.
 * - Whenever a Rekap TT is deleted/cancelled or a row is removed during Edit, restores linked
 *   parent invoices with 0 active TT back to `status: 'Open'` and clears `isTTLocked` / `isConfirmedSelesai`.
 * - Restores partially-allocated invoices (`sisaSaldoTT > 0`) to `status: 'Sebagian TT'` and unlocks
 *   them so the remaining balance can be pulled into a new Tanda Terima.
 * - Keeps confirmed fully-allocated invoices as `status: 'Final TT / Siap Kirim'` (NEVER `'Lunas'`).
 * - Preserves `'Retur Full'` and separately confirmed `Faktur Menyusul` (`isFMLocked`) invoices.
 */
export function recalculatePenjualanForTandaTerimaChanges(params?: {
  targetPenjualanIds?: string[];
  targetFakturs?: string[];
  syncAll?: boolean;
  currentTandaTerimaList?: TandaTerimaItem[];
  currentPenjualanList?: PenjualanItem[];
  actor?: AuthSession | null;
  logAudit?: boolean;
  reason?: string;
}): PenjualanTTRecalculationResult {
  const syncAll = params?.syncAll === true;
  const targetIdSet = new Set(
    (params?.targetPenjualanIds ?? []).map((id) => String(id ?? '').trim()).filter(Boolean)
  );
  const targetFakturSet = new Set(
    (params?.targetFakturs ?? [])
      .map((f) => normInvoiceKey(f))
      .filter((k) => Boolean(k) && k !== '-')
  );

  const penjualanList = params?.currentPenjualanList ?? loadPenjualanFromStorage();
  const rawTTList = params?.currentTandaTerimaList ?? loadTandaTerimaFromStorage();
  const actorName = resolveActorName(params?.actor);
  const nowIso = new Date().toISOString();

  // First normalize TT rows:
  // 1) Any confirmed TT row storing legacy 'Selesai' or erroneous 'Lunas' -> 'Final TT / Siap Kirim'
  // 2) Compute invoice allocation so if a partial invoice still has a stale lock on a remaining TT row, unlock it cleanly.
  const initialAllocMap = buildInvoiceAllocationMap(penjualanList, rawTTList);
  const partialUnlockedPenjualanIds = new Set<string>();
  const partialUnlockedFakturKeys = new Set<string>();

  penjualanList.forEach((inv) => {
    const isTargeted =
      syncAll ||
      targetIdSet.has(inv.id) ||
      (normInvoiceKey(inv.noFaktur) !== '' &&
        normInvoiceKey(inv.noFaktur) !== '-' &&
        targetFakturSet.has(normInvoiceKey(inv.noFaktur)));
    if (!isTargeted) return;
    const alloc = initialAllocMap.get(inv.id);
    if (alloc && alloc.entries.length > 0 && alloc.sisaNominal > 0) {
      partialUnlockedPenjualanIds.add(inv.id);
      const fk = normInvoiceKey(inv.noFaktur);
      if (fk && fk !== '-') partialUnlockedFakturKeys.add(fk);
    }
  });

  let ttChanged = false;
  let normalizedTTStatusCount = 0;
  const updatedTandaTerimaList: TandaTerimaItem[] = rawTTList.map((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    const isTargeted =
      syncAll ||
      (tt.penjualanId ? targetIdSet.has(tt.penjualanId) : false) ||
      (fk !== '' && fk !== '-' && targetFakturSet.has(fk));
    if (!isTargeted) return tt;

    const isPartiallyAllocatedParent =
      (tt.penjualanId ? partialUnlockedPenjualanIds.has(tt.penjualanId) : false) ||
      (fk !== '' && fk !== '-' && partialUnlockedFakturKeys.has(fk));

    if (isPartiallyAllocatedParent) {
      if (
        tt.isConfirmedSelesai ||
        tt.isConfirmedTT ||
        tt.isTTLocked ||
        tt.status !== TT_STATUS_AKTIF
      ) {
        ttChanged = true;
        normalizedTTStatusCount += 1;
        return {
          ...tt,
          isConfirmedSelesai: false,
          isConfirmedTT: false,
          isTTLocked: false,
          status: TT_STATUS_AKTIF,
          confirmedSelesaiAt: undefined,
          confirmedSelesaiBy: undefined,
        };
      }
      return tt;
    }

    const stLower = (tt.status || '').trim().toLowerCase();
    const shouldNormalizeToFinalTT =
      isTandaTerimaConfirmedSelesai(tt) || stLower === 'lunas' || stLower === 'selesai';

    if (shouldNormalizeToFinalTT) {
      if (
        tt.status !== TT_STATUS_FINAL_SIAP_KIRIM ||
        tt.isConfirmedSelesai !== true ||
        tt.isConfirmedTT !== true ||
        tt.isTTLocked !== true
      ) {
        ttChanged = true;
        normalizedTTStatusCount += 1;
        return {
          ...tt,
          isConfirmedSelesai: true,
          isConfirmedTT: true,
          isTTLocked: true,
          status: TT_STATUS_FINAL_SIAP_KIRIM,
          confirmedSelesaiAt: tt.confirmedSelesaiAt || nowIso,
          confirmedSelesaiBy: tt.confirmedSelesaiBy || actorName,
        };
      }
    }
    return tt;
  });

  if (ttChanged) {
    saveTandaTerimaToStorage(updatedTandaTerimaList);
  }

  // Recompute allocation map against the normalized TT list + check active Setoran & linked FM Delivery
  const allocationMap = buildInvoiceAllocationMap(penjualanList, updatedTandaTerimaList);
  const deliveryList = loadDeliveryFromStorage();
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = loadSetoranPenagihanFromStorage();

  const activeSetoranFakturs = new Set<string>();
  setoranPengantaranList.forEach((sp) => {
    const fk = normInvoiceKey(sp.noFaktur);
    if (fk && fk !== '-') activeSetoranFakturs.add(fk);
  });
  setoranPenagihanList.forEach((spn) => {
    const fk = normInvoiceKey(spn.noFaktur);
    if (fk && fk !== '-') activeSetoranFakturs.add(fk);
  });

  const activeFMDeliveryIds = new Set<string>();
  const activeFMDeliveryFakturs = new Set<string>();
  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return;
    if (dlv.penjualanId && dlv.penjualanId.trim()) {
      activeFMDeliveryIds.add(dlv.penjualanId.trim());
    }
    const fk = normInvoiceKey(dlv.noFaktur);
    if (fk && fk !== '-') activeFMDeliveryFakturs.add(fk);
    if (dlv.merged_into_faktur) {
      dlv.merged_into_faktur
        .split(',')
        .map((p) => normInvoiceKey(p))
        .filter((k) => Boolean(k) && k !== '-')
        .forEach((k) => activeFMDeliveryFakturs.add(k));
    }
  });

  let totalScanned = 0;
  let totalPenjualanUpdated = 0;
  let unlockedToOpen = 0;
  let updatedToPartial = 0;
  let updatedToFinalTT = 0;
  let updatedToAktif = 0;
  const unlockedFakturs: string[] = [];

  const updatedPenjualanList: PenjualanItem[] = penjualanList.map((inv) => {
    const fk = normInvoiceKey(inv.noFaktur);
    const isTargeted =
      syncAll ||
      targetIdSet.has(inv.id) ||
      (fk !== '' && fk !== '-' && targetFakturSet.has(fk));
    if (!isTargeted) return inv;

    totalScanned += 1;

    // Never overwrite Retur Full status
    if ((inv.status || '').trim().toLowerCase() === 'retur full') {
      return inv;
    }

    const alloc = allocationMap.get(inv.id);
    const entries = alloc?.entries ?? [];
    const ttCount = entries.length;
    const nilaiFaktur = Math.max(0, Math.round(Number(inv.jumlah) || 0));
    const alokasiTT = Math.max(0, Math.round(alloc?.allocatedManual ?? 0));
    // Clamp sisaSaldoTT >= 0 so parent invoice balance NEVER goes negative when manual TT > nilaiFaktur
    const sisaSaldoTT = Math.max(0, nilaiFaktur - alokasiTT);
    const excessTT = Math.max(0, alokasiTT - nilaiFaktur);
    const hasConfirmedTT = entries.some((entry) => isTandaTerimaConfirmedSelesai(entry));
    const hasLinkedFM =
      activeFMDeliveryIds.has(inv.id) ||
      Boolean(fk && fk !== '-' && activeFMDeliveryFakturs.has(fk));
    const hasSetoran = Boolean(fk && fk !== '-' && activeSetoranFakturs.has(fk));
    // Keep FM lock only if there is actually a linked FM delivery (or Setoran); otherwise clear stale orphan lock!
    const keepFM = isPenjualanFMLocked(inv) && (hasLinkedFM || hasSetoran);

    let nextStatus: PenjualanItem['status'];
    let nextTTLocked = false;
    let nextFMLocked = keepFM ? true : false;
    let nextConfirmed = false;
    let nextTTSelesai = false;
    let nextConfirmedAt = inv.confirmedSelesaiAt;
    let nextConfirmedBy = inv.confirmedSelesaiBy;

    if (ttCount === 0) {
      // No active Tanda Terima left -> clear all TT selesai flags & restore to Open (unless genuinely FM-locked)
      nextTTLocked = false;
      nextTTSelesai = false;
      if (keepFM) {
        nextConfirmed = true;
        nextStatus = inv.status || 'Selesai';
      } else {
        nextConfirmed = false;
        nextStatus = 'Open';
        nextConfirmedAt = undefined;
        nextConfirmedBy = undefined;
      }
    } else if (sisaSaldoTT > 0) {
      // Partial active Tanda Terima -> Sebagian TT & unlocked so remaining balance can be pulled
      nextTTLocked = false;
      nextTTSelesai = false;
      if (keepFM) {
        nextConfirmed = true;
        nextStatus = inv.status || 'Selesai';
      } else {
        nextConfirmed = false;
        nextStatus = 'Sebagian TT';
        nextConfirmedAt = undefined;
        nextConfirmedBy = undefined;
      }
    } else if (hasConfirmedTT) {
      // Fully allocated (or excess manual) & checked Selesai -> Final TT / Siap Kirim (NEVER Lunas)
      nextTTLocked = true;
      nextTTSelesai = true;
      nextConfirmed = true;
      nextStatus = TT_STATUS_FINAL_SIAP_KIRIM;
      nextConfirmedAt = inv.confirmedSelesaiAt || nowIso;
      nextConfirmedBy = inv.confirmedSelesaiBy || actorName;
    } else {
      // Fully allocated but awaiting Selesai check
      nextTTLocked = false;
      nextTTSelesai = false;
      if (keepFM) {
        nextConfirmed = true;
        nextStatus = inv.status || 'Selesai';
      } else {
        nextConfirmed = false;
        nextStatus = TT_STATUS_AKTIF;
        nextConfirmedAt = undefined;
        nextConfirmedBy = undefined;
      }
    }

    const wasLockedOrConfirmed =
      inv.isTTLocked === true ||
      inv.isConfirmedSelesai === true ||
      inv.isConfirmedFaktur === true ||
      inv.ttSelesai === true ||
      inv.isSelesai === true ||
      inv.isTandaTerimaSelesai === true ||
      ['selesai', 'lunas', 'final tt / siap kirim', 'final tt'].includes(
        (inv.status || '').trim().toLowerCase()
      );

    const unchanged =
      inv.status === nextStatus &&
      inv.isTTLocked === nextTTLocked &&
      Boolean(inv.isFMLocked) === nextFMLocked &&
      inv.isConfirmedSelesai === nextConfirmed &&
      inv.isConfirmedFaktur === nextConfirmed &&
      inv.ttSelesai === nextTTSelesai &&
      inv.isSelesai === nextConfirmed &&
      inv.isTandaTerimaSelesai === nextTTSelesai &&
      inv.alokasiTT === alokasiTT &&
      inv.sisaSaldoTT === sisaSaldoTT &&
      inv.sisaAlokasi === sisaSaldoTT &&
      inv.sisaSaldo === sisaSaldoTT &&
      inv.excessTT === excessTT &&
      inv.confirmedSelesaiAt === nextConfirmedAt &&
      inv.confirmedSelesaiBy === nextConfirmedBy;

    if (unchanged) return inv;

    totalPenjualanUpdated += 1;
    if (nextStatus === 'Open') {
      unlockedToOpen += 1;
      if (wasLockedOrConfirmed) unlockedFakturs.push(inv.noFaktur);
    } else if (nextStatus === 'Sebagian TT') {
      updatedToPartial += 1;
      if (wasLockedOrConfirmed) unlockedFakturs.push(inv.noFaktur);
    } else if (nextStatus === TT_STATUS_FINAL_SIAP_KIRIM) {
      updatedToFinalTT += 1;
    } else if (nextStatus === TT_STATUS_AKTIF) {
      updatedToAktif += 1;
      if (wasLockedOrConfirmed) unlockedFakturs.push(inv.noFaktur);
    }

    return {
      ...inv,
      status: nextStatus,
      isTTLocked: nextTTLocked,
      isFMLocked: nextFMLocked,
      isConfirmedSelesai: nextConfirmed,
      isConfirmedFaktur: nextConfirmed,
      ttSelesai: nextTTSelesai,
      isSelesai: nextConfirmed,
      isTandaTerimaSelesai: nextTTSelesai,
      alokasiTT,
      sisaSaldoTT,
      sisaAlokasi: sisaSaldoTT,
      sisaSaldo: sisaSaldoTT,
      excessTT,
      confirmedSelesaiAt: nextConfirmedAt,
      confirmedSelesaiBy: nextConfirmedBy,
    };
  });

  if (totalPenjualanUpdated > 0) {
    savePenjualanToStorage(updatedPenjualanList);
  }

  if (params?.logAudit && (totalPenjualanUpdated > 0 || normalizedTTStatusCount > 0)) {
    void recordAuditLog({
      modul: 'Penjualan',
      aksi: 'EDIT',
      referensi: params.reason || 'Sinkronisasi Status & Saldo Faktur',
      ringkasanPerubahan: `Sinkronisasi ${totalScanned} faktur Penjualan: ${totalPenjualanUpdated} diperbarui (Open: ${unlockedToOpen}, Sebagian TT: ${updatedToPartial}, Final TT / Siap Kirim: ${updatedToFinalTT}, Aktif: ${updatedToAktif}); ${normalizedTTStatusCount} baris Tanda Terima dinormalisasi.`,
    });
  }

  return {
    totalScanned,
    totalPenjualanUpdated,
    unlockedToOpen,
    updatedToPartial,
    updatedToFinalTT,
    updatedToAktif,
    normalizedTTStatusCount,
    unlockedFakturs,
    updatedPenjualanList,
    updatedTandaTerimaList,
  };
}

/**
 * Full-database recovery action ("Sinkronkan Ulang Status & Saldo Faktur") callable
 * from Penjualan or Setup to repair any previously locked/stale invoices or legacy statuses.
 */
export function syncAllPenjualanStatusAndSaldoFromTandaTerima(params?: {
  actor?: AuthSession | null;
  logAudit?: boolean;
}): PenjualanTTRecalculationResult {
  return recalculatePenjualanForTandaTerimaChanges({
    syncAll: true,
    actor: params?.actor ?? null,
    logAudit: params?.logAudit ?? true,
    reason: 'Sinkronkan Ulang Status & Saldo Faktur (Semua Data)',
  });
}
