export interface SetoranPenagihanItem {
  id: string;
  /** Link to source SetoranPengantaran deliveryId */
  deliveryId: string;
  divisi: string;
  tglSetor: string;
  pic: string;
  kas: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  /** Original Kredit amount on Setoran Pengantaran */
  kreditAwal: number;
  /** Remaining credit balance right before this collection entry */
  sisaSebelumSetor: number;
  retur: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  /** Total settled in this entry: retur + tunai + transfer + cek + aje */
  jumlahDisetor: number;
  /** Remaining balance after this entry: sisaSebelumSetor - jumlahDisetor */
  saldoAkhir: number;
}

export interface CreditInvoiceCandidate {
  deliveryId: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  tglKredit: string;
  picPengantaran: string;
  nominalKredit: number;
  totalDilunasi: number;
  sisaKredit: number;
}

export type PenagihanSettlementField = 'retur' | 'tunai' | 'transfer' | 'cek' | 'aje';

export const SETORAN_PENAGIHAN_STORAGE_KEY = 'skppf_setoran_penagihan';

export function computePelunasanTotal(
  row: Pick<SetoranPenagihanItem, 'retur' | 'tunai' | 'transfer' | 'cek' | 'aje'>
): number {
  return (
    (Number(row.retur) || 0) +
    (Number(row.tunai) || 0) +
    (Number(row.transfer) || 0) +
    (Number(row.cek) || 0) +
    (Number(row.aje) || 0)
  );
}
