import { DELIVERY_STORAGE_KEY } from './delivery';
import { PENJUALAN_STORAGE_KEY } from './penjualan';
import { SETORAN_PENGANTARAN_STORAGE_KEY } from './setoranPengantaran';
import { TANDA_TERIMA_STORAGE_KEY } from './tandaTerima';

export type ImportMode = 'append' | 'replace';
export type ImportHistoryStatus = 'active' | 'rolled_back';

export type ImportModuleName =
  | 'Penjualan'
  | 'Retur Full'
  | 'Tanda Terima'
  | 'Delivery'
  | 'Faktur Pending'
  | 'List Kredit'
  | 'Kanvas';

export const IMPORT_MODULE_LIST: ImportModuleName[] = [
  'Penjualan',
  'Retur Full',
  'Tanda Terima',
  'Delivery',
  'Faktur Pending',
  'List Kredit',
  'Kanvas',
];

export const IMPORT_MODULE_STORAGE_KEYS: Record<ImportModuleName, string> = {
  Penjualan: PENJUALAN_STORAGE_KEY,
  'Retur Full': 'skppf_retur_full',
  'Tanda Terima': TANDA_TERIMA_STORAGE_KEY,
  Delivery: DELIVERY_STORAGE_KEY,
  'Faktur Pending': 'skppf_faktur_pending_awal',
  'List Kredit': 'skppf_list_kredit_awal',
  Kanvas: SETORAN_PENGANTARAN_STORAGE_KEY,
};

export interface ImportHistoryRecord {
  /** Primary unique batch ID (e.g. IMP-20261204-203815), alias for batch_id */
  id: string;
  /** Standardized batch ID stored across all imported rows as import_batch_id */
  batch_id: string;
  /** Standardized origin module name */
  modul: ImportModuleName;
  /** Backward-compatible alias for modul */
  module: ImportModuleName;
  /** Target localStorage key where this batch's data resides */
  storage_key: string;
  /** Optional secondary localStorage key for cross-module synced imports (e.g. Kanvas -> skppf_penjualan) */
  secondary_storage_key?: string;
  /** Standardized original file name */
  nama_file: string;
  /** Backward-compatible alias for nama_file */
  fileName: string;
  /** Standardized ISO timestamp */
  waktu_import: string;
  /** Backward-compatible alias for waktu_import */
  timestamp: string;
  /** Standardized row count */
  jumlah_baris: number;
  /** Backward-compatible alias for jumlah_baris */
  importedCount: number;
  mode: ImportMode;
  totalNominal: number;
  importedIds: string[];
  /** Explicit list of invoice / document numbers recorded in this batch for integrity verification */
  fakturIds?: string[];
  previousSnapshot: Array<Record<string, unknown>>;
  importedItems: Array<Record<string, unknown>>;
  status: ImportHistoryStatus;
  rolledBackAt?: string;
  rollbackSummary?: string;
  metaInfo?: string;
}

export const IMPORT_HISTORY_STORAGE_KEY = 'skppf_import_history';
