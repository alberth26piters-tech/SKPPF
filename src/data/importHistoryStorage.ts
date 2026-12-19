import { DeliveryItem } from '../types/delivery';
import {
  IMPORT_HISTORY_STORAGE_KEY,
  IMPORT_MODULE_STORAGE_KEYS,
  ImportHistoryRecord,
  ImportMode,
  ImportModuleName,
} from '../types/importHistory';
import { PENJUALAN_STORAGE_KEY, PenjualanItem } from '../types/penjualan';
import { SETORAN_PENGANTARAN_STORAGE_KEY } from '../types/setoranPengantaran';
import { loadPenjualanFromStorage, savePenjualanToStorage } from './penjualanStorage';
import {
  deleteSetoranPengantaranForDeliveries,
  loadSetoranPengantaranFromStorage,
  saveSetoranPengantaranToStorage,
} from './setoranPengantaranStorage';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import {
  commitVerifiedImportToFirestore,
  notifySkppfStorageChange,
} from '../services/firestoreSync';
import { recalculatePenjualanForTandaTerimaChanges } from '../services/konfirmasiSelesaiService';
import { normalizeImportedRecordFields } from '../utils/excelNormalize';

function normalizeModuleName(raw: unknown): ImportModuleName {
  const val = String(raw ?? '').trim();
  const valid: ImportModuleName[] = [
    'Penjualan',
    'Retur Full',
    'Tanda Terima',
    'Delivery',
    'Faktur Pending',
    'List Kredit',
    'Kanvas',
  ];
  const matched = valid.find((m) => m.toLowerCase() === val.toLowerCase());
  return matched ?? 'Penjualan';
}

function normalizeImportHistoryRecord(raw: unknown): ImportHistoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const batchId = String(r.batch_id ?? r.id ?? '').trim();
  if (!batchId) return null;

  const modul = normalizeModuleName(r.modul ?? r.module);
  const storageKey =
    String(r.storage_key ?? '').trim() || IMPORT_MODULE_STORAGE_KEYS[modul];
  const namaFile = String(r.nama_file ?? r.fileName ?? 'File Import').trim() || 'File Import';
  const waktuImport =
    String(r.waktu_import ?? r.timestamp ?? '').trim() || new Date().toISOString();
  const importedItems = Array.isArray(r.importedItems)
    ? (r.importedItems as Array<Record<string, unknown>>)
    : [];
  const jumlahBaris = Number(r.jumlah_baris ?? r.importedCount ?? importedItems.length) || 0;
  const importedIds = Array.isArray(r.importedIds)
    ? r.importedIds.map((x) => String(x))
    : importedItems.map((item) => String(item.id ?? '')).filter(Boolean);
  const rawFakturIds = Array.isArray(r.fakturIds)
    ? r.fakturIds
        .map((x) => String(x ?? '').trim())
        .filter((x) => Boolean(x) && x !== '-')
    : [];
  const previousSnapshot = Array.isArray(r.previousSnapshot)
    ? (r.previousSnapshot as Array<Record<string, unknown>>)
    : [];

  return {
    id: batchId,
    batch_id: batchId,
    modul,
    module: modul,
    storage_key: storageKey,
    secondary_storage_key: r.secondary_storage_key
      ? String(r.secondary_storage_key)
      : modul === 'Kanvas'
        ? PENJUALAN_STORAGE_KEY
        : undefined,
    nama_file: namaFile,
    fileName: namaFile,
    waktu_import: waktuImport,
    timestamp: waktuImport,
    jumlah_baris: jumlahBaris,
    importedCount: jumlahBaris,
    mode: r.mode === 'replace' ? 'replace' : 'append',
    totalNominal: Number(r.totalNominal) || 0,
    importedIds,
    fakturIds: rawFakturIds.length > 0 ? rawFakturIds : undefined,
    previousSnapshot,
    importedItems,
    status: r.status === 'rolled_back' ? 'rolled_back' : 'active',
    rolledBackAt: r.rolledBackAt ? String(r.rolledBackAt) : undefined,
    rollbackSummary: r.rollbackSummary ? String(r.rollbackSummary) : undefined,
    metaInfo: r.metaInfo ? String(r.metaInfo) : undefined,
  };
}

export function loadImportHistory(): ImportHistoryRecord[] {
  try {
    const raw = appStorageGetRaw(IMPORT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized = parsed
      .map((entry) => normalizeImportHistoryRecord(entry))
      .filter((entry): entry is ImportHistoryRecord => entry !== null);

    // Selalu urutkan dari waktu import terbaru
    return normalized.sort((a, b) => b.waktu_import.localeCompare(a.waktu_import));
  } catch {
    return [];
  }
}

export function saveImportHistory(records: ImportHistoryRecord[]): void {
  try {
    appStorageSetRaw(IMPORT_HISTORY_STORAGE_KEY, JSON.stringify(records));
    notifySkppfStorageChange(IMPORT_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

/**
 * Generate unique batch ID in standardized format IMP-YYYYMMDD-HHmmss
 * (appends numeric suffix if multiple imports happen within the same second).
 */
export function generateImportBatchId(existingRecords: ImportHistoryRecord[]): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const baseId = `IMP-${y}${m}${d}-${hh}${mm}${ss}`;

  const existingIds = new Set(existingRecords.map((r) => r.batch_id || r.id));
  if (!existingIds.has(baseId)) {
    return baseId;
  }

  let suffix = 2;
  while (existingIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

function computeItemsNominal(items: Array<Record<string, unknown>>): number {
  return items.reduce((sum, item) => {
    const val = Number(item.jumlah ?? item.jumlahFaktur ?? item.jumlahManual ?? 0) || 0;
    return sum + val;
  }, 0);
}

function cleanKeyToken(val: unknown): string {
  return String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function resolvePhysicalStorageKey(record: Pick<ImportHistoryRecord, 'modul' | 'storage_key' | 'secondary_storage_key'>): string {
  if (record.modul === 'Kanvas') {
    return record.secondary_storage_key || PENJUALAN_STORAGE_KEY;
  }
  return record.storage_key || IMPORT_MODULE_STORAGE_KEYS[record.modul];
}

export function buildModuleRowDedupeKey(
  modul: ImportModuleName,
  row: Record<string, unknown>
): string | null {
  const noFaktur = cleanKeyToken(row.noFaktur);
  if (modul === 'Delivery') {
    const tglMuat = cleanKeyToken(row.tglMuat);
    const pic = cleanKeyToken(row.pic);
    const rit = cleanKeyToken(row.rit);
    if (!noFaktur || noFaktur === '-') return null;
    return `${tglMuat}|${pic}|${rit}|${noFaktur}`;
  }
  if (modul === 'Tanda Terima') {
    const noTT = cleanKeyToken(row.noTandaTerima);
    if (!noTT && (!noFaktur || noFaktur === '-')) return null;
    return `${noTT}|${noFaktur}`;
  }
  if (modul === 'Kanvas') {
    const noRekap = cleanKeyToken(row.noRekap);
    if (!noFaktur || noFaktur === '-') return null;
    return noRekap && noRekap !== '-' ? `${noRekap}||${noFaktur}` : noFaktur;
  }
  // Penjualan, Retur Full, Faktur Pending, List Kredit
  if (!noFaktur || noFaktur === '-') return null;
  return noFaktur;
}

function extractRowInvoiceToken(
  modul: ImportModuleName,
  row: Record<string, unknown>
): string | null {
  const noFaktur = cleanKeyToken(row.noFaktur);
  if (noFaktur && noFaktur !== '-') return noFaktur;
  if (modul === 'Tanda Terima') {
    const noTT = cleanKeyToken(row.noTandaTerima);
    if (noTT && noTT !== '-') return noTT;
  }
  return null;
}

function extractBatchFakturIds(
  modul: ImportModuleName,
  items: Array<Record<string, unknown>>
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  items.forEach((item) => {
    const rawNoFaktur = String(item.noFaktur ?? '').trim();
    const rawCandidate =
      rawNoFaktur && rawNoFaktur !== '-'
        ? rawNoFaktur
        : modul === 'Tanda Terima'
          ? String(item.noTandaTerima ?? '').trim()
          : '';
    if (!rawCandidate || rawCandidate === '-') return;
    const norm = cleanKeyToken(rawCandidate);
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(rawCandidate);
    }
  });
  return result;
}

export interface RecordBatchParams<T> {
  modul: ImportModuleName;
  fileName: string;
  importedItems: T[];
  mode: ImportMode;
  previousSnapshot?: unknown[];
  storageKey?: string;
  secondaryStorageKey?: string;
  totalNominal?: number;
  metaInfo?: string;
}

export interface RecordBatchResult<T> {
  batchId: string;
  taggedItems: T[];
  record: ImportHistoryRecord;
  history: ImportHistoryRecord[];
}

/**
 * Standardized helper for ALL modules: generates IMP-YYYYMMDD-HHmmss batch_id,
 * attaches `import_batch_id` onto every imported row, and logs summary to `skppf_import_history`.
 */
export function recordModuleImportBatch<
  T extends { id: string; import_batch_id?: string },
>(params: RecordBatchParams<T>): RecordBatchResult<T> {
  const {
    modul,
    fileName,
    importedItems,
    mode,
    previousSnapshot = [],
    storageKey,
    secondaryStorageKey,
    totalNominal,
    metaInfo,
  } = params;

  const currentHistory = loadImportHistory();
  const batchId = generateImportBatchId(currentHistory);
  const nowIso = new Date().toISOString();
  const cleanFileName = fileName?.trim() || 'File Import';
  const resolvedStorageKey = storageKey || IMPORT_MODULE_STORAGE_KEYS[modul];
  const resolvedSecondaryKey =
    secondaryStorageKey ?? (modul === 'Kanvas' ? PENJUALAN_STORAGE_KEY : undefined);

  const taggedItems = importedItems.map((item) => ({
    ...item,
    import_batch_id: batchId,
  }));

  const serializedItems = taggedItems.map(
    (item) => ({ ...(item as unknown as Record<string, unknown>) })
  );
  const resolvedNominal =
    typeof totalNominal === 'number' ? totalNominal : computeItemsNominal(serializedItems);

  const record: ImportHistoryRecord = {
    id: batchId,
    batch_id: batchId,
    modul,
    module: modul,
    storage_key: resolvedStorageKey,
    secondary_storage_key: resolvedSecondaryKey,
    nama_file: cleanFileName,
    fileName: cleanFileName,
    waktu_import: nowIso,
    timestamp: nowIso,
    jumlah_baris: taggedItems.length,
    importedCount: taggedItems.length,
    mode,
    totalNominal: resolvedNominal,
    importedIds: taggedItems.map((item) => item.id),
    fakturIds: extractBatchFakturIds(modul, serializedItems),
    previousSnapshot:
      mode === 'replace'
        ? previousSnapshot.map((row) => ({ ...(row as Record<string, unknown>) }))
        : [],
    importedItems: serializedItems,
    status: 'active',
    metaInfo,
  };

  const nextHistory = [record, ...currentHistory];
  saveImportHistory(nextHistory);

  return {
    batchId,
    taggedItems,
    record,
    history: nextHistory,
  };
}

export interface VerifiedModuleImportParams<T extends { id: string; import_batch_id?: string }> {
  modul: ImportModuleName;
  fileName: string;
  importedItems: T[];
  mode: ImportMode;
  currentTargetItems?: T[];
  storageKey?: string;
  targetStorageKey?: string;
  secondaryStorageKey?: string;
  totalNominal?: number;
  metaInfo?: string;
  prepend?: boolean;
  allowDuplicateDedupeKey?: boolean;
  getDedupeKey?: (item: T) => string | null;
  extraUpdates?: Record<string, unknown>;
  onProgress?: (message: string) => void;
}

export interface VerifiedModuleImportResult<T> {
  ok: boolean;
  batchId: string;
  taggedItems: T[];
  updatedTargetItems: T[];
  skippedDuplicatesInCommit: number;
  record?: ImportHistoryRecord;
  history: ImportHistoryRecord[];
  verifiedCount: number;
  expectedCount: number;
  verifiedFromServer: boolean;
  errorMessage?: string;
}

/**
 * Anti-loss verified import commit pipeline for ALL modules:
 * 1. Normalizes & tags imported rows with `import_batch_id`.
 * 2. Deduplicates safely in `append` mode so existing rows are never duplicated.
 * 3. Sequentially commits target collection via Firestore `writeBatch` (max 300 ops/batch)
 *    with `await batch.commit()` BEFORE recording `skppf_import_history`.
 * 4. Verifies persisted row count against Firestore server; if verification or commit fails,
 *    returns `{ ok: false, errorMessage }` and does NOT log the batch as active!
 */
export async function executeVerifiedModuleImport<
  T extends { id: string; import_batch_id?: string },
>(params: VerifiedModuleImportParams<T>): Promise<VerifiedModuleImportResult<T>> {
  const {
    modul,
    fileName,
    importedItems,
    mode,
    currentTargetItems,
    storageKey,
    targetStorageKey,
    secondaryStorageKey,
    totalNominal,
    metaInfo,
    prepend = true,
    allowDuplicateDedupeKey = false,
    getDedupeKey,
    extraUpdates,
    onProgress,
  } = params;

  const resolvedStorageKey = storageKey || IMPORT_MODULE_STORAGE_KEYS[modul];
  const resolvedSecondaryKey =
    secondaryStorageKey ?? (modul === 'Kanvas' ? PENJUALAN_STORAGE_KEY : undefined);
  const physicalTargetKey =
    targetStorageKey ||
    (modul === 'Kanvas' ? resolvedSecondaryKey || PENJUALAN_STORAGE_KEY : resolvedStorageKey);

  const existingItems = (
    currentTargetItems ?? (readStorageArray(physicalTargetKey) as unknown as T[])
  );
  const currentHistory = loadImportHistory();
  const batchId = generateImportBatchId(currentHistory);
  const nowIso = new Date().toISOString();
  const cleanFileName = fileName?.trim() || 'File Import';

  // Deduplicate incoming rows cleanly in append mode
  let rowsToCommit: T[] = importedItems;
  let skippedDuplicatesInCommit = 0;

  if (mode === 'append') {
    const existingIds = new Set(existingItems.map((r) => String(r.id ?? '').trim()).filter(Boolean));
    const existingKeys = new Set<string>();
    if (!allowDuplicateDedupeKey) {
      existingItems.forEach((r) => {
        const k = getDedupeKey
          ? getDedupeKey(r)
          : buildModuleRowDedupeKey(modul, r as unknown as Record<string, unknown>);
        if (k) existingKeys.add(k);
      });
    }

    const deduped: T[] = [];
    importedItems.forEach((item) => {
      const rid = String(item.id ?? '').trim();
      if (rid && existingIds.has(rid)) {
        skippedDuplicatesInCommit += 1;
        return;
      }
      if (!allowDuplicateDedupeKey) {
        const k = getDedupeKey
          ? getDedupeKey(item)
          : buildModuleRowDedupeKey(modul, item as unknown as Record<string, unknown>);
        if (k && existingKeys.has(k)) {
          skippedDuplicatesInCommit += 1;
          return;
        }
        if (k) existingKeys.add(k);
      }
      if (rid) existingIds.add(rid);
      deduped.push(item);
    });
    rowsToCommit = deduped;
  }

  if (rowsToCommit.length === 0 && mode !== 'replace') {
    return {
      ok: true,
      batchId,
      taggedItems: [],
      updatedTargetItems: existingItems,
      skippedDuplicatesInCommit,
      history: currentHistory,
      verifiedCount: 0,
      expectedCount: 0,
      verifiedFromServer: false,
    };
  }

  const taggedItems = rowsToCommit.map((item) => ({
    ...item,
    import_batch_id: batchId,
  }));

  const serializedItems = taggedItems.map(
    (item) => ({ ...(item as unknown as Record<string, unknown>) })
  );
  const resolvedNominal =
    typeof totalNominal === 'number' ? totalNominal : computeItemsNominal(serializedItems);

  const record: ImportHistoryRecord = {
    id: batchId,
    batch_id: batchId,
    modul,
    module: modul,
    storage_key: resolvedStorageKey,
    secondary_storage_key: resolvedSecondaryKey,
    nama_file: cleanFileName,
    fileName: cleanFileName,
    waktu_import: nowIso,
    timestamp: nowIso,
    jumlah_baris: taggedItems.length,
    importedCount: taggedItems.length,
    mode,
    totalNominal: resolvedNominal,
    importedIds: taggedItems.map((item) => item.id),
    fakturIds: extractBatchFakturIds(modul, serializedItems),
    previousSnapshot:
      mode === 'replace'
        ? existingItems.map((row) => ({ ...(row as unknown as Record<string, unknown>) }))
        : [],
    importedItems: serializedItems,
    status: 'active',
    metaInfo,
  };

  const nextTargetItems: T[] =
    mode === 'replace'
      ? [...taggedItems]
      : prepend
        ? [...taggedItems, ...existingItems]
        : [...existingItems, ...taggedItems];

  const nextHistory = [record, ...currentHistory];

  const commitRes = await commitVerifiedImportToFirestore({
    targetStorageKey: physicalTargetKey,
    nextTargetItems,
    expectedBatchId: batchId,
    expectedImportedIds: taggedItems.map((item) => item.id),
    expectedImportedCount: taggedItems.length,
    nextImportHistory: nextHistory,
    extraUpdates,
    onProgress,
  });

  if (!commitRes.ok) {
    return {
      ok: false,
      batchId,
      taggedItems: [],
      updatedTargetItems: existingItems,
      skippedDuplicatesInCommit,
      history: currentHistory,
      verifiedCount: commitRes.verifiedBatchRows,
      expectedCount: commitRes.expectedBatchRows,
      verifiedFromServer: commitRes.verifiedFromServer,
      errorMessage:
        commitRes.errorMessage ||
        'Gagal menyimpan & memverifikasi data import ke Firebase. Riwayat import tidak dicatat.',
    };
  }

  return {
    ok: true,
    batchId,
    taggedItems,
    updatedTargetItems: nextTargetItems,
    skippedDuplicatesInCommit,
    record,
    history: nextHistory,
    verifiedCount: commitRes.verifiedBatchRows,
    expectedCount: commitRes.expectedBatchRows,
    verifiedFromServer: commitRes.verifiedFromServer,
  };
}

export interface ExecuteImportResult {
  updatedPenjualan: PenjualanItem[];
  record: ImportHistoryRecord;
  history: ImportHistoryRecord[];
}

export interface ExecuteVerifiedPenjualanImportResult {
  ok: boolean;
  updatedPenjualan: PenjualanItem[];
  taggedItems: PenjualanItem[];
  record?: ImportHistoryRecord;
  history: ImportHistoryRecord[];
  verifiedCount: number;
  expectedCount: number;
  verifiedFromServer: boolean;
  errorMessage?: string;
}

/**
 * Verified async Penjualan import commit: awaits all Firestore batches & server verification
 * before updating local cache, screen state, and `skppf_import_history`.
 */
export async function executeVerifiedPenjualanImport(params: {
  fileName: string;
  importedItems: PenjualanItem[];
  mode: ImportMode;
  allowDuplicateFaktur?: boolean;
  extraUpdates?: Record<string, unknown>;
  onProgress?: (message: string) => void;
}): Promise<ExecuteVerifiedPenjualanImportResult> {
  const {
    fileName,
    importedItems,
    mode,
    allowDuplicateFaktur = false,
    extraUpdates,
    onProgress,
  } = params;
  const currentPenjualan = loadPenjualanFromStorage();

  const res = await executeVerifiedModuleImport<PenjualanItem>({
    modul: 'Penjualan',
    fileName,
    importedItems,
    mode,
    currentTargetItems: currentPenjualan,
    storageKey: PENJUALAN_STORAGE_KEY,
    targetStorageKey: PENJUALAN_STORAGE_KEY,
    prepend: true,
    allowDuplicateDedupeKey: allowDuplicateFaktur,
    extraUpdates,
    onProgress,
  });

  return {
    ok: res.ok,
    updatedPenjualan: res.updatedTargetItems,
    taggedItems: res.taggedItems,
    record: res.record,
    history: res.history,
    verifiedCount: res.verifiedCount,
    expectedCount: res.expectedCount,
    verifiedFromServer: res.verifiedFromServer,
    errorMessage: res.errorMessage,
  };
}

/**
 * Legacy synchronous wrapper kept for compatibility.
 */
export function executePenjualanImport(params: {
  fileName: string;
  importedItems: PenjualanItem[];
  mode: ImportMode;
}): ExecuteImportResult {
  const { fileName, importedItems, mode } = params;
  const currentPenjualan = loadPenjualanFromStorage();

  const { taggedItems, record, history } = recordModuleImportBatch<PenjualanItem>({
    modul: 'Penjualan',
    fileName,
    importedItems,
    mode,
    previousSnapshot: currentPenjualan,
    storageKey: PENJUALAN_STORAGE_KEY,
  });

  const updatedPenjualan =
    mode === 'replace' ? [...taggedItems] : [...taggedItems, ...currentPenjualan];

  savePenjualanToStorage(updatedPenjualan);

  return {
    updatedPenjualan,
    record,
    history,
  };
}

export type ImportBatchIntegrityStatus =
  | 'ok'
  | 'partial'
  | 'missing'
  | 'rolled_back'
  | 'superseded'
  | 'legacy_untracked'
  | 'pending_sync';

export interface ImportBatchIntegrity {
  expectedCount: number;
  foundCount: number;
  missingCount: number;
  status: ImportBatchIntegrityStatus;
  canRestoreDirectly: boolean;
  physicalStorageKey: string;
  supersededByBatchId?: string;
  supersededAt?: string;
}

export interface CheckImportIntegrityOptions {
  /** Full import history list used to detect newer active `Ganti Semua` (replace) batches */
  allHistory?: ImportHistoryRecord[];
  /** Must be true (Firebase sync finished) before flagging any batch as missing/partial */
  isSyncReady?: boolean;
}

function parseImportTimestampMs(rec: Pick<ImportHistoryRecord, 'waktu_import' | 'timestamp'>): number {
  const raw = String(rec.waktu_import || rec.timestamp || '').trim();
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isBatchStrictlyNewer(
  candidate: ImportHistoryRecord,
  target: ImportHistoryRecord
): boolean {
  const candMs = parseImportTimestampMs(candidate);
  const targetMs = parseImportTimestampMs(target);
  if (candMs > 0 && targetMs > 0 && candMs !== targetMs) {
    return candMs > targetMs;
  }
  const candIso = String(candidate.waktu_import || candidate.timestamp || '');
  const targetIso = String(target.waktu_import || target.timestamp || '');
  if (candIso && targetIso && candIso !== targetIso) {
    return candIso > targetIso;
  }
  return (candidate.batch_id || candidate.id) > (target.batch_id || target.id);
}

/**
 * Cross-checks an import history entry against the actual physical target collection
 * (e.g. `skppf_penjualan`, `skppf_delivery`, `skppf_tanda_terima`, etc.) to detect
 * any batch whose data disappeared or was only partially persisted.
 *
 * Exclusions (never flagged as `Perlu Pulihkan`):
 * 1. Rolled-back batches.
 * 2. Before Firebase initial sync completes (`isSyncReady === false`).
 * 3. Batches superseded by a newer active `Ganti Semua` (`mode === 'replace'`) import on the same module/collection.
 * 4. Legacy import logs that do not store an explicit `fakturIds` list or row details with invoice numbers.
 */
export function checkImportBatchIntegrity(
  record: ImportHistoryRecord,
  options?: CheckImportIntegrityOptions
): ImportBatchIntegrity {
  const physicalStorageKey = resolvePhysicalStorageKey(record);
  const fallbackExpectedCount =
    record.jumlah_baris || record.importedItems.length || record.fakturIds?.length || 0;

  if (record.status === 'rolled_back') {
    return {
      expectedCount: fallbackExpectedCount,
      foundCount: 0,
      missingCount: 0,
      status: 'rolled_back',
      canRestoreDirectly: false,
      physicalStorageKey,
    };
  }

  // Exclude sessions that have been intentionally replaced by a newer active "Ganti Semua" import
  const allHistory = options?.allHistory ?? [];
  if (allHistory.length > 0) {
    let latestReplacer: ImportHistoryRecord | null = null;
    for (const other of allHistory) {
      if (other.batch_id === record.batch_id) continue;
      if (other.status !== 'active') continue;
      if (other.mode !== 'replace') continue;
      const sameTarget =
        other.modul === record.modul ||
        resolvePhysicalStorageKey(other) === physicalStorageKey;
      if (!sameTarget) continue;
      if (!isBatchStrictlyNewer(other, record)) continue;
      if (!latestReplacer || isBatchStrictlyNewer(other, latestReplacer)) {
        latestReplacer = other;
      }
    }

    if (latestReplacer) {
      return {
        expectedCount: fallbackExpectedCount,
        foundCount: 0,
        missingCount: 0,
        status: 'superseded',
        canRestoreDirectly: false,
        physicalStorageKey,
        supersededByBatchId: latestReplacer.batch_id,
        supersededAt: latestReplacer.waktu_import,
      };
    }
  }

  // Extract explicit invoice numbers from either `fakturIds` or `importedItems`
  const explicitFakturTokens = (record.fakturIds ?? [])
    .map((f) => cleanKeyToken(f))
    .filter((f) => Boolean(f) && f !== '-');
  const itemsWithInvoice = record.importedItems.filter((item) =>
    Boolean(extractRowInvoiceToken(record.modul, item))
  );

  // Exclude legacy log documents that do not store `fakturIds` or detailed invoice rows
  if (explicitFakturTokens.length === 0 && itemsWithInvoice.length === 0) {
    return {
      expectedCount: fallbackExpectedCount,
      foundCount: fallbackExpectedCount,
      missingCount: 0,
      status: 'legacy_untracked',
      canRestoreDirectly: false,
      physicalStorageKey,
    };
  }

  // Wait until Firebase sync has finished before evaluating missing rows
  if (options?.isSyncReady === false) {
    return {
      expectedCount: itemsWithInvoice.length || explicitFakturTokens.length,
      foundCount: 0,
      missingCount: 0,
      status: 'pending_sync',
      canRestoreDirectly: false,
      physicalStorageKey,
    };
  }

  const physicalRows = readStorageArray(physicalStorageKey);
  const batchId = record.batch_id || record.id;

  const physicalIdSet = new Set<string>();
  const physicalKeySet = new Set<string>();
  const physicalInvoiceSet = new Set<string>();
  let rowsWithMatchingBatchId = 0;

  physicalRows.forEach((row) => {
    const rid = String(row.id ?? '').trim();
    if (rid) physicalIdSet.add(rid);
    if (String(row.import_batch_id ?? '').trim() === batchId) {
      rowsWithMatchingBatchId += 1;
    }
    const dedupeKey = buildModuleRowDedupeKey(record.modul, row);
    if (dedupeKey) physicalKeySet.add(dedupeKey);
    const invToken = extractRowInvoiceToken(record.modul, row);
    if (invToken) physicalInvoiceSet.add(invToken);
  });

  let expectedCount = 0;
  let matchedCount = 0;

  if (itemsWithInvoice.length > 0) {
    expectedCount = itemsWithInvoice.length;
    itemsWithInvoice.forEach((item) => {
      const rid = String(item.id ?? '').trim();
      if (rid && physicalIdSet.has(rid)) {
        matchedCount += 1;
        return;
      }
      const dedupeKey = buildModuleRowDedupeKey(record.modul, item);
      if (dedupeKey && physicalKeySet.has(dedupeKey)) {
        matchedCount += 1;
        return;
      }
      const invToken = extractRowInvoiceToken(record.modul, item);
      if (invToken && physicalInvoiceSet.has(invToken)) {
        matchedCount += 1;
      }
    });
    matchedCount = Math.max(matchedCount, rowsWithMatchingBatchId);
  } else {
    const uniqueFakturTokens = Array.from(new Set(explicitFakturTokens));
    expectedCount = uniqueFakturTokens.length;
    uniqueFakturTokens.forEach((token) => {
      if (physicalInvoiceSet.has(token) || physicalKeySet.has(token)) {
        matchedCount += 1;
      }
    });
    matchedCount = Math.max(matchedCount, rowsWithMatchingBatchId);
  }

  const foundCount = Math.min(expectedCount, matchedCount);
  const missingCount = Math.max(0, expectedCount - foundCount);
  const status: ImportBatchIntegrityStatus =
    missingCount === 0 ? 'ok' : foundCount === 0 ? 'missing' : 'partial';

  return {
    expectedCount,
    foundCount,
    missingCount,
    status,
    canRestoreDirectly: missingCount > 0 && record.importedItems.length > 0,
    physicalStorageKey,
  };
}

export interface RestoreBatchResult {
  ok: boolean;
  restoredCount: number;
  skippedExistingCount: number;
  verifiedCount: number;
  verifiedFromServer: boolean;
  history: ImportHistoryRecord[];
  errorMessage?: string;
}

/**
 * Restores missing rows of a broken/vanished import batch directly from its logged
 * `importedItems` snapshot, normalizing dates/numbers and skipping any existing invoice
 * so zero duplicates are ever introduced.
 */
export async function restoreImportBatchFromHistory(
  batchId: string,
  onProgress?: (message: string) => void
): Promise<RestoreBatchResult> {
  const history = loadImportHistory();
  const target = history.find((item) => item.batch_id === batchId || item.id === batchId);

  if (!target) {
    return {
      ok: false,
      restoredCount: 0,
      skippedExistingCount: 0,
      verifiedCount: 0,
      verifiedFromServer: false,
      history,
      errorMessage: 'Batch import tidak ditemukan di riwayat.',
    };
  }

  if (target.importedItems.length === 0) {
    return {
      ok: false,
      restoredCount: 0,
      skippedExistingCount: 0,
      verifiedCount: 0,
      verifiedFromServer: false,
      history,
      errorMessage:
        'Salinan rincian baris tidak tersedia di log batch ini. Silakan pilih file Excel untuk import ulang.',
    };
  }

  return reimportMissingRowsForBatch({
    batchId: target.batch_id,
    parsedItems: target.importedItems,
    onProgress,
  });
}

/**
 * Re-imports missing rows for an existing active import batch (from either stored log snapshot
 * or a re-uploaded Excel file), deduplicating against all existing physical rows and committing
 * sequentially via Firestore writeBatch + post-import server verification.
 */
export async function reimportMissingRowsForBatch(params: {
  batchId: string;
  parsedItems: Array<Record<string, unknown>>;
  fileName?: string;
  onProgress?: (message: string) => void;
}): Promise<RestoreBatchResult> {
  const { batchId, parsedItems, onProgress } = params;
  const history = loadImportHistory();
  const target = history.find((item) => item.batch_id === batchId || item.id === batchId);

  if (!target) {
    return {
      ok: false,
      restoredCount: 0,
      skippedExistingCount: 0,
      verifiedCount: 0,
      verifiedFromServer: false,
      history,
      errorMessage: 'Batch import tidak ditemukan di riwayat.',
    };
  }

  const physicalStorageKey = resolvePhysicalStorageKey(target);
  const existingRows = readStorageArray(physicalStorageKey);

  const existingIdSet = new Set<string>();
  const existingKeySet = new Set<string>();
  existingRows.forEach((row) => {
    const rid = String(row.id ?? '').trim();
    if (rid) existingIdSet.add(rid);
    const k = buildModuleRowDedupeKey(target.modul, row);
    if (k) existingKeySet.add(k);
  });

  const rowsToInsert: Array<Record<string, unknown>> = [];
  let skippedExistingCount = 0;

  parsedItems.forEach((rawRow, idx) => {
    const normalizedRow = normalizeImportedRecordFields(rawRow);
    const dedupeKey = buildModuleRowDedupeKey(target.modul, normalizedRow);
    const rawId = String(normalizedRow.id ?? '').trim();
    const rowId = rawId || `rec_${target.batch_id}_${idx}_${Date.now()}`;

    if (
      (rawId && existingIdSet.has(rawId)) ||
      (dedupeKey && existingKeySet.has(dedupeKey))
    ) {
      skippedExistingCount += 1;
      return;
    }

    existingIdSet.add(rowId);
    if (dedupeKey) existingKeySet.add(dedupeKey);

    rowsToInsert.push({
      ...normalizedRow,
      id: rowId,
      import_batch_id: target.batch_id,
    });
  });

  if (rowsToInsert.length === 0) {
    return {
      ok: true,
      restoredCount: 0,
      skippedExistingCount,
      verifiedCount: 0,
      verifiedFromServer: false,
      history,
    };
  }

  const nextTargetRows = [...rowsToInsert, ...existingRows];

  // Refresh stored batch metadata if importedItems was empty or new rows were re-uploaded
  const nextHistory = history.map((rec) => {
    if (rec.batch_id !== target.batch_id) return rec;
    const mergedIdSet = new Set([...rec.importedIds, ...rowsToInsert.map((r) => String(r.id))]);
    const nextImportedItems =
      rec.importedItems.length >= rowsToInsert.length ? rec.importedItems : rowsToInsert;
    const mergedFakturIds = Array.from(
      new Set([
        ...(rec.fakturIds ?? []),
        ...extractBatchFakturIds(rec.modul, nextImportedItems),
      ])
    );
    return {
      ...rec,
      status: 'active' as const,
      importedIds: Array.from(mergedIdSet),
      fakturIds: mergedFakturIds.length > 0 ? mergedFakturIds : rec.fakturIds,
      importedItems: nextImportedItems,
    };
  });

  const commitRes = await commitVerifiedImportToFirestore({
    targetStorageKey: physicalStorageKey,
    nextTargetItems: nextTargetRows,
    expectedBatchId: target.batch_id,
    expectedImportedIds: rowsToInsert.map((r) => String(r.id)),
    expectedImportedCount: rowsToInsert.length,
    nextImportHistory: nextHistory,
    onProgress,
  });

  if (!commitRes.ok) {
    return {
      ok: false,
      restoredCount: 0,
      skippedExistingCount,
      verifiedCount: commitRes.verifiedBatchRows,
      verifiedFromServer: commitRes.verifiedFromServer,
      history,
      errorMessage:
        commitRes.errorMessage || 'Gagal memulihkan & memverifikasi data batch di Firebase.',
    };
  }

  return {
    ok: true,
    restoredCount: rowsToInsert.length,
    skippedExistingCount,
    verifiedCount: commitRes.verifiedBatchRows,
    verifiedFromServer: commitRes.verifiedFromServer,
    history: nextHistory,
  };
}

function readStorageArray(storageKey: string): Array<Record<string, unknown>> {
  try {
    const raw = appStorageGetRaw(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

function writeStorageArray(storageKey: string, items: unknown[]): void {
  try {
    appStorageSetRaw(storageKey, JSON.stringify(items));
    notifySkppfStorageChange(storageKey);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

function normStr(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export interface UniversalRollbackResult {
  history: ImportHistoryRecord[];
  affectedCount: number;
  cascadeDeletedCount: number;
  modul?: ImportModuleName;
  summaryMessage: string;
}

/**
 * Rollback a specific active import batch from ANY module cleanly,
 * including cross-module cascade cleanup for Delivery -> Setoran Pengantaran
 * and Kanvas -> Setoran Pengantaran + Penjualan.
 */
export function rollbackImportBatch(recordId: string): UniversalRollbackResult {
  const history = loadImportHistory();
  const target = history.find((item) => item.id === recordId || item.batch_id === recordId);

  if (!target || target.status === 'rolled_back') {
    return {
      history,
      affectedCount: 0,
      cascadeDeletedCount: 0,
      summaryMessage: 'Sesi import tidak ditemukan atau sudah pernah di-rollback.',
    };
  }

  const batchId = target.batch_id || target.id;
  const importedIdSet = new Set(target.importedIds.filter(Boolean));
  const matchesBatchRow = (row: Record<string, unknown>): boolean => {
    const rowBatch = String(row.import_batch_id ?? '').trim();
    if (rowBatch && rowBatch === batchId) return true;
    const rowId = String(row.id ?? '').trim();
    if (rowId && importedIdSet.has(rowId)) return true;
    return false;
  };

  let affectedCount = 0;
  let cascadeDeletedCount = 0;
  let summaryMessage = '';

  if (target.modul === 'Delivery') {
    const currentDeliveries = readStorageArray(target.storage_key) as unknown as DeliveryItem[];
    let nextDeliveries: DeliveryItem[];
    let removedDeliveries: DeliveryItem[];

    if (target.mode === 'replace') {
      nextDeliveries = (target.previousSnapshot as unknown as DeliveryItem[]).map((row) => ({
        ...row,
      }));
      const restoredIdSet = new Set(nextDeliveries.map((d) => d.id));
      removedDeliveries = currentDeliveries.filter(
        (d) =>
          matchesBatchRow(d as unknown as Record<string, unknown>) || !restoredIdSet.has(d.id)
      );
      affectedCount = target.jumlah_baris;
    } else {
      removedDeliveries = currentDeliveries.filter((d) =>
        matchesBatchRow(d as unknown as Record<string, unknown>)
      );
      nextDeliveries = currentDeliveries.filter(
        (d) => !matchesBatchRow(d as unknown as Record<string, unknown>)
      );
      affectedCount = removedDeliveries.length;
    }

    writeStorageArray(target.storage_key, nextDeliveries);

    // Cascade delete ke skppf_setoran_pengantaran agar tidak menyisakan setoran yatim
    const cascadeRes = deleteSetoranPengantaranForDeliveries(removedDeliveries);
    cascadeDeletedCount = cascadeRes.removedCount;

    // Juga bersihkan jika ada setoran yang langsung menampung import_batch_id yang sama
    const setoranAfterCascade = loadSetoranPengantaranFromStorage();
    const cleanedSetoran = setoranAfterCascade.filter(
      (sp) => String(sp.import_batch_id ?? '').trim() !== batchId
    );
    if (cleanedSetoran.length < setoranAfterCascade.length) {
      cascadeDeletedCount += setoranAfterCascade.length - cleanedSetoran.length;
      saveSetoranPengantaranToStorage(cleanedSetoran);
    }

    summaryMessage =
      target.mode === 'replace'
        ? `Rollback ${batchId} (Delivery) selesai. Data Delivery dikembalikan ke kondisi sebelumnya (${nextDeliveries.length} baris)${
            cascadeDeletedCount > 0
              ? ` dan ${cascadeDeletedCount} catatan setoran terkait dibersihkan`
              : ''
          }.`
        : `Rollback ${batchId} (Delivery) selesai. ${affectedCount} baris Delivery dihapus${
            cascadeDeletedCount > 0
              ? ` beserta ${cascadeDeletedCount} catatan setoran terkait di Setoran Pengantaran`
              : ''
          }.`;
  } else if (target.modul === 'Kanvas') {
    // 1. Hapus data faktur Kanvas di skppf_penjualan berdasarkan import_batch_id / importedIds
    const currentPenjualan = loadPenjualanFromStorage();
    const removedPenjualan = currentPenjualan.filter((row) =>
      matchesBatchRow(row as unknown as Record<string, unknown>)
    );
    const nextPenjualan = currentPenjualan.filter(
      (row) => !matchesBatchRow(row as unknown as Record<string, unknown>)
    );
    savePenjualanToStorage(nextPenjualan);
    affectedCount = removedPenjualan.length;

    // 2. Bangun kunci (noRekap || noFaktur) dari faktur Kanvas yang di-rollback untuk cascade ke skppf_setoran_pengantaran
    const kanvasPairKeys = new Set<string>();
    const addPairKey = (rekap: unknown, faktur: unknown) => {
      const r = normStr(rekap);
      const f = normStr(faktur);
      if (r && r !== '-' && f && f !== '-') {
        kanvasPairKeys.add(`${r}||${f}`);
      }
    };
    target.importedItems.forEach((item) => addPairKey(item.noRekap, item.noFaktur));
    removedPenjualan.forEach((item) => addPairKey(item.noRekap, item.noFaktur));

    const currentSetoran = loadSetoranPengantaranFromStorage();
    const nextSetoran = currentSetoran.filter((sp) => {
      if (String(sp.import_batch_id ?? '').trim() === batchId) return false;
      const pairKey = `${normStr(sp.noRekap)}||${normStr(sp.noFaktur)}`;
      if (kanvasPairKeys.has(pairKey)) return false;
      return true;
    });
    cascadeDeletedCount = currentSetoran.length - nextSetoran.length;
    if (cascadeDeletedCount > 0) {
      saveSetoranPengantaranToStorage(nextSetoran);
    }

    summaryMessage = `Rollback ${batchId} (Kanvas) selesai. ${affectedCount} faktur Kanvas dihapus dari Penjualan${
      cascadeDeletedCount > 0
        ? ` dan ${cascadeDeletedCount} catatan setorannya dihapus dari Setoran Pengantaran`
        : ' serta disinkronkan dengan Setoran Pengantaran'
    }.`;
  } else {
    // Penjualan, Retur Full, Tanda Terima, Faktur Pending, List Kredit
    const currentRows = readStorageArray(target.storage_key);
    let nextRows: Array<Record<string, unknown>>;

    if (target.mode === 'replace') {
      nextRows = target.previousSnapshot.map((row) => ({ ...row }));
      affectedCount = target.jumlah_baris;
    } else {
      nextRows = currentRows.filter((row) => !matchesBatchRow(row));
      affectedCount = currentRows.length - nextRows.length;
    }

    writeStorageArray(target.storage_key, nextRows);

    if (target.modul === 'Tanda Terima') {
      recalculatePenjualanForTandaTerimaChanges({
        syncAll: true,
        logAudit: false,
        reason: `Rollback Import Tanda Terima ${batchId}`,
      });
    }

    summaryMessage =
      target.mode === 'replace'
        ? `Rollback ${batchId} (${target.modul}) selesai. Data dikembalikan ke kondisi sebelumnya (${nextRows.length} baris).`
        : `Rollback ${batchId} (${target.modul}) selesai. ${affectedCount} baris data dari batch tersebut telah dihapus.`;
  }

  const rolledBackAt = new Date().toISOString();
  const nextHistory: ImportHistoryRecord[] = history.map((item) =>
    item.id === target.id || item.batch_id === batchId
      ? {
          ...item,
          status: 'rolled_back',
          rolledBackAt,
          rollbackSummary: summaryMessage,
        }
      : item
  );

  saveImportHistory(nextHistory);

  return {
    history: nextHistory,
    affectedCount,
    cascadeDeletedCount,
    modul: target.modul,
    summaryMessage,
  };
}

export interface RollbackResult {
  updatedPenjualan: PenjualanItem[];
  history: ImportHistoryRecord[];
  affectedCount: number;
}

/**
 * Backward-compatible wrapper for Penjualan rollback callers.
 */
export function rollbackPenjualanImport(recordId: string): RollbackResult {
  const result = rollbackImportBatch(recordId);
  return {
    updatedPenjualan: loadPenjualanFromStorage(),
    history: result.history,
    affectedCount: result.affectedCount,
  };
}
