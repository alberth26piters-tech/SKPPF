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
import { notifySkppfStorageChange } from '../services/firestoreSync';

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
    const raw = localStorage.getItem(IMPORT_HISTORY_STORAGE_KEY);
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
    localStorage.setItem(IMPORT_HISTORY_STORAGE_KEY, JSON.stringify(records));
    notifySkppfStorageChange(IMPORT_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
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

export interface ExecuteImportResult {
  updatedPenjualan: PenjualanItem[];
  record: ImportHistoryRecord;
  history: ImportHistoryRecord[];
}

/**
 * Commit an Excel/CSV Penjualan import to skppf_penjualan with `import_batch_id`
 * and record a rollback-capable entry in skppf_import_history.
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

function readStorageArray(storageKey: string): Array<Record<string, unknown>> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

function writeStorageArray(storageKey: string, items: unknown[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
    notifySkppfStorageChange(storageKey);
  } catch {
    // Ignore storage quota errors cleanly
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
