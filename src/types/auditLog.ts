import { UserRole } from './auth';

export type AuditLogAction = 'EDIT' | 'TAMBAH' | 'IMPORT' | 'HAPUS' | 'TUTUP_BUKU';

export const AUDIT_LOG_ACTIONS: AuditLogAction[] = [
  'EDIT',
  'TAMBAH',
  'IMPORT',
  'HAPUS',
  'TUTUP_BUKU',
];

export const AUDIT_LOG_MODULES = [
  'Penjualan',
  'Delivery',
  'Tanda Terima',
  'Setoran Pengantaran',
  'Setoran Penagihan',
  'Retur',
  'Pending',
  'Kredit',
  'Penerimaan Lain',
  'Pengeluaran',
  'Master Kas',
  'Master Divisi',
  'Setup',
  'Manajemen User',
  'Tutup Buku',
] as const;

export type AuditLogModule = (typeof AUDIT_LOG_MODULES)[number] | string;

export interface AuditLogRecord {
  id: string;
  /** ISO 8601 timestamp string (lexicographically sortable across Web & Desktop) */
  timestamp: string;
  /** Epoch milliseconds for exact newest-first ordering & 90-day retention cleanup */
  timestampMs: number;
  username: string;
  namaLengkap: string;
  role: UserRole;
  modul: string;
  aksi: AuditLogAction;
  referensi: string;
  ringkasanPerubahan: string;
  sumberAplikasi: string;
}

export interface AuditLogInput {
  modul: AuditLogModule;
  aksi: AuditLogAction;
  referensi: string;
  ringkasanPerubahan: string;
}

export type AuditFieldType = 'currency' | 'date' | 'text' | 'boolean';

export interface AuditFieldDef<T> {
  key: keyof T;
  label: string;
  type?: AuditFieldType;
  trueLabel?: string;
  falseLabel?: string;
}
