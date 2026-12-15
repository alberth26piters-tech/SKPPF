import { CabangWilayah } from '../data/masterDataStorage';

export const PENERIMAAN_LAINNYA_STORAGE_KEY = 'skppf_penerimaan_lainnya';
export const PENGELUARAN_STORAGE_KEY = 'skppf_pengeluaran';

export interface PenerimaanLainnyaItem {
  id: string;
  tglSetor: string;
  divisi?: string;
  keterangan: string;
  tunai: number;
  transfer: number;
  cek: number;
  kas: string;
  cabang?: CabangWilayah;
}

export interface PengeluaranItem {
  id: string;
  tglSetor: string;
  keterangan: string;
  jumlah: number;
  kas: string;
  cabang?: CabangWilayah;
}

export function computePenerimaanLainnyaRowTotal(
  row: Pick<PenerimaanLainnyaItem, 'tunai' | 'transfer' | 'cek'>
): number {
  return (Number(row.tunai) || 0) + (Number(row.transfer) || 0) + (Number(row.cek) || 0);
}
