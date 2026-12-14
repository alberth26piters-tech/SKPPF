export type FakturPendingManualStatus = 'Masih Pending' | 'Selesai';

export type FakturPendingStatus = 'Masih Pending' | 'Dalam Pengantaran' | 'Selesai';

export interface FakturPendingStatusRecord {
  key: string;
  noFaktur: string;
  tglSetor: string;
  status: FakturPendingManualStatus;
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  updatedAt?: string;
}

export interface FakturPendingReloadInfo {
  deliveryId: string;
  tglMuat: string;
  pic: string;
  dTeam: string;
  rit?: string;
  tglSetor?: string;
}

export interface FakturPendingRow {
  key: string;
  deliveryId: string;
  tglSetor: string;
  tglFaktur?: string;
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
  sumber: 'setoran' | 'saldo_awal';
  reloadInfo?: FakturPendingReloadInfo;
  settledReason?: 'delivery_settled' | 'retur_full' | 'manual';
  /** Nominal pending awal sebelum ditutup menjadi Rp 0 oleh Retur Full */
  originalPendingNominal?: number;
  /** Tanggal Retur Full apabila ditutup via Retur Full */
  returFullDate?: string;
}

export const FAKTUR_PENDING_STATUS_STORAGE_KEY = 'skppf_faktur_pending_status';

export function makeFakturPendingKey(noFaktur: string, tglSetor: string): string {
  return `${noFaktur.trim().toLowerCase()}::${tglSetor.trim()}`;
}
