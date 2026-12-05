import * as XLSX from 'xlsx';
import { AuditGapItem, OverdueDeliveryItem } from '../types/audit';
import { DeliveryItem } from '../types/delivery';
import { PenerimaanLainnyaItem, PengeluaranItem } from '../types/kasTransaksi';
import { DTeamKpiSummary } from '../types/kpiDTeam';
import {
  COMPANY_NAME_STORAGE_KEY,
  DEFAULT_COMPANY_NAME,
  PenjualanItem,
} from '../types/penjualan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import {
  computePelunasanTotal,
  getPenagihanTagihanNominal,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import { formatDateDDMMYYYY, getTodayISO } from './format';
import { LaporanLKRow } from './laporanLK';
import { LaporanSetoranKasResult } from './laporanSetoranKas';
import { SetoranMuatanSummary } from './setoranMuatan';

function getCompanyName(): string {
  try {
    const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // fallback default
  }
  return DEFAULT_COMPANY_NAME;
}

function formatPeriodeLabel(startDate: string, endDate: string): string {
  if (startDate && endDate) {
    return `${formatDateDDMMYYYY(startDate)} s/d ${formatDateDDMMYYYY(endDate)}`;
  }
  if (startDate) return `Mulai ${formatDateDDMMYYYY(startDate)}`;
  if (endDate) return `Sampai ${formatDateDDMMYYYY(endDate)}`;
  return 'Semua Periode';
}

export function exportPenjualanToExcel(
  rows: PenjualanItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);
  const filterInfo = [
    `Periode: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA PENJUALAN (SKPPF)'],
    [filterInfo],
    [],
    ['Poso/MW', 'Divisi', 'Tgl Faktur', 'No Rekap', 'No Faktur', 'Nama Toko', 'Area', 'Jumlah'],
    ...rows.map((r) => [
      r.posoMw,
      r.divisi,
      formatDateDDMMYYYY(r.tglFaktur),
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      r.area,
      Number(r.jumlah) || 0,
    ]),
    ['', '', '', '', '', '', `Total (${rows.length} Faktur)`, totalJumlah],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 28 },
    { wch: 18 },
    { wch: 16 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Penjualan');
  XLSX.writeFile(wb, `Export_Penjualan_${getTodayISO()}.xlsx`);
}

export function exportDeliveryToExcel(
  rows: DeliveryItem[],
  meta: { searchQuery: string; startDate: string; endDate: string; ritFilter: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);
  const filterInfo = [
    `Periode Tgl Muat: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    `Rit: ${meta.ritFilter || 'Semua Rit'}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA DELIVERY (SKPPF)'],
    [filterInfo],
    [],
    [
      'Tgl Muat',
      'Rit',
      'Tgl Faktur',
      'PIC',
      'D Team',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Area',
      'Jumlah',
      'Keterangan',
    ],
    ...rows.map((r) => [
      formatDateDDMMYYYY(r.tglMuat),
      r.rit,
      formatDateDDMMYYYY(r.tglFaktur),
      r.pic,
      r.dTeam,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      r.area,
      Number(r.jumlah) || 0,
      r.keterangan || '',
    ]),
    ['', '', '', '', '', '', '', '', `Total (${rows.length} Faktur)`, totalJumlah, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 10 },
    { wch: 13 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Delivery');
  XLSX.writeFile(wb, `Export_Delivery_${getTodayISO()}.xlsx`);
}

export function exportSetoranPengantaranToExcel(
  rows: SetoranPengantaranItem[],
  meta: {
    tglSetor: string;
    tglMuat: string;
    pic: string;
    dTeam: string;
    rit: string;
    divisi: string;
  }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.jumlah += Number(r.jumlah) || 0;
      acc.pending += Number(r.pending) || 0;
      acc.retur += Number(r.retur) || 0;
      acc.kredit += Number(r.kredit) || 0;
      acc.tunai += Number(r.tunai) || 0;
      acc.transfer += Number(r.transfer) || 0;
      acc.cek += Number(r.cek) || 0;
      acc.aje += Number(r.aje) || 0;
      acc.saldo += computeSetoranSaldo(r);
      return acc;
    },
    {
      jumlah: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
    }
  );

  const filterLine1 = `Tgl Setor: ${meta.tglSetor ? formatDateDDMMYYYY(meta.tglSetor) : '-'} | Tgl Muat: ${meta.tglMuat ? formatDateDDMMYYYY(meta.tglMuat) : '-'} | PIC: ${meta.pic || 'Semua PIC'}`;
  const filterLine2 = `D Team: ${meta.dTeam || 'Semua D Team'} | Rit: ${meta.rit || 'Semua Rit'} | Divisi: ${meta.divisi || 'Semua Divisi'}`;

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['SETORAN PENGANTARAN (SKPPF)'],
    [filterLine1],
    [filterLine2],
    [],
    [
      'Divisi',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Jumlah',
      'Pending',
      'Retur',
      'Kredit',
      'Tunai',
      'Transfer',
      'Cek',
      'Aje',
      'Saldo',
      'Kas',
      'Ket Pending',
    ],
    ...rows.map((r) => [
      r.divisi,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      Number(r.jumlah) || 0,
      Number(r.pending) || 0,
      Number(r.retur) || 0,
      Number(r.kredit) || 0,
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      Number(r.aje) || 0,
      computeSetoranSaldo(r),
      r.kas || '',
      r.ketPending || '',
    ]),
    [
      '',
      '',
      '',
      `Total (${rows.length} Faktur)`,
      totals.jumlah,
      totals.pending,
      totals.retur,
      totals.kredit,
      totals.tunai,
      totals.transfer,
      totals.cek,
      totals.aje,
      totals.saldo,
      '',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 12 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Setoran Pengantaran');
  XLSX.writeFile(wb, `Export_Setoran_Pengantaran_${getTodayISO()}.xlsx`);
}

export function exportSetoranPenagihanToExcel(
  rows: SetoranPenagihanItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      const jumlahTagihan = getPenagihanTagihanNominal(r);
      const disetor = computePelunasanTotal(r);
      const saldo = jumlahTagihan - disetor;
      acc.jumlahTagihan += jumlahTagihan;
      acc.retur += Number(r.retur) || 0;
      acc.tunai += Number(r.tunai) || 0;
      acc.transfer += Number(r.transfer) || 0;
      acc.cek += Number(r.cek) || 0;
      acc.aje += Number(r.aje) || 0;
      acc.saldo += saldo;
      return acc;
    },
    { jumlahTagihan: 0, retur: 0, tunai: 0, transfer: 0, cek: 0, aje: 0, saldo: 0 }
  );

  const filterInfo = [
    `Periode Tgl Setor: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['SETORAN PENAGIHAN - NOTA KREDIT (SKPPF)'],
    [filterInfo],
    [],
    [
      'Divisi',
      'Tgl Setor',
      'PIC',
      'No Faktur',
      'Nama Toko',
      'Jumlah Faktur',
      'Retur',
      'Tunai',
      'Transfer',
      'Cek',
      'Aje',
      'Saldo',
      'Kas',
      'Keterangan',
    ],
    ...rows.map((r) => {
      const jumlahTagihan = getPenagihanTagihanNominal(r);
      const disetor = computePelunasanTotal(r);
      const saldo = jumlahTagihan - disetor;
      return [
        r.divisi,
        formatDateDDMMYYYY(r.tglSetor),
        r.pic,
        r.noFaktur,
        r.namaToko,
        jumlahTagihan,
        Number(r.retur) || 0,
        Number(r.tunai) || 0,
        Number(r.transfer) || 0,
        Number(r.cek) || 0,
        Number(r.aje) || 0,
        saldo,
        r.kas || '',
        r.keterangan || '',
      ];
    }),
    [
      '',
      '',
      '',
      '',
      `Total (${rows.length} Faktur)`,
      totals.jumlahTagihan,
      totals.retur,
      totals.tunai,
      totals.transfer,
      totals.cek,
      totals.aje,
      totals.saldo,
      '',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 26 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 24 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Setoran Penagihan');
  XLSX.writeFile(wb, `Export_Setoran_Penagihan_${getTodayISO()}.xlsx`);
}

export function exportLaporanSetoranPengantaranToExcel(
  rows: SetoranPengantaranItem[],
  meta: {
    tglSetorStart: string;
    tglSetorEnd: string;
    tglMuatStart: string;
    tglMuatEnd: string;
    pic: string;
    dTeam: string;
    rit: string;
    divisi: string;
  }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.jumlah += Number(r.jumlah) || 0;
      acc.pending += Number(r.pending) || 0;
      acc.retur += Number(r.retur) || 0;
      acc.kredit += Number(r.kredit) || 0;
      acc.tunai += Number(r.tunai) || 0;
      acc.transfer += Number(r.transfer) || 0;
      acc.cek += Number(r.cek) || 0;
      acc.aje += Number(r.aje) || 0;
      acc.saldo += computeSetoranSaldo(r);
      return acc;
    },
    {
      jumlah: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
    }
  );

  const filterLine1 = `Periode Tgl Setor: ${formatPeriodeLabel(meta.tglSetorStart, meta.tglSetorEnd)} | Periode Tgl Muat: ${formatPeriodeLabel(meta.tglMuatStart, meta.tglMuatEnd)}`;
  const filterLine2 = `PIC: ${meta.pic || 'Semua PIC'} | D Team: ${meta.dTeam || 'Semua D Team'} | Rit: ${meta.rit || 'Semua Rit'} | Divisi: ${meta.divisi || 'Semua Divisi'}`;

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LAPORAN SETORAN PENGANTARAN (SKPPF)'],
    [filterLine1],
    [filterLine2],
    [],
    [
      'Divisi',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Jumlah',
      'Pending',
      'Retur',
      'Kredit',
      'Tunai',
      'Transfer',
      'Cek',
      'Aje',
      'Saldo',
      'Kas',
      'Ket Pending',
    ],
    ...rows.map((r) => [
      r.divisi,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      Number(r.jumlah) || 0,
      Number(r.pending) || 0,
      Number(r.retur) || 0,
      Number(r.kredit) || 0,
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      Number(r.aje) || 0,
      computeSetoranSaldo(r),
      r.kas || '',
      r.ketPending || '',
    ]),
    [
      '',
      '',
      '',
      `Total (${rows.length} Faktur)`,
      totals.jumlah,
      totals.pending,
      totals.retur,
      totals.kredit,
      totals.tunai,
      totals.transfer,
      totals.cek,
      totals.aje,
      totals.saldo,
      '',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 12 },
    { wch: 26 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lap Setoran Pengantaran');
  XLSX.writeFile(wb, `Laporan_Setoran_Pengantaran_${getTodayISO()}.xlsx`);
}

export function exportLaporanSetoranPenagihanToExcel(
  rows: SetoranPenagihanItem[],
  meta: {
    tglSetorStart: string;
    tglSetorEnd: string;
    pic: string;
    divisi: string;
    kas: string;
  }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      const jumlahTagihan = Number(r.sisaSebelumSetor) || 0;
      const disetor = computePelunasanTotal(r);
      const saldo = jumlahTagihan - disetor;
      acc.jumlahTagihan += jumlahTagihan;
      acc.retur += Number(r.retur) || 0;
      acc.tunai += Number(r.tunai) || 0;
      acc.transfer += Number(r.transfer) || 0;
      acc.cek += Number(r.cek) || 0;
      acc.aje += Number(r.aje) || 0;
      acc.saldo += saldo;
      return acc;
    },
    { jumlahTagihan: 0, retur: 0, tunai: 0, transfer: 0, cek: 0, aje: 0, saldo: 0 }
  );

  const filterLine = [
    `Periode Tgl Setor: ${formatPeriodeLabel(meta.tglSetorStart, meta.tglSetorEnd)}`,
    `PIC: ${meta.pic || 'Semua PIC'}`,
    `Divisi: ${meta.divisi || 'Semua Divisi'}`,
    `Kas: ${meta.kas || 'Semua Kas'}`,
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LAPORAN SETORAN PENAGIHAN (SKPPF)'],
    [filterLine],
    [],
    [
      'Tgl Setor',
      'PIC',
      'Divisi',
      'No Faktur',
      'Nama Toko',
      'Jumlah Tagihan',
      'Retur',
      'Tunai',
      'Transfer',
      'Cek',
      'Aje',
      'Saldo',
      'Kas',
    ],
    ...rows.map((r) => {
      const jumlahTagihan = Number(r.sisaSebelumSetor) || 0;
      const disetor = computePelunasanTotal(r);
      const saldo = jumlahTagihan - disetor;
      return [
        formatDateDDMMYYYY(r.tglSetor),
        r.pic,
        r.divisi,
        r.noFaktur,
        r.namaToko,
        jumlahTagihan,
        Number(r.retur) || 0,
        Number(r.tunai) || 0,
        Number(r.transfer) || 0,
        Number(r.cek) || 0,
        Number(r.aje) || 0,
        saldo,
        r.kas || '',
      ];
    }),
    [
      '',
      '',
      '',
      '',
      `Total (${rows.length} Faktur)`,
      totals.jumlahTagihan,
      totals.retur,
      totals.tunai,
      totals.transfer,
      totals.cek,
      totals.aje,
      totals.saldo,
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 26 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Lap Setoran Penagihan');
  XLSX.writeFile(wb, `Laporan_Setoran_Penagihan_${getTodayISO()}.xlsx`);
}

export function exportLaporanLKToExcel(
  rows: LaporanLKRow[],
  meta: {
    posoMw?: string;
    divisi: string;
    startDate: string;
    endDate: string;
    noFaktur: string;
    noRekap: string;
    status: string;
  }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);

  const filterLine1 = [
    `Poso/MW: ${meta.posoMw || 'Semua Wilayah'}`,
    `Divisi: ${meta.divisi || 'Semua Divisi'}`,
    `Periode Tgl Faktur: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    `Status: ${meta.status || 'Semua Status'}`,
  ].join(' | ');

  const filterLine2 = [
    `No Faktur: ${meta.noFaktur.trim() || 'Semua'}`,
    `No Rekap: ${meta.noRekap.trim() || 'Semua'}`,
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LAPORAN LK - KONTROL STATUS FAKTUR (SKPPF)'],
    [filterLine1],
    [filterLine2],
    [],
    [
      'Poso/MW',
      'Divisi',
      'Tgl Faktur',
      'Tgl Tanda Terima',
      'No Tanda Terima',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Area',
      'Jumlah',
      'Status',
    ],
    ...rows.map((r) => [
      r.posoMw || '-',
      r.divisi,
      r.tglFaktur ? formatDateDDMMYYYY(r.tglFaktur) : '-',
      r.tglTandaTerima ? formatDateDDMMYYYY(r.tglTandaTerima) : '-',
      r.noTandaTerima || '-',
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      r.area,
      Number(r.jumlah) || 0,
      r.status,
    ]),
    ['', '', '', '', '', '', '', '', `Total (${rows.length} Faktur)`, totalJumlah, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 14 },
    { wch: 13 },
    { wch: 16 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 16 },
    { wch: 16 },
    { wch: 28 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan LK');
  XLSX.writeFile(wb, `Export_Laporan_LK_${getTodayISO()}.xlsx`);
}

export function exportLaporanSetoranKasToExcel(
  result: LaporanSetoranKasResult,
  meta: { kas: string; tglSetor: string }
): void {
  const kasLabel = meta.kas || 'Semua Kas';
  const tglLabel = meta.tglSetor ? formatDateDDMMYYYY(meta.tglSetor) : 'Semua Tanggal';

  const wb = XLSX.utils.book_new();

  // Sheet 1: Ringkasan Rekapitulasi Setoran Kas
  const summarySheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LAPORAN SETORAN KAS HARIAN (SKPPF)'],
    [`Pos Kas: ${kasLabel} | Tgl Setor: ${tglLabel}`],
    [],
    ['Komponen', 'Operasi', 'Sumber / Keterangan', 'Nominal (Rp)'],
    [
      'PENJ. TUNAI',
      '(+)',
      `Setoran Pengantaran (Tunai + Transfer) — ${result.pengantaranRows.length} transaksi`,
      result.penjTunai,
    ],
    [
      'PIUTANG',
      '(+)',
      `Setoran Penagihan (Tunai + Transfer)${result.penerimaanLainnyaTotal > 0 ? ' + Penerimaan Lainnya' : ''} — ${result.penagihanRows.length + result.penerimaanLainnyaRows.length} transaksi`,
      result.piutang,
    ],
    [
      'TRANSFER',
      '(-)',
      'Total Transfer gabungan Setoran Pengantaran + Setoran Penagihan (masuk bank)',
      result.transfer,
    ],
    [
      'PENGELUARAN',
      '(-)',
      `Total Pengeluaran kas — ${result.pengeluaranRows.length} transaksi`,
      result.pengeluaran,
    ],
    [
      'CEK',
      '(+)',
      'Total Cek gabungan Setoran Pengantaran + Setoran Penagihan',
      result.cek,
    ],
    [],
    [
      'Total',
      '(=)',
      'PENJ. TUNAI + PIUTANG - TRANSFER - PENGELUARAN + CEK',
      result.totalNetto,
    ],
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summarySheetData);
  wsSummary['!cols'] = [{ wch: 18 }, { wch: 10 }, { wch: 56 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap Setoran Kas');

  // Sheet 2: Rincian Setoran Pengantaran
  const pengantaranSheetData: (string | number)[][] = [
    [getCompanyName()],
    ['RINCIAN SETORAN PENGANTARAN — LAPORAN SETORAN KAS'],
    [`Pos Kas: ${kasLabel} | Tgl Setor: ${tglLabel}`],
    [],
    [
      'No',
      'Tgl Setor',
      'Divisi',
      'PIC',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Kas',
      'Tunai',
      'Transfer',
      'Cek',
      'Tunai + Transfer',
    ],
    ...result.pengantaranRows.map((r, idx) => [
      idx + 1,
      formatDateDDMMYYYY(r.tglSetor),
      r.divisi,
      r.pic,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      r.kas || '-',
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      (Number(r.tunai) || 0) + (Number(r.transfer) || 0),
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${result.pengantaranRows.length} Transaksi)`,
      '',
      result.pengantaranTunai,
      result.pengantaranTransfer,
      result.pengantaranCek,
      result.penjTunai,
    ],
  ];
  const wsPengantaran = XLSX.utils.aoa_to_sheet(pengantaranSheetData);
  wsPengantaran['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 18 },
    { wch: 26 },
    { wch: 10 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPengantaran, 'Rincian Pengantaran');

  // Sheet 3: Rincian Setoran Penagihan
  const penagihanSheetData: (string | number)[][] = [
    [getCompanyName()],
    ['RINCIAN SETORAN PENAGIHAN — LAPORAN SETORAN KAS'],
    [`Pos Kas: ${kasLabel} | Tgl Setor: ${tglLabel}`],
    [],
    [
      'No',
      'Tgl Setor',
      'Divisi',
      'PIC',
      'No Faktur',
      'Nama Toko',
      'Kas',
      'Tunai',
      'Transfer',
      'Cek',
      'Tunai + Transfer',
    ],
    ...result.penagihanRows.map((r, idx) => [
      idx + 1,
      formatDateDDMMYYYY(r.tglSetor),
      r.divisi,
      r.pic,
      r.noFaktur,
      r.namaToko,
      r.kas || '-',
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      (Number(r.tunai) || 0) + (Number(r.transfer) || 0),
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      `Total (${result.penagihanRows.length} Transaksi)`,
      '',
      result.penagihanTunai,
      result.penagihanTransfer,
      result.penagihanCek,
      result.penagihanTunai + result.penagihanTransfer,
    ],
  ];
  const wsPenagihan = XLSX.utils.aoa_to_sheet(penagihanSheetData);
  wsPenagihan['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 10 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPenagihan, 'Rincian Penagihan');

  // Sheet 4: Penerimaan Lainnya
  const penerimaanSheetData: (string | number)[][] = [
    [getCompanyName()],
    ['RINCIAN PENERIMAAN LAINNYA — LAPORAN SETORAN KAS'],
    [`Pos Kas: ${kasLabel} | Tgl Setor: ${tglLabel}`],
    [],
    ['No', 'Tgl Setor', 'Keterangan', 'Tunai', 'Transfer', 'Cek', 'Kas'],
    ...result.penerimaanLainnyaRows.map((r, idx) => [
      idx + 1,
      formatDateDDMMYYYY(r.tglSetor),
      r.keterangan || '-',
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      r.kas || '-',
    ]),
    [
      '',
      '',
      `Total Penerimaan Lainnya (${result.penerimaanLainnyaRows.length} Transaksi)`,
      result.penerimaanLainnyaTunai,
      result.penerimaanLainnyaTransfer,
      result.penerimaanLainnyaCek,
      '',
    ],
  ];
  const wsPenerimaan = XLSX.utils.aoa_to_sheet(penerimaanSheetData);
  wsPenerimaan['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 36 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPenerimaan, 'Penerimaan Lainnya');

  // Sheet 5: Pengeluaran
  const pengeluaranSheetData: (string | number)[][] = [
    [getCompanyName()],
    ['RINCIAN PENGELUARAN — LAPORAN SETORAN KAS'],
    [`Pos Kas: ${kasLabel} | Tgl Setor: ${tglLabel}`],
    [],
    ['No', 'Tgl Setor', 'Keterangan', 'Jumlah', 'Kas'],
    ...result.pengeluaranRows.map((r, idx) => [
      idx + 1,
      formatDateDDMMYYYY(r.tglSetor),
      r.keterangan || '-',
      Number(r.jumlah) || 0,
      r.kas || '-',
    ]),
    [
      '',
      '',
      `Total Pengeluaran (${result.pengeluaranRows.length} Transaksi)`,
      result.pengeluaran,
      '',
    ],
  ];
  const wsPengeluaran = XLSX.utils.aoa_to_sheet(pengeluaranSheetData);
  wsPengeluaran['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 40 },
    { wch: 16 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPengeluaran, 'Pengeluaran');

  const safeKas = (meta.kas || 'Semua_Kas').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeDate = meta.tglSetor || getTodayISO();
  XLSX.writeFile(wb, `Laporan_Setoran_Kas_${safeKas}_${safeDate}.xlsx`);
}

export function exportPenerimaanLainnyaToExcel(
  rows: PenerimaanLainnyaItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.tunai += Number(r.tunai) || 0;
      acc.transfer += Number(r.transfer) || 0;
      acc.cek += Number(r.cek) || 0;
      return acc;
    },
    { tunai: 0, transfer: 0, cek: 0 }
  );

  const filterInfo = [
    `Periode Tgl Setor: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA PENERIMAAN LAINNYA (SKPPF)'],
    [filterInfo],
    [],
    ['Tgl Setor', 'Keterangan', 'Tunai', 'Transfer', 'Cek', 'Kas'],
    ...rows.map((r) => [
      formatDateDDMMYYYY(r.tglSetor),
      r.keterangan,
      Number(r.tunai) || 0,
      Number(r.transfer) || 0,
      Number(r.cek) || 0,
      r.kas || '',
    ]),
    ['', `Total (${rows.length} Transaksi)`, totals.tunai, totals.transfer, totals.cek, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 38 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Penerimaan Lainnya');
  XLSX.writeFile(wb, `Export_Penerimaan_Lainnya_${getTodayISO()}.xlsx`);
}

export function exportPengeluaranToExcel(
  rows: PengeluaranItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);

  const filterInfo = [
    `Periode Tgl Setor: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA PENGELUARAN (SKPPF)'],
    [filterInfo],
    [],
    ['Tgl Setor', 'Keterangan', 'Jumlah', 'Kas'],
    ...rows.map((r) => [
      formatDateDDMMYYYY(r.tglSetor),
      r.keterangan,
      Number(r.jumlah) || 0,
      r.kas || '',
    ]),
    ['', `Total Pengeluaran (${rows.length} Transaksi)`, totalJumlah, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [{ wch: 14 }, { wch: 42 }, { wch: 18 }, { wch: 12 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pengeluaran');
  XLSX.writeFile(wb, `Export_Pengeluaran_${getTodayISO()}.xlsx`);
}

export function exportAuditNomorLoncatToExcel(
  rows: AuditGapItem[],
  meta: { filterTab: string; cutoffDate: string }
): void {
  const filterInfo = [
    `Cutoff Audit: ${meta.cutoffDate ? formatDateDDMMYYYY(meta.cutoffDate) : 'Semua Tanggal'}`,
    `Tab Filter: ${meta.filterTab}`,
    `Total Item: ${rows.length}`,
  ].join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['AUDIT NOMOR URUT LONCAT - REKAP & FAKTUR (SKPPF)'],
    [filterInfo],
    [],
    [
      'No',
      'Jenis',
      'Divisi',
      'Referensi / No Rekap Terkait',
      'Nomor Hilang / Loncat',
      'Rentang Sekitar',
      'Status Audit',
      'Keterangan Case Khusus',
    ],
    ...rows.map((r, idx) => [
      idx + 1,
      r.jenis,
      r.divisi,
      r.referensiRekap,
      r.nomorHilang,
      r.rentangKonteks,
      r.statusAudit,
      r.keterangan || '-',
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 16 },
    { wch: 24 },
    { wch: 22 },
    { wch: 24 },
    { wch: 20 },
    { wch: 36 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Audit Nomor Loncat');
  XLSX.writeFile(wb, `Audit_Nomor_Loncat_${getTodayISO()}.xlsx`);
}

export function exportSetoranMuatanPreviewToExcel(
  rows: SetoranMuatanSummary[],
  meta: {
    startDate: string;
    endDate: string;
    pic: string;
    dTeam: string;
    rit: string;
    divisi: string;
    status: string;
  }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.totalMuatan += r.totalMuatan;
      acc.pending += r.pending;
      acc.retur += r.retur;
      acc.kredit += r.kredit;
      acc.tunai += r.tunai;
      acc.transfer += r.transfer;
      acc.cek += r.cek;
      acc.aje += r.aje;
      acc.saldo += r.saldo;
      return acc;
    },
    {
      totalMuatan: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
    }
  );

  const filterLine1 = `Periode Tgl Muat: ${formatPeriodeLabel(meta.startDate, meta.endDate)} | PIC: ${meta.pic || 'Semua PIC'} | D Team: ${meta.dTeam || 'Semua D Team'}`;
  const filterLine2 = `Rit: ${meta.rit || 'Semua Rit'} | Divisi: ${meta.divisi || 'Semua Divisi'} | Status: ${meta.status || 'Semua Status'}`;

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LIST PREVIEW MUATAN - SETORAN PENGANTARAN (SKPPF)'],
    [filterLine1],
    [filterLine2],
    [],
    [
      'Tgl Muat',
      'PIC',
      'D Team',
      'Rit',
      'Divisi',
      'Total Muatan',
      'Pending',
      'Retur',
      'Kredit',
      'Tunai',
      'Transfer',
      'Cek',
      'Aje',
      'Saldo',
      'Status',
    ],
    ...rows.map((r) => [
      r.tglMuat ? formatDateDDMMYYYY(r.tglMuat) : '-',
      r.isKanvas && r.kanvasCode ? `${r.pic} [KANVAS: ${r.kanvasCode}]` : r.pic,
      r.dTeam,
      r.rit,
      r.divisi,
      r.totalMuatan,
      r.pending,
      r.retur,
      r.kredit,
      r.tunai,
      r.transfer,
      r.cek,
      r.aje,
      r.saldo,
      r.status,
    ]),
    [
      '',
      '',
      '',
      '',
      `Total (${rows.length} Muatan)`,
      totals.totalMuatan,
      totals.pending,
      totals.retur,
      totals.kredit,
      totals.tunai,
      totals.transfer,
      totals.cek,
      totals.aje,
      totals.saldo,
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 18 },
    { wch: 16 },
    { wch: 10 },
    { wch: 14 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Preview Muatan');
  XLSX.writeFile(wb, `Preview_Setoran_Pengantaran_${getTodayISO()}.xlsx`);
}

export function exportOverdueDeliveryToExcel(rows: OverdueDeliveryItem[]): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.totalMuatan += r.totalMuatan;
      acc.sudahDisetor += r.sudahDisetor;
      acc.sisaBelumSetor += r.sisaBelumSetor;
      return acc;
    },
    { totalMuatan: 0, sudahDisetor: 0, sisaBelumSetor: 0 }
  );

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['PERINGATAN PENGANTARAN BELUM SETORAN > 6 HARI (SKPPF)'],
    [`Tanggal Cetak: ${formatDateDDMMYYYY(getTodayISO())} | Total Muatan Terlambat: ${rows.length}`],
    [],
    [
      'No',
      'Tgl Muat',
      'Umur (Hari)',
      'PIC',
      'D Team',
      'Rit',
      'Divisi',
      'Jumlah Faktur',
      'Total Muatan',
      'Sudah Disetor',
      'Sisa Belum Setor',
    ],
    ...rows.map((r, idx) => [
      idx + 1,
      r.tglMuat ? formatDateDDMMYYYY(r.tglMuat) : '-',
      `${r.umurHari} Hari`,
      r.pic,
      r.dTeam,
      r.rit,
      r.divisi,
      r.invoiceCount,
      r.totalMuatan,
      r.sudahDisetor,
      r.sisaBelumSetor,
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${rows.length} Muatan)`,
      totals.totalMuatan,
      totals.sudahDisetor,
      totals.sisaBelumSetor,
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 13 },
    { wch: 13 },
    { wch: 18 },
    { wch: 16 },
    { wch: 10 },
    { wch: 14 },
    { wch: 15 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pengantaran > 6 Hari');
  XLSX.writeFile(wb, `Pengantaran_Belum_Setor_6Hari_${getTodayISO()}.xlsx`);
}

export function exportKpiDTeamToExcel(
  summary: DTeamKpiSummary,
  meta: { startDate: string; endDate: string; divisi: string }
): void {
  const filterInfo = [
    `Periode Tgl Muat: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    `Divisi: ${meta.divisi || 'Semua Divisi'}`,
    `Total D Team: ${summary.totalDTeam}`,
  ].join(' | ');

  const fmtPct = (v: number | null) => (v === null ? '-' : `${v.toFixed(1)}%`);
  const fmtDays = (v: number | null) => (v === null ? '-' : `${v.toFixed(1)} Hari`);

  // Sheet 1: Peringkat KPI Performa D Team
  const sheet1: (string | number)[][] = [
    [getCompanyName()],
    ['KPI PERFORMA PENGANTARAN (D TEAM) — SKPPF'],
    [filterInfo],
    ['Catatan: Retur ditampilkan sebagai info netral dan dikeluarkan dari pembagi % Sukses.'],
    [],
    [
      'Peringkat',
      'D Team',
      'Total Rit',
      'Total Faktur (Lembar)',
      'Total Faktur (Nominal)',
      'Sukses Antar (Lembar)',
      'Sukses Antar (Nominal)',
      'Pending (Lembar)',
      'Pending (Nominal)',
      'Retur Netral (Lembar)',
      'Retur Netral (Nominal)',
      'Belum Setor (Lembar)',
      '% Sukses Nota',
      '% Sukses Nominal',
      'Rata-rata Hari Setor',
    ],
    ...summary.rows.map((r, idx) => [
      idx + 1,
      r.dTeam,
      r.totalRit,
      r.totalFakturCount,
      r.totalFakturNominal,
      r.suksesCount,
      r.suksesNominal,
      r.pendingCount,
      r.pendingNominal,
      r.returCount,
      r.returNominal,
      r.belumSetorCount,
      fmtPct(r.persenSuksesNota),
      fmtPct(r.persenSuksesNominal),
      fmtDays(r.avgHariSetor),
    ]),
    [
      '',
      `Total / Rata-rata (${summary.totalDTeam} D Team)`,
      summary.totalRit,
      summary.totalFakturCount,
      summary.totalFakturNominal,
      summary.totalSuksesCount,
      summary.totalSuksesNominal,
      summary.totalPendingCount,
      summary.totalPendingNominal,
      summary.totalReturCount,
      summary.totalReturNominal,
      summary.totalBelumSetorCount,
      fmtPct(summary.overallPersenSuksesNota),
      fmtPct(summary.overallPersenSuksesNominal),
      fmtDays(summary.overallAvgHariSetor),
    ],
  ];

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1);
  ws1['!cols'] = [
    { wch: 10 },
    { wch: 20 },
    { wch: 11 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 18 },
  ];

  // Sheet 2: Rincian Faktur Pending per D Team
  const pendingRows = summary.rows.flatMap((team) =>
    team.pendingDetails.map((det) => ({ dTeam: team.dTeam, ...det }))
  );

  const sheet2: (string | number)[][] = [
    [getCompanyName()],
    ['RINCIAN FAKTUR PENDING PER D TEAM — SKPPF'],
    [filterInfo],
    [],
    [
      'D Team',
      'Tgl Muat',
      'Tgl Setor',
      'Rit',
      'PIC',
      'Divisi',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Jumlah Faktur',
      'Nominal Pending',
      'Ket Pending',
    ],
    ...pendingRows.map((p) => [
      p.dTeam,
      p.tglMuat ? formatDateDDMMYYYY(p.tglMuat) : '-',
      p.tglSetor ? formatDateDDMMYYYY(p.tglSetor) : '-',
      p.rit,
      p.pic,
      p.divisi,
      p.noRekap,
      p.noFaktur,
      p.namaToko,
      p.jumlahFaktur,
      p.nominalPending,
      p.ketPending || '-',
    ]),
  ];

  const ws2 = XLSX.utils.aoa_to_sheet(sheet2);
  ws2['!cols'] = [
    { wch: 18 },
    { wch: 13 },
    { wch: 13 },
    { wch: 10 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 24 },
    { wch: 16 },
    { wch: 16 },
    { wch: 30 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'KPI Performa D Team');
  XLSX.utils.book_append_sheet(wb, ws2, 'Rincian Pending D Team');
  XLSX.writeFile(wb, `KPI_Performa_D_Team_${getTodayISO()}.xlsx`);
}




