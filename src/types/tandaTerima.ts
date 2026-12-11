export interface TandaTerimaItem {
  id: string;
  /** ISO date format YYYY-MM-DD (used for Periode filter) */
  tglTandaTerima: string;
  divisi: string;
  noTandaTerima: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  /** Optional original store name from Penjualan for audit trail when Tanda Terima recipient store is changed */
  namaTokoAsli?: string;
  jumlahFaktur: number;
  jumlahManual: number;
  keterangan: string;
  /** Optional link back to source PenjualanItem id */
  penjualanId?: string;
  /** Optional invoice date YYYY-MM-DD (especially for manual/imported standalone Tanda Terima) */
  tglFaktur?: string;
  /** Optional customer area (especially for manual/imported standalone Tanda Terima) */
  area?: string;
  /** Origin of this Tanda Terima record */
  source?: 'penjualan' | 'manual' | 'import';
  /** ID batch sesi import Excel/CSV untuk pelacakan & rollback */
  import_batch_id?: string;
  /** Penanda otomatis apabila dokumen dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai dokumen ini */
  tutupBukuAt?: string;
  /** Penanda konfirmasi manual bahwa Tanda Terima ini sudah selesai */
  isConfirmedSelesai?: boolean;
  /** Alias eksplisit konfirmasi selesai Tanda Terima (disinkronkan dengan isConfirmedSelesai) */
  isConfirmedTT?: boolean;
  /** Status konfirmasi Tanda Terima ('Aktif / Berjalan' | 'Selesai') */
  status?: 'Aktif / Berjalan' | 'Selesai' | string;
  /** Timestamp ISO saat Tanda Terima dikonfirmasi selesai */
  confirmedSelesaiAt?: string;
  /** Nama user yang mengonfirmasi Tanda Terima selesai */
  confirmedSelesaiBy?: string;
}

export function isTandaTerimaConfirmedSelesai(
  tt: Pick<TandaTerimaItem, 'isConfirmedSelesai' | 'isConfirmedTT' | 'status'> | null | undefined
): boolean {
  if (!tt) return false;
  return tt.isConfirmedSelesai === true || tt.isConfirmedTT === true || tt.status === 'Selesai';
}

export const TANDA_TERIMA_STORAGE_KEY = 'skppf_tanda_terima';
