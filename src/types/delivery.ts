import { CabangWilayah } from '../data/masterDataStorage';

export type DeliveryMode = 'reguler' | 'kanvas' | 'faktur_menyusul';

export interface DeliveryItem {
  id: string;
  /** 'reguler' (default) | 'kanvas' (induk muatan kanvas lintas hari) | 'faktur_menyusul' (kirim dulu, faktur menyusul) */
  tipePengantaran?: DeliveryMode;
  /** Penanda eksplisit baris induk muatan kanvas */
  is_kanvas?: boolean;
  /** Penanda eksplisit baris pengiriman 'Kirim Dulu (Faktur Menyusul)' yang belum ditautkan ke faktur resmi */
  is_faktur_menyusul?: boolean;
  /** Penanda bahwa baris pengiriman berasal dari Surat Jalan / Faktur Menyusul (kompatibel web & desktop) */
  isFakturMenyusul?: boolean;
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
  /** Cabang operasional pengantaran ('PS' = Poso, 'MW' = Morowali) */
  cabang?: CabangWilayah;
  /** Penanda bahwa baris delivery ini berasal dari Tanda Terima pecahan lintas cabang */
  isLintasCabang?: boolean;
  /** Cabang asal faktur penjualan jika lintas cabang (misal 'MW') */
  cabangAsal?: CabangWilayah;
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
  /** Penanda bahwa baris ini berasal dari pengiriman 'Faktur Menyusul' agar tautan tetap dapat diedit/dilepas */
  was_faktur_menyusul?: boolean;
  /** Kode sementara MENYUSUL awal sebelum ditautkan (dipakai ulang jika tautan dilepas) */
  original_menyusul_no_faktur?: string;
  /** Nama toko awal saat input Faktur Menyusul */
  original_nama_toko_menyusul?: string;
  /** Area awal saat input Faktur Menyusul */
  original_area_menyusul?: string;
  /** Divisi awal saat input Faktur Menyusul */
  original_divisi_menyusul?: string;
  /** Estimasi nilai awal saat input Faktur Menyusul */
  original_jumlah_menyusul?: number;
  /** Penanda otomatis apabila pengiriman dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai pengiriman ini */
  tutupBukuAt?: string;
  /** Penanda konfirmasi manual bahwa pengiriman Faktur Menyusul ini sudah selesai */
  isConfirmedSelesai?: boolean;
  /** Status konfirmasi pengiriman ('Aktif / Berjalan' | 'Selesai') */
  status?: 'Aktif / Berjalan' | 'Selesai' | string;
  /** Timestamp ISO saat pengiriman dikonfirmasi selesai */
  confirmedSelesaiAt?: string;
  /** Nama user yang mengonfirmasi pengiriman selesai */
  confirmedSelesaiBy?: string;
}

export function isKanvasParentDelivery(
  dlv: Pick<DeliveryItem, 'tipePengantaran' | 'is_kanvas'> | null | undefined
): boolean {
  return dlv?.is_kanvas === true || dlv?.tipePengantaran === 'kanvas';
}

function hasOfficialNoFaktur(noFaktur: string | undefined): boolean {
  const clean = (noFaktur ?? '').trim();
  if (!clean || clean === '-') return false;
  if (clean.toUpperCase().startsWith('MENYUSUL-')) return false;
  return true;
}

export function isFakturMenyusulDelivery(
  dlv:
    | Pick<DeliveryItem, 'tipePengantaran' | 'is_faktur_menyusul' | 'isFakturMenyusul' | 'noFaktur'>
    | null
    | undefined
): boolean {
  if (!dlv) return false;
  if (dlv.is_faktur_menyusul === true) return true;
  if (dlv.isFakturMenyusul === true && !hasOfficialNoFaktur(dlv.noFaktur)) return true;
  if (dlv.tipePengantaran === 'faktur_menyusul' && !hasOfficialNoFaktur(dlv.noFaktur)) {
    return true;
  }
  return false;
}

export function isMergedDelivery(
  dlv: Pick<DeliveryItem, 'is_merged_delivery'> | null | undefined
): boolean {
  return dlv?.is_merged_delivery === true;
}

/**
 * Returns true ONLY if a Delivery row originated from "Faktur Menyusul / Surat Jalan"
 * and has already been linked to an official invoice (regular deliveries entered with
 * an official invoice from the start always return false).
 */
export function isLinkedFromFakturMenyusul(
  dlv:
    | Pick<
        DeliveryItem,
        | 'id'
        | 'tipePengantaran'
        | 'is_kanvas'
        | 'is_faktur_menyusul'
        | 'isFakturMenyusul'
        | 'is_merged_delivery'
        | 'was_faktur_menyusul'
        | 'noFaktur'
        | 'noSuratJalanAwal'
        | 'ketBarangDikirim'
        | 'keterangan'
      >
    | null
    | undefined
): boolean {
  if (!dlv) return false;
  if (isFakturMenyusulDelivery(dlv) || isKanvasParentDelivery(dlv)) return false;
  if (!hasOfficialNoFaktur(dlv.noFaktur)) return false;
  if (dlv.was_faktur_menyusul === true) return true;
  if (dlv.isFakturMenyusul === true) return true;
  if (isMergedDelivery(dlv)) return true;
  if ((dlv.noSuratJalanAwal ?? '').trim().length > 0) return true;
  if ((dlv.ketBarangDikirim ?? '').trim().length > 0) return true;
  if (dlv.id.startsWith('dlv-split-')) return true;
  const ket = (dlv.keterangan ?? '').trim();
  if (/(ex\s+sj:|ex\s+kirim\s+dulu|gabungan\s+\d+\s+kirim)/i.test(ket)) return true;
  return false;
}

export function isDeliveryConfirmedSelesai(
  dlv: Pick<DeliveryItem, 'isConfirmedSelesai' | 'status'> | null | undefined
): boolean {
  if (!dlv) return false;
  return dlv.isConfirmedSelesai === true || dlv.status === 'Selesai';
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
