export type FakturPendingStatus = 'Masih Pending' | 'Selesai';

export interface FakturPendingStatusRecord {
  key: string;
  noFaktur: string;
  tglSetor: string;
  status: FakturPendingStatus;
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  updatedAt?: string;
}

export interface FakturPendingRow {
  key: string;
  deliveryId: string;
  tglSetor: string;
  pic: string;
  divisi: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlahPending: number;
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  status: FakturPendingStatus;
}

export const FAKTUR_PENDING_STATUS_STORAGE_KEY = 'skppf_faktur_pending_status';

export function makeFakturPendingKey(noFaktur: string, tglSetor: string): string {
  return `${noFaktur.trim().toLowerCase()}::${tglSetor.trim()}`;
}
