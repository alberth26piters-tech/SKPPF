import { CabangWilayah } from '../data/masterDataStorage';

export interface SetoranPengantaranItem {
  id: string;
  deliveryId: string;
  tglSetor: string;
  tglMuat: string;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  jumlah: number;
  pending: number;
  retur: number;
  kredit: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  kas: string;
  ketPending: string;
  /** Penanda bahwa pelunasan disimpan secara ringkas 1 baris per No Tanda Terima Rekap */
  isTTRekapGrouped?: boolean;
  /** Alias eksplisit penanda baris nota gabungan / Tanda Terima Rekap */
  isRekapGroup?: boolean;
  /** ID konsisten kelompok Rekap Setoran Pengantaran (untuk pencocokan simpan & muat ulang) */
  rekapId?: string;
  /** ID dokumen Tanda Terima induk (konsisten antar simpan & muat ulang) */
  ttId?: string;
  /** Alias nomor Tanda Terima / label nota gabungan (misal SI261224295-SI261224304) */
  noTT?: string;
  /** Nomor Tanda Terima induk apabila baris ini berasal dari Tanda Terima */
  noTandaTerima?: string;
  /** Daftar nomor faktur anggota di dalam nota gabungan / Tanda Terima Rekap */
  noFakturList?: string[];
  /** Cabang asal transaksi ('PS' = Poso, 'MW' = Morowali) */
  cabang?: CabangWilayah;
  /** Penanda apabila setoran dilakukan lintas cabang melalui Jembatan Setoran (PS <-> MW) */
  isLintasCabang?: boolean;
  /** Cabang asal muatan / faktur (misal 'MW') */
  cabangAsal?: CabangWilayah;
  /** Cabang kasir / penerima setoran (misal 'PS') */
  cabangPenyetor?: CabangWilayah;
  /** ID batch sesi import (khususnya Kanvas / cascade Delivery) untuk pelacakan & rollback */
  import_batch_id?: string;
  /** Penanda otomatis apabila riwayat setoran dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai baris ini */
  tutupBukuAt?: string;
}

export const SETORAN_PENGANTARAN_STORAGE_KEY = 'skppf_setoran_pengantaran';
export const SETORAN_REKAP_MAP_STORAGE_KEY = 'skppf_setoran_rekap_map';

/**
 * Canonical per-Rekap settlement record keyed deterministically by `rekap_${noRekap}`
 * (and muatan-scoped composite key) so Rekap Gabungan rows (e.g. PL261203375, PL261203379, PL261203380)
 * always save and reload using the exact same identifier without ever resetting to 0.
 */
export interface SetoranRekapRecord {
  /** Deterministic key, e.g. `rekap_PL261203375` */
  rekapId: string;
  /** Muatan-scoped key (`rekap_PL261203375::tglMuat::pic::dTeam::rit`) */
  entryKey: string;
  noRekap: string;
  noTandaTerima: string;
  ttId?: string;
  tglSetor: string;
  tglMuat: string;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  namaToko: string;
  jumlah: number;
  fakturCount: number;
  pending: number;
  retur: number;
  kredit: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  kas: string;
  ketPending: string;
  cabang?: CabangWilayah;
  isLintasCabang?: boolean;
  cabangAsal?: CabangWilayah;
  cabangPenyetor?: CabangWilayah;
  updatedAt: string;
}

export type SetoranRekapMap = Record<string, SetoranRekapRecord>;

export type SetoranNumericField =
  | 'pending'
  | 'retur'
  | 'kredit'
  | 'tunai'
  | 'transfer'
  | 'cek'
  | 'aje';

export function computeSetoranSaldo(row: Pick<
  SetoranPengantaranItem,
  'jumlah' | 'pending' | 'retur' | 'kredit' | 'tunai' | 'transfer' | 'cek' | 'aje'
>): number {
  const totalSettled =
    (Number(row.pending) || 0) +
    (Number(row.retur) || 0) +
    (Number(row.kredit) || 0) +
    (Number(row.tunai) || 0) +
    (Number(row.transfer) || 0) +
    (Number(row.cek) || 0) +
    (Number(row.aje) || 0);

  return (Number(row.jumlah) || 0) - totalSettled;
}
