import { DeliveryMode } from '../types/delivery';
import {
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
  SetoranPengantaranItem,
  SetoranRekapMap,
  SetoranRekapRecord,
} from '../types/setoranPengantaran';
import {
  flushMultipleSkppfStorageKeys,
  notifySkppfStorageChange,
} from '../services/firestoreSync';

export { SETORAN_PENGANTARAN_STORAGE_KEY, SETORAN_REKAP_MAP_STORAGE_KEY };

function cleanCode(value?: string | null): string {
  const s = (value ?? '').trim();
  return s === '-' ? '' : s;
}

/**
 * Deterministic canonical identifier for every Rekap Gabungan row.
 * Always produces `rekap_${NO_REKAP}` (e.g. `rekap_PL261203375`, `rekap_PL261203379`, `rekap_PL261203380`),
 * falling back to `rekap_TT_${NO_TT}` only when `noRekap` is empty/`-`.
 */
export function makeRekapRecordId(
  noRekap?: string | null,
  fallbackNoTT?: string | null
): string {
  const rk = cleanCode(noRekap).toUpperCase();
  if (rk) return `rekap_${rk}`;
  const tt = cleanCode(fallbackNoTT).toUpperCase();
  if (tt) return `rekap_TT_${tt}`;
  return '';
}

export function makeRekapMuatanPart(muatan: {
  tglMuat?: string;
  pic?: string;
  dTeam?: string;
  rit?: string;
}): string {
  return [
    (muatan.tglMuat ?? '').trim(),
    (muatan.pic ?? '').trim().toLowerCase(),
    (muatan.dTeam ?? '').trim().toLowerCase(),
    (muatan.rit ?? '').trim().toLowerCase(),
  ].join('::');
}

export function makeRekapMapEntryKey(
  rekapId: string,
  muatan: { tglMuat?: string; pic?: string; dTeam?: string; rit?: string }
): string {
  return `${rekapId.trim()}::${makeRekapMuatanPart(muatan)}`;
}

/**
 * Strip bulky `noFakturList` arrays from distributed real member rows so 31/73/11-invoice Rekaps
 * never duplicate thousands of strings and trigger localStorage QuotaExceededError.
 */
function stripBloatedMemberFields(items: SetoranPengantaranItem[]): SetoranPengantaranItem[] {
  return items.map((item) => {
    if (
      Array.isArray(item.noFakturList) &&
      item.deliveryId &&
      !item.deliveryId.startsWith('tt-rekap-sp::') &&
      !item.deliveryId.startsWith('rekap_')
    ) {
      const { noFakturList: _drop, ...lean } = item;
      return lean;
    }
    return item;
  });
}

export function loadSetoranPengantaranFromStorage(): SetoranPengantaranItem[] {
  try {
    const raw = localStorage.getItem(SETORAN_PENGANTARAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSetoranPengantaranToStorage(items: SetoranPengantaranItem[]): boolean {
  const leanItems = stripBloatedMemberFields(items);
  try {
    localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, JSON.stringify(leanItems));
    notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);
    return true;
  } catch {
    // Retry once after stripping any remaining optional metadata if localStorage is near 5MB quota
    try {
      const ultraLean = leanItems.map(({ noFakturList: _drop, ...rest }) => rest);
      localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, JSON.stringify(ultraLean));
      notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);
      return true;
    } catch {
      notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);
      return false;
    }
  }
}

export function loadSetoranRekapMapFromStorage(): SetoranRekapMap {
  try {
    const raw = localStorage.getItem(SETORAN_REKAP_MAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as SetoranRekapMap;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveSetoranRekapMapToStorage(map: SetoranRekapMap): boolean {
  try {
    localStorage.setItem(SETORAN_REKAP_MAP_STORAGE_KEY, JSON.stringify(map));
    notifySkppfStorageChange(SETORAN_REKAP_MAP_STORAGE_KEY);
    return true;
  } catch {
    notifySkppfStorageChange(SETORAN_REKAP_MAP_STORAGE_KEY);
    return false;
  }
}

/**
 * Persist one or more canonical Rekap settlement records keyed by `rekap_${noRekap}::muatan`.
 */
export function upsertSetoranRekapRecords(records: SetoranRekapRecord[]): SetoranRekapMap {
  const existing = loadSetoranRekapMapFromStorage();
  if (records.length === 0) return existing;

  const next: SetoranRekapMap = { ...existing };
  for (const rec of records) {
    if (!rec.rekapId) continue;
    const entryKey = rec.entryKey || makeRekapMapEntryKey(rec.rekapId, rec);
    next[entryKey] = {
      ...rec,
      entryKey,
      updatedAt: rec.updatedAt || new Date().toISOString(),
    };
  }

  saveSetoranRekapMapToStorage(next);
  return next;
}

/**
 * Look up a saved canonical Rekap settlement record deterministically by `rekap_${noRekap}`:
 * 1. Exact `(rekap_${noRekap} + tglMuat + pic + dTeam + rit)` match
 * 2. Exact `(rekap_${noRekap} + tglMuat)` match (guards against PIC/Rit formatting differences)
 * 3. Direct `rekap_${noRekap}` / `noRekap` match when there is a single matching Rekap record
 */
export function findSetoranRekapRecord(
  rekapMap: SetoranRekapMap | undefined,
  params: {
    noRekap?: string | null;
    noTandaTerima?: string | null;
    rekapId?: string | null;
    tglMuat?: string;
    pic?: string;
    dTeam?: string;
    rit?: string;
  }
): SetoranRekapRecord | undefined {
  if (!rekapMap) return undefined;
  const entries = Object.values(rekapMap);
  if (entries.length === 0) return undefined;

  const primaryRekapId = makeRekapRecordId(params.noRekap, params.noTandaTerima);
  const candidateIds = new Set<string>();
  if (primaryRekapId) candidateIds.add(primaryRekapId.toLowerCase());
  if (params.rekapId?.trim()) candidateIds.add(params.rekapId.trim().toLowerCase());
  const cleanNoRekap = cleanCode(params.noRekap).toLowerCase();
  const cleanNoTT = cleanCode(params.noTandaTerima).toLowerCase();

  // 1. Exact entryKey match
  if (primaryRekapId) {
    const exactKey = makeRekapMapEntryKey(primaryRekapId, params);
    if (rekapMap[exactKey]) return rekapMap[exactKey];
  }

  const targetMuatanPart = makeRekapMuatanPart(params);
  const targetTglMuat = (params.tglMuat ?? '').trim();

  const matchesIdentity = (rec: SetoranRekapRecord): boolean => {
    const recRekapId = (rec.rekapId || makeRekapRecordId(rec.noRekap, rec.noTandaTerima)).toLowerCase();
    if (recRekapId && candidateIds.has(recRekapId)) return true;
    const recNoRekap = cleanCode(rec.noRekap).toLowerCase();
    if (cleanNoRekap && recNoRekap && recNoRekap === cleanNoRekap) return true;
    const recNoTT = cleanCode(rec.noTandaTerima).toLowerCase();
    if (!cleanNoRekap && cleanNoTT && recNoTT && recNoTT === cleanNoTT) return true;
    return false;
  };

  const identityMatches = entries.filter(matchesIdentity);
  if (identityMatches.length === 0) return undefined;

  // 2. Exact muatan part match
  const exactMuatan = identityMatches.find(
    (rec) => makeRekapMuatanPart(rec) === targetMuatanPart
  );
  if (exactMuatan) return exactMuatan;

  // 3. Same tglMuat match
  if (targetTglMuat) {
    const sameDate = identityMatches.find((rec) => (rec.tglMuat ?? '').trim() === targetTglMuat);
    if (sameDate) return sameDate;
  }

  // 4. Single unambiguous match by `noRekap` (e.g. `PL261203375`)
  if (cleanNoRekap && identityMatches.length === 1) {
    return identityMatches[0];
  }

  return undefined;
}

/**
 * Remove matching canonical Rekap settlement records (used on Reset 0 / Delete Row / Delete Muatan).
 */
export function deleteSetoranRekapRecords(criteria: {
  rekapIds?: string[];
  noRekaps?: string[];
  muatan?: { tglMuat?: string; pic?: string; dTeam?: string; rit?: string; divisi?: string };
}): SetoranRekapMap {
  const existing = loadSetoranRekapMapFromStorage();
  const keys = Object.keys(existing);
  if (keys.length === 0) return existing;

  const targetRekapIds = new Set(
    (criteria.rekapIds ?? []).map((id) => id.trim().toLowerCase()).filter(Boolean)
  );
  const targetNoRekaps = new Set(
    (criteria.noRekaps ?? []).map((rk) => cleanCode(rk).toLowerCase()).filter(Boolean)
  );
  const targetMuatanPart = criteria.muatan ? makeRekapMuatanPart(criteria.muatan) : '';
  const targetDivisi = criteria.muatan?.divisi ? normKeyPart(criteria.muatan.divisi) : '';

  let changed = false;
  const next: SetoranRekapMap = {};

  for (const [entryKey, rec] of Object.entries(existing)) {
    const recRekapId = (rec.rekapId || makeRekapRecordId(rec.noRekap, rec.noTandaTerima)).toLowerCase();
    const recNoRekap = cleanCode(rec.noRekap).toLowerCase();
    const recMuatanPart = makeRekapMuatanPart(rec);

    let shouldRemove = false;

    if (targetRekapIds.size > 0 || targetNoRekaps.size > 0) {
      const idMatch =
        (recRekapId && targetRekapIds.has(recRekapId)) ||
        targetRekapIds.has(entryKey.trim().toLowerCase()) ||
        (recNoRekap && targetNoRekaps.has(recNoRekap));
      if (idMatch) {
        if (!targetMuatanPart || recMuatanPart === targetMuatanPart) {
          shouldRemove = true;
        }
      }
    } else if (targetMuatanPart) {
      const muatanMatch =
        recMuatanPart === targetMuatanPart &&
        (!targetDivisi || normKeyPart(rec.divisi) === targetDivisi);
      if (muatanMatch) {
        shouldRemove = true;
      }
    }

    if (shouldRemove) {
      changed = true;
    } else {
      next[entryKey] = rec;
    }
  }

  if (changed) {
    saveSetoranRekapMapToStorage(next);
  }
  return next;
}

/**
 * Flush both Setoran Pengantaran & canonical Rekap Map to Firestore immediately.
 */
export function flushSetoranPengantaranToCloud(): void {
  void flushMultipleSkppfStorageKeys([
    SETORAN_PENGANTARAN_STORAGE_KEY,
    SETORAN_REKAP_MAP_STORAGE_KEY,
  ]);
}

/**
 * Upsert edited setoran rows into skppf_setoran_pengantaran by deliveryId
 * without overwriting saved records from other dates/PICs/divisions.
 * Also removes any obsolete standalone group-level record (`tt-rekap-sp::...` / `rekap_...`)
 * when distributed member rows for the same `rekapId` / `noRekap` are saved (prevents double counting).
 */
export function upsertSetoranPengantaranRows(
  rowsToSave: SetoranPengantaranItem[]
): SetoranPengantaranItem[] {
  const existing = loadSetoranPengantaranFromStorage();
  const byDeliveryId = new Map<string, SetoranPengantaranItem>();

  existing.forEach((item) => {
    byDeliveryId.set(item.deliveryId, item);
  });

  // Collect rekapIds and (noRekap + muatan) whose distributed member rows are being persisted
  const persistedMemberRekapIds = new Set<string>();
  const persistedMemberNoRekapMuatan = new Set<string>();
  rowsToSave.forEach((row) => {
    const isSynthetic =
      row.deliveryId.startsWith('tt-rekap-sp::') || row.deliveryId.startsWith('rekap_');
    if (isSynthetic) return;
    if (row.rekapId?.trim()) {
      persistedMemberRekapIds.add(row.rekapId.trim().toLowerCase());
    }
    const rk = cleanCode(row.noRekap).toLowerCase();
    if (rk) {
      persistedMemberRekapIds.add(`rekap_${rk}`);
      persistedMemberNoRekapMuatan.add(`${rk}::${makeRekapMuatanPart(row)}`);
    }
  });

  if (persistedMemberRekapIds.size > 0 || persistedMemberNoRekapMuatan.size > 0) {
    for (const [dlvId, item] of Array.from(byDeliveryId.entries())) {
      const isSynthetic = dlvId.startsWith('tt-rekap-sp::') || dlvId.startsWith('rekap_');
      if (!isSynthetic) continue;
      const itemRekapKey = (item.rekapId || dlvId).trim().toLowerCase();
      const itemNoRekapMuatan = `${cleanCode(item.noRekap).toLowerCase()}::${makeRekapMuatanPart(item)}`;
      if (
        persistedMemberRekapIds.has(itemRekapKey) ||
        persistedMemberNoRekapMuatan.has(itemNoRekapMuatan)
      ) {
        byDeliveryId.delete(dlvId);
      }
    }
  }

  rowsToSave.forEach((row) => {
    byDeliveryId.set(row.deliveryId, { ...row });
  });

  const merged = Array.from(byDeliveryId.values());
  saveSetoranPengantaranToStorage(merged);
  return merged;
}

function normKeyPart(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function makeDeliveryCascadeKey(row: {
  tglMuat?: string;
  pic?: string;
  rit?: string;
  noFaktur?: string;
}): string {
  return [
    (row.tglMuat ?? '').trim(),
    normKeyPart(row.pic),
    normKeyPart(row.rit),
    normKeyPart(row.noFaktur),
  ].join('||');
}

/**
 * Remove one or more setoran pengantaran records by deliveryId (or matching rekapId / noRekap).
 */
export function deleteSetoranPengantaranByDeliveryIds(
  deliveryIds: string[],
  rekapCriteria?: {
    rekapIds?: string[];
    noRekaps?: string[];
    muatan?: { tglMuat?: string; pic?: string; dTeam?: string; rit?: string };
  }
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const idSet = new Set(deliveryIds.filter(Boolean));
  const normIdSet = new Set(deliveryIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
  if (rekapCriteria?.rekapIds) {
    rekapCriteria.rekapIds.forEach((id) => {
      if (id?.trim()) normIdSet.add(id.trim().toLowerCase());
    });
  }
  const targetNoRekaps = new Set(
    (rekapCriteria?.noRekaps ?? []).map((rk) => cleanCode(rk).toLowerCase()).filter(Boolean)
  );
  const targetMuatanPart = rekapCriteria?.muatan
    ? makeRekapMuatanPart(rekapCriteria.muatan)
    : '';

  const existing = loadSetoranPengantaranFromStorage();
  if (idSet.size === 0 && targetNoRekaps.size === 0) {
    return { remaining: existing, removedCount: 0 };
  }

  const remaining = existing.filter((item) => {
    if (idSet.has(item.deliveryId)) return false;
    if (item.rekapId && normIdSet.has(item.rekapId.trim().toLowerCase())) {
      if (!targetMuatanPart || makeRekapMuatanPart(item) === targetMuatanPart) {
        return false;
      }
    }
    const itemNoRekap = cleanCode(item.noRekap).toLowerCase();
    if (
      itemNoRekap &&
      targetNoRekaps.has(itemNoRekap) &&
      (!targetMuatanPart || makeRekapMuatanPart(item) === targetMuatanPart)
    ) {
      return false;
    }
    return true;
  });

  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }

  // Also clear matching canonical Rekap map entries
  deleteSetoranRekapRecords({
    rekapIds: Array.from(normIdSet),
    noRekaps: rekapCriteria?.noRekaps,
    muatan: rekapCriteria?.muatan,
  });

  return { remaining, removedCount };
}

/**
 * Remove all setoran pengantaran records belonging to a muatan group
 * matching either its deliveryIds or its exact (Tgl Muat + PIC + D Team + Rit + Divisi) tuple.
 */
export function deleteSetoranPengantaranByMuatanGroup(
  deliveryIds: string[],
  group: {
    tglMuat: string;
    pic: string;
    dTeam: string;
    rit: string;
    divisi: string;
  }
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const idSet = new Set(deliveryIds.filter(Boolean));
  const targetTgl = (group.tglMuat ?? '').trim();
  const targetPic = normKeyPart(group.pic);
  const targetDTeam = normKeyPart(group.dTeam);
  const targetRit = normKeyPart(group.rit);
  const targetDivisi = normKeyPart(group.divisi);

  const existing = loadSetoranPengantaranFromStorage();
  const remaining = existing.filter((item) => {
    if (idSet.has(item.deliveryId)) return false;

    const sameTuple =
      (item.tglMuat ?? '').trim() === targetTgl &&
      normKeyPart(item.pic) === targetPic &&
      normKeyPart(item.dTeam) === targetDTeam &&
      normKeyPart(item.rit) === targetRit &&
      normKeyPart(item.divisi) === targetDivisi;

    return !sameTuple;
  });

  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }

  deleteSetoranRekapRecords({ muatan: group });
  flushSetoranPengantaranToCloud();

  return { remaining, removedCount };
}

/**
 * Cascade delete setoran pengantaran records when parent Delivery rows are deleted.
 * Matches by deliveryId OR exact (Tgl Muat + PIC + Rit + No Faktur) tuple.
 */
export function deleteSetoranPengantaranForDeliveries(
  deletedDeliveries: Array<{
    id: string;
    tipePengantaran?: DeliveryMode;
    tglMuat: string;
    pic: string;
    rit: string;
    noRekap?: string;
    noFaktur: string;
  }>
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const existing = loadSetoranPengantaranFromStorage();
  if (deletedDeliveries.length === 0 || existing.length === 0) {
    return { remaining: existing, removedCount: 0 };
  }

  const deletedIdSet = new Set(deletedDeliveries.map((d) => d.id).filter(Boolean));
  const deletedTupleSet = new Set(deletedDeliveries.map((d) => makeDeliveryCascadeKey(d)));
  const deletedKanvasPrefixes = deletedDeliveries
    .filter((d) => d.tipePengantaran === 'kanvas' && d.id)
    .map((d) => `kanvas::${d.id}::`);

  const remaining = existing.filter((sp) => {
    if (sp.deliveryId && deletedIdSet.has(sp.deliveryId)) {
      return false;
    }
    if (
      sp.deliveryId &&
      deletedKanvasPrefixes.some((prefix) => sp.deliveryId.startsWith(prefix))
    ) {
      return false;
    }
    if (deletedTupleSet.has(makeDeliveryCascadeKey(sp))) {
      return false;
    }
    return true;
  });

  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }
  return { remaining, removedCount };
}
