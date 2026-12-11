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
import { isPenjualanConfirmedSelesai, PenjualanItem } from '../types/penjualan';
import { computePelunasanTotal, SetoranPenagihanItem } from '../types/setoranPenagihan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import { isTandaTerimaConfirmedSelesai, TandaTerimaItem } from '../types/tandaTerima';
import { getDeliverySjLabel } from '../utils/fakturMenyusulSync';
import { formatNominal } from '../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../utils/partialInvoice';
import { recordAuditLog } from './auditLogService';

export type KonfirmasiEntityType = 'tanda-terima' | 'faktur-menyusul' | 'penjualan';

/**
 * Returns true if a parent Penjualan invoice (`noFaktur`) requires manual
 * "Konfirmasi Selesai" in the Beranda control panel (special cases only):
 * 1) Split invoice across multiple Tanda Terima (`ttCount > 1`), OR
 * 2) Total Tanda Terima manual nominal exceeds invoice value (`ttTotalManual > nilaiFaktur`, e.g., bonus / price diff), OR
 * 3) Linked to one or more Faktur Menyusul / Surat Jalan deliveries (`sjCount > 0`).
 *
 * Normal single-TT invoices whose manual nominal matches the invoice value exactly
 * (`ttCount === 1 && ttTotalManual === nilaiFaktur && sjCount === 0`) are automatically
 * considered complete without entering the manual confirmation queue.
 */
export function requiresManualKonfirmasiSelesai(params: {
  ttCount: number;
  ttTotalManual: number;
  nilaiFaktur: number;
  sjCount: number;
}): boolean {
  if (params.sjCount > 0) return true;
  if (params.ttCount > 1) return true;
  if (params.ttCount > 0 && params.ttTotalManual > params.nilaiFaktur) return true;
  return false;
}

export function isNormalSingleTTAutoSelesai(params: {
  ttCount: number;
  ttTotalManual: number;
  nilaiFaktur: number;
  sjCount: number;
}): boolean {
  return (
    params.sjCount === 0 &&
    params.ttCount === 1 &&
    params.nilaiFaktur > 0 &&
    params.ttTotalManual === params.nilaiFaktur
  );
}

export interface LockedInvoiceLookup {
  lockedPenjualanIds: Set<string>;
  lockedFakturKeys: Set<string>;
  reasonByFakturKey: Map<string, string>;
}

/**
 * Compute all parent invoice IDs and normalized invoice keys that are LOCKED
 * because the parent Faktur Penjualan (`noFaktur`) — or an associated Tanda Terima /
 * Faktur Menyusul record — has been manually confirmed as "Selesai".
 *
 * When admin later clicks "Batalkan Selesai" on the parent `noFaktur`, its status flips
 * back to `isConfirmedSelesai: false` and the invoice number is immediately unlocked.
 */
export function buildLockedInvoiceLookup(params?: {
  penjualanList?: PenjualanItem[];
  tandaTerimaList?: TandaTerimaItem[];
  deliveryList?: DeliveryItem[];
}): LockedInvoiceLookup {
  const penjualanList = params?.penjualanList ?? loadPenjualanFromStorage();
  const tandaTerimaList = params?.tandaTerimaList ?? loadTandaTerimaFromStorage();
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
    if (isPenjualanConfirmedSelesai(inv)) {
      lockFaktur(inv.id, inv.noFaktur, 'Nomor Induk Faktur sudah dikonfirmasi Selesai');
    }
  });

  tandaTerimaList.forEach((tt) => {
    if (isTandaTerimaConfirmedSelesai(tt)) {
      lockFaktur(
        tt.penjualanId,
        tt.noFaktur,
        `Tanda Terima ${tt.noTandaTerima} sudah dikonfirmasi Selesai`
      );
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

export function isInvoiceLockedAsSelesai(
  inv: Pick<PenjualanItem, 'id' | 'noFaktur' | 'isConfirmedSelesai' | 'isConfirmedFaktur' | 'status'>,
  lookup: LockedInvoiceLookup
): boolean {
  if (isPenjualanConfirmedSelesai(inv)) return true;
  if (inv.id && lookup.lockedPenjualanIds.has(inv.id)) return true;
  const fk = normInvoiceKey(inv.noFaktur);
  return Boolean(fk && fk !== '-' && lookup.lockedFakturKeys.has(fk));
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

    // Trigger rules for Tab 1 ("Perlu Konfirmasi Selesai") — SPECIAL CASES ONLY:
    // Normal single-TT invoices where `totalManual === nilaiFaktur` & no SJ are automatically
    // considered selesai and MUST NOT clutter the manual confirmation queue in Beranda.
    // Queue includes ONLY parent `noFaktur` matching:
    // (1) Faktur pecahan multi-TT (`ttCount > 1`) whose allocation reached/exceeded nilaiFaktur, OR
    // (2) Nilai lebih / barang bonus (`ttTotalManual > nilaiFaktur`), OR
    // (3) Faktur susulan dari Surat Jalan (`sjCount > 0`) whose delivery has no active pending.
    const isSpecialTTCase =
      ttCount > 0 &&
      ttTotalManual > 0 &&
      (ttTotalManual >= nilaiFaktur || ttSisaAlokasi <= 0) &&
      (ttCount > 1 || ttExcessNominal > 0);
    const triggeredByTT = isSpecialTTCase;
    const triggeredByFM = sjCount > 0 && !hasActivePendingFM;

    const specialReasons: string[] = [];
    if (ttCount > 1) specialReasons.push('Faktur Pecahan Multi-TT');
    if (ttExcessNominal > 0) specialReasons.push('Nilai Lebih / Bonus');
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

    // Exclude normal single-TT exact matches (`ttCount === 1 && ttTotalManual === nilaiFaktur && sjCount === 0`),
    // brand-new unpulled invoices, and still-partial single-TT invoices.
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
        status: 'Selesai',
        confirmedSelesaiAt: nowIso,
        confirmedSelesaiBy: actorName,
      };
    }
    return {
      ...row,
      isConfirmedSelesai: false,
      isConfirmedTT: false,
      status: 'Aktif / Berjalan',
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
      ? `Konfirmasi manual Tanda Terima selesai (Manual: Rp ${formatNominal(target.jumlahManual)} vs Faktur: Rp ${formatNominal(target.jumlahFaktur)}; No Faktur dikunci)`
      : `Batalkan Konfirmasi Selesai Tanda Terima: Selesai → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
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
}): { updatedList: PenjualanItem[]; target?: PenjualanItem } {
  const list = params.currentList ?? loadPenjualanFromStorage();
  const target = list.find((r) => r.id === params.penjualanId);
  if (!target) return { updatedList: list };

  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();
  const targetFakturKey = normInvoiceKey(target.noFaktur);

  let resolvedTotalTT = params.totalTT;
  if (resolvedTotalTT === undefined) {
    const ttList = loadTandaTerimaFromStorage();
    const alloc = buildInvoiceAllocationMap(list, ttList).get(target.id);
    resolvedTotalTT = alloc?.allocatedManual ?? 0;
  }

  const updatedList: PenjualanItem[] = list.map((row) => {
    const isMatch =
      row.id === params.penjualanId ||
      (targetFakturKey !== '' &&
        targetFakturKey !== '-' &&
        normInvoiceKey(row.noFaktur) === targetFakturKey);
    if (!isMatch) return row;

    if (params.confirmed) {
      return {
        ...row,
        isConfirmedSelesai: true,
        isConfirmedFaktur: true,
        status: 'Selesai',
        confirmedSelesaiAt: nowIso,
        confirmedSelesaiBy: actorName,
      };
    }
    return {
      ...row,
      isConfirmedSelesai: false,
      isConfirmedFaktur: false,
      status: 'Aktif / Berjalan',
      confirmedSelesaiAt: undefined,
      confirmedSelesaiBy: undefined,
    };
  });

  savePenjualanToStorage(updatedList);

  // On Undo ("Batalkan Selesai"), also clear any stale child TT / FM flags on the same parent noFaktur
  // so that the parent invoice number unlocks immediately in all pickers.
  if (!params.confirmed) {
    const ttList = loadTandaTerimaFromStorage();
    let ttChanged = false;
    const nextTT = ttList.map((tt) => {
      const sameParent =
        tt.penjualanId === target.id ||
        (targetFakturKey !== '' &&
          targetFakturKey !== '-' &&
          normInvoiceKey(tt.noFaktur) === targetFakturKey);
      if (sameParent && isTandaTerimaConfirmedSelesai(tt)) {
        ttChanged = true;
        return {
          ...tt,
          isConfirmedSelesai: false,
          isConfirmedTT: false,
          status: 'Aktif / Berjalan',
          confirmedSelesaiAt: undefined,
          confirmedSelesaiBy: undefined,
        };
      }
      return tt;
    });
    if (ttChanged) {
      saveTandaTerimaToStorage(nextTT);
    }

    const dlvList = loadDeliveryFromStorage();
    let dlvChanged = false;
    const nextDlv = dlvList.map((dlv) => {
      if (!isLinkedFromFakturMenyusul(dlv) || !isDeliveryConfirmedSelesai(dlv)) return dlv;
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
      if (sameParent) {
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
      ? `Konfirmasi manual Nomor Induk selesai (${detailStr}; No Faktur ${target.noFaktur} dikunci)`
      : `Batalkan Konfirmasi Selesai Nomor Induk: Selesai → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
  });

  return { updatedList, target };
}
