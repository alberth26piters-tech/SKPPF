import { CabangWilayah } from '../data/masterDataStorage';

export interface SetoranPenagihanItem {
  id: string;
  /** Link to source SetoranPengantaran deliveryId */
  deliveryId: string;
  divisi: string;
  tglSetor: string;
  /** Optional invoice date (ISO YYYY-MM-DD) for display under No Faktur */
  tglFaktur?: string;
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
  /** Additional notes / BKM number */
  keterangan?: string;
  /** Optional Tanda Terima number if credit originated from a Tanda Terima */
  noTandaTerima?: string;
  /** Penanda bahwa pelunasan disimpan secara ringkas 1 baris per No Tanda Terima Rekap */
  isTTRekapGrouped?: boolean;
  /** ID sesi pembayaran batch untuk 1 baris Tanda Terima Rekap (mendukung cicilan lintas tanggal) */
  rekapGroupId?: string;
  /** Cabang asal faktur kredit ('PS' | 'MW') */
  cabang?: CabangWilayah;
  /** True apabila pelunasan dilakukan lintas cabang melalui Jembatan Setoran */
  isLintasCabang?: boolean;
  /** Cabang asal piutang / faktur */
  cabangAsal?: CabangWilayah;
  /** Cabang penerima setoran */
  cabangPenyetor?: CabangWilayah;
  /** Penanda otomatis apabila riwayat setoran dibawa sebagai Saldo Awal setelah Tutup Buku */
  saldoAwalPeriode?: string;
  /** Timestamp ISO saat Tutup Buku menandai baris ini */
  tutupBukuAt?: string;
  /** ID dokumen Retur Full apabila pelunasan otomatis dibuat oleh fitur Retur Full */
  returFullId?: string;
}

export interface CreditInvoiceCandidate {
  deliveryId: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  noTandaTerima?: string;
  tglFaktur?: string;
  namaToko: string;
  tglKredit: string;
  picPengantaran: string;
  nominalKredit: number;
  totalDilunasi: number;
  sisaKredit: number;
  /** Cabang operasional pemilik piutang/kredit ('PS' | 'MW') */
  cabang?: CabangWilayah;
  /** True apabila faktur kredit berasal dari Tanda Terima / setoran lintas cabang */
  isLintasCabang?: boolean;
  /** Cabang asal faktur asli jika berbeda dari cabang operasional (misal 'MW') */
  cabangAsal?: CabangWilayah;
  /** True apabila kandidat ini merupakan 1 baris ringkas Tanda Terima Rekap */
  isTTRekap?: boolean;
  /** Jumlah faktur induk di dalam Tanda Terima Rekap */
  fakturCount?: number;
  /** Daftar nomor faktur induk di dalam Tanda Terima Rekap */
  memberFakturs?: string[];
  /** Rincian kandidat kredit per deliveryId untuk distribusi pelunasan otomatis */
  memberCredits?: CreditInvoiceCandidate[];
}

export type PenagihanSettlementField = 'retur' | 'tunai' | 'transfer' | 'cek' | 'aje';

export const SETORAN_PENAGIHAN_STORAGE_KEY = 'skppf_setoran_penagihan';

export function getPenagihanTagihanNominal(
  row: Pick<SetoranPenagihanItem, 'sisaSebelumSetor' | 'kreditAwal'>
): number {
  const sisa = Number(row.sisaSebelumSetor);
  if (Number.isFinite(sisa) && sisa > 0) return sisa;
  const awal = Number(row.kreditAwal);
  return Number.isFinite(awal) && awal > 0 ? awal : 0;
}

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
