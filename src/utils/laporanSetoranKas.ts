import {
  computePenerimaanLainnyaRowTotal,
  PenerimaanLainnyaItem,
  PengeluaranItem,
} from '../types/kasTransaksi';
import { SetoranPenagihanItem } from '../types/setoranPenagihan';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';

export interface LaporanSetoranKasResult {
  // 5 Main Summary Lines
  penjTunai: number;
  piutang: number;
  transfer: number;
  pengeluaran: number;
  cek: number;
  // Final Netto Total: PENJ. TUNAI + PIUTANG - TRANSFER - PENGELUARAN + CEK
  totalNetto: number;

  // Granular Breakdowns for Audit Clarity
  pengantaranTunai: number;
  pengantaranTransfer: number;
  pengantaranCek: number;
  penagihanTunai: number;
  penagihanTransfer: number;
  penagihanCek: number;
  penerimaanLainnyaTunai: number;
  penerimaanLainnyaTransfer: number;
  penerimaanLainnyaCek: number;
  penerimaanLainnyaTotal: number;

  // Filtered Supporting Rows
  pengantaranRows: SetoranPengantaranItem[];
  penagihanRows: SetoranPenagihanItem[];
  penerimaanLainnyaRows: PenerimaanLainnyaItem[];
  pengeluaranRows: PengeluaranItem[];
}

function matchesFilter(
  rowDate: string,
  rowKas: string,
  selectedDate: string,
  selectedKas: string
): boolean {
  if (selectedDate && rowDate.trim() !== selectedDate.trim()) {
    return false;
  }
  if (selectedKas) {
    return rowKas.trim().toLowerCase() === selectedKas.trim().toLowerCase();
  }
  return true;
}

export function computeLaporanSetoranKas(params: {
  kas: string;
  tglSetor: string;
  setoranPengantaran: SetoranPengantaranItem[];
  setoranPenagihan: SetoranPenagihanItem[];
  penerimaanLainnya: PenerimaanLainnyaItem[];
  pengeluaranList: PengeluaranItem[];
}): LaporanSetoranKasResult {
  const {
    kas,
    tglSetor,
    setoranPengantaran,
    setoranPenagihan,
    penerimaanLainnya,
    pengeluaranList,
  } = params;

  // 1. Setoran Pengantaran matching Kas & Tgl Setor with cash/transfer/cek activity
  const pengantaranRows = setoranPengantaran.filter((row) => {
    if (!matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas)) {
      return false;
    }
    const tunai = Number(row.tunai) || 0;
    const transfer = Number(row.transfer) || 0;
    const cek = Number(row.cek) || 0;
    return tunai > 0 || transfer > 0 || cek > 0;
  });

  // 2. Setoran Penagihan matching Kas & Tgl Setor with cash/transfer/cek activity
  const penagihanRows = setoranPenagihan.filter((row) => {
    if (!matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas)) {
      return false;
    }
    const tunai = Number(row.tunai) || 0;
    const transfer = Number(row.transfer) || 0;
    const cek = Number(row.cek) || 0;
    return tunai > 0 || transfer > 0 || cek > 0;
  });

  // 3. Penerimaan Lainnya matching Kas & Tgl Setor with Tunai/Transfer/Cek activity
  const penerimaanLainnyaRows = penerimaanLainnya.filter(
    (row) =>
      matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas) &&
      computePenerimaanLainnyaRowTotal(row) > 0
  );

  // 4. Pengeluaran matching Kas & Tgl Setor
  const pengeluaranRows = pengeluaranList.filter(
    (row) =>
      matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas) &&
      (Number(row.jumlah) || 0) > 0
  );

  // Compute component sums
  const pengantaranTunai = pengantaranRows.reduce((sum, r) => sum + (Number(r.tunai) || 0), 0);
  const pengantaranTransfer = pengantaranRows.reduce((sum, r) => sum + (Number(r.transfer) || 0), 0);
  const pengantaranCek = pengantaranRows.reduce((sum, r) => sum + (Number(r.cek) || 0), 0);

  const penagihanTunai = penagihanRows.reduce((sum, r) => sum + (Number(r.tunai) || 0), 0);
  const penagihanTransfer = penagihanRows.reduce((sum, r) => sum + (Number(r.transfer) || 0), 0);
  const penagihanCek = penagihanRows.reduce((sum, r) => sum + (Number(r.cek) || 0), 0);

  const penerimaanLainnyaTunai = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + (Number(r.tunai) || 0),
    0
  );
  const penerimaanLainnyaTransfer = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + (Number(r.transfer) || 0),
    0
  );
  const penerimaanLainnyaCek = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + (Number(r.cek) || 0),
    0
  );
  const penerimaanLainnyaTotal =
    penerimaanLainnyaTunai + penerimaanLainnyaTransfer + penerimaanLainnyaCek;

  // 5 Summary Lines according to SKPPF accounting rules:
  // - PENJ. TUNAI = Tunai + Transfer (Setoran Pengantaran)
  // - PIUTANG     = Tunai + Transfer (Setoran Penagihan) + Tunai + Transfer (Penerimaan Lainnya)
  // - TRANSFER    = Transfer (Pengantaran + Penagihan + Penerimaan Lainnya)
  // - PENGELUARAN = Jumlah (Pengeluaran)
  // - CEK         = Cek (Pengantaran + Penagihan + Penerimaan Lainnya)
  const penjTunai = pengantaranTunai + pengantaranTransfer;
  const piutang =
    penagihanTunai + penagihanTransfer + penerimaanLainnyaTunai + penerimaanLainnyaTransfer;
  const transfer = pengantaranTransfer + penagihanTransfer + penerimaanLainnyaTransfer;
  const pengeluaran = pengeluaranRows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);
  const cek = pengantaranCek + penagihanCek + penerimaanLainnyaCek;

  // Exact Netto Formula:
  // Total = PENJ. TUNAI + PIUTANG - TRANSFER - PENGELUARAN + CEK
  const totalNetto = penjTunai + piutang - transfer - pengeluaran + cek;

  return {
    penjTunai,
    piutang,
    transfer,
    pengeluaran,
    cek,
    totalNetto,
    pengantaranTunai,
    pengantaranTransfer,
    pengantaranCek,
    penagihanTunai,
    penagihanTransfer,
    penagihanCek,
    penerimaanLainnyaTunai,
    penerimaanLainnyaTransfer,
    penerimaanLainnyaCek,
    penerimaanLainnyaTotal,
    pengantaranRows,
    penagihanRows,
    penerimaanLainnyaRows,
    pengeluaranRows,
  };
}

/**
 * Find the most recent Tgl Setor that has at least one transaction matching the selected Kas
 */
export function findLatestTransactionDate(params: {
  kas: string;
  setoranPengantaran: SetoranPengantaranItem[];
  setoranPenagihan: SetoranPenagihanItem[];
  penerimaanLainnya: PenerimaanLainnyaItem[];
  pengeluaranList: PengeluaranItem[];
}): string | null {
  const { kas, setoranPengantaran, setoranPenagihan, penerimaanLainnya, pengeluaranList } = params;
  const dates: string[] = [];

  const kasMatches = (rowKas: string) =>
    !kas || rowKas.trim().toLowerCase() === kas.trim().toLowerCase();

  setoranPengantaran.forEach((r) => {
    if (
      r.tglSetor &&
      kasMatches(r.kas || '') &&
      ((Number(r.tunai) || 0) > 0 || (Number(r.transfer) || 0) > 0 || (Number(r.cek) || 0) > 0)
    ) {
      dates.push(r.tglSetor.trim());
    }
  });

  setoranPenagihan.forEach((r) => {
    if (
      r.tglSetor &&
      kasMatches(r.kas || '') &&
      ((Number(r.tunai) || 0) > 0 || (Number(r.transfer) || 0) > 0 || (Number(r.cek) || 0) > 0)
    ) {
      dates.push(r.tglSetor.trim());
    }
  });

  penerimaanLainnya.forEach((r) => {
    if (r.tglSetor && kasMatches(r.kas || '') && computePenerimaanLainnyaRowTotal(r) > 0) {
      dates.push(r.tglSetor.trim());
    }
  });

  pengeluaranList.forEach((r) => {
    if (r.tglSetor && kasMatches(r.kas || '') && (Number(r.jumlah) || 0) > 0) {
      dates.push(r.tglSetor.trim());
    }
  });

  if (dates.length === 0) return null;
  dates.sort((a, b) => b.localeCompare(a));
  return dates[0];
}
