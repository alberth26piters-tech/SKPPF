import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../data/deliveryStorage';
import { appStorageGetRaw } from '../services/appStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import { loadOpeningPendingItems, OpeningPendingItem } from '../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import {
  DeliveryItem,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isMergedDelivery,
} from '../types/delivery';
import {
  FakturPendingReloadInfo,
  FakturPendingRow,
  FakturPendingStatus,
  FakturPendingStatusRecord,
  makeFakturPendingKey,
} from '../types/fakturPending';
import { PenjualanItem } from '../types/penjualan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import { TandaTerimaItem } from '../types/tandaTerima';
import { formatNominal, toCleanNumber } from './format';

export const DELIVERY_IN_PROGRESS_LABEL = 'Dalam Pengantaran';
export const DELIVERY_RELOAD_IN_PROGRESS_LABEL = 'Dalam Pengantaran (Muat Ulang)';
export const DELIVERY_DONE_LABEL = 'Selesai';
export const PENDING_READY_PREFIX = 'Pending / Siap Muat Ulang';
export const PENDING_RELOADED_PREFIX = 'Pending (Sudah Dimuat Ulang)';

const RETUR_FULL_STORAGE_KEY = 'skppf_retur_full';

export type DeliveryRowLifecycleState = 'in_delivery' | 'pending' | 'settled';

export interface ReturFullLookup {
  byFaktur: Set<string>;
  byPenjualanId: Set<string>;
}

export interface PendingDeliveryCandidate {
  key: string;
  noFaktur: string;
  noRekap: string;
  divisi: string;
  namaToko: string;
  area: string;
  tglFaktur: string;
  posoMw: string;
  pendingNominal: number;
  ketPending: string;
  penjualanId?: string;
  noTandaTerima?: string;
  tandaTerimaId?: string;
  sourceDeliveryId?: string;
  openingPendingId?: string;
  isSaldoAwal: boolean;
  tglSetor?: string;
  tglMuatSebelumnya?: string;
}

export interface DeliveryAvailabilityContext {
  /** Normalized noFaktur currently active ("Dalam Pengantaran") in any Delivery load */
  blockedActiveFakturs: Set<string>;
  /** Normalized noFaktur fully settled (pending = 0) via non-TT delivery or Retur Full */
  blockedSettledFakturs: Set<string>;
  /** Specific TandaTerimaItem IDs already in active delivery or fully settled */
  blockedTandaTerimaIds: Set<string>;
  /** Composite key `${norm(noTandaTerima)}::${norm(noFaktur)}` already in delivery or settled */
  blockedTandaTerimaFakturKeys: Set<string>;
  /** Normalized noFaktur that should NOT be pulled as fresh Penjualan (already delivered/settled/retur/pending) */
  blockedFreshPenjualanFakturs: Set<string>;
  /** All invoices currently pending and ready to be re-loaded into a new Delivery */
  pendingCandidates: PendingDeliveryCandidate[];
  /** Lookup of pending candidates by normalized noFaktur */
  pendingByFaktur: Map<string, PendingDeliveryCandidate>;
  /** Lookup of pending candidates by tandaTerimaId (for pending TT items) */
  pendingByTandaTerimaId: Map<string, PendingDeliveryCandidate>;
  /** Retur full invoice sets */
  returFull: ReturFullLookup;
}

export function normSyncKey(value?: string | null): string {
  const s = (value ?? '').trim().toLowerCase();
  return !s || s === '-' ? '' : s;
}

export function makeTTFakturKey(noTandaTerima?: string | null, noFaktur?: string | null): string {
  const tt = normSyncKey(noTandaTerima);
  const fk = normSyncKey(noFaktur);
  return tt && fk ? `${tt}::${fk}` : '';
}

/**
 * Extract epoch-ms timestamp embedded in generated IDs (e.g. "dlv-1734567890123-abc12").
 */
function extractIdTimestamp(id?: string | null): number {
  if (!id) return 0;
  const match = /^[a-z_]+-(\d{10,14})-/i.exec(id.trim());
  if (!match) return 0;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : 0;
}

export function loadReturFullLookup(): ReturFullLookup {
  const byFaktur = new Set<string>();
  const byPenjualanId = new Set<string>();
  try {
    const raw = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (!raw) return { byFaktur, byPenjualanId };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { byFaktur, byPenjualanId };
    parsed.forEach((entry: unknown) => {
      if (!entry || typeof entry !== 'object') return;
      const obj = entry as Record<string, unknown>;
      const fk = normSyncKey(typeof obj.noFaktur === 'string' ? obj.noFaktur : '');
      if (fk) byFaktur.add(fk);
      const pid = typeof obj.penjualanId === 'string' ? obj.penjualanId.trim() : '';
      if (pid) byPenjualanId.add(pid);
    });
  } catch {
    // ignore storage read error
  }
  return { byFaktur, byPenjualanId };
}

export function formatPendingReadyKeterangan(pendingNominal: number, ketPending?: string): string {
  const cleanKet = (ketPending ?? '').trim();
  const nominalText = `Rp ${formatNominal(pendingNominal)}`;
  return cleanKet
    ? `${PENDING_READY_PREFIX} (${nominalText} — ${cleanKet})`
    : `${PENDING_READY_PREFIX} (${nominalText})`;
}

export function formatPendingReloadedKeterangan(
  pendingNominal: number,
  ketPending?: string
): string {
  const cleanKet = (ketPending ?? '').trim();
  const nominalText = `Rp ${formatNominal(pendingNominal)}`;
  return cleanKet
    ? `${PENDING_RELOADED_PREFIX} (${nominalText} — ${cleanKet})`
    : `${PENDING_RELOADED_PREFIX} (${nominalText})`;
}

export function isAutoManagedDeliveryKeterangan(ket?: string | null): boolean {
  const s = (ket ?? '').trim();
  if (!s || s === '-') return true;
  const lower = s.toLowerCase();
  return (
    lower === 'dalam pengantaran' ||
    lower === 'dalam pengantaran (muat ulang)' ||
    lower === 'muat ulang pending' ||
    lower.startsWith('muat ulang pending:') ||
    lower === 'selesai' ||
    lower.startsWith('selesai (') ||
    lower === 'terkirim' ||
    lower === 'pending' ||
    lower.startsWith(PENDING_READY_PREFIX.toLowerCase()) ||
    lower.startsWith(PENDING_RELOADED_PREFIX.toLowerCase())
  );
}

/**
 * Determine lifecycle state of a single regular Delivery row based on its Setoran Pengantaran entry.
 */
export function classifyDeliveryRow(
  dlv: DeliveryItem,
  setoran: SetoranPengantaranItem | undefined
): { state: DeliveryRowLifecycleState; pendingNominal: number; ketPending: string } {
  if (!setoran) {
    return { state: 'in_delivery', pendingNominal: 0, ketPending: '' };
  }

  const pending = Math.max(0, Math.round(toCleanNumber(setoran.pending)));
  const retur = Math.max(0, Math.round(toCleanNumber(setoran.retur)));
  const kredit = Math.max(0, Math.round(toCleanNumber(setoran.kredit)));
  const tunai = Math.max(0, Math.round(toCleanNumber(setoran.tunai)));
  const transfer = Math.max(0, Math.round(toCleanNumber(setoran.transfer)));
  const cek = Math.max(0, Math.round(toCleanNumber(setoran.cek)));
  const aje = Math.round(toCleanNumber(setoran.aje));
  const saldo = computeSetoranSaldo(setoran);
  const ketPending = (setoran.ketPending || '').trim();

  if (pending > 0) {
    return { state: 'pending', pendingNominal: pending, ketPending };
  }

  const hasSettlement =
    retur > 0 || kredit > 0 || tunai > 0 || transfer > 0 || cek > 0 || aje !== 0;

  if (saldo <= 0 && (hasSettlement || Math.round(toCleanNumber(dlv.jumlah)) <= 0)) {
    return { state: 'settled', pendingNominal: 0, ketPending: '' };
  }

  return { state: 'in_delivery', pendingNominal: 0, ketPending: '' };
}

interface IndexedDelivery {
  dlv: DeliveryItem;
  originalIndex: number;
  state: DeliveryRowLifecycleState;
  pendingNominal: number;
  ketPending: string;
  setoran?: SetoranPengantaranItem;
}

/**
 * Sort deliveries for the same invoice chronologically (oldest first, newest last).
 */
function sortChronologically(list: IndexedDelivery[]): IndexedDelivery[] {
  return [...list].sort((a, b) => {
    const cmpDate = (a.dlv.tglMuat || '').localeCompare(b.dlv.tglMuat || '');
    if (cmpDate !== 0) return cmpDate;

    // If one explicitly references the other as reloadedFromDeliveryId
    if (b.dlv.reloadedFromDeliveryId === a.dlv.id) return -1;
    if (a.dlv.reloadedFromDeliveryId === b.dlv.id) return 1;

    const tsA = extractIdTimestamp(a.dlv.id);
    const tsB = extractIdTimestamp(b.dlv.id);
    if (tsA && tsB && tsA !== tsB) return tsA - tsB;

    // DeliveryModule prepends newly added rows at index 0, so larger originalIndex is older
    return b.originalIndex - a.originalIndex;
  });
}

function isRegularTrackableDelivery(dlv: DeliveryItem): boolean {
  return (
    !isKanvasParentDelivery(dlv) &&
    !isFakturMenyusulDelivery(dlv) &&
    !isMergedDelivery(dlv)
  );
}

/**
 * Check whether `later` represents a subsequent re-delivery of `earlier` (rather than
 * two distinct partial Tanda Terima pieces of the same invoice).
 */
function isReloadOfEarlierDelivery(earlier: DeliveryItem, later: DeliveryItem): boolean {
  if (later.reloadedFromDeliveryId && later.reloadedFromDeliveryId === earlier.id) {
    return true;
  }
  // Two distinct Tanda Terima items for the same invoice are parallel split deliveries, not a reload
  if (
    earlier.tandaTerimaId &&
    later.tandaTerimaId &&
    earlier.tandaTerimaId !== later.tandaTerimaId
  ) {
    return false;
  }
  return true;
}

/**
 * Synchronize Delivery row `keterangan` statuses directly from Setoran Pengantaran data:
 * - Pending > 0 (not yet re-loaded) -> "Pending / Siap Muat Ulang (Rp ...)"
 * - Pending > 0 (already re-loaded in a newer Delivery) -> "Pending (Sudah Dimuat Ulang ...)"
 * - Fully settled (pending = 0, saldo <= 0) -> "Selesai"
 * - Unsettled / reset -> "Dalam Pengantaran" (if previously auto-managed)
 *
 * Persists to `skppf_delivery` only if at least one Delivery row changed.
 */
export function syncDeliveryStatusesFromSetoran(
  setoranOverride?: SetoranPengantaranItem[],
  deliveryOverride?: DeliveryItem[]
): { deliveries: DeliveryItem[]; changed: boolean } {
  const deliveries = deliveryOverride ?? loadDeliveryFromStorage();
  if (deliveries.length === 0) {
    return { deliveries, changed: false };
  }

  const setoranList = setoranOverride ?? loadSetoranPengantaranFromStorage();
  const setoranByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranList.forEach((sp) => {
    if (sp.deliveryId) {
      setoranByDeliveryId.set(sp.deliveryId, sp);
    }
  });

  // Track explicit reloadedFromDeliveryId references
  const explicitlyReloadedIds = new Set<string>();
  deliveries.forEach((dlv) => {
    if (dlv.reloadedFromDeliveryId) {
      explicitlyReloadedIds.add(dlv.reloadedFromDeliveryId);
    }
  });

  // Group trackable deliveries by normalized noFaktur to know which Pending rows were re-loaded
  const byFaktur = new Map<string, IndexedDelivery[]>();
  const indexedById = new Map<string, IndexedDelivery>();

  deliveries.forEach((dlv, originalIndex) => {
    if (!isRegularTrackableDelivery(dlv)) return;
    const setoran = setoranByDeliveryId.get(dlv.id);
    const classified = classifyDeliveryRow(dlv, setoran);
    const entry: IndexedDelivery = {
      dlv,
      originalIndex,
      setoran,
      ...classified,
    };
    indexedById.set(dlv.id, entry);

    const fk = normSyncKey(dlv.noFaktur);
    if (!fk) return;
    const arr = byFaktur.get(fk);
    if (arr) arr.push(entry);
    else byFaktur.set(fk, [entry]);
  });

  const reloadedDeliveryIds = new Set<string>(explicitlyReloadedIds);
  byFaktur.forEach((entries) => {
    if (entries.length < 2) return;
    const sorted = sortChronologically(entries);
    for (let i = 0; i < sorted.length; i += 1) {
      const curr = sorted[i];
      if (curr.state !== 'pending') continue;
      for (let j = i + 1; j < sorted.length; j += 1) {
        if (isReloadOfEarlierDelivery(curr.dlv, sorted[j].dlv)) {
          reloadedDeliveryIds.add(curr.dlv.id);
          break;
        }
      }
    }
  });

  let changed = false;
  const updatedDeliveries = deliveries.map((dlv) => {
    const info = indexedById.get(dlv.id);
    if (!info) return dlv;

    const currentKet = (dlv.keterangan || '').trim();
    let nextKet = currentKet;

    if (info.state === 'pending') {
      nextKet = reloadedDeliveryIds.has(dlv.id)
        ? formatPendingReloadedKeterangan(info.pendingNominal, info.ketPending)
        : formatPendingReadyKeterangan(info.pendingNominal, info.ketPending);
    } else if (info.state === 'settled') {
      if (isAutoManagedDeliveryKeterangan(currentKet)) {
        nextKet = DELIVERY_DONE_LABEL;
      }
    } else {
      // 'in_delivery'
      const lower = currentKet.toLowerCase();
      const wasAutoSettledOrPending =
        !currentKet ||
        currentKet === '-' ||
        lower === 'selesai' ||
        lower.startsWith(PENDING_READY_PREFIX.toLowerCase()) ||
        lower.startsWith(PENDING_RELOADED_PREFIX.toLowerCase());
      if (wasAutoSettledOrPending) {
        nextKet = dlv.reloadedFromDeliveryId
          ? DELIVERY_RELOAD_IN_PROGRESS_LABEL
          : DELIVERY_IN_PROGRESS_LABEL;
      }
    }

    if (nextKet !== dlv.keterangan) {
      changed = true;
      return { ...dlv, keterangan: nextKet };
    }
    return dlv;
  });

  if (changed) {
    saveDeliveryToStorage(updatedDeliveries);
  }

  return { deliveries: updatedDeliveries, changed };
}

/**
 * Compute strict Delivery selection availability across Penjualan, Tanda Terima,
 * Delivery history (including Saldo Awal Delivery), Setoran Pengantaran,
 * Opening Pending (Saldo Awal Pending), and Retur Full.
 */
export function buildDeliveryAvailabilityContext(params: {
  deliveries: DeliveryItem[];
  setoranList?: SetoranPengantaranItem[];
  penjualanList?: PenjualanItem[];
  tandaTerimaList?: TandaTerimaItem[];
  openingPendingList?: OpeningPendingItem[];
  pendingStatusMap?: Record<string, FakturPendingStatusRecord>;
  returFull?: ReturFullLookup;
}): DeliveryAvailabilityContext {
  const deliveries = params.deliveries;
  const setoranList = params.setoranList ?? loadSetoranPengantaranFromStorage();
  const penjualanList = params.penjualanList ?? loadPenjualanFromStorage();
  const tandaTerimaList = params.tandaTerimaList ?? [];
  const openingPendingList = params.openingPendingList ?? loadOpeningPendingItems();
  const pendingStatusMap = params.pendingStatusMap ?? loadFakturPendingStatusMap();
  const returFull = params.returFull ?? loadReturFullLookup();

  const penjualanById = new Map<string, PenjualanItem>();
  const penjualanByFaktur = new Map<string, PenjualanItem>();
  penjualanList.forEach((inv) => {
    penjualanById.set(inv.id, inv);
    const fk = normSyncKey(inv.noFaktur);
    if (fk && !penjualanByFaktur.has(fk)) {
      penjualanByFaktur.set(fk, inv);
    }
  });

  const ttById = new Map<string, TandaTerimaItem>();
  tandaTerimaList.forEach((tt) => {
    ttById.set(tt.id, tt);
  });

  const setoranByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranList.forEach((sp) => {
    if (sp.deliveryId) {
      setoranByDeliveryId.set(sp.deliveryId, sp);
    }
  });

  const blockedActiveFakturs = new Set<string>();
  const blockedSettledFakturs = new Set<string>();
  const blockedTandaTerimaIds = new Set<string>();
  const blockedTandaTerimaFakturKeys = new Set<string>();
  const blockedFreshPenjualanFakturs = new Set<string>();
  const pendingCandidates: PendingDeliveryCandidate[] = [];
  const pendingByFaktur = new Map<string, PendingDeliveryCandidate>();
  const pendingByTandaTerimaId = new Map<string, PendingDeliveryCandidate>();

  // Retur Full invoices are always blocked from fresh delivery
  returFull.byFaktur.forEach((fk) => {
    blockedSettledFakturs.add(fk);
    blockedFreshPenjualanFakturs.add(fk);
  });

  // Group all regular deliveries by normalized noFaktur
  const byFaktur = new Map<string, IndexedDelivery[]>();
  const matchedSetoranDeliveryIds = new Set<string>();

  deliveries.forEach((dlv, originalIndex) => {
    if (!isRegularTrackableDelivery(dlv)) return;
    const setoran = setoranByDeliveryId.get(dlv.id);
    if (setoran) matchedSetoranDeliveryIds.add(dlv.id);
    const classified = classifyDeliveryRow(dlv, setoran);
    const fk = normSyncKey(dlv.noFaktur);
    if (!fk) return;

    const entry: IndexedDelivery = {
      dlv,
      originalIndex,
      setoran,
      ...classified,
    };
    const arr = byFaktur.get(fk);
    if (arr) arr.push(entry);
    else byFaktur.set(fk, [entry]);
  });

  const isManuallyMarkedDoneInFakturPending = (noFaktur: string, tglSetor?: string): boolean => {
    if (!tglSetor) return false;
    const key = makeFakturPendingKey(noFaktur, tglSetor);
    return pendingStatusMap[key]?.status === 'Selesai';
  };

  // Analyze each invoice's delivery history
  byFaktur.forEach((entries, fk) => {
    const sorted = sortChronologically(entries);

    // 1. Track specific Tanda Terima items that have been loaded
    const ttEntriesById = new Map<string, IndexedDelivery[]>();
    const nonTTEntries: IndexedDelivery[] = [];

    sorted.forEach((entry) => {
      if (entry.dlv.tandaTerimaId) {
        const list = ttEntriesById.get(entry.dlv.tandaTerimaId);
        if (list) list.push(entry);
        else ttEntriesById.set(entry.dlv.tandaTerimaId, [entry]);
      } else {
        nonTTEntries.push(entry);
      }

      // If any delivery row for this invoice is currently active ("Dalam Pengantaran"), block invoice!
      if (entry.state === 'in_delivery') {
        blockedActiveFakturs.add(fk);
        blockedFreshPenjualanFakturs.add(fk);
        if (entry.dlv.tandaTerimaId) {
          blockedTandaTerimaIds.add(entry.dlv.tandaTerimaId);
        }
        const ttFKey = makeTTFakturKey(entry.dlv.noTandaTerima, entry.dlv.noFaktur);
        if (ttFKey) blockedTandaTerimaFakturKeys.add(ttFKey);
      }
    });

    // Check per Tanda Terima item
    ttEntriesById.forEach((ttHistory, ttId) => {
      const latestTT = ttHistory[ttHistory.length - 1];
      const ttFKey = makeTTFakturKey(latestTT.dlv.noTandaTerima, latestTT.dlv.noFaktur);
      if (latestTT.state === 'in_delivery' || latestTT.state === 'settled') {
        blockedTandaTerimaIds.add(ttId);
        if (ttFKey) blockedTandaTerimaFakturKeys.add(ttFKey);
      } else if (
        latestTT.state === 'pending' &&
        !blockedTandaTerimaIds.has(ttId) &&
        !returFull.byFaktur.has(fk) &&
        !isManuallyMarkedDoneInFakturPending(latestTT.dlv.noFaktur, latestTT.setoran?.tglSetor)
      ) {
        const linkedPenjualan =
          (latestTT.dlv.penjualanId ? penjualanById.get(latestTT.dlv.penjualanId) : undefined) ??
          penjualanByFaktur.get(fk);
        const linkedTT = ttById.get(ttId);
        const candidate: PendingDeliveryCandidate = {
          key: `pending:dlv:${latestTT.dlv.id}`,
          noFaktur: latestTT.dlv.noFaktur.trim(),
          noRekap:
            (latestTT.dlv.noRekap || '').trim() ||
            (linkedTT?.noRekap || '').trim() ||
            (linkedPenjualan?.noRekap || '').trim() ||
            '-',
          divisi:
            (latestTT.dlv.divisi || '').trim() ||
            (latestTT.setoran?.divisi || '').trim() ||
            (linkedPenjualan?.divisi || '').trim() ||
            '-',
          namaToko:
            (linkedTT?.namaToko || '').trim() ||
            (latestTT.dlv.namaToko || '').trim() ||
            (linkedPenjualan?.namaToko || '').trim() ||
            '-',
          area:
            (latestTT.dlv.area || '').trim() && latestTT.dlv.area.trim() !== '-'
              ? latestTT.dlv.area.trim()
              : linkedPenjualan?.area?.trim() || '-',
          tglFaktur: latestTT.dlv.tglFaktur || linkedPenjualan?.tglFaktur || latestTT.dlv.tglMuat,
          posoMw: latestTT.dlv.posoMw?.trim() || linkedPenjualan?.posoMw?.trim() || '-',
          pendingNominal: latestTT.pendingNominal,
          ketPending: latestTT.ketPending,
          penjualanId: latestTT.dlv.penjualanId ?? linkedPenjualan?.id,
          noTandaTerima: latestTT.dlv.noTandaTerima,
          tandaTerimaId: ttId,
          sourceDeliveryId: latestTT.dlv.id,
          isSaldoAwal: !linkedPenjualan,
          tglSetor: latestTT.setoran?.tglSetor,
          tglMuatSebelumnya: latestTT.dlv.tglMuat,
        };
        pendingByTandaTerimaId.set(ttId, candidate);
        if (!pendingByFaktur.has(fk)) {
          pendingByFaktur.set(fk, candidate);
          pendingCandidates.push(candidate);
        }
      } else if (latestTT.state === 'pending') {
        // Marked Selesai manually or retur full -> block TT item
        blockedTandaTerimaIds.add(ttId);
        if (ttFKey) blockedTandaTerimaFakturKeys.add(ttFKey);
      }
    });

    // 2. Check non-TT (standard / Saldo Awal / re-delivery) history for this invoice
    if (nonTTEntries.length > 0) {
      const latest = nonTTEntries[nonTTEntries.length - 1];
      // Any non-TT delivery means this invoice should NEVER be pulled again as a fresh full Penjualan invoice
      blockedFreshPenjualanFakturs.add(fk);

      if (latest.state === 'in_delivery') {
        blockedActiveFakturs.add(fk);
      } else if (latest.state === 'settled') {
        blockedSettledFakturs.add(fk);
      } else if (latest.state === 'pending') {
        const manuallyDone = isManuallyMarkedDoneInFakturPending(
          latest.dlv.noFaktur,
          latest.setoran?.tglSetor
        );
        if (manuallyDone || returFull.byFaktur.has(fk)) {
          blockedSettledFakturs.add(fk);
        } else if (!blockedActiveFakturs.has(fk) && !pendingByFaktur.has(fk)) {
          const linkedPenjualan =
            (latest.dlv.penjualanId ? penjualanById.get(latest.dlv.penjualanId) : undefined) ??
            penjualanByFaktur.get(fk);
          const candidate: PendingDeliveryCandidate = {
            key: `pending:dlv:${latest.dlv.id}`,
            noFaktur: latest.dlv.noFaktur.trim(),
            noRekap:
              (latest.dlv.noRekap || '').trim() ||
              (latest.setoran?.noRekap || '').trim() ||
              (linkedPenjualan?.noRekap || '').trim() ||
              '-',
            divisi:
              (latest.dlv.divisi || '').trim() ||
              (latest.setoran?.divisi || '').trim() ||
              (linkedPenjualan?.divisi || '').trim() ||
              '-',
            namaToko:
              (latest.dlv.namaToko || '').trim() ||
              (latest.setoran?.namaToko || '').trim() ||
              (linkedPenjualan?.namaToko || '').trim() ||
              '-',
            area:
              (latest.dlv.area || '').trim() && latest.dlv.area.trim() !== '-'
                ? latest.dlv.area.trim()
                : linkedPenjualan?.area?.trim() || '-',
            tglFaktur: latest.dlv.tglFaktur || linkedPenjualan?.tglFaktur || latest.dlv.tglMuat,
            posoMw: latest.dlv.posoMw?.trim() || linkedPenjualan?.posoMw?.trim() || '-',
            pendingNominal: latest.pendingNominal,
            ketPending: latest.ketPending,
            penjualanId: latest.dlv.penjualanId ?? linkedPenjualan?.id,
            sourceDeliveryId: latest.dlv.id,
            isSaldoAwal: !linkedPenjualan,
            tglSetor: latest.setoran?.tglSetor,
            tglMuatSebelumnya: latest.dlv.tglMuat,
          };
          pendingByFaktur.set(fk, candidate);
          pendingCandidates.push(candidate);
        }
      }
    }
  });

  // 3. Also include unmatched Setoran Pengantaran pending rows (e.g. Kanvas virtual invoices with Pending > 0)
  setoranList.forEach((sp) => {
    if (sp.deliveryId && matchedSetoranDeliveryIds.has(sp.deliveryId)) return;
    const pendingNominal = Math.max(0, Math.round(toCleanNumber(sp.pending)));
    if (pendingNominal <= 0) return;
    const fk = normSyncKey(sp.noFaktur);
    if (!fk) return;
    if (
      blockedActiveFakturs.has(fk) ||
      blockedSettledFakturs.has(fk) ||
      returFull.byFaktur.has(fk) ||
      pendingByFaktur.has(fk) ||
      isManuallyMarkedDoneInFakturPending(sp.noFaktur, sp.tglSetor)
    ) {
      return;
    }

    const linkedPenjualan = penjualanByFaktur.get(fk);
    const candidate: PendingDeliveryCandidate = {
      key: `pending:sp:${sp.deliveryId || fk}`,
      noFaktur: sp.noFaktur.trim(),
      noRekap: (sp.noRekap || '').trim() || (linkedPenjualan?.noRekap || '').trim() || '-',
      divisi: (sp.divisi || '').trim() || (linkedPenjualan?.divisi || '').trim() || '-',
      namaToko: (sp.namaToko || '').trim() || (linkedPenjualan?.namaToko || '').trim() || '-',
      area: linkedPenjualan?.area?.trim() || '-',
      tglFaktur: linkedPenjualan?.tglFaktur || sp.tglMuat || sp.tglSetor,
      posoMw: linkedPenjualan?.posoMw?.trim() || '-',
      pendingNominal,
      ketPending: (sp.ketPending || '').trim(),
      penjualanId: linkedPenjualan?.id,
      isSaldoAwal: !linkedPenjualan,
      tglSetor: sp.tglSetor,
      tglMuatSebelumnya: sp.tglMuat,
    };
    blockedFreshPenjualanFakturs.add(fk);
    pendingByFaktur.set(fk, candidate);
    pendingCandidates.push(candidate);
  });

  // 4. Include Opening Pending Balance (skppf_faktur_pending_awal) not yet delivered/settled
  openingPendingList.forEach((rec) => {
    if (rec.status === 'Selesai') return;
    const pendingNominal = Math.max(0, Math.round(toCleanNumber(rec.jumlah)));
    if (pendingNominal <= 0) return;

    const fk = normSyncKey(rec.noFaktur);
    if (!fk) return;
    if (
      blockedActiveFakturs.has(fk) ||
      blockedSettledFakturs.has(fk) ||
      returFull.byFaktur.has(fk) ||
      pendingByFaktur.has(fk) ||
      isManuallyMarkedDoneInFakturPending(rec.noFaktur, rec.tglSetor || rec.tglFaktur)
    ) {
      return;
    }

    const linkedPenjualan = penjualanByFaktur.get(fk);
    const candidate: PendingDeliveryCandidate = {
      key: `pending:awal:${rec.id}`,
      noFaktur: rec.noFaktur.trim(),
      noRekap: (linkedPenjualan?.noRekap || '').trim() || '-',
      divisi: (rec.divisi || '').trim() || (linkedPenjualan?.divisi || '').trim() || '-',
      namaToko: (rec.namaToko || '').trim() || (linkedPenjualan?.namaToko || '').trim() || '-',
      area:
        (rec.area || '').trim() && rec.area.trim() !== '-'
          ? rec.area.trim()
          : linkedPenjualan?.area?.trim() || '-',
      tglFaktur: rec.tglFaktur || rec.tglSetor || linkedPenjualan?.tglFaktur || '',
      posoMw: linkedPenjualan?.posoMw?.trim() || '-',
      pendingNominal,
      ketPending: (rec.keteranganPending || '').trim(),
      penjualanId: linkedPenjualan?.id,
      openingPendingId: rec.id,
      isSaldoAwal: true,
      tglSetor: rec.tglSetor || rec.tglFaktur,
    };
    blockedFreshPenjualanFakturs.add(fk);
    pendingByFaktur.set(fk, candidate);
    pendingCandidates.push(candidate);
  });

  // Sort pending candidates newest first, then by No Faktur
  pendingCandidates.sort((a, b) => {
    const cmpDate = (b.tglMuatSebelumnya || b.tglSetor || '').localeCompare(
      a.tglMuatSebelumnya || a.tglSetor || ''
    );
    if (cmpDate !== 0) return cmpDate;
    return a.noFaktur.localeCompare(b.noFaktur, 'id', { numeric: true });
  });

  return {
    blockedActiveFakturs,
    blockedSettledFakturs,
    blockedTandaTerimaIds,
    blockedTandaTerimaFakturKeys,
    blockedFreshPenjualanFakturs,
    pendingCandidates,
    pendingByFaktur,
    pendingByTandaTerimaId,
    returFull,
  };
}

function buildReloadInfo(entry: IndexedDelivery): FakturPendingReloadInfo {
  return {
    deliveryId: entry.dlv.id,
    tglMuat: (entry.dlv.tglMuat || '').trim(),
    pic: (entry.dlv.pic || '').trim() || '-',
    dTeam: (entry.dlv.dTeam || '').trim() || '-',
    rit: (entry.dlv.rit || '').trim() || undefined,
    tglSetor: entry.setoran?.tglSetor ? entry.setoran.tglSetor.trim() : undefined,
  };
}

/**
 * Resolve the complete, unified List Faktur Pending across:
 * - Setoran Pengantaran rows with Pending > 0
 * - Saldo Awal Pending (skppf_faktur_pending_awal)
 * - Subsequent re-deliveries in Delivery (skppf_delivery) & their Setoran settlements
 * - Retur Full (skppf_retur_full)
 * - Manual status/notes overrides (skppf_faktur_pending_status)
 *
 * Guarantees a single source of truth for both `List Faktur Pending` and `Beranda` KPIs:
 * - `Masih Pending`: not yet re-loaded into a subsequent Delivery (or became Pending again on its latest re-delivery).
 * - `Dalam Pengantaran`: re-loaded into a subsequent Delivery whose Setoran is not yet completed.
 * - `Selesai`: subsequent re-delivery settled (Pending = 0), Retur Full, or manually marked Selesai.
 */
export function buildResolvedFakturPendingRows(params?: {
  deliveries?: DeliveryItem[];
  setoranList?: SetoranPengantaranItem[];
  penjualanList?: PenjualanItem[];
  openingPendingList?: OpeningPendingItem[];
  pendingStatusMap?: Record<string, FakturPendingStatusRecord>;
  returFull?: ReturFullLookup;
}): FakturPendingRow[] {
  const deliveries = params?.deliveries ?? loadDeliveryFromStorage();
  const setoranList = params?.setoranList ?? loadSetoranPengantaranFromStorage();
  const penjualanList = params?.penjualanList ?? loadPenjualanFromStorage();
  const openingPendingList = params?.openingPendingList ?? loadOpeningPendingItems();
  const pendingStatusMap = params?.pendingStatusMap ?? loadFakturPendingStatusMap();
  const returFull = params?.returFull ?? loadReturFullLookup();

  // Area & Tgl Faktur lookups (Penjualan overrides Delivery fallback)
  const areaByFaktur = new Map<string, string>();
  const tglFakturByFaktur = new Map<string, string>();

  deliveries.forEach((dlv) => {
    if (isKanvasParentDelivery(dlv)) return;
    const fk = normSyncKey(dlv.noFaktur);
    if (!fk) return;
    if (dlv.area?.trim() && dlv.area.trim() !== '-') {
      areaByFaktur.set(fk, dlv.area.trim());
    }
    if (dlv.tglFaktur?.trim()) {
      tglFakturByFaktur.set(fk, dlv.tglFaktur.trim());
    }
  });

  penjualanList.forEach((inv) => {
    const fk = normSyncKey(inv.noFaktur);
    if (!fk) return;
    if (inv.area?.trim() && inv.area.trim() !== '-') {
      areaByFaktur.set(fk, inv.area.trim());
    }
    if (inv.tglFaktur?.trim()) {
      tglFakturByFaktur.set(fk, inv.tglFaktur.trim());
    }
  });

  // Map Setoran Pengantaran by deliveryId
  const setoranByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranList.forEach((sp) => {
    if (sp.deliveryId) {
      setoranByDeliveryId.set(sp.deliveryId, sp);
    }
  });

  // Index all regular trackable deliveries chronologically per normalized noFaktur
  const rawByFaktur = new Map<string, IndexedDelivery[]>();
  const indexedById = new Map<string, IndexedDelivery>();

  deliveries.forEach((dlv, originalIndex) => {
    if (!isRegularTrackableDelivery(dlv)) return;
    const setoran = setoranByDeliveryId.get(dlv.id);
    const classified = classifyDeliveryRow(dlv, setoran);
    const entry: IndexedDelivery = {
      dlv,
      originalIndex,
      setoran,
      ...classified,
    };
    indexedById.set(dlv.id, entry);

    const fk = normSyncKey(dlv.noFaktur);
    if (!fk) return;
    const arr = rawByFaktur.get(fk);
    if (arr) arr.push(entry);
    else rawByFaktur.set(fk, [entry]);
  });

  const sortedByFaktur = new Map<string, IndexedDelivery[]>();
  const chronoRankById = new Map<string, number>();

  rawByFaktur.forEach((entries, fk) => {
    const sorted = sortChronologically(entries);
    sortedByFaktur.set(fk, sorted);
    sorted.forEach((entry, rank) => {
      chronoRankById.set(entry.dlv.id, rank);
    });
  });

  // Step 1: Consolidate Setoran Pengantaran pending rows (keep latest pending attempt per invoice / TT item)
  interface PendingEventCandidate {
    sp: SetoranPengantaranItem;
    sourceEntry?: IndexedDelivery;
    normFaktur: string;
    rankDate: string;
    chronoRank: number;
    setoranIdx: number;
  }

  const latestPendingEventByGroup = new Map<string, PendingEventCandidate>();

  setoranList.forEach((sp, setoranIdx) => {
    const pendingNominal = Math.max(0, Math.round(toCleanNumber(sp.pending)));
    if (pendingNominal <= 0) return;

    const normFaktur = normSyncKey(sp.noFaktur);
    if (!normFaktur) return;

    const sourceEntry = sp.deliveryId ? indexedById.get(sp.deliveryId) : undefined;
    const groupKey = sourceEntry?.dlv.tandaTerimaId
      ? `tt::${sourceEntry.dlv.tandaTerimaId}`
      : `fk::${normFaktur}`;

    const rankDate = (sp.tglSetor || sourceEntry?.dlv.tglMuat || sp.tglMuat || '').trim();
    const chronoRank = sourceEntry ? (chronoRankById.get(sourceEntry.dlv.id) ?? -1) : -1;

    const candidate: PendingEventCandidate = {
      sp,
      sourceEntry,
      normFaktur,
      rankDate,
      chronoRank,
      setoranIdx,
    };

    const existing = latestPendingEventByGroup.get(groupKey);
    if (!existing) {
      latestPendingEventByGroup.set(groupKey, candidate);
      return;
    }

    // Prefer chronologically newer Delivery attempt, then newer tglSetor, then newer ID timestamp
    let isNewer = false;
    if (existing.chronoRank >= 0 && candidate.chronoRank >= 0 && candidate.chronoRank !== existing.chronoRank) {
      isNewer = candidate.chronoRank > existing.chronoRank;
    } else if (candidate.rankDate !== existing.rankDate) {
      isNewer = candidate.rankDate > existing.rankDate;
    } else {
      const tsA = extractIdTimestamp(existing.sp.deliveryId) || extractIdTimestamp(existing.sp.id);
      const tsB = extractIdTimestamp(candidate.sp.deliveryId) || extractIdTimestamp(candidate.sp.id);
      if (tsA !== tsB) isNewer = tsB > tsA;
      else isNewer = candidate.setoranIdx > existing.setoranIdx;
    }

    if (isNewer) {
      latestPendingEventByGroup.set(groupKey, candidate);
    }
  });

  const rows: FakturPendingRow[] = [];
  const seenSetoranFakturs = new Set<string>();

  latestPendingEventByGroup.forEach(({ sp, sourceEntry, normFaktur }) => {
    seenSetoranFakturs.add(normFaktur);

    const key = makeFakturPendingKey(sp.noFaktur, sp.tglSetor);
    const saved = pendingStatusMap[key];
    const area = areaByFaktur.get(normFaktur) || '-';
    const tglFaktur = tglFakturByFaktur.get(normFaktur) || sourceEntry?.dlv.tglFaktur || '';

    const fakturDeliveries = sortedByFaktur.get(normFaktur) ?? [];
    let subsequentDeliveries: IndexedDelivery[] = [];

    if (sourceEntry) {
      const srcIdx = fakturDeliveries.findIndex((e) => e.dlv.id === sourceEntry.dlv.id);
      const afterSrc = srcIdx >= 0 ? fakturDeliveries.slice(srcIdx + 1) : [];
      const matched = afterSrc.filter((later) =>
        isReloadOfEarlierDelivery(sourceEntry.dlv, later.dlv)
      );

      // Also include any delivery explicitly pointing to reloadedFromDeliveryId === sourceEntry.dlv.id
      const explicitReloads = fakturDeliveries.filter(
        (e) =>
          e.dlv.id !== sourceEntry.dlv.id &&
          e.dlv.reloadedFromDeliveryId === sourceEntry.dlv.id &&
          !matched.some((m) => m.dlv.id === e.dlv.id)
      );
      subsequentDeliveries = sortChronologically([...matched, ...explicitReloads]);
    } else {
      const refDate = (sp.tglSetor || sp.tglMuat || '').trim();
      subsequentDeliveries = fakturDeliveries.filter(
        (e) =>
          e.dlv.id !== sp.deliveryId &&
          (!refDate || !e.dlv.tglMuat || e.dlv.tglMuat >= refDate || Boolean(e.dlv.reloadedFromDeliveryId))
      );
    }

    const latestReload =
      subsequentDeliveries.length > 0
        ? subsequentDeliveries[subsequentDeliveries.length - 1]
        : undefined;

    let status: FakturPendingStatus = 'Masih Pending';
    let settledReason: FakturPendingRow['settledReason'];
    const reloadInfo = latestReload ? buildReloadInfo(latestReload) : undefined;

    if (returFull.byFaktur.has(normFaktur)) {
      status = 'Selesai';
      settledReason = 'retur_full';
    } else if (saved?.status === 'Selesai') {
      status = 'Selesai';
      settledReason = 'manual';
    } else if (latestReload) {
      if (latestReload.state === 'in_delivery') {
        status = 'Dalam Pengantaran';
      } else if (latestReload.state === 'settled') {
        status = 'Selesai';
        settledReason = 'delivery_settled';
      } else {
        status = 'Masih Pending';
      }
    }

    const rawPendingNominal = Math.max(0, Math.round(toCleanNumber(sp.pending)));
    const isReturFullSettled = settledReason === 'retur_full';

    rows.push({
      key,
      deliveryId: sp.deliveryId,
      tglSetor: sp.tglSetor,
      tglFaktur,
      pic: sp.pic,
      divisi: sp.divisi,
      noFaktur: sp.noFaktur,
      namaToko: sp.namaToko,
      area,
      jumlahPending: isReturFullSettled ? 0 : rawPendingNominal,
      originalPendingNominal: isReturFullSettled ? rawPendingNominal : undefined,
      keteranganPending: saved ? saved.keteranganPending : sp.ketPending || '',
      keteranganBarang: saved ? saved.keteranganBarang : '',
      ketJumlahPending: saved ? saved.ketJumlahPending : '',
      status,
      sumber: 'setoran',
      reloadInfo,
      settledReason,
    });
  });

  // Step 2: Process Saldo Awal Pending (skppf_faktur_pending_awal) not superseded by a Setoran Pending event
  openingPendingList.forEach((rec) => {
    const normFaktur = normSyncKey(rec.noFaktur);
    if (!normFaktur || seenSetoranFakturs.has(normFaktur)) return;
    seenSetoranFakturs.add(normFaktur);

    const effectiveTglSetor = (rec.tglSetor || rec.tglFaktur || '').trim();
    const key = makeFakturPendingKey(rec.noFaktur, effectiveTglSetor);
    const saved = pendingStatusMap[key];

    const fakturDeliveries = sortedByFaktur.get(normFaktur) ?? [];
    const dateMatchedDeliveries = fakturDeliveries.filter(
      (e) =>
        !effectiveTglSetor ||
        !e.dlv.tglMuat ||
        e.dlv.tglMuat >= effectiveTglSetor ||
        Boolean(e.dlv.reloadedFromDeliveryId)
    );
    const activeFallbackDeliveries =
      dateMatchedDeliveries.length > 0
        ? dateMatchedDeliveries
        : fakturDeliveries.filter((e) => e.state === 'in_delivery' || e.state === 'settled');

    const latestReload =
      activeFallbackDeliveries.length > 0
        ? activeFallbackDeliveries[activeFallbackDeliveries.length - 1]
        : undefined;

    let status: FakturPendingStatus = 'Masih Pending';
    let settledReason: FakturPendingRow['settledReason'];
    const reloadInfo = latestReload ? buildReloadInfo(latestReload) : undefined;

    if (returFull.byFaktur.has(normFaktur)) {
      status = 'Selesai';
      settledReason = 'retur_full';
    } else if (saved?.status === 'Selesai' || (!saved && rec.status === 'Selesai')) {
      status = 'Selesai';
      settledReason = 'manual';
    } else if (latestReload) {
      if (latestReload.state === 'in_delivery') {
        status = 'Dalam Pengantaran';
      } else if (latestReload.state === 'settled') {
        status = 'Selesai';
        settledReason = 'delivery_settled';
      } else {
        status = 'Masih Pending';
      }
    }

    const rawOpeningPending = Math.max(0, Math.round(toCleanNumber(rec.jumlah)));
    const isOpeningReturFull = settledReason === 'retur_full';

    rows.push({
      key,
      deliveryId: `awal_${rec.id}`,
      tglSetor: effectiveTglSetor,
      tglFaktur: (rec.tglFaktur || tglFakturByFaktur.get(normFaktur) || '').trim(),
      pic: 'Saldo Awal',
      divisi: rec.divisi,
      noFaktur: rec.noFaktur,
      namaToko: rec.namaToko,
      area: rec.area || areaByFaktur.get(normFaktur) || '-',
      jumlahPending: isOpeningReturFull ? 0 : rawOpeningPending,
      originalPendingNominal: isOpeningReturFull ? rawOpeningPending : undefined,
      keteranganPending: saved ? saved.keteranganPending : rec.keteranganPending,
      keteranganBarang: saved ? saved.keteranganBarang : rec.keteranganBarang,
      ketJumlahPending: saved ? saved.ketJumlahPending : rec.ketJumlahPending,
      status,
      sumber: 'saldo_awal',
      reloadInfo,
      settledReason,
    });
  });

  // Step 3: Emit resolved 'Selesai / Lunas (Retur Full)' rows for Setoran Pending invoices
  // whose sp.pending was zeroed out automatically upon saving Retur Full.
  try {
    const rawRetur = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (rawRetur) {
      const parsedRetur = JSON.parse(rawRetur);
      if (Array.isArray(parsedRetur)) {
        parsedRetur.forEach((entry: unknown) => {
          if (!entry || typeof entry !== 'object') return;
          const r = entry as Record<string, unknown>;
          const noFaktur = String(r.noFaktur ?? '').trim();
          const normFaktur = normSyncKey(noFaktur);
          if (!normFaktur || seenSetoranFakturs.has(normFaktur)) return;

          const sumberAsal = String(r.sumberAsal ?? '').trim();
          const settledSetoranDeliveryId = String(r.settledSetoranDeliveryId ?? '').trim();
          const previousPendingAmount = Math.max(0, Math.round(toCleanNumber(r.previousPendingAmount)));
          if (
            sumberAsal !== 'faktur_pending' &&
            !settledSetoranDeliveryId &&
            previousPendingAmount <= 0
          ) {
            return;
          }

          seenSetoranFakturs.add(normFaktur);
          const matchedSp = settledSetoranDeliveryId
            ? setoranByDeliveryId.get(settledSetoranDeliveryId)
            : undefined;
          const tglSetor = (matchedSp?.tglSetor || String(r.tglRetur ?? '')).trim();
          const key =
            String(r.settledPendingKey ?? '').trim() ||
            makeFakturPendingKey(noFaktur, tglSetor);
          const saved = pendingStatusMap[key];
          const origNominal =
            previousPendingAmount ||
            Math.max(0, Math.round(toCleanNumber(r.sisaSebelumRetur ?? r.jumlah)));
          const tglRetur = String(r.tglRetur ?? '').trim();

          rows.push({
            key,
            deliveryId: settledSetoranDeliveryId || `rf_${String(r.id ?? normFaktur)}`,
            tglSetor,
            tglFaktur: tglFakturByFaktur.get(normFaktur) || '',
            pic: matchedSp?.pic || 'Retur Full',
            divisi: matchedSp?.divisi || String(r.divisi ?? '').trim() || '-',
            noFaktur,
            namaToko: matchedSp?.namaToko || String(r.namaToko ?? '').trim() || '-',
            area: areaByFaktur.get(normFaktur) || String(r.area ?? '').trim() || '-',
            jumlahPending: 0,
            originalPendingNominal: origNominal,
            returFullDate: tglRetur || undefined,
            keteranganPending:
              saved?.keteranganPending ||
              String(r.keterangan ?? '').trim() ||
              String(r.previousKetPending ?? '').trim() ||
              'Retur Full',
            keteranganBarang: saved?.keteranganBarang || '',
            ketJumlahPending: saved?.ketJumlahPending || '',
            status: 'Selesai',
            sumber: 'setoran',
            settledReason: 'retur_full',
          });
        });
      }
    }
  } catch {
    // Ignore storage parse error
  }

  // Sort newest tglSetor first, then Divisi, then No Faktur
  rows.sort((a, b) => {
    const cmpDate = (b.tglSetor || '').localeCompare(a.tglSetor || '');
    if (cmpDate !== 0) return cmpDate;
    const cmpDiv = (a.divisi || '').localeCompare(b.divisi || '', 'id');
    if (cmpDiv !== 0) return cmpDiv;
    return (a.noFaktur || '').localeCompare(b.noFaktur || '', 'id', { numeric: true });
  });

  return rows;
}

