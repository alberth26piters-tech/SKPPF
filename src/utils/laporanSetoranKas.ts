import {
  computePenerimaanLainnyaRowTotal,
  PenerimaanLainnyaItem,
  PengeluaranItem,
} from '../types/kasTransaksi';
import { SetoranPenagihanItem } from '../types/setoranPenagihan';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import { toCleanNumber } from './format';
import { sortByNoRekapAndNoFaktur } from './sortSetoran';

export interface LaporanSetoranKasResult {
  // 5 Main Summary Lines
  penjTunai: number;
  piutang: number;
  transfer: number;
  pengeluaran: number;
  cek: number;
  // Final Netto Total: (PENJ. TUNAI + PIUTANG) - TRANSFER - PENGELUARAN + CEK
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

function normalizeDateKey(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';

  // ISO YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss...
  const isoPrefix = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (isoPrefix) {
    return `${isoPrefix[1]}-${isoPrefix[2].padStart(2, '0')}-${isoPrefix[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  return s;
}

function matchesFilter(
  rowDate: string,
  rowKas: string,
  selectedDate: string,
  selectedKas: string
): boolean {
  const targetDate = normalizeDateKey(selectedDate);
  if (targetDate && normalizeDateKey(rowDate) !== targetDate) {
    return false;
  }
  if (selectedKas.trim()) {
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
  const pengantaranRows = sortByNoRekapAndNoFaktur(
    setoranPengantaran.filter((row) => {
      if (!matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas)) {
        return false;
      }
      const tunai = toCleanNumber(row.tunai);
      const transfer = toCleanNumber(row.transfer);
      const cek = toCleanNumber(row.cek);
      return tunai > 0 || transfer > 0 || cek > 0;
    })
  );

  // 2. Setoran Penagihan matching Kas & Tgl Setor with cash/transfer/cek activity
  const penagihanRows = sortByNoRekapAndNoFaktur(
    setoranPenagihan.filter((row) => {
      if (!matchesFilter(row.tglSetor || '', row.kas || '', tglSetor, kas)) {
        return false;
      }
      const tunai = toCleanNumber(row.tunai);
      const transfer = toCleanNumber(row.transfer);
      const cek = toCleanNumber(row.cek);
      return tunai > 0 || transfer > 0 || cek > 0;
    })
  );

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
      toCleanNumber(row.jumlah) > 0
  );

  // Compute component sums
  const pengantaranTunai = pengantaranRows.reduce((sum, r) => sum + toCleanNumber(r.tunai), 0);
  const pengantaranTransfer = pengantaranRows.reduce(
    (sum, r) => sum + toCleanNumber(r.transfer),
    0
  );
  const pengantaranCek = pengantaranRows.reduce((sum, r) => sum + toCleanNumber(r.cek), 0);

  const penagihanTunai = penagihanRows.reduce((sum, r) => sum + toCleanNumber(r.tunai), 0);
  const penagihanTransfer = penagihanRows.reduce((sum, r) => sum + toCleanNumber(r.transfer), 0);
  const penagihanCek = penagihanRows.reduce((sum, r) => sum + toCleanNumber(r.cek), 0);

  const penerimaanLainnyaTunai = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + toCleanNumber(r.tunai),
    0
  );
  const penerimaanLainnyaTransfer = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + toCleanNumber(r.transfer),
    0
  );
  const penerimaanLainnyaCek = penerimaanLainnyaRows.reduce(
    (sum, r) => sum + toCleanNumber(r.cek),
    0
  );
  const penerimaanLainnyaTotal =
    penerimaanLainnyaTunai + penerimaanLainnyaTransfer + penerimaanLainnyaCek;

  // 5 Summary Lines according to SKPPF operational accounting formulas:
  // 1. PENJ. TUNAI = Tunai(Pengantaran) + Transfer(Pengantaran) + Tunai(Penerimaan Lainnya) + Transfer(Penerimaan Lainnya)
  // 2. PIUTANG     = Tunai(Penagihan) + Transfer(Penagihan)
  // 3. TRANSFER    = Transfer(Pengantaran) + Transfer(Penagihan) + Transfer(Penerimaan Lainnya)
  // 4. PENGELUARAN = Jumlah(Pengeluaran)
  // 5. CEK         = Cek(Pengantaran) + Cek(Penagihan)
  const penjTunai =
    pengantaranTunai + pengantaranTransfer + penerimaanLainnyaTunai + penerimaanLainnyaTransfer;
  const piutang = penagihanTunai + penagihanTransfer;
  const transfer = pengantaranTransfer + penagihanTransfer + penerimaanLainnyaTransfer;
  const pengeluaran = pengeluaranRows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);
  const cek = pengantaranCek + penagihanCek;

  // Exact Netto Formula:
  // Total = (PENJ. TUNAI + PIUTANG) - TRANSFER - PENGELUARAN + CEK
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
    !kas.trim() || rowKas.trim().toLowerCase() === kas.trim().toLowerCase();

  setoranPengantaran.forEach((r) => {
    const normDate = normalizeDateKey(r.tglSetor);
    if (
      normDate &&
      kasMatches(r.kas || '') &&
      (toCleanNumber(r.tunai) > 0 || toCleanNumber(r.transfer) > 0 || toCleanNumber(r.cek) > 0)
    ) {
      dates.push(normDate);
    }
  });

  setoranPenagihan.forEach((r) => {
    const normDate = normalizeDateKey(r.tglSetor);
    if (
      normDate &&
      kasMatches(r.kas || '') &&
      (toCleanNumber(r.tunai) > 0 || toCleanNumber(r.transfer) > 0 || toCleanNumber(r.cek) > 0)
    ) {
      dates.push(normDate);
    }
  });

  penerimaanLainnya.forEach((r) => {
    const normDate = normalizeDateKey(r.tglSetor);
    if (normDate && kasMatches(r.kas || '') && computePenerimaanLainnyaRowTotal(r) > 0) {
      dates.push(normDate);
    }
  });

  pengeluaranList.forEach((r) => {
    const normDate = normalizeDateKey(r.tglSetor);
    if (normDate && kasMatches(r.kas || '') && toCleanNumber(r.jumlah) > 0) {
      dates.push(normDate);
    }
  });

  if (dates.length === 0) return null;
  dates.sort((a, b) => b.localeCompare(a));
  return dates[0];
}
