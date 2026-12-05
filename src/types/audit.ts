export const CUTOFF_AUDIT_DATE_STORAGE_KEY = 'skppf_cutoff_audit_date';
export const AUDIT_NOMOR_NOTES_STORAGE_KEY = 'skppf_audit_nomor_notes';

export type AuditGapType = 'No Rekap' | 'No Faktur';

export type AuditGapStatus = 'Perlu Dicek' | 'Case Khusus / Valid';

export interface AuditNoteRecord {
  key: string;
  jenis: AuditGapType;
  divisi: string;
  referensiRekap: string;
  nomorHilang: string;
  keterangan: string;
  updatedAt: string;
}

export interface AuditGapItem {
  /** Stable unique identifier used as localStorage key in skppf_audit_nomor_notes */
  key: string;
  jenis: AuditGapType;
  divisi: string;
  referensiRekap: string;
  nomorHilang: string;
  /** Context showing surrounding existing numbers, e.g. "Antara PL002 dan PL004" */
  rentangKonteks: string;
  statusAudit: AuditGapStatus;
  keterangan: string;
  updatedAt?: string;
}

export interface PendingOverdueItem {
  key: string;
  divisi: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  /** Reference date used to calculate age (tglFaktur if available, otherwise tglSetor) */
  tglReferensi: string;
  tglSetor: string;
  umurHari: number;
  jumlah: number;
  keteranganPending: string;
  sumber: 'setoran' | 'saldo_awal';
}

export interface OverdueDeliveryItem {
  groupKey: string;
  tglMuat: string;
  umurHari: number;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  invoiceCount: number;
  totalMuatan: number;
  sudahDisetor: number;
  sisaBelumSetor: number;
}

export interface BerandaDashboardSummary {
  cutoffDate: string;
  evaluatedPenjualanCount: number;
  skippedBeforeCutoffCount: number;

  // KPI 1: Total Faktur Masih Pending
  totalPendingCount: number;
  totalPendingNominal: number;

  // KPI 2: Peringatan Pending > 30 Hari
  overduePendingItems: PendingOverdueItem[];
  overduePendingCount: number;
  overduePendingNominal: number;

  // KPI 3: Pengantaran Belum Setor (> 6 Hari)
  overdueDeliveryItems: OverdueDeliveryItem[];
  overdueDeliveryCount: number;
  overdueDeliveryNominal: number;

  // KPI 4: Peringatan Nomor Urut Loncat
  auditGaps: AuditGapItem[];
  activeGapCount: number;
  activeRekapGapCount: number;
  activeFakturGapCount: number;
  resolvedGapCount: number;

  // KPI 5: Total Piutang / List Kredit Aktif
  activeKreditCount: number;
  activeKreditNominal: number;
}

export function makeAuditGapKey(
  jenis: AuditGapType,
  divisi: string,
  referensiRekap: string,
  nomorHilang: string
): string {
  return [
    jenis.toLowerCase(),
    divisi.trim().toLowerCase(),
    referensiRekap.trim().toLowerCase(),
    nomorHilang.trim().toLowerCase(),
  ].join('::');
}
