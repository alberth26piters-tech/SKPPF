import {
  AUDIT_NOMOR_NOTES_STORAGE_KEY,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
} from '../types/audit';
import { DELIVERY_STORAGE_KEY } from '../types/delivery';
import { FAKTUR_PENDING_STATUS_STORAGE_KEY } from '../types/fakturPending';
import { IMPORT_HISTORY_STORAGE_KEY } from '../types/importHistory';
import {
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PENGELUARAN_STORAGE_KEY,
} from '../types/kasTransaksi';
import { COMPANY_NAME_STORAGE_KEY, PENJUALAN_STORAGE_KEY } from '../types/penjualan';
import { SETORAN_PENAGIHAN_STORAGE_KEY } from '../types/setoranPenagihan';
import { SETORAN_PENGANTARAN_STORAGE_KEY } from '../types/setoranPengantaran';
import { TANDA_TERIMA_STORAGE_KEY } from '../types/tandaTerima';
import { TUTUP_BUKU_META_STORAGE_KEY } from '../types/tutupBuku';
import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
} from '../types/storageKeys';
import {
  appStorageGetRaw,
  safeLocalStorageGet,
  safeLocalStorageSet,
} from './appStorage';

export const FIREBASE_DAILY_OPS_STORAGE_KEY = 'skppf_firebase_daily_ops';
export const FIREBASE_AUDIT_CACHE_STATS_KEY = 'skppf_audit_logs_cache_stats';
export const FIREBASE_USAGE_EVENT_NAME = 'skppf-firebase-usage-updated';

// Batas paket Firebase Spark (Gratis)
export const SPARK_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1.00 GB = 1.024 MB
export const SPARK_DAILY_READS_LIMIT = 50_000;
export const SPARK_DAILY_WRITES_LIMIT = 20_000;
export const SPARK_DAILY_DELETES_LIMIT = 20_000;

// Estimasi overhead metadata & indeks Firestore (~35%)
export const FIRESTORE_OVERHEAD_MULTIPLIER = 1.35;

// Ambang batas rekomendasi Tutup Buku (Closing)
export const CLOSING_STORAGE_THRESHOLD_PCT = 65;
export const CLOSING_ROWS_THRESHOLD = 20_000;

export const FIREBASE_CONSOLE_USAGE_URL =
  'https://console.firebase.google.com/project/skppf-18448/usage/details';

export interface DailyFirebaseOps {
  /** Tanggal lokal YYYY-MM-DD (otomatis reset pukul 00:00 setiap hari) */
  date: string;
  reads: number;
  writes: number;
  deletes: number;
  updatedAt: string;
}

export interface AuditLogCacheStats {
  count: number;
  rawBytes: number;
  updatedAt: string | null;
}

export interface ModuleUsageBreakdownItem {
  id: string;
  label: string;
  rowCount: number;
  rawBytes: number;
  estimatedBytes: number;
  note?: string;
}

export interface FirebaseUsageSnapshot {
  calculatedAt: string;
  rawJsonBytes: number;
  estimatedStorageBytes: number;
  storageLimitBytes: number;
  storageUsedMB: number;
  storagePercent: number;
  totalRows: number;
  moduleBreakdowns: ModuleUsageBreakdownItem[];
  dailyOps: DailyFirebaseOps;
  readsPercent: number;
  writesPercent: number;
  deletesPercent: number;
  rowsThresholdPercent: number;
  needsClosing: boolean;
  closingReasons: string[];
  auditLogsEstimated: boolean;
}

export type CapacityLevel = 'safe' | 'warning' | 'critical';

export function getCapacityLevel(percent: number): CapacityLevel {
  if (percent > 80) return 'critical';
  if (percent >= 60) return 'warning';
  return 'safe';
}

function getLocalTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function estimateUtf8ByteLength(text: string): number {
  if (!text) return 0;
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 2;
  }
}

function dispatchUsageUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(FIREBASE_USAGE_EVENT_NAME));
  } catch {
    // Ignore dispatch errors
  }
}

export function getDailyFirebaseOps(): DailyFirebaseOps {
  const today = getLocalTodayDateKey();
  const empty: DailyFirebaseOps = {
    date: today,
    reads: 0,
    writes: 0,
    deletes: 0,
    updatedAt: new Date().toISOString(),
  };

  try {
    const raw = safeLocalStorageGet(FIREBASE_DAILY_OPS_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DailyFirebaseOps>;
    if (!parsed || typeof parsed !== 'object' || parsed.date !== today) {
      // Tanggal berganti (lewat 00:00) -> reset otomatis
      safeLocalStorageSet(FIREBASE_DAILY_OPS_STORAGE_KEY, JSON.stringify(empty));
      return empty;
    }
    return {
      date: today,
      reads: Math.max(0, Math.round(Number(parsed.reads) || 0)),
      writes: Math.max(0, Math.round(Number(parsed.writes) || 0)),
      deletes: Math.max(0, Math.round(Number(parsed.deletes) || 0)),
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return empty;
  }
}

function incrementDailyOp(field: 'reads' | 'writes' | 'deletes', count: number): void {
  const delta = Math.max(0, Math.round(Number(count) || 0));
  if (delta <= 0) return;

  try {
    const current = getDailyFirebaseOps();
    const next: DailyFirebaseOps = {
      ...current,
      [field]: current[field] + delta,
      updatedAt: new Date().toISOString(),
    };
    safeLocalStorageSet(FIREBASE_DAILY_OPS_STORAGE_KEY, JSON.stringify(next));
    dispatchUsageUpdated();
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function trackFirestoreRead(count = 1): void {
  incrementDailyOp('reads', count);
}

export function trackFirestoreWrite(count = 1): void {
  incrementDailyOp('writes', count);
}

export function trackFirestoreDelete(count = 1): void {
  incrementDailyOp('deletes', count);
}

export function getCachedAuditLogStats(): AuditLogCacheStats {
  try {
    const raw = safeLocalStorageGet(FIREBASE_AUDIT_CACHE_STATS_KEY);
    if (!raw) return { count: 0, rawBytes: 0, updatedAt: null };
    const parsed = JSON.parse(raw) as Partial<AuditLogCacheStats>;
    if (!parsed || typeof parsed !== 'object') {
      return { count: 0, rawBytes: 0, updatedAt: null };
    }
    return {
      count: Math.max(0, Math.round(Number(parsed.count) || 0)),
      rawBytes: Math.max(0, Math.round(Number(parsed.rawBytes) || 0)),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return { count: 0, rawBytes: 0, updatedAt: null };
  }
}

export function updateCachedAuditLogStats(count: number, rawBytes: number): void {
  try {
    const next: AuditLogCacheStats = {
      count: Math.max(0, Math.round(count)),
      rawBytes: Math.max(0, Math.round(rawBytes)),
      updatedAt: new Date().toISOString(),
    };
    safeLocalStorageSet(FIREBASE_AUDIT_CACHE_STATS_KEY, JSON.stringify(next));
    dispatchUsageUpdated();
  } catch {
    // Ignore storage errors
  }
}

export function adjustCachedAuditLogStats(deltaCount: number, deltaBytes: number): void {
  const prev = getCachedAuditLogStats();
  updateCachedAuditLogStats(prev.count + deltaCount, prev.rawBytes + deltaBytes);
}

function measureLocalStorageKey(key: string): { rowCount: number; rawBytes: number } {
  try {
    const raw = appStorageGetRaw(key);
    if (!raw) return { rowCount: 0, rawBytes: 0 };
    const rawBytes = estimateUtf8ByteLength(raw);

    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return { rowCount: parsed.length, rawBytes };
      }
      if (parsed && typeof parsed === 'object') {
        return { rowCount: Object.keys(parsed as Record<string, unknown>).length, rawBytes };
      }
      return { rowCount: raw.trim() ? 1 : 0, rawBytes };
    } catch {
      return { rowCount: raw.trim() ? 1 : 0, rawBytes };
    }
  } catch {
    return { rowCount: 0, rawBytes: 0 };
  }
}

function combineMeasuredKeys(keys: string[]): { rowCount: number; rawBytes: number } {
  return keys.reduce(
    (acc, key) => {
      const m = measureLocalStorageKey(key);
      return {
        rowCount: acc.rowCount + m.rowCount,
        rawBytes: acc.rawBytes + m.rawBytes,
      };
    },
    { rowCount: 0, rawBytes: 0 }
  );
}

/**
 * Menghitung estimasi penyimpanan, jumlah baris per modul, dan status operasi harian
 * langsung dari cache lokal yang sudah termuat (0 server reads Firestore).
 */
export function computeFirebaseUsageSnapshot(): FirebaseUsageSnapshot {
  const penjualan = measureLocalStorageKey(PENJUALAN_STORAGE_KEY);
  const tandaTerima = measureLocalStorageKey(TANDA_TERIMA_STORAGE_KEY);
  const delivery = measureLocalStorageKey(DELIVERY_STORAGE_KEY);
  const setoran = combineMeasuredKeys([
    SETORAN_PENGANTARAN_STORAGE_KEY,
    SETORAN_PENAGIHAN_STORAGE_KEY,
  ]);
  const returFull = measureLocalStorageKey(RETUR_FULL_STORAGE_KEY);
  const fakturPending = combineMeasuredKeys([
    FAKTUR_PENDING_AWAL_STORAGE_KEY,
    FAKTUR_PENDING_STATUS_STORAGE_KEY,
  ]);
  const listKredit = measureLocalStorageKey(LIST_KREDIT_AWAL_STORAGE_KEY);
  const kasTransaksi = combineMeasuredKeys([
    PENERIMAAN_LAINNYA_STORAGE_KEY,
    PENGELUARAN_STORAGE_KEY,
  ]);
  const auditStats = getCachedAuditLogStats();

  // Hitung pula ukuran metadata & master setup untuk akurasi total storage
  const otherMeta = combineMeasuredKeys([
    'skppf_master_divisi',
    'skppf_master_kas',
    'skppf_master_kas_wilayah',
    'skppf_master_divisi_default_kas',
    IMPORT_HISTORY_STORAGE_KEY,
    AUDIT_NOMOR_NOTES_STORAGE_KEY,
    CUTOFF_AUDIT_DATE_STORAGE_KEY,
    COMPANY_NAME_STORAGE_KEY,
    TUTUP_BUKU_META_STORAGE_KEY,
  ]);

  const toItem = (
    id: string,
    label: string,
    measured: { rowCount: number; rawBytes: number },
    note?: string
  ): ModuleUsageBreakdownItem => ({
    id,
    label,
    rowCount: measured.rowCount,
    rawBytes: measured.rawBytes,
    estimatedBytes: Math.round(measured.rawBytes * FIRESTORE_OVERHEAD_MULTIPLIER),
    note,
  });

  const moduleBreakdowns: ModuleUsageBreakdownItem[] = [
    toItem('penjualan', 'Penjualan', penjualan),
    toItem('tanda_terima', 'Tanda Terima', tandaTerima),
    toItem('delivery', 'Delivery', delivery),
    toItem('setoran', 'Setoran', setoran, 'Pengantaran & Penagihan'),
    toItem('retur_full', 'Retur Full', returFull),
    toItem('faktur_pending', 'Faktur Pending', fakturPending, 'Saldo Awal & Status'),
    toItem('list_kredit', 'List Kredit', listKredit, 'Saldo Awal Kredit'),
    toItem('kas', 'Penerimaan & Pengeluaran', kasTransaksi),
    toItem(
      'audit_logs',
      'Audit Logs',
      { rowCount: auditStats.count, rawBytes: auditStats.rawBytes },
      auditStats.updatedAt ? 'Tersinkron lokal' : 'Buka History Edit untuk sinkron'
    ),
  ];

  const totalRawJsonBytes =
    moduleBreakdowns.reduce((sum, item) => sum + item.rawBytes, 0) + otherMeta.rawBytes;
  const estimatedStorageBytes = Math.round(totalRawJsonBytes * FIRESTORE_OVERHEAD_MULTIPLIER);
  const storageUsedMB = estimatedStorageBytes / (1024 * 1024);
  const storagePercent = Math.min(100, (estimatedStorageBytes / SPARK_STORAGE_LIMIT_BYTES) * 100);

  const totalRows = moduleBreakdowns.reduce((sum, item) => sum + item.rowCount, 0);
  const rowsThresholdPercent = Math.min(100, (totalRows / CLOSING_ROWS_THRESHOLD) * 100);

  const dailyOps = getDailyFirebaseOps();
  const readsPercent = Math.min(100, (dailyOps.reads / SPARK_DAILY_READS_LIMIT) * 100);
  const writesPercent = Math.min(100, (dailyOps.writes / SPARK_DAILY_WRITES_LIMIT) * 100);
  const deletesPercent = Math.min(100, (dailyOps.deletes / SPARK_DAILY_DELETES_LIMIT) * 100);

  const closingReasons: string[] = [];
  if (storagePercent >= CLOSING_STORAGE_THRESHOLD_PCT) {
    closingReasons.push(
      `Estimasi penyimpanan telah mencapai ${storagePercent.toFixed(1)}% (batas rekomendasi ${CLOSING_STORAGE_THRESHOLD_PCT}%)`
    );
  }
  if (totalRows >= CLOSING_ROWS_THRESHOLD) {
    closingReasons.push(
      `Total baris data tersimpan mencapai ${totalRows.toLocaleString('id-ID')} baris (batas rekomendasi ${CLOSING_ROWS_THRESHOLD.toLocaleString('id-ID')} baris)`
    );
  }

  return {
    calculatedAt: new Date().toISOString(),
    rawJsonBytes: totalRawJsonBytes,
    estimatedStorageBytes,
    storageLimitBytes: SPARK_STORAGE_LIMIT_BYTES,
    storageUsedMB,
    storagePercent,
    totalRows,
    moduleBreakdowns,
    dailyOps,
    readsPercent,
    writesPercent,
    deletesPercent,
    rowsThresholdPercent,
    needsClosing: closingReasons.length > 0,
    closingReasons,
    auditLogsEstimated: auditStats.updatedAt !== null,
  };
}

export function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb.toLocaleString('id-ID', {
      minimumFractionDigits: kb < 10 ? 1 : 0,
      maximumFractionDigits: 1,
    })} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} MB`;
}
