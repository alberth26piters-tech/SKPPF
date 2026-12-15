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
  /** Nomor Tanda Terima induk apabila baris ini berasal dari Tanda Terima */
  noTandaTerima?: string;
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
