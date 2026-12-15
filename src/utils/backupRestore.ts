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
import {
  COMPANY_NAME_STORAGE_KEY,
  DEFAULT_COMPANY_NAME,
  PENJUALAN_STORAGE_KEY,
} from '../types/penjualan';
import { SETORAN_PENAGIHAN_STORAGE_KEY } from '../types/setoranPenagihan';
import { SETORAN_PENGANTARAN_STORAGE_KEY } from '../types/setoranPengantaran';
import { TANDA_TERIMA_STORAGE_KEY } from '../types/tandaTerima';
import {
  DEFAULT_MASTER_DIVISI,
  DEFAULT_MASTER_KAS,
  MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY,
  MASTER_DIVISI_STORAGE_KEY,
  MASTER_KAS_STORAGE_KEY,
  MASTER_KAS_WILAYAH_STORAGE_KEY,
} from '../data/masterDataStorage';
import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
} from './laporanLK';
import { FIREBASE_CONFIG_STORAGE_KEY } from '../firebase';
import {
  LAST_SYNC_AT_STORAGE_KEY,
  notifyMultipleSkppfStorageChanges,
  SYNC_CHUNK_HASHES_STORAGE_KEY,
  SYNCED_SKPPF_KEYS,
} from '../services/firestoreSync';

export const LAST_BACKUP_STORAGE_KEY = 'skppf_last_backup';

const LOCAL_ONLY_SKPPF_KEYS = new Set<string>([
  LAST_BACKUP_STORAGE_KEY,
  FIREBASE_CONFIG_STORAGE_KEY,
  LAST_SYNC_AT_STORAGE_KEY,
  SYNC_CHUNK_HASHES_STORAGE_KEY,
]);

export type RestoreMode = 'replace' | 'merge';

export interface ModuleStatItem {
  id: string;
  label: string;
  count: number;
  detail?: string;
}

export interface BackupPayload {
  app_name: 'SKPPF';
  schema_version: number;
  backup_date: string;
  company_name: string;
  total_records: number;
  module_counts: Record<string, number>;
  data: Record<string, unknown>;
}

export interface ParsedBackupValidation {
  valid: boolean;
  error?: string;
  payload?: BackupPayload;
  fileName?: string;
  moduleStats?: ModuleStatItem[];
  totalRecords?: number;
}

export interface RestoreExecutionResult {
  mode: RestoreMode;
  keysProcessed: number;
  addedRecords: number;
}

const KNOWN_ARRAY_KEYS = new Set<string>([
  PENJUALAN_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
  TANDA_TERIMA_STORAGE_KEY,
  DELIVERY_STORAGE_KEY,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PENGELUARAN_STORAGE_KEY,
  MASTER_DIVISI_STORAGE_KEY,
  MASTER_KAS_STORAGE_KEY,
  IMPORT_HISTORY_STORAGE_KEY,
]);

const KNOWN_RECORD_KEYS = new Set<string>([
  FAKTUR_PENDING_STATUS_STORAGE_KEY,
  AUDIT_NOMOR_NOTES_STORAGE_KEY,
  MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY,
  MASTER_KAS_WILAYAH_STORAGE_KEY,
]);

const KNOWN_STRING_KEYS = new Set<string>([
  COMPANY_NAME_STORAGE_KEY,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function asRecord(val: unknown): Record<string, unknown> {
  return isPlainObject(val) ? val : {};
}

function safeParseStorageValue(key: string, raw: string): unknown {
  if (KNOWN_STRING_KEYS.has(key)) {
    return raw;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * Collect all skppf_* keys currently stored in localStorage into a structured map.
 */
export function collectLiveSkppfData(): Record<string, unknown> {
  const data: Record<string, unknown> = {};

  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('skppf_') || LOCAL_ONLY_SKPPF_KEYS.has(key)) continue;
      if (FORBIDDEN_KEYS.has(key)) continue;

      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      data[key] = safeParseStorageValue(key, raw);
    }
  } catch {
    // Ignore storage access errors gracefully
  }

  // Ensure default master lists & company name are always represented if not yet written
  if (!(MASTER_DIVISI_STORAGE_KEY in data)) {
    data[MASTER_DIVISI_STORAGE_KEY] = [...DEFAULT_MASTER_DIVISI];
  }
  if (!(MASTER_KAS_STORAGE_KEY in data)) {
    data[MASTER_KAS_STORAGE_KEY] = [...DEFAULT_MASTER_KAS];
  }
  if (!(COMPANY_NAME_STORAGE_KEY in data)) {
    data[COMPANY_NAME_STORAGE_KEY] = DEFAULT_COMPANY_NAME;
  }

  return data;
}

/**
 * Compute per-module record counts from either live localStorage data or a backup payload's data map.
 */
export function computeModuleStats(data: Record<string, unknown>): {
  stats: ModuleStatItem[];
  moduleCounts: Record<string, number>;
  totalRecords: number;
} {
  const penjualan = asArray(data[PENJUALAN_STORAGE_KEY]);
  const returFull = asArray(data[RETUR_FULL_STORAGE_KEY]);
  const tandaTerima = asArray(data[TANDA_TERIMA_STORAGE_KEY]);
  const delivery = asArray(data[DELIVERY_STORAGE_KEY]);
  const setoranPengantaran = asArray(data[SETORAN_PENGANTARAN_STORAGE_KEY]);
  const setoranPenagihan = asArray(data[SETORAN_PENAGIHAN_STORAGE_KEY]);
  const pendingStatusMap = asRecord(data[FAKTUR_PENDING_STATUS_STORAGE_KEY]);
  const pendingAwal = asArray(data[FAKTUR_PENDING_AWAL_STORAGE_KEY]);
  const kreditAwal = asArray(data[LIST_KREDIT_AWAL_STORAGE_KEY]);
  const penerimaanLainnya = asArray(data[PENERIMAAN_LAINNYA_STORAGE_KEY]);
  const pengeluaran = asArray(data[PENGELUARAN_STORAGE_KEY]);
  const masterDivisi = asArray(data[MASTER_DIVISI_STORAGE_KEY]);
  const masterKas = asArray(data[MASTER_KAS_STORAGE_KEY]);
  const auditNotesMap = asRecord(data[AUDIT_NOMOR_NOTES_STORAGE_KEY]);
  const importHistory = asArray(data[IMPORT_HISTORY_STORAGE_KEY]);

  const setoranPendingCount = setoranPengantaran.filter((row) => {
    if (!isPlainObject(row)) return false;
    return (Number(row.pending) || 0) > 0;
  }).length;
  const pendingStatusCount = Object.keys(pendingStatusMap).length;
  const totalFakturPending = setoranPendingCount + pendingAwal.length;

  const setoranKreditCount = setoranPengantaran.filter((row) => {
    if (!isPlainObject(row)) return false;
    return (Number(row.kredit) || 0) > 0;
  }).length;
  const totalListKredit = setoranKreditCount + kreditAwal.length;

  const auditNotesCount = Object.keys(auditNotesMap).length;
  const cutoffDate =
    typeof data[CUTOFF_AUDIT_DATE_STORAGE_KEY] === 'string'
      ? data[CUTOFF_AUDIT_DATE_STORAGE_KEY].trim()
      : '';

  const stats: ModuleStatItem[] = [
    { id: 'penjualan', label: 'Penjualan', count: penjualan.length },
    { id: 'retur_full', label: 'Retur Full', count: returFull.length },
    { id: 'tanda_terima', label: 'Tanda Terima', count: tandaTerima.length },
    { id: 'delivery', label: 'Delivery', count: delivery.length },
    {
      id: 'setoran_pengantaran',
      label: 'Setoran Pengantaran',
      count: setoranPengantaran.length,
    },
    {
      id: 'setoran_penagihan',
      label: 'Setoran Penagihan',
      count: setoranPenagihan.length,
    },
    {
      id: 'faktur_pending',
      label: 'Faktur Pending',
      count: totalFakturPending,
      detail:
        pendingStatusCount > 0 ? `${pendingStatusCount} catatan tindak lanjut` : undefined,
    },
    {
      id: 'list_kredit',
      label: 'List Kredit',
      count: totalListKredit,
      detail: kreditAwal.length > 0 ? `${kreditAwal.length} saldo awal` : undefined,
    },
    {
      id: 'penerimaan_lainnya',
      label: 'Penerimaan Lainnya',
      count: penerimaanLainnya.length,
    },
    { id: 'pengeluaran', label: 'Pengeluaran', count: pengeluaran.length },
    {
      id: 'master_divisi_kas',
      label: 'Master Divisi & Kas',
      count: masterDivisi.length + masterKas.length,
      detail: `${masterDivisi.length} Divisi · ${masterKas.length} Kas`,
    },
    {
      id: 'catatan_audit',
      label: 'Catatan Audit Beranda',
      count: auditNotesCount,
      detail: cutoffDate ? `Cutoff: ${cutoffDate}` : undefined,
    },
  ];

  const moduleCounts: Record<string, number> = {};
  stats.forEach((s) => {
    moduleCounts[s.id] = s.count;
  });

  // Sum unique stored records across all storage collections (without double-counting derived pending/kredit from setoran)
  const totalRecords =
    penjualan.length +
    returFull.length +
    tandaTerima.length +
    delivery.length +
    setoranPengantaran.length +
    setoranPenagihan.length +
    pendingAwal.length +
    pendingStatusCount +
    kreditAwal.length +
    penerimaanLainnya.length +
    pengeluaran.length +
    masterDivisi.length +
    masterKas.length +
    auditNotesCount +
    importHistory.length;

  return { stats, moduleCounts, totalRecords };
}

/**
 * Estimate total byte size of all skppf_* keys currently in localStorage.
 */
export function estimateSkppfStorageBytes(): number {
  let bytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('skppf_')) continue;
      const val = localStorage.getItem(key) ?? '';
      bytes += (key.length + val.length) * 2;
    }
  } catch {
    return 0;
  }
  return bytes;
}

export function formatStorageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function getLastBackupTimestamp(): string | null {
  try {
    const raw = localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveLastBackupTimestamp(isoDate: string): void {
  try {
    localStorage.setItem(LAST_BACKUP_STORAGE_KEY, isoDate);
  } catch {
    // Ignore storage quota errors
  }
}

export function getBackupReminderStatus(lastBackupIso: string | null): {
  isOverdue: boolean;
  daysSince: number | null;
} {
  if (!lastBackupIso) {
    return { isOverdue: true, daysSince: null };
  }
  const parsed = new Date(lastBackupIso);
  if (Number.isNaN(parsed.getTime())) {
    return { isOverdue: true, daysSince: null };
  }
  const diffMs = Math.max(0, Date.now() - parsed.getTime());
  const daysSince = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  return {
    isOverdue: diffMs > 3 * 24 * 60 * 60 * 1000,
    daysSince,
  };
}

export function formatBackupDateTime(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function buildBackupFilename(now: Date): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `Backup_SKPPF_${yyyy}-${mm}-${dd}_${hh}-${min}.json`;
}

/**
 * Create full backup payload, trigger .json file download, and update skppf_last_backup.
 */
export function downloadFullBackup(): {
  fileName: string;
  backupDate: string;
  totalRecords: number;
} {
  const now = new Date();
  const backupDate = now.toISOString();
  const data = collectLiveSkppfData();
  const { moduleCounts, totalRecords } = computeModuleStats(data);
  const companyName =
    typeof data[COMPANY_NAME_STORAGE_KEY] === 'string' &&
    data[COMPANY_NAME_STORAGE_KEY].trim()
      ? data[COMPANY_NAME_STORAGE_KEY].trim()
      : DEFAULT_COMPANY_NAME;

  const payload: BackupPayload = {
    app_name: 'SKPPF',
    schema_version: 1,
    backup_date: backupDate,
    company_name: companyName,
    total_records: totalRecords,
    module_counts: moduleCounts,
    data,
  };

  const fileName = buildBackupFilename(now);
  const jsonString = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  saveLastBackupTimestamp(backupDate);

  return { fileName, backupDate, totalRecords };
}

/**
 * Strictly validate an uploaded JSON string as a legitimate SKPPF backup file.
 */
export function parseAndValidateBackupFile(
  rawText: string,
  fileName: string
): ParsedBackupValidation {
  if (!rawText || !rawText.trim()) {
    return { valid: false, error: 'File backup kosong atau tidak dapat dibaca.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      valid: false,
      error: 'Format file tidak valid. Pastikan file yang dipilih adalah file .json hasil backup SKPPF yang tidak rusak.',
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      valid: false,
      error: 'Struktur JSON tidak sesuai standar backup SKPPF.',
    };
  }

  if (parsed.app_name !== 'SKPPF') {
    return {
      valid: false,
      error: 'File ini bukan file backup resmi aplikasi SKPPF (header app_name tidak cocok).',
    };
  }

  if (typeof parsed.backup_date !== 'string' || !parsed.backup_date.trim()) {
    return {
      valid: false,
      error: 'Metadata tanggal backup (backup_date) tidak ditemukan pada file.',
    };
  }

  if (!isPlainObject(parsed.data)) {
    return {
      valid: false,
      error: 'Objek data backup tidak ditemukan atau rusak.',
    };
  }

  const sanitizedData: Record<string, unknown> = {};
  let validKeyCount = 0;

  for (const [key, value] of Object.entries(parsed.data)) {
    if (FORBIDDEN_KEYS.has(key) || !key.startsWith('skppf_') || LOCAL_ONLY_SKPPF_KEYS.has(key)) {
      continue;
    }

    if (KNOWN_ARRAY_KEYS.has(key) && !Array.isArray(value)) {
      return {
        valid: false,
        error: `Struktur data untuk "${key}" rusak (seharusnya berupa daftar/array).`,
      };
    }

    if (KNOWN_RECORD_KEYS.has(key) && !isPlainObject(value)) {
      return {
        valid: false,
        error: `Struktur data untuk "${key}" rusak (seharusnya berupa objek pemetaan).`,
      };
    }

    sanitizedData[key] = value;
    validKeyCount += 1;
  }

  if (validKeyCount === 0) {
    return {
      valid: false,
      error: 'File backup tidak berisi satu pun kunci data SKPPF yang valid.',
    };
  }

  const { stats, moduleCounts, totalRecords } = computeModuleStats(sanitizedData);

  const payload: BackupPayload = {
    app_name: 'SKPPF',
    schema_version: typeof parsed.schema_version === 'number' ? parsed.schema_version : 1,
    backup_date: parsed.backup_date,
    company_name:
      typeof parsed.company_name === 'string' && parsed.company_name.trim()
        ? parsed.company_name.trim()
        : typeof sanitizedData[COMPANY_NAME_STORAGE_KEY] === 'string'
          ? String(sanitizedData[COMPANY_NAME_STORAGE_KEY]).trim() || DEFAULT_COMPANY_NAME
          : DEFAULT_COMPANY_NAME,
    total_records: totalRecords,
    module_counts: moduleCounts,
    data: sanitizedData,
  };

  return {
    valid: true,
    payload,
    fileName,
    moduleStats: stats,
    totalRecords,
  };
}

function getRecordFingerprint(storageKey: string, item: unknown): string | null {
  if (!isPlainObject(item)) return null;

  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

  switch (storageKey) {
    case PENJUALAN_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      return f ? `pj:${f}|${norm(item.tglFaktur)}` : null;
    }
    case RETUR_FULL_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      return f ? `rf:${f}` : null;
    }
    case TANDA_TERIMA_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      const tt = norm(item.noTandaTerima);
      return f ? `tt:${tt}|${f}|${Math.round(Number(item.jumlahManual) || 0)}` : null;
    }
    case DELIVERY_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      return f
        ? `dlv:${norm(item.tglMuat)}|${norm(item.pic)}|${norm(item.rit)}|${f}`
        : null;
    }
    case SETORAN_PENGANTARAN_STORAGE_KEY: {
      const dlvId = norm(item.deliveryId);
      if (dlvId) return `sp-dlv:${dlvId}`;
      const f = norm(item.noFaktur);
      return f ? `sp:${norm(item.tglMuat)}|${norm(item.pic)}|${norm(item.rit)}|${f}` : null;
    }
    case SETORAN_PENAGIHAN_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      const total =
        (Number(item.tunai) || 0) +
        (Number(item.transfer) || 0) +
        (Number(item.cek) || 0) +
        (Number(item.aje) || 0);
      return f ? `spg:${norm(item.deliveryId)}|${norm(item.tglSetor)}|${f}|${Math.round(total)}` : null;
    }
    case PENERIMAAN_LAINNYA_STORAGE_KEY: {
      return `pl:${norm(item.tglSetor)}|${norm(item.keterangan)}|${Math.round(Number(item.tunai) || 0)}|${Math.round(Number(item.transfer) || 0)}|${Math.round(Number(item.cek) || 0)}|${norm(item.kas)}`;
    }
    case PENGELUARAN_STORAGE_KEY: {
      return `pg:${norm(item.tglSetor)}|${norm(item.keterangan)}|${Math.round(Number(item.jumlah) || 0)}|${norm(item.kas)}`;
    }
    case FAKTUR_PENDING_AWAL_STORAGE_KEY:
    case LIST_KREDIT_AWAL_STORAGE_KEY: {
      const f = norm(item.noFaktur);
      return f ? `awal:${f}` : null;
    }
    default:
      return null;
  }
}

function writeStorageValue(key: string, value: unknown): void {
  if (typeof value === 'string') {
    localStorage.setItem(key, value);
  } else {
    localStorage.setItem(key, JSON.stringify(value));
  }
}

/**
 * Restore backup payload into localStorage using either Full Replace or Merge mode.
 */
export function executeRestoreBackup(
  payload: BackupPayload,
  mode: RestoreMode
): RestoreExecutionResult {
  let keysProcessed = 0;
  let addedRecords = 0;

  if (mode === 'replace') {
    // 1. Remove all existing skppf_* keys except local-only metadata (last backup & firebase config)
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('skppf_') && !LOCAL_ONLY_SKPPF_KEYS.has(k)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));

    // 2. Write every valid skppf_* key from backup
    for (const [key, value] of Object.entries(payload.data)) {
      if (FORBIDDEN_KEYS.has(key) || !key.startsWith('skppf_') || LOCAL_ONLY_SKPPF_KEYS.has(key)) {
        continue;
      }
      writeStorageValue(key, value);
      keysProcessed += 1;
    }

    // 3. Ensure Penjualan is explicitly [] if absent so dummy seed data never regenerates
    if (!(PENJUALAN_STORAGE_KEY in payload.data)) {
      localStorage.setItem(PENJUALAN_STORAGE_KEY, JSON.stringify([]));
    }

    notifyMultipleSkppfStorageChanges([...SYNCED_SKPPF_KEYS]);
    addedRecords = payload.total_records;
    return { mode, keysProcessed, addedRecords };
  }

  // MERGE MODE: Keep all current records intact and append only non-duplicate items from backup
  const liveData = collectLiveSkppfData();

  const mergedKeys: string[] = [];
  for (const [key, incomingValue] of Object.entries(payload.data)) {
    if (FORBIDDEN_KEYS.has(key) || !key.startsWith('skppf_') || LOCAL_ONLY_SKPPF_KEYS.has(key)) {
      continue;
    }
    mergedKeys.push(key);

    // Case A: String arrays (Master Divisi & Master Kas)
    if (key === MASTER_DIVISI_STORAGE_KEY || key === MASTER_KAS_STORAGE_KEY) {
      const existingList = asArray(liveData[key]).map((v) => String(v).trim()).filter(Boolean);
      const seen = new Set(existingList.map((v) => v.toLowerCase()));
      const merged = [...existingList];

      asArray(incomingValue).forEach((entry) => {
        const str = String(entry ?? '').trim();
        if (!str) return;
        const lower = str.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          merged.push(str);
          addedRecords += 1;
        }
      });

      writeStorageValue(key, merged);
      keysProcessed += 1;
      continue;
    }

    // Case B: Object arrays (transactional tables)
    if (Array.isArray(incomingValue)) {
      const existingArr = asArray(liveData[key]);
      const existingIds = new Set<string>();
      const existingFingerprints = new Set<string>();

      existingArr.forEach((item) => {
        if (isPlainObject(item) && typeof item.id === 'string' && item.id.trim()) {
          existingIds.add(item.id.trim());
        }
        const fp = getRecordFingerprint(key, item);
        if (fp) existingFingerprints.add(fp);
      });

      const mergedArr = [...existingArr];
      incomingValue.forEach((item) => {
        const id = isPlainObject(item) && typeof item.id === 'string' ? item.id.trim() : '';
        const fp = getRecordFingerprint(key, item);

        if ((id && existingIds.has(id)) || (fp && existingFingerprints.has(fp))) {
          return;
        }

        if (id) existingIds.add(id);
        if (fp) existingFingerprints.add(fp);
        mergedArr.push(item);
        addedRecords += 1;
      });

      writeStorageValue(key, mergedArr);
      keysProcessed += 1;
      continue;
    }

    // Case C: Record / Map objects (Faktur Pending Status, Audit Notes)
    if (isPlainObject(incomingValue)) {
      const existingMap = asRecord(liveData[key]);
      const mergedMap: Record<string, unknown> = { ...existingMap };

      Object.entries(incomingValue).forEach(([mapKey, mapVal]) => {
        if (FORBIDDEN_KEYS.has(mapKey)) return;
        if (!(mapKey in mergedMap)) {
          mergedMap[mapKey] = mapVal;
          addedRecords += 1;
        }
      });

      writeStorageValue(key, mergedMap);
      keysProcessed += 1;
      continue;
    }

    // Case D: Scalar string settings (only populate if currently empty)
    if (typeof incomingValue === 'string') {
      const currentRaw = localStorage.getItem(key);
      if (!currentRaw || !currentRaw.trim()) {
        localStorage.setItem(key, incomingValue);
        keysProcessed += 1;
      }
    }
  }

  notifyMultipleSkppfStorageChanges(mergedKeys);
  return { mode, keysProcessed, addedRecords };
}

/**
 * Empty all SKPPF transactional & audit data cleanly (preventing dummy Penjualan data from re-seeding).
 * Optionally resets Master Divisi, Master Kas, and Company Name to defaults.
 */
export function resetAllDatabaseData(options?: { resetMasterAndCompany?: boolean }): void {
  const resetMaster = Boolean(options?.resetMasterAndCompany);

  const emptyArrayKeys = [
    PENJUALAN_STORAGE_KEY,
    RETUR_FULL_STORAGE_KEY,
    TANDA_TERIMA_STORAGE_KEY,
    DELIVERY_STORAGE_KEY,
    SETORAN_PENGANTARAN_STORAGE_KEY,
    SETORAN_PENAGIHAN_STORAGE_KEY,
    FAKTUR_PENDING_AWAL_STORAGE_KEY,
    LIST_KREDIT_AWAL_STORAGE_KEY,
    PENERIMAAN_LAINNYA_STORAGE_KEY,
    PENGELUARAN_STORAGE_KEY,
    IMPORT_HISTORY_STORAGE_KEY,
  ];

  const emptyRecordKeys = [
    FAKTUR_PENDING_STATUS_STORAGE_KEY,
    AUDIT_NOMOR_NOTES_STORAGE_KEY,
  ];

  emptyArrayKeys.forEach((key) => {
    localStorage.setItem(key, JSON.stringify([]));
  });

  emptyRecordKeys.forEach((key) => {
    localStorage.setItem(key, JSON.stringify({}));
  });

  localStorage.removeItem(CUTOFF_AUDIT_DATE_STORAGE_KEY);

  if (resetMaster) {
    localStorage.setItem(MASTER_DIVISI_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_DIVISI));
    localStorage.setItem(MASTER_KAS_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_KAS));
    localStorage.setItem(COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME);
  }

  notifyMultipleSkppfStorageChanges([...SYNCED_SKPPF_KEYS]);
}
