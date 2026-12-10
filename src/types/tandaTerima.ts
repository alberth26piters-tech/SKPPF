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
}

export const TANDA_TERIMA_STORAGE_KEY = 'skppf_tanda_terima';
