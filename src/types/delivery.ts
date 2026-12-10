export type DeliveryMode = 'reguler' | 'kanvas' | 'faktur_menyusul';

export interface DeliveryItem {
  id: string;
  /** 'reguler' (default) | 'kanvas' (induk muatan kanvas lintas hari) | 'faktur_menyusul' (kirim dulu, faktur menyusul) */
  tipePengantaran?: DeliveryMode;
  /** Penanda eksplisit baris induk muatan kanvas */
  is_kanvas?: boolean;
  /** Penanda eksplisit baris pengiriman 'Kirim Dulu (Faktur Menyusul)' yang belum ditautkan ke faktur resmi */
  is_faktur_menyusul?: boolean;
  /** Nomor Surat Jalan awal sebelum faktur resmi terbit (untuk audit trail 'Ex SJ') */
  noSuratJalanAwal?: string;
  /** Catatan jumlah / rincian barang yang dikirim (contoh: 50 Dos / 120 Koli) */
  ketBarangDikirim?: string;
  /** Penanda baris pengiriman pendukung (N Kirim -> 1 Faktur) yang nilainya dinolkan agar tidak double saldo */
  is_merged_delivery?: boolean;
  /** Nomor Faktur resmi tujuan penggabungan untuk baris pengiriman pendukung (misal: FJ-001) */
  merged_into_faktur?: string;
  /** ID baris delivery utama tempat pengiriman ini digabungkan */
  merged_into_delivery_id?: string;
  /** Wilayah Poso/MW (khususnya untuk induk muatan kanvas & kirim dulu agar sinkron ke Penjualan & Laporan LK) */
  posoMw?: string;
  /** ISO date format YYYY-MM-DD (used for Periode filter) */
  tglMuat: string;
  rit: string;
  /** ISO date format YYYY-MM-DD pulled from Penjualan */
  tglFaktur: string;
  pic: string;
  dTeam: string;
  /** Untuk mode Kanvas, menyimpan Kode / No Rekap Kanvas induk (contoh: KANVAS-001). Untuk Kirim Dulu: 'MENYUSUL' */
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  /** Untuk induk Kanvas / Kirim Dulu: Estimasi / Nilai Muatan Awal (opsional) */
  jumlah: number;
  keterangan: string;
  /** Optional metadata linked from Penjualan / Tanda Terima for downstream modules */
  divisi?: string;
  penjualanId?: string;
  noTandaTerima?: string;
  tandaTerimaId?: string;
  /** ID batch sesi import Excel/CSV untuk pelacakan & rollback */
  import_batch_id?: string;
  /** ID baris Delivery sebelumnya apabila baris ini merupakan muat ulang dari faktur Pending */
  reloadedFromDeliveryId?: string;
  /** Penanda otomatis apabila pengiriman dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai pengiriman ini */
  tutupBukuAt?: string;
}

export function isKanvasParentDelivery(
  dlv: Pick<DeliveryItem, 'tipePengantaran' | 'is_kanvas'> | null | undefined
): boolean {
  return dlv?.is_kanvas === true || dlv?.tipePengantaran === 'kanvas';
}

export function isFakturMenyusulDelivery(
  dlv: Pick<DeliveryItem, 'tipePengantaran' | 'is_faktur_menyusul'> | null | undefined
): boolean {
  return dlv?.is_faktur_menyusul === true;
}

export function isMergedDelivery(
  dlv: Pick<DeliveryItem, 'is_merged_delivery'> | null | undefined
): boolean {
  return dlv?.is_merged_delivery === true;
}

export const DELIVERY_STORAGE_KEY = 'skppf_delivery';

export const RIT_SUGGESTIONS = ['Rit 1', 'Rit 2', 'Rit 3', 'Rit 4', 'Rit 5', 'Kanvas'] as const;

export const DELIVERY_KETERANGAN_SUGGESTIONS = [
  'Dalam Pengantaran',
  'Selesai',
  'Pending / Siap Muat Ulang',
  'Terkirim',
  'Pending',
  'Retur Sebagian',
  'Toko Tutup',
  'Muatan Kanvas Lintas Hari',
] as const;
