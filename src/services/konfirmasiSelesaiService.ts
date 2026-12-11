import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../data/deliveryStorage';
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
import { isPenjualanConfirmedSelesai, PenjualanItem } from '../types/penjualan';
import { computePelunasanTotal, SetoranPenagihanItem } from '../types/setoranPenagihan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import { isTandaTerimaConfirmedSelesai, TandaTerimaItem } from '../types/tandaTerima';
import { getDeliverySjLabel } from '../utils/fakturMenyusulSync';
import { formatNominal } from '../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../utils/partialInvoice';
import { recordAuditLog } from './auditLogService';

export type KonfirmasiEntityType = 'tanda-terima' | 'faktur-menyusul' | 'penjualan';

export interface LockedInvoiceLookup {
  lockedPenjualanIds: Set<string>;
  lockedFakturKeys: Set<string>;
  reasonByFakturKey: Map<string, string>;
}

/**
 * Compute all parent invoice IDs and normalized invoice keys that are LOCKED
 * because an associated Tanda Terima, Faktur Menyusul (Delivery), or Faktur Penjualan induk
 * has been manually confirmed as "Selesai".
 *
 * When admin later clicks "Batalkan Selesai", the record flips back to `isConfirmedSelesai: false`
 * and its invoice number is immediately unlocked here.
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
      lockFaktur(inv.id, inv.noFaktur, 'Faktur Penjualan sudah dikonfirmasi Selesai');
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
        lockFaktur(dlv.penjualanId, dlv.merged_into_faktur, reason);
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

    // Check if every linked delivery has a Setoran Pengantaran with saldo <= 0, pending <= 0, and kredit fully paid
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

export interface PendingTandaTerimaQueueItem {
  item: TandaTerimaItem;
  jumlahFaktur: number;
  jumlahManual: number;
  totalAllocatedForFaktur: number;
  sisaAlokasi: number;
  excessNominal: number;
  isPaymentSettled: boolean;
  reasonLabel: string;
}

export interface PendingFakturMenyusulQueueItem {
  item: DeliveryItem;
  sjLabel: string;
  isMerged: boolean;
}

export interface PendingPenjualanQueueItem {
  item: PenjualanItem;
  ttTotalCount: number;
  ttConfirmedCount: number;
  fmTotalCount: number;
  fmConfirmedCount: number;
  totalAllocatedTT: number;
  sisaAlokasi: number;
  excessNominal: number;
  allChildrenConfirmed: boolean;
  readinessLabel: string;
}

export interface ConfirmedHistoryItem {
  id: string;
  entityType: KonfirmasiEntityType;
  noFaktur: string;
  referensi: string;
  namaToko: string;
  divisi: string;
  nominal: number;
  confirmedSelesaiAt: string;
  confirmedSelesaiBy: string;
  detailNote: string;
}

export interface KonfirmasiSelesaiDashboardData {
  pendingTandaTerima: PendingTandaTerimaQueueItem[];
  pendingFakturMenyusul: PendingFakturMenyusulQueueItem[];
  pendingPenjualan: PendingPenjualanQueueItem[];
  totalPendingCount: number;
  confirmedHistory: ConfirmedHistoryItem[];
  /** Set of Tanda Terima IDs currently eligible to show the Konfirmasi Selesai button */
  eligibleTandaTerimaIds: Set<string>;
}

/**
 * Build complete queue (Tab 1) & confirmed history (Tab 2) for Beranda Panel
 * AND module-level eligibility indicators.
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

  // 1. Tanda Terima Perlu Konfirmasi Selesai (sisa <= 0 / melebihi faktur / lunas setoran, belum diklik selesai)
  const pendingTandaTerima: PendingTandaTerimaQueueItem[] = [];
  const eligibleTandaTerimaIds = new Set<string>();

  tandaTerimaList.forEach((tt) => {
    const linked =
      (tt.penjualanId ? allocationById.get(tt.penjualanId) : undefined) ??
      allocationByFaktur.get(normInvoiceKey(tt.noFaktur));

    const jumlahFaktur = linked ? linked.jumlahFaktur : Math.max(0, Number(tt.jumlahFaktur) || 0);
    const jumlahManual = Math.max(0, Number(tt.jumlahManual) || 0);
    const totalAllocatedForFaktur = linked ? linked.allocatedManual : jumlahManual;
    const sisaAlokasi = linked ? linked.sisaNominal : Math.max(0, jumlahFaktur - jumlahManual);
    const excessNominal = linked ? linked.excessNominal : Math.max(0, jumlahManual - jumlahFaktur);
    const isPaymentSettled = paymentSettledTTIds.has(tt.id);

    const isEligible =
      jumlahManual > 0 && (sisaAlokasi <= 0 || excessNominal > 0 || isPaymentSettled);

    if (isEligible) {
      eligibleTandaTerimaIds.add(tt.id);
    }

    if (isTandaTerimaConfirmedSelesai(tt)) return;
    if (!isEligible) return;

    let reasonLabel = 'Sisa Alokasi Rp 0';
    if (excessNominal > 0) {
      reasonLabel = `Melebihi Nilai Faktur (+Rp ${formatNominal(excessNominal)})`;
    } else if (isPaymentSettled && sisaAlokasi > 0) {
      reasonLabel = 'Lunas Setoran (Sisa Tagihan Rp 0)';
    } else if (isPaymentSettled) {
      reasonLabel = 'Sisa Rp 0 · Lunas Setoran';
    }

    pendingTandaTerima.push({
      item: tt,
      jumlahFaktur,
      jumlahManual,
      totalAllocatedForFaktur,
      sisaAlokasi,
      excessNominal,
      isPaymentSettled,
      reasonLabel,
    });
  });

  pendingTandaTerima.sort((a, b) =>
    (b.item.tglTandaTerima || '').localeCompare(a.item.tglTandaTerima || '')
  );

  // Group linked Faktur Menyusul deliveries per invoice key & penjualanId
  const fmByFaktur = new Map<string, DeliveryItem[]>();
  const fmByPenjualanId = new Map<string, DeliveryItem[]>();
  const pendingFakturMenyusul: PendingFakturMenyusulQueueItem[] = [];

  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return;
    const fk = normInvoiceKey(dlv.noFaktur);
    if (fk && fk !== '-') {
      const arr = fmByFaktur.get(fk) ?? [];
      arr.push(dlv);
      fmByFaktur.set(fk, arr);
    }
    if (dlv.penjualanId) {
      const arr = fmByPenjualanId.get(dlv.penjualanId) ?? [];
      arr.push(dlv);
      fmByPenjualanId.set(dlv.penjualanId, arr);
    }

    if (!isDeliveryConfirmedSelesai(dlv)) {
      pendingFakturMenyusul.push({
        item: dlv,
        sjLabel: getDeliverySjLabel(dlv),
        isMerged: isMergedDelivery(dlv),
      });
    }
  });

  pendingFakturMenyusul.sort((a, b) =>
    (b.item.tglMuat || '').localeCompare(a.item.tglMuat || '')
  );

  // 2. Faktur Penjualan Siap Selesai
  const pendingPenjualan: PendingPenjualanQueueItem[] = [];

  penjualanList.forEach((inv) => {
    if (isPenjualanConfirmedSelesai(inv)) return;

    const alloc = allocationById.get(inv.id);
    const ttEntries = alloc?.entries ?? [];
    const fk = normInvoiceKey(inv.noFaktur);

    // Deduplicate FM deliveries linked to this Penjualan invoice
    const fmMap = new Map<string, DeliveryItem>();
    (fmByPenjualanId.get(inv.id) ?? []).forEach((d) => fmMap.set(d.id, d));
    if (fk && fk !== '-') {
      (fmByFaktur.get(fk) ?? []).forEach((d) => fmMap.set(d.id, d));
    }
    const fmEntries = Array.from(fmMap.values());

    if (ttEntries.length === 0 && fmEntries.length === 0) return;

    const ttConfirmedCount = ttEntries.filter((tt) => isTandaTerimaConfirmedSelesai(tt)).length;
    const fmConfirmedCount = fmEntries.filter((d) => isDeliveryConfirmedSelesai(d)).length;

    const allTTConfirmed = ttEntries.length === 0 || ttConfirmedCount === ttEntries.length;
    const allFMConfirmed = fmEntries.length === 0 || fmConfirmedCount === fmEntries.length;
    const allChildrenConfirmed = allTTConfirmed && allFMConfirmed;

    const sisaAlokasi = alloc?.sisaNominal ?? Math.max(0, Number(inv.jumlah) || 0);
    const excessNominal = alloc?.excessNominal ?? 0;
    const hasZeroAllocationTT = ttEntries.length > 0 && sisaAlokasi === 0;

    // Show in queue if ALL child TT & SJ are confirmed Selesai, OR TT allocation already reached 0 (including excess)
    if (!allChildrenConfirmed && !hasZeroAllocationTT) return;

    let readinessLabel = 'Siap Konfirmasi Selesai';
    if (allChildrenConfirmed) {
      const parts: string[] = [];
      if (ttEntries.length > 0) parts.push(`${ttConfirmedCount}/${ttEntries.length} TT Selesai`);
      if (fmEntries.length > 0) parts.push(`${fmConfirmedCount}/${fmEntries.length} SJ Selesai`);
      readinessLabel = `Semua Selesai (${parts.join(' · ')})`;
    } else if (excessNominal > 0) {
      readinessLabel = `Dalam TT · Melebihi Faktur (+Rp ${formatNominal(excessNominal)})`;
    } else {
      readinessLabel = 'Dalam TT (Sisa Alokasi 0)';
    }

    pendingPenjualan.push({
      item: inv,
      ttTotalCount: ttEntries.length,
      ttConfirmedCount,
      fmTotalCount: fmEntries.length,
      fmConfirmedCount,
      totalAllocatedTT: alloc?.allocatedManual ?? 0,
      sisaAlokasi,
      excessNominal,
      allChildrenConfirmed,
      readinessLabel,
    });
  });

  pendingPenjualan.sort((a, b) => {
    if (a.allChildrenConfirmed !== b.allChildrenConfirmed) {
      return a.allChildrenConfirmed ? -1 : 1;
    }
    return (b.item.tglFaktur || '').localeCompare(a.item.tglFaktur || '');
  });

  // 3. Riwayat Sudah Dikonfirmasi Selesai (Tab 2 — newest first)
  const confirmedHistory: ConfirmedHistoryItem[] = [];

  tandaTerimaList.forEach((tt) => {
    if (!isTandaTerimaConfirmedSelesai(tt)) return;
    confirmedHistory.push({
      id: tt.id,
      entityType: 'tanda-terima',
      noFaktur: tt.noFaktur || '-',
      referensi: tt.noTandaTerima || '-',
      namaToko: tt.namaToko || '-',
      divisi: tt.divisi || '-',
      nominal: Math.max(0, Number(tt.jumlahManual) || 0),
      confirmedSelesaiAt: tt.confirmedSelesaiAt || tt.tglTandaTerima || '',
      confirmedSelesaiBy: tt.confirmedSelesaiBy || 'Admin',
      detailNote: `Tanda Terima · Faktur Awal Rp ${formatNominal(tt.jumlahFaktur)}`,
    });
  });

  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv) || !isDeliveryConfirmedSelesai(dlv)) return;
    const sj = getDeliverySjLabel(dlv);
    confirmedHistory.push({
      id: dlv.id,
      entityType: 'faktur-menyusul',
      noFaktur: dlv.noFaktur || '-',
      referensi: sj ? `SJ: ${sj}` : dlv.noRekap || '-',
      namaToko: dlv.namaToko || '-',
      divisi: dlv.divisi || '-',
      nominal: Math.max(0, Number(dlv.jumlah) || 0),
      confirmedSelesaiAt: dlv.confirmedSelesaiAt || dlv.tglMuat || '',
      confirmedSelesaiBy: dlv.confirmedSelesaiBy || 'Admin',
      detailNote: isMergedDelivery(dlv)
        ? `SJ Gabungan · ${dlv.dTeam} (${dlv.rit})`
        : `Faktur Menyusul · ${dlv.pic} / ${dlv.dTeam}`,
    });
  });

  penjualanList.forEach((inv) => {
    if (!isPenjualanConfirmedSelesai(inv)) return;
    const alloc = allocationById.get(inv.id);
    const totalTT = alloc?.allocatedManual ?? 0;
    confirmedHistory.push({
      id: inv.id,
      entityType: 'penjualan',
      noFaktur: inv.noFaktur || '-',
      referensi: inv.noRekap || '-',
      namaToko: inv.namaToko || '-',
      divisi: inv.divisi || '-',
      nominal: Math.max(0, Number(inv.jumlah) || 0),
      confirmedSelesaiAt: inv.confirmedSelesaiAt || inv.tglFaktur || '',
      confirmedSelesaiBy: inv.confirmedSelesaiBy || 'Admin',
      detailNote:
        totalTT > 0
          ? `Faktur Induk · Total TT Rp ${formatNominal(totalTT)}`
          : 'Faktur Penjualan Induk',
    });
  });

  confirmedHistory.sort((a, b) =>
    (b.confirmedSelesaiAt || '').localeCompare(a.confirmedSelesaiAt || '')
  );

  const totalPendingCount =
    pendingTandaTerima.length + pendingFakturMenyusul.length + pendingPenjualan.length;

  return {
    pendingTandaTerima,
    pendingFakturMenyusul,
    pendingPenjualan,
    totalPendingCount,
    confirmedHistory,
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
 * Confirm or undo "Selesai" on a parent Penjualan invoice record.
 * Syncs with Firestore `{ merge: true }` via `savePenjualanToStorage` and logs to `skppf_audit_logs`.
 */
export function setPenjualanConfirmedSelesai(params: {
  penjualanId: string;
  confirmed: boolean;
  actor: AuthSession | null;
  currentList?: PenjualanItem[];
  totalTT?: number;
}): { updatedList: PenjualanItem[]; target?: PenjualanItem } {
  const list = params.currentList ?? loadPenjualanFromStorage();
  const target = list.find((r) => r.id === params.penjualanId);
  if (!target) return { updatedList: list };

  const actorName = resolveActorName(params.actor);
  const nowIso = new Date().toISOString();

  let resolvedTotalTT = params.totalTT;
  if (resolvedTotalTT === undefined) {
    const ttList = loadTandaTerimaFromStorage();
    const alloc = buildInvoiceAllocationMap(list, ttList).get(target.id);
    resolvedTotalTT = alloc?.allocatedManual ?? 0;
  }

  const updatedList: PenjualanItem[] = list.map((row) => {
    if (row.id !== params.penjualanId) return row;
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
  void recordAuditLog({
    modul: 'Penjualan',
    aksi: 'EDIT',
    referensi: `${target.noFaktur} (${target.namaToko})`,
    ringkasanPerubahan: params.confirmed
      ? `Konfirmasi manual faktur selesai (Total TT: Rp ${formatNominal(resolvedTotalTT)} vs Faktur: Rp ${formatNominal(target.jumlah)}; No Faktur dikunci)`
      : `Batalkan Konfirmasi Selesai Faktur Penjualan: Selesai → Aktif / Berjalan (No Faktur ${target.noFaktur} dibuka kembali)`,
  });

  return { updatedList, target };
}
