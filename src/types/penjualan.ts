export type WilayahType = 'Poso' | 'MW' | string;

export interface PenjualanItem {
  id: string;
  posoMw: WilayahType;
  divisi: string;
  /** ISO date format YYYY-MM-DD for accurate filtering and date input binding */
  tglFaktur: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  /** ID batch sesi import Excel/CSV untuk pelacakan & rollback */
  import_batch_id?: string;
  /** Penanda otomatis apabila faktur dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai faktur ini */
  tutupBukuAt?: string;
  /** Penanda konfirmasi manual bahwa faktur sudah selesai (termasuk pecahan Tanda Terima / selisih harga) */
  isConfirmedSelesai?: boolean;
  /** Alias eksplisit konfirmasi selesai faktur induk (disinkronkan dengan isConfirmedSelesai) */
  isConfirmedFaktur?: boolean;
  /** Alias penanda selesai Tanda Terima (selalu di-reset ke false saat TT dibatalkan/dihapus) */
  ttSelesai?: boolean;
  /** Alias penanda selesai umum (selalu di-reset ke false saat TT dibatalkan/dihapus) */
  isSelesai?: boolean;
  /** Alias penanda selesai Tanda Terima (selalu di-reset ke false saat TT dibatalkan/dihapus) */
  isTandaTerimaSelesai?: boolean;
  /** Kunci khusus Tanda Terima: HANYA menyembunyikan faktur dari form pembuatan/edit Tanda Terima baru (tidak memblokir Delivery) */
  isTTLocked?: boolean;
  /** Kunci khusus Faktur Menyusul: HANYA dikontrol dari Konfirmasi Selesai Faktur Menyusul di Beranda */
  isFMLocked?: boolean;
  /** Status konfirmasi faktur induk ('Open' | 'Sebagian TT' | 'Final TT / Siap Kirim' | 'Aktif / Berjalan' | 'Selesai' | 'Retur Full') */
  status?:
    | 'Open'
    | 'Sebagian TT'
    | 'Final TT / Siap Kirim'
    | 'Aktif / Berjalan'
    | 'Selesai'
    | 'Retur Full'
    | string;
  /** Total nominal manual Tanda Terima aktif yang tertaut pada faktur ini */
  alokasiTT?: number;
  /** Sisa saldo faktur induk setelah dikurangi alokasi Tanda Terima (dijamin >= 0, tidak pernah minus) */
  sisaSaldoTT?: number;
  /** Alias sisa alokasi Tanda Terima aktif (disinkronkan dengan sisaSaldoTT, dijamin >= 0) */
  sisaAlokasi?: number;
  /** Alias sisa saldo faktur induk (disinkronkan dengan sisaSaldoTT, dijamin >= 0) */
  sisaSaldo?: number;
  /** Selisih lebih nominal manual Tanda Terima di atas nilai faktur asli (informasi saja, saldo faktur tetap 0) */
  excessTT?: number;
  /** Timestamp ISO saat faktur dikonfirmasi selesai secara manual */
  confirmedSelesaiAt?: string;
  /** Nama user yang mengonfirmasi faktur selesai */
  confirmedSelesaiBy?: string;
}

export function isPenjualanConfirmedSelesai(
  inv:
    | Pick<
        PenjualanItem,
        | 'isConfirmedSelesai'
        | 'isConfirmedFaktur'
        | 'ttSelesai'
        | 'isSelesai'
        | 'isTandaTerimaSelesai'
        | 'status'
      >
    | null
    | undefined
): boolean {
  if (!inv) return false;
  const st = (inv.status || '').trim().toLowerCase();
  return (
    inv.isConfirmedSelesai === true ||
    inv.isConfirmedFaktur === true ||
    inv.ttSelesai === true ||
    inv.isSelesai === true ||
    inv.isTandaTerimaSelesai === true ||
    st === 'selesai' ||
    st === 'final tt / siap kirim' ||
    st === 'final tt'
  );
}

/**
 * Returns true if this parent invoice is locked from being pulled into NEW Tanda Terima forms.
 */
export function isPenjualanTTLocked(
  inv:
    | Pick<
        PenjualanItem,
        | 'isTTLocked'
        | 'isConfirmedSelesai'
        | 'isConfirmedFaktur'
        | 'ttSelesai'
        | 'isSelesai'
        | 'isTandaTerimaSelesai'
        | 'status'
      >
    | null
    | undefined
): boolean {
  if (!inv) return false;
  if (typeof inv.isTTLocked === 'boolean') return inv.isTTLocked;
  return isPenjualanConfirmedSelesai(inv);
}

/**
 * Returns true if this parent invoice is locked from being linked in NEW Faktur Menyusul (Delivery) forms.
 * Strictly separate from `isTTLocked`.
 */
export function isPenjualanFMLocked(
  inv: Pick<PenjualanItem, 'isFMLocked'> | null | undefined
): boolean {
  if (!inv) return false;
  return inv.isFMLocked === true;
}

export const PENJUALAN_STORAGE_KEY = 'skppf_penjualan';
export const COMPANY_NAME_STORAGE_KEY = 'skppf_company_name';
export const DEFAULT_COMPANY_NAME = 'CV. Hero Sukses Makmur';

export const WILAYAH_OPTIONS = ['Poso', 'MW'] as const;

export const DIVISI_SUGGESTIONS = [
  'Unicharm',
  'Unifam',
  'ABC',
  'Mayora',
  'Nestle',
  'Wings',
  'Indofood',
  'Kapal Api',
] as const;
