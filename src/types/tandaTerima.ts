import { CabangWilayah } from '../data/masterDataStorage';

export type JenisTandaTerima = 'REKAP' | 'FAKTUR';

export const TT_STATUS_FINAL_SIAP_KIRIM = 'Final TT / Siap Kirim' as const;
export const TT_STATUS_AKTIF = 'Aktif / Berjalan' as const;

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
  /** Mode penarikan Tanda Terima ('REKAP' = dari No Rekap, 'FAKTUR' = penarikan faktur satuan/pecahan) */
  jenisTT?: JenisTandaTerima;
  /** Optional link back to source PenjualanItem id */
  penjualanId?: string;
  /** Optional invoice date YYYY-MM-DD (especially for manual/imported standalone Tanda Terima) */
  tglFaktur?: string;
  /** Optional customer area (especially for manual/imported standalone Tanda Terima) */
  area?: string;
  /** Cabang operasional pemilik dokumen Tanda Terima ('PS' = Poso, 'MW' = Morowali) */
  cabang?: CabangWilayah;
  /** Penanda bahwa Tanda Terima menarik/memecah faktur dari cabang lain (PS <-> MW) */
  isLintasCabang?: boolean;
  /** Cabang asal faktur penjualan yang ditarik (misal 'MW' saat dipecah di Poso) */
  cabangAsal?: CabangWilayah;
  /** Cabang pembuat Tanda Terima (misal 'PS' saat dibuat oleh Admin Poso) */
  cabangPembuat?: CabangWilayah;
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
  /** Kunci khusus Tanda Terima agar faktur tidak ditarik ulang di form Tanda Terima baru (tidak memblokir Delivery) */
  isTTLocked?: boolean;
  /** Status konfirmasi Tanda Terima ('Aktif / Berjalan' | 'Final TT / Siap Kirim' | 'Selesai' legacy) */
  status?: 'Aktif / Berjalan' | 'Final TT / Siap Kirim' | 'Selesai' | string;
  /** Timestamp ISO saat Tanda Terima dikonfirmasi selesai */
  confirmedSelesaiAt?: string;
  /** Nama user yang mengonfirmasi Tanda Terima selesai */
  confirmedSelesaiBy?: string;
}

export function isTandaTerimaConfirmedSelesai(
  tt:
    | Pick<TandaTerimaItem, 'isConfirmedSelesai' | 'isConfirmedTT' | 'isTTLocked' | 'status'>
    | null
    | undefined
): boolean {
  if (!tt) return false;
  const st = (tt.status || '').trim().toLowerCase();
  return (
    tt.isConfirmedSelesai === true ||
    tt.isConfirmedTT === true ||
    tt.isTTLocked === true ||
    st === 'final tt / siap kirim' ||
    st === 'final tt' ||
    st === 'siap kirim' ||
    st === 'selesai'
  );
}

/**
 * Auto-detect jenis Tanda Terima ('REKAP' vs 'FAKTUR') untuk dokumen lama maupun baru:
 * - Jika field eksplisit `jenisTT` tersimpan di dokumen, gunakan nilai tersebut.
 * - Jika belum ada (dokumen lama):
 *   - Klasifikasikan sebagai 'REKAP' jika `noRekap` terisi (tidak kosong / '-')
 *     DAN/ATAU memuat > 1 faktur dari rekap yang sama.
 *   - Klasifikasikan sebagai 'FAKTUR' jika `noRekap` kosong / '-' (penarikan faktur satuan/pecahan).
 */
export function detectTandaTerimaJenis(
  groupRows: readonly Pick<TandaTerimaItem, 'jenisTT' | 'noRekap'>[]
): JenisTandaTerima {
  if (groupRows.length === 0) return 'FAKTUR';

  const explicitValues = groupRows
    .map((r) => r.jenisTT)
    .filter((v): v is JenisTandaTerima => v === 'REKAP' || v === 'FAKTUR');

  if (explicitValues.length > 0) {
    if (explicitValues.every((v) => v === 'FAKTUR')) return 'FAKTUR';
    if (explicitValues.every((v) => v === 'REKAP')) return 'REKAP';
    // Mixed explicit rows: honor the most recently saved/majority mode, defaulting to first explicit
    return explicitValues[0];
  }

  const rekapCounts = new Map<string, number>();
  let hasFilledRekap = false;
  for (const row of groupRows) {
    const cleaned = (row.noRekap || '').trim();
    if (cleaned && cleaned !== '-') {
      hasFilledRekap = true;
      const key = cleaned.toUpperCase();
      rekapCounts.set(key, (rekapCounts.get(key) ?? 0) + 1);
    }
  }

  const hasMultipleFromSameRekap = Array.from(rekapCounts.values()).some((cnt) => cnt > 1);
  if (hasFilledRekap || hasMultipleFromSameRekap) {
    return 'REKAP';
  }
  return 'FAKTUR';
}

export const TANDA_TERIMA_STORAGE_KEY = 'skppf_tanda_terima';
