import { DeliveryMode } from '../types/delivery';
import {
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
  SetoranPengantaranItem,
  SetoranRekapMap,
  SetoranRekapRecord,
} from '../types/setoranPengantaran';
import {
  clearAuthoritativeLocalValue,
  flushMultipleSkppfStorageKeys,
  getAuthoritativeLocalValue,
  notifySkppfStorageChange,
  reclaimLocalStorageQuota,
  sanitizeForFirestore,
  setAuthoritativeLocalValue,
} from '../services/firestoreSync';
import { idbSetValue } from '../services/localIdbStore';
import { normalizeDateISO } from '../utils/format';

export { SETORAN_PENGANTARAN_STORAGE_KEY, SETORAN_REKAP_MAP_STORAGE_KEY };

// Keep authoritative in-memory cache aligned if another browser tab writes directly to localStorage
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (
      event.key === SETORAN_PENGANTARAN_STORAGE_KEY ||
      event.key === SETORAN_REKAP_MAP_STORAGE_KEY
    ) {
      clearAuthoritativeLocalValue(event.key);
    }
  });
}

function cleanCode(value?: string | null): string {
  const s = (value ?? '').trim();
  return s === '-' ? '' : s;
}

function safeNonNegativeInt(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n));
}

function safeSignedInt(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

/**
 * Sanitize a SetoranPengantaranItem cleanly:
 * - Normalizes `tglSetor` and `tglMuat` to strict ISO `YYYY-MM-DD`
 * - Coerces all numeric columns with `Number(val) || 0` (no `NaN` / `undefined`)
 * - Safely trims text fields and strips Firestore-invalid `undefined` keys
 */
export function sanitizeSetoranPengantaranItem(
  item: SetoranPengantaranItem
): SetoranPengantaranItem {
  const isSynthetic =
    Boolean(item.deliveryId) &&
    (item.deliveryId.startsWith('tt-rekap-sp::') || item.deliveryId.startsWith('rekap_'));

  const base: Record<string, unknown> = {
    ...item,
    id: String(item.id || '').trim() || `sp-${Date.now()}`,
    deliveryId: String(item.deliveryId || '').trim(),
    tglSetor: normalizeDateISO(item.tglSetor),
    tglMuat: normalizeDateISO(item.tglMuat),
    pic: String(item.pic ?? '').trim(),
    dTeam: String(item.dTeam ?? '').trim(),
    rit: String(item.rit ?? '').trim(),
    divisi: String(item.divisi ?? '').trim(),
    noRekap: String(item.noRekap ?? '').trim(),
    noFaktur: String(item.noFaktur ?? '').trim(),
    namaToko: String(item.namaToko ?? '').trim(),
    jumlah: safeNonNegativeInt(item.jumlah),
    pending: safeNonNegativeInt(item.pending),
    retur: safeNonNegativeInt(item.retur),
    kredit: safeNonNegativeInt(item.kredit),
    tunai: safeNonNegativeInt(item.tunai),
    transfer: safeNonNegativeInt(item.transfer),
    cek: safeNonNegativeInt(item.cek),
    aje: safeSignedInt(item.aje),
    kas: String(item.kas ?? '').trim(),
    ketPending: String(item.ketPending ?? '').trim(),
  };

  // Strip bulky `noFakturList` arrays from distributed real member rows so 31/73/11-invoice Rekaps
  // never duplicate thousands of strings and trigger localStorage QuotaExceededError.
  if (!isSynthetic && Array.isArray(base.noFakturList)) {
    delete base.noFakturList;
  }

  return sanitizeForFirestore(base) as SetoranPengantaranItem;
}

export function sanitizeSetoranRekapRecord(rec: SetoranRekapRecord): SetoranRekapRecord {
  const normalizedTglMuat = normalizeDateISO(rec.tglMuat);
  const normalizedTglSetor = normalizeDateISO(rec.tglSetor);
  const cleanNoTT = String(rec.noTandaTerima ?? '').trim();
  const cleanNoRekap = String(rec.noRekap ?? '').trim() || '-';
  const rekapId =
    String(rec.rekapId ?? '').trim() || makeRekapRecordId(cleanNoRekap, cleanNoTT);
  const entryKey = makeRekapMapEntryKey(rekapId, {
    tglMuat: normalizedTglMuat,
    pic: rec.pic,
    dTeam: rec.dTeam,
    rit: rec.rit,
  });

  const clean: Record<string, unknown> = {
    ...rec,
    rekapId,
    entryKey,
    noRekap: cleanNoRekap,
    noTandaTerima: cleanNoTT,
    ttId: String(rec.ttId ?? '').trim(),
    tglSetor: normalizedTglSetor,
    tglMuat: normalizedTglMuat,
    pic: String(rec.pic ?? '').trim(),
    dTeam: String(rec.dTeam ?? '').trim(),
    rit: String(rec.rit ?? '').trim(),
    divisi: String(rec.divisi ?? '').trim() || '-',
    namaToko: String(rec.namaToko ?? '').trim() || '-',
    jumlah: safeNonNegativeInt(rec.jumlah),
    fakturCount: Math.max(1, safeNonNegativeInt(rec.fakturCount)),
    pending: safeNonNegativeInt(rec.pending),
    retur: safeNonNegativeInt(rec.retur),
    kredit: safeNonNegativeInt(rec.kredit),
    tunai: safeNonNegativeInt(rec.tunai),
    transfer: safeNonNegativeInt(rec.transfer),
    cek: safeNonNegativeInt(rec.cek),
    aje: safeSignedInt(rec.aje),
    kas: String(rec.kas ?? '').trim(),
    ketPending: String(rec.ketPending ?? '').trim(),
    updatedAt: rec.updatedAt || new Date().toISOString(),
  };

  return sanitizeForFirestore(clean) as SetoranRekapRecord;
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
    normalizeDateISO(muatan.tglMuat),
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

export interface StoragePersistResult<T> {
  ok: boolean;
  data: T;
  persistedToLocalStorage: boolean;
  mirroredToIdb: boolean;
  errorMessage?: string;
}

export function loadSetoranPengantaranFromStorage(): SetoranPengantaranItem[] {
  const cached = getAuthoritativeLocalValue<SetoranPengantaranItem[]>(
    SETORAN_PENGANTARAN_STORAGE_KEY
  );
  if (Array.isArray(cached)) {
    return cached;
  }

  try {
    const raw = localStorage.getItem(SETORAN_PENGANTARAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SetoranPengantaranItem[]) : [];
  } catch {
    return [];
  }
}

export function saveSetoranPengantaranToStorageVerified(
  items: SetoranPengantaranItem[]
): StoragePersistResult<SetoranPengantaranItem[]> {
  let cleanItems: SetoranPengantaranItem[];
  try {
    cleanItems = items.map((item) => sanitizeSetoranPengantaranItem(item));
  } catch (err) {
    return {
      ok: false,
      data: items,
      persistedToLocalStorage: false,
      mirroredToIdb: false,
      errorMessage:
        err instanceof Error
          ? `Gagal membersihkan data Setoran sebelum disimpan: ${err.message}`
          : 'Gagal membersihkan data Setoran sebelum disimpan.',
    };
  }

  // Always update authoritative memory cache BEFORE notifying Firestore so cloud push NEVER reads stale data
  setAuthoritativeLocalValue(SETORAN_PENGANTARAN_STORAGE_KEY, cleanItems);

  let serialized: string;
  try {
    serialized = JSON.stringify(cleanItems);
  } catch (err) {
    return {
      ok: false,
      data: cleanItems,
      persistedToLocalStorage: false,
      mirroredToIdb: false,
      errorMessage:
        err instanceof Error
          ? `Data Setoran gagal diserialisasi: ${err.message}`
          : 'Data Setoran gagal diserialisasi.',
    };
  }

  let persistedToLocalStorage = false;
  try {
    localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, serialized);
    persistedToLocalStorage = true;
  } catch {
    // Attempt 1: Reclaim space from rolled-back / old import history snapshots
    reclaimLocalStorageQuota();
    try {
      localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, serialized);
      persistedToLocalStorage = true;
    } catch {
      // Attempt 2: Strip any remaining optional noFakturList arrays and retry
      try {
        const ultraLean = cleanItems.map(({ noFakturList: _drop, ...rest }) => rest);
        localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, JSON.stringify(ultraLean));
        setAuthoritativeLocalValue(SETORAN_PENGANTARAN_STORAGE_KEY, ultraLean);
        cleanItems = ultraLean;
        persistedToLocalStorage = true;
      } catch {
        persistedToLocalStorage = false;
      }
    }
  }

  // Mirror durably to IndexedDB so browser reloads keep the full dataset even under localStorage quota pressure
  const hasIdb = typeof indexedDB !== 'undefined';
  if (hasIdb) {
    void idbSetValue(SETORAN_PENGANTARAN_STORAGE_KEY, cleanItems);
  }

  // Queue Firestore sync (reads directly from authoritativeLocalValues)
  notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);

  const ok = persistedToLocalStorage || hasIdb;
  return {
    ok,
    data: cleanItems,
    persistedToLocalStorage,
    mirroredToIdb: hasIdb,
    ...(!persistedToLocalStorage
      ? {
          errorMessage: hasIdb
            ? undefined
            : 'Penyimpanan lokal browser penuh (QuotaExceeded) dan IndexedDB tidak tersedia. Hapus riwayat import lama terlebih dahulu.',
        }
      : {}),
  };
}

export function saveSetoranPengantaranToStorage(items: SetoranPengantaranItem[]): boolean {
  return saveSetoranPengantaranToStorageVerified(items).ok;
}

export function loadSetoranRekapMapFromStorage(): SetoranRekapMap {
  const cached = getAuthoritativeLocalValue<SetoranRekapMap>(SETORAN_REKAP_MAP_STORAGE_KEY);
  if (cached && typeof cached === 'object' && !Array.isArray(cached)) {
    return cached;
  }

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

export function saveSetoranRekapMapToStorageVerified(
  map: SetoranRekapMap
): StoragePersistResult<SetoranRekapMap> {
  const cleanMap: SetoranRekapMap = {};
  try {
    for (const [k, rec] of Object.entries(map)) {
      if (!rec) continue;
      const cleanRec = sanitizeSetoranRekapRecord(rec);
      cleanMap[cleanRec.entryKey || k] = cleanRec;
    }
  } catch (err) {
    return {
      ok: false,
      data: map,
      persistedToLocalStorage: false,
      mirroredToIdb: false,
      errorMessage:
        err instanceof Error
          ? `Gagal membersihkan data Rekap Setoran: ${err.message}`
          : 'Gagal membersihkan data Rekap Setoran.',
    };
  }

  setAuthoritativeLocalValue(SETORAN_REKAP_MAP_STORAGE_KEY, cleanMap);

  let persistedToLocalStorage = false;
  try {
    localStorage.setItem(SETORAN_REKAP_MAP_STORAGE_KEY, JSON.stringify(cleanMap));
    persistedToLocalStorage = true;
  } catch {
    reclaimLocalStorageQuota();
    try {
      localStorage.setItem(SETORAN_REKAP_MAP_STORAGE_KEY, JSON.stringify(cleanMap));
      persistedToLocalStorage = true;
    } catch {
      persistedToLocalStorage = false;
    }
  }

  const hasIdb = typeof indexedDB !== 'undefined';
  if (hasIdb) {
    void idbSetValue(SETORAN_REKAP_MAP_STORAGE_KEY, cleanMap);
  }

  notifySkppfStorageChange(SETORAN_REKAP_MAP_STORAGE_KEY);

  return {
    ok: persistedToLocalStorage || hasIdb,
    data: cleanMap,
    persistedToLocalStorage,
    mirroredToIdb: hasIdb,
    ...(!persistedToLocalStorage && !hasIdb
      ? {
          errorMessage:
            'Penyimpanan lokal browser penuh (QuotaExceeded) saat menyimpan Rekap Setoran.',
        }
      : {}),
  };
}

export function saveSetoranRekapMapToStorage(map: SetoranRekapMap): boolean {
  return saveSetoranRekapMapToStorageVerified(map).ok;
}

/**
 * Persist one or more canonical Rekap settlement records keyed by `rekap_${noRekap}::muatan`.
 */
export function upsertSetoranRekapRecordsVerified(
  records: SetoranRekapRecord[]
): StoragePersistResult<SetoranRekapMap> {
  const existing = loadSetoranRekapMapFromStorage();
  if (records.length === 0) {
    return {
      ok: true,
      data: existing,
      persistedToLocalStorage: true,
      mirroredToIdb: typeof indexedDB !== 'undefined',
    };
  }

  const next: SetoranRekapMap = { ...existing };
  for (const rec of records) {
    const cleanRec = sanitizeSetoranRekapRecord(rec);
    if (!cleanRec.rekapId) continue;
    // Remove any legacy entry key for the same rekapId + normalized muatan (e.g. unnormalized DD/MM/YYYY key)
    const targetMuatan = makeRekapMuatanPart(cleanRec);
    for (const [oldKey, oldRec] of Object.entries(next)) {
      if (
        oldKey !== cleanRec.entryKey &&
        oldRec.rekapId.toLowerCase() === cleanRec.rekapId.toLowerCase() &&
        makeRekapMuatanPart(oldRec) === targetMuatan
      ) {
        delete next[oldKey];
      }
    }
    next[cleanRec.entryKey] = cleanRec;
  }

  return saveSetoranRekapMapToStorageVerified(next);
}

export function upsertSetoranRekapRecords(records: SetoranRekapRecord[]): SetoranRekapMap {
  return upsertSetoranRekapRecordsVerified(records).data;
}

/**
 * Look up a saved canonical Rekap settlement record deterministically by `rekap_${noRekap}`:
 * 1. Exact `(rekap_${noRekap} + normalized tglMuat + pic + dTeam + rit)` match
 * 2. Exact `(rekap_${noRekap} + normalized tglMuat)` match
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
  const targetTglMuat = normalizeDateISO(params.tglMuat);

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

  // 2. Exact normalized muatan part match
  const exactMuatan = identityMatches.find(
    (rec) => makeRekapMuatanPart(rec) === targetMuatanPart
  );
  if (exactMuatan) return exactMuatan;

  // 3. Same normalized tglMuat match
  if (targetTglMuat) {
    const sameDate = identityMatches.find(
      (rec) => normalizeDateISO(rec.tglMuat) === targetTglMuat
    );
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
export function flushSetoranPengantaranToCloud(): Promise<{
  ok: boolean;
  writesPerformed: number;
  errorMessage?: string;
}> {
  return flushMultipleSkppfStorageKeys([
    SETORAN_PENGANTARAN_STORAGE_KEY,
    SETORAN_REKAP_MAP_STORAGE_KEY,
  ]);
}

/**
 * Upsert edited setoran rows into skppf_setoran_pengantaran by deliveryId
 * without overwriting saved records from other dates/PICs/divisions.
 * Returns verified persistence result so UI can detect & surface any real storage failure.
 */
export function upsertSetoranPengantaranRowsVerified(
  rowsToSave: SetoranPengantaranItem[]
): StoragePersistResult<SetoranPengantaranItem[]> {
  const existing = loadSetoranPengantaranFromStorage();
  const byDeliveryId = new Map<string, SetoranPengantaranItem>();

  existing.forEach((item) => {
    if (item.deliveryId) {
      byDeliveryId.set(item.deliveryId, item);
    }
  });

  // Collect rekapIds and (noRekap + muatan) whose distributed member rows are being persisted
  const persistedMemberRekapIds = new Set<string>();
  const persistedMemberNoRekapMuatan = new Set<string>();
  const cleanIncoming = rowsToSave.map((row) => sanitizeSetoranPengantaranItem(row));

  cleanIncoming.forEach((row) => {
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

  cleanIncoming.forEach((row) => {
    if (row.deliveryId) {
      byDeliveryId.set(row.deliveryId, row);
    }
  });

  const merged = Array.from(byDeliveryId.values());
  return saveSetoranPengantaranToStorageVerified(merged);
}

export function upsertSetoranPengantaranRows(
  rowsToSave: SetoranPengantaranItem[]
): SetoranPengantaranItem[] {
  return upsertSetoranPengantaranRowsVerified(rowsToSave).data;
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
    normalizeDateISO(row.tglMuat),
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
  const targetTgl = normalizeDateISO(group.tglMuat);
  const targetPic = normKeyPart(group.pic);
  const targetDTeam = normKeyPart(group.dTeam);
  const targetRit = normKeyPart(group.rit);
  const targetDivisi = normKeyPart(group.divisi);

  const existing = loadSetoranPengantaranFromStorage();
  const remaining = existing.filter((item) => {
    if (idSet.has(item.deliveryId)) return false;

    const sameTuple =
      normalizeDateISO(item.tglMuat) === targetTgl &&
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
  void flushSetoranPengantaranToCloud();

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
