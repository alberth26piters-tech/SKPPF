import type * as XLSX from 'xlsx-js-style';
import { appStorageGetRaw } from '../services/appStorage';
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
import { TandaTerimaItem } from '../types/tandaTerima';
import { applyExcelTableStyling, exportStyledExcel } from './excelStyled';
import { formatDateDDMMYYYY, getTodayISO, toCleanNumber } from './format';
import { LaporanLKRow } from './laporanLK';
import { LaporanSetoranKasResult } from './laporanSetoranKas';
import { SetoranMuatanSummary } from './setoranMuatan';
import { sortByNoRekapAndNoFaktur } from './sortSetoran';

export interface ReturFullExportRow {
  tglRetur: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keterangan: string;
}

/**
 * Standard SKPPF worksheet post-processor (delegates to `applyExcelTableStyling` in `excelStyled.ts`):
 * Applies light-blue bold centered header (`#D9E1F2`), full thin grid borders (`#94A3B8`),
 * pure numeric formatting (`#,##0`), and auto-fit column widths (+ 4 chars padding).
 */
export function applyExcelNumberFormatAndCols(
  ws: XLSX.WorkSheet,
  baseCols?: XLSX.ColInfo[]
): XLSX.WorkSheet {
  return applyExcelTableStyling(ws, { baseCols });
}

function getCompanyName(): string {
  try {
    const saved = appStorageGetRaw(COMPANY_NAME_STORAGE_KEY);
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
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);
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
      toCleanNumber(r.jumlah),
    ]),
    ['', '', '', '', '', '', `Total (${rows.length} Faktur)`, toCleanNumber(totalJumlah)],
  ];

  exportStyledExcel({
    fileName: `Export_Penjualan_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Penjualan',
        data: sheetData,
        baseCols: [
          { wch: 12 },
          { wch: 15 },
          { wch: 14 },
          { wch: 16 },
          { wch: 18 },
          { wch: 28 },
          { wch: 18 },
          { wch: 18 },
        ],
      },
    ],
  });
}

export function exportReturFullToExcel(
  rows: ReturFullExportRow[],
  meta: { searchQuery: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);
  const filterInfo = meta.searchQuery.trim()
    ? `Pencarian: ${meta.searchQuery.trim()} | Total Faktur: ${rows.length}`
    : `Pencarian: Semua | Total Faktur: ${rows.length}`;

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA RETUR FULL (SKPPF)'],
    [filterInfo],
    [],
    [
      'Tgl Retur',
      'Divisi',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Area',
      'Jumlah',
      'Keterangan',
    ],
    ...rows.map((r) => [
      r.tglRetur ? formatDateDDMMYYYY(r.tglRetur) : '-',
      r.divisi,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      r.area || '-',
      toCleanNumber(r.jumlah),
      r.keterangan || '',
    ]),
    ['', '', '', '', '', `Total (${rows.length} Faktur)`, toCleanNumber(totalJumlah), ''],
  ];

  exportStyledExcel({
    fileName: `Export_Retur_Full_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Retur Full',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 16 },
          { wch: 16 },
          { wch: 18 },
          { wch: 26 },
          { wch: 16 },
          { wch: 18 },
          { wch: 28 },
        ],
      },
    ],
  });
}

export interface TandaTerimaExcelRow extends TandaTerimaItem {
  sisaAlokasi?: number;
  statusSelesai?: 'Selesai' | 'Belum Selesai';
}

export function exportTandaTerimaToExcel(
  rows: TandaTerimaExcelRow[],
  meta: { searchQuery: string; startDate: string; endDate: string; tabLabel?: string }
): void {
  const uniqueTTCount = new Set(
    rows.map((r) => (r.noTandaTerima || '').trim().toUpperCase()).filter(Boolean)
  ).size;

  const totals = rows.reduce(
    (acc, r) => {
      const jf = toCleanNumber(r.jumlahFaktur);
      const jm = toCleanNumber(r.jumlahManual);
      const sisa =
        typeof r.sisaAlokasi === 'number'
          ? toCleanNumber(Math.max(0, r.sisaAlokasi))
          : Math.max(0, jf - jm);
      acc.jumlahFaktur += jf;
      acc.jumlahManual += jm;
      acc.sisaAlokasi += sisa;
      return acc;
    },
    { jumlahFaktur: 0, jumlahManual: 0, sisaAlokasi: 0 }
  );

  const filterInfo = [
    meta.tabLabel ? `Tampilan: ${meta.tabLabel}` : null,
    `Periode Tgl Tanda Terima: ${formatPeriodeLabel(meta.startDate, meta.endDate)}`,
    meta.searchQuery.trim() ? `Pencarian: ${meta.searchQuery.trim()}` : 'Pencarian: Semua',
    `Total: ${uniqueTTCount} No Tanda Terima (${rows.length} Baris Faktur)`,
  ]
    .filter(Boolean)
    .join(' | ');

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['DATA TANDA TERIMA / NOTA MANUAL — RINCIAN PER FAKTUR (SKPPF)'],
    [filterInfo],
    [],
    [
      'Divisi',
      'No Tanda Terima',
      'Tanggal',
      'No Rekap',
      'No Faktur',
      'Nama Toko',
      'Jumlah Faktur',
      'Jumlah Manual',
      'Sisa Alokasi',
      'Status Selesai',
      'Keterangan',
    ],
    ...rows.map((r) => {
      const jf = toCleanNumber(r.jumlahFaktur);
      const jm = toCleanNumber(r.jumlahManual);
      const sisa =
        typeof r.sisaAlokasi === 'number'
          ? toCleanNumber(Math.max(0, r.sisaAlokasi))
          : Math.max(0, jf - jm);
      const statusLabel =
        r.statusSelesai ??
        (r.isConfirmedSelesai || r.status === 'Selesai' ? 'Selesai' : 'Belum Selesai');
      return [
        r.divisi,
        r.noTandaTerima,
        r.tglTandaTerima ? formatDateDDMMYYYY(r.tglTandaTerima) : '-',
        r.noRekap || '-',
        r.noFaktur || '-',
        r.namaToko,
        jf,
        jm,
        sisa,
        statusLabel,
        r.keterangan || '',
      ];
    }),
    [
      '',
      '',
      '',
      '',
      '',
      `Total (${uniqueTTCount} TT · ${rows.length} Faktur)`,
      toCleanNumber(totals.jumlahFaktur),
      toCleanNumber(totals.jumlahManual),
      toCleanNumber(totals.sisaAlokasi),
      '',
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Export_Tanda_Terima_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Tanda Terima',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 24 },
          { wch: 14 },
          { wch: 16 },
          { wch: 18 },
          { wch: 28 },
          { wch: 18 },
          { wch: 18 },
          { wch: 16 },
          { wch: 16 },
          { wch: 28 },
        ],
      },
    ],
  });
}

export function exportDeliveryToExcel(
  rows: DeliveryItem[],
  meta: { searchQuery: string; startDate: string; endDate: string; ritFilter: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);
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
      toCleanNumber(r.jumlah),
      r.keterangan || '',
    ]),
    ['', '', '', '', '', '', '', '', `Total (${rows.length} Faktur)`, toCleanNumber(totalJumlah), ''],
  ];

  exportStyledExcel({
    fileName: `Export_Delivery_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Delivery',
        data: sheetData,
        baseCols: [
          { wch: 13 },
          { wch: 10 },
          { wch: 13 },
          { wch: 18 },
          { wch: 18 },
          { wch: 16 },
          { wch: 18 },
          { wch: 26 },
          { wch: 16 },
          { wch: 18 },
          { wch: 24 },
        ],
      },
    ],
  });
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
  const sortedRows = sortByNoRekapAndNoFaktur(rows);
  const totals = sortedRows.reduce(
    (acc, r) => {
      acc.jumlah += toCleanNumber(r.jumlah);
      acc.pending += toCleanNumber(r.pending);
      acc.retur += toCleanNumber(r.retur);
      acc.kredit += toCleanNumber(r.kredit);
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
      acc.aje += toCleanNumber(r.aje);
      acc.saldo += toCleanNumber(computeSetoranSaldo(r));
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
      'No Faktur / No TT',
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
    ...sortedRows.map((r) => [
      r.divisi,
      r.noRekap,
      r.isRekapGroup || r.isTTRekapGrouped ? r.noTandaTerima || r.noTT || r.noFaktur : r.noFaktur,
      r.namaToko,
      toCleanNumber(r.jumlah),
      toCleanNumber(r.pending),
      toCleanNumber(r.retur),
      toCleanNumber(r.kredit),
      toCleanNumber(r.tunai),
      toCleanNumber(r.transfer),
      toCleanNumber(r.cek),
      toCleanNumber(r.aje),
      toCleanNumber(computeSetoranSaldo(r)),
      r.kas || '',
      r.ketPending || '',
    ]),
    [
      '',
      '',
      '',
      `Total (${sortedRows.length} Faktur)`,
      toCleanNumber(totals.jumlah),
      toCleanNumber(totals.pending),
      toCleanNumber(totals.retur),
      toCleanNumber(totals.kredit),
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      toCleanNumber(totals.aje),
      toCleanNumber(totals.saldo),
      '',
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Export_Setoran_Pengantaran_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Setoran Pengantaran',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 16 },
          { wch: 26 },
          { wch: 26 },
          { wch: 16 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 16 },
          { wch: 12 },
          { wch: 24 },
        ],
      },
    ],
  });
}

export function exportSetoranPenagihanToExcel(
  rows: SetoranPenagihanItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const sortedRows = sortByNoRekapAndNoFaktur(rows);
  const totals = sortedRows.reduce(
    (acc, r) => {
      const jumlahTagihan = toCleanNumber(getPenagihanTagihanNominal(r));
      const disetor = toCleanNumber(computePelunasanTotal(r));
      const saldo = jumlahTagihan - disetor;
      acc.jumlahTagihan += jumlahTagihan;
      acc.retur += toCleanNumber(r.retur);
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
      acc.aje += toCleanNumber(r.aje);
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
      'No Faktur / No TT',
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
    ...sortedRows.map((r) => {
      const jumlahTagihan = toCleanNumber(getPenagihanTagihanNominal(r));
      const disetor = toCleanNumber(computePelunasanTotal(r));
      const saldo = jumlahTagihan - disetor;
      return [
        r.divisi,
        formatDateDDMMYYYY(r.tglSetor),
        r.pic,
        r.noFaktur,
        r.namaToko,
        jumlahTagihan,
        toCleanNumber(r.retur),
        toCleanNumber(r.tunai),
        toCleanNumber(r.transfer),
        toCleanNumber(r.cek),
        toCleanNumber(r.aje),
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
      `Total (${sortedRows.length} Faktur)`,
      toCleanNumber(totals.jumlahTagihan),
      toCleanNumber(totals.retur),
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      toCleanNumber(totals.aje),
      toCleanNumber(totals.saldo),
      '',
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Export_Setoran_Penagihan_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Setoran Penagihan',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 14 },
          { wch: 18 },
          { wch: 26 },
          { wch: 26 },
          { wch: 17 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 16 },
          { wch: 14 },
          { wch: 24 },
        ],
      },
    ],
  });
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
  const sortedRows = sortByNoRekapAndNoFaktur(rows);
  const totals = sortedRows.reduce(
    (acc, r) => {
      acc.jumlah += toCleanNumber(r.jumlah);
      acc.pending += toCleanNumber(r.pending);
      acc.retur += toCleanNumber(r.retur);
      acc.kredit += toCleanNumber(r.kredit);
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
      acc.aje += toCleanNumber(r.aje);
      acc.saldo += toCleanNumber(computeSetoranSaldo(r));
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
      'No Faktur / No TT',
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
    ...sortedRows.map((r) => [
      r.divisi,
      r.noRekap,
      r.isRekapGroup || r.isTTRekapGrouped ? r.noTandaTerima || r.noTT || r.noFaktur : r.noFaktur,
      r.namaToko,
      toCleanNumber(r.jumlah),
      toCleanNumber(r.pending),
      toCleanNumber(r.retur),
      toCleanNumber(r.kredit),
      toCleanNumber(r.tunai),
      toCleanNumber(r.transfer),
      toCleanNumber(r.cek),
      toCleanNumber(r.aje),
      toCleanNumber(computeSetoranSaldo(r)),
      r.kas || '',
      r.ketPending || '',
    ]),
    [
      '',
      '',
      '',
      `Total (${sortedRows.length} Faktur)`,
      toCleanNumber(totals.jumlah),
      toCleanNumber(totals.pending),
      toCleanNumber(totals.retur),
      toCleanNumber(totals.kredit),
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      toCleanNumber(totals.aje),
      toCleanNumber(totals.saldo),
      '',
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Laporan_Setoran_Pengantaran_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Lap Setoran Pengantaran',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 16 },
          { wch: 26 },
          { wch: 26 },
          { wch: 16 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 16 },
          { wch: 12 },
          { wch: 26 },
        ],
      },
    ],
  });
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
  const sortedRows = sortByNoRekapAndNoFaktur(rows);
  const totals = sortedRows.reduce(
    (acc, r) => {
      const jumlahTagihan = toCleanNumber(getPenagihanTagihanNominal(r));
      const disetor = toCleanNumber(computePelunasanTotal(r));
      const saldo = jumlahTagihan - disetor;
      acc.jumlahTagihan += jumlahTagihan;
      acc.retur += toCleanNumber(r.retur);
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
      acc.aje += toCleanNumber(r.aje);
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
      'No Faktur / No TT',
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
    ...sortedRows.map((r) => {
      const jumlahTagihan = toCleanNumber(getPenagihanTagihanNominal(r));
      const disetor = toCleanNumber(computePelunasanTotal(r));
      const saldo = jumlahTagihan - disetor;
      return [
        formatDateDDMMYYYY(r.tglSetor),
        r.pic,
        r.divisi,
        r.noFaktur,
        r.namaToko,
        jumlahTagihan,
        toCleanNumber(r.retur),
        toCleanNumber(r.tunai),
        toCleanNumber(r.transfer),
        toCleanNumber(r.cek),
        toCleanNumber(r.aje),
        saldo,
        r.kas || '',
      ];
    }),
    [
      '',
      '',
      '',
      '',
      `Total (${sortedRows.length} Faktur)`,
      toCleanNumber(totals.jumlahTagihan),
      toCleanNumber(totals.retur),
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      toCleanNumber(totals.aje),
      toCleanNumber(totals.saldo),
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Laporan_Setoran_Penagihan_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Lap Setoran Penagihan',
        data: sheetData,
        baseCols: [
          { wch: 13 },
          { wch: 18 },
          { wch: 14 },
          { wch: 26 },
          { wch: 26 },
          { wch: 17 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 16 },
          { wch: 12 },
        ],
      },
    ],
  });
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
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);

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
      toCleanNumber(r.jumlah),
      r.status,
    ]),
    ['', '', '', '', '', '', '', '', `Total (${rows.length} Faktur)`, toCleanNumber(totalJumlah), ''],
  ];

  exportStyledExcel({
    fileName: `Export_Laporan_LK_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Laporan LK',
        data: sheetData,
        baseCols: [
          { wch: 12 },
          { wch: 14 },
          { wch: 13 },
          { wch: 16 },
          { wch: 18 },
          { wch: 16 },
          { wch: 18 },
          { wch: 26 },
          { wch: 16 },
          { wch: 18 },
          { wch: 28 },
        ],
      },
    ],
  });
}

export function exportLaporanSetoranKasToExcel(
  result: LaporanSetoranKasResult,
  meta: { kas: string; tglSetor: string }
): void {
  const kasLabel = meta.kas || 'Semua Kas';
  const tglLabel = meta.tglSetor ? formatDateDDMMYYYY(meta.tglSetor) : 'Semua Tanggal';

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
      `Setoran Pengantaran (Tunai + Transfer) + Penerimaan Lainnya (Tunai + Transfer) — ${result.pengantaranRows.length + result.penerimaanLainnyaRows.length} transaksi`,
      toCleanNumber(result.penjTunai),
    ],
    [
      'PIUTANG',
      '(+)',
      `Setoran Penagihan (Tunai + Transfer) — ${result.penagihanRows.length} transaksi`,
      toCleanNumber(result.piutang),
    ],
    [
      'TRANSFER',
      '(-)',
      'Total Transfer gabungan Setoran Pengantaran + Setoran Penagihan + Penerimaan Lainnya',
      toCleanNumber(result.transfer),
    ],
    [
      'PENGELUARAN',
      '(-)',
      `Total Pengeluaran kas — ${result.pengeluaranRows.length} transaksi`,
      toCleanNumber(result.pengeluaran),
    ],
    [
      'CEK',
      '(+)',
      'Total Cek gabungan Setoran Pengantaran + Setoran Penagihan',
      toCleanNumber(result.cek),
    ],
    [
      'Total',
      '(=)',
      '(PENJ. TUNAI + PIUTANG) - TRANSFER - PENGELUARAN + CEK',
      toCleanNumber(result.totalNetto),
    ],
  ];

  // Sheet 2: Rincian Setoran Pengantaran
  const sortedPengantaranRows = sortByNoRekapAndNoFaktur(result.pengantaranRows);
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
    ...sortedPengantaranRows.map((r, idx) => {
      const tunai = toCleanNumber(r.tunai);
      const transfer = toCleanNumber(r.transfer);
      const cek = toCleanNumber(r.cek);
      return [
        idx + 1,
        formatDateDDMMYYYY(r.tglSetor),
        r.divisi,
        r.pic,
        r.noRekap,
        r.noFaktur,
        r.namaToko,
        r.kas || '-',
        tunai,
        transfer,
        cek,
        tunai + transfer,
      ];
    }),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${sortedPengantaranRows.length} Transaksi)`,
      '',
      toCleanNumber(result.pengantaranTunai),
      toCleanNumber(result.pengantaranTransfer),
      toCleanNumber(result.pengantaranCek),
      toCleanNumber(result.pengantaranTunai) + toCleanNumber(result.pengantaranTransfer),
    ],
  ];

  // Sheet 3: Rincian Setoran Penagihan
  const sortedPenagihanRows = sortByNoRekapAndNoFaktur(result.penagihanRows);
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
    ...sortedPenagihanRows.map((r, idx) => {
      const tunai = toCleanNumber(r.tunai);
      const transfer = toCleanNumber(r.transfer);
      const cek = toCleanNumber(r.cek);
      return [
        idx + 1,
        formatDateDDMMYYYY(r.tglSetor),
        r.divisi,
        r.pic,
        r.noFaktur,
        r.namaToko,
        r.kas || '-',
        tunai,
        transfer,
        cek,
        tunai + transfer,
      ];
    }),
    [
      '',
      '',
      '',
      '',
      '',
      `Total (${sortedPenagihanRows.length} Transaksi)`,
      '',
      toCleanNumber(result.penagihanTunai),
      toCleanNumber(result.penagihanTransfer),
      toCleanNumber(result.penagihanCek),
      toCleanNumber(result.penagihanTunai) + toCleanNumber(result.penagihanTransfer),
    ],
  ];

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
      toCleanNumber(r.tunai),
      toCleanNumber(r.transfer),
      toCleanNumber(r.cek),
      r.kas || '-',
    ]),
    [
      '',
      '',
      `Total Penerimaan Lainnya (${result.penerimaanLainnyaRows.length} Transaksi)`,
      toCleanNumber(result.penerimaanLainnyaTunai),
      toCleanNumber(result.penerimaanLainnyaTransfer),
      toCleanNumber(result.penerimaanLainnyaCek),
      '',
    ],
  ];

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
      toCleanNumber(r.jumlah),
      r.kas || '-',
    ]),
    [
      '',
      '',
      `Total Pengeluaran (${result.pengeluaranRows.length} Transaksi)`,
      toCleanNumber(result.pengeluaran),
      '',
    ],
  ];

  const safeKas = (meta.kas || 'Semua_Kas').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeDate = meta.tglSetor || getTodayISO();

  exportStyledExcel({
    fileName: `Laporan_Setoran_Kas_${safeKas}_${safeDate}.xlsx`,
    sheets: [
      {
        name: 'Rekap Setoran Kas',
        data: summarySheetData,
        baseCols: [{ wch: 18 }, { wch: 10 }, { wch: 56 }, { wch: 20 }],
      },
      {
        name: 'Rincian Pengantaran',
        data: pengantaranSheetData,
        baseCols: [
          { wch: 6 },
          { wch: 13 },
          { wch: 14 },
          { wch: 16 },
          { wch: 15 },
          { wch: 18 },
          { wch: 26 },
          { wch: 10 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 18 },
        ],
      },
      {
        name: 'Rincian Penagihan',
        data: penagihanSheetData,
        baseCols: [
          { wch: 6 },
          { wch: 13 },
          { wch: 14 },
          { wch: 16 },
          { wch: 18 },
          { wch: 26 },
          { wch: 10 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 18 },
        ],
      },
      {
        name: 'Penerimaan Lainnya',
        data: penerimaanSheetData,
        baseCols: [
          { wch: 6 },
          { wch: 13 },
          { wch: 36 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 12 },
        ],
      },
      {
        name: 'Pengeluaran',
        data: pengeluaranSheetData,
        baseCols: [{ wch: 6 }, { wch: 13 }, { wch: 40 }, { wch: 18 }, { wch: 12 }],
      },
    ],
  });
}

export function exportPenerimaanLainnyaToExcel(
  rows: PenerimaanLainnyaItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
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
    ['Tgl Setor', 'Divisi', 'Keterangan', 'Tunai', 'Transfer', 'Cek', 'Kas'],
    ...rows.map((r) => [
      formatDateDDMMYYYY(r.tglSetor),
      r.divisi || '',
      r.keterangan,
      toCleanNumber(r.tunai),
      toCleanNumber(r.transfer),
      toCleanNumber(r.cek),
      r.kas || '',
    ]),
    [
      '',
      '',
      `Total (${rows.length} Transaksi)`,
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Export_Penerimaan_Lainnya_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Penerimaan Lainnya',
        data: sheetData,
        baseCols: [
          { wch: 14 },
          { wch: 16 },
          { wch: 38 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 12 },
        ],
      },
    ],
  });
}

export function exportPengeluaranToExcel(
  rows: PengeluaranItem[],
  meta: { searchQuery: string; startDate: string; endDate: string }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);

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
      toCleanNumber(r.jumlah),
      r.kas || '',
    ]),
    ['', `Total Pengeluaran (${rows.length} Transaksi)`, toCleanNumber(totalJumlah), ''],
  ];

  exportStyledExcel({
    fileName: `Export_Pengeluaran_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Pengeluaran',
        data: sheetData,
        baseCols: [{ wch: 14 }, { wch: 42 }, { wch: 18 }, { wch: 12 }],
      },
    ],
  });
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

  exportStyledExcel({
    fileName: `Audit_Nomor_Loncat_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Audit Nomor Loncat',
        data: sheetData,
        baseCols: [
          { wch: 6 },
          { wch: 13 },
          { wch: 16 },
          { wch: 24 },
          { wch: 22 },
          { wch: 24 },
          { wch: 20 },
          { wch: 36 },
        ],
      },
    ],
  });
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
      acc.totalMuatan += toCleanNumber(r.totalMuatan);
      acc.pending += toCleanNumber(r.pending);
      acc.retur += toCleanNumber(r.retur);
      acc.kredit += toCleanNumber(r.kredit);
      acc.tunai += toCleanNumber(r.tunai);
      acc.transfer += toCleanNumber(r.transfer);
      acc.cek += toCleanNumber(r.cek);
      acc.aje += toCleanNumber(r.aje);
      acc.saldo += toCleanNumber(r.saldo);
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
      toCleanNumber(r.totalMuatan),
      toCleanNumber(r.pending),
      toCleanNumber(r.retur),
      toCleanNumber(r.kredit),
      toCleanNumber(r.tunai),
      toCleanNumber(r.transfer),
      toCleanNumber(r.cek),
      toCleanNumber(r.aje),
      toCleanNumber(r.saldo),
      r.status,
    ]),
    [
      '',
      '',
      '',
      '',
      `Total (${rows.length} Muatan)`,
      toCleanNumber(totals.totalMuatan),
      toCleanNumber(totals.pending),
      toCleanNumber(totals.retur),
      toCleanNumber(totals.kredit),
      toCleanNumber(totals.tunai),
      toCleanNumber(totals.transfer),
      toCleanNumber(totals.cek),
      toCleanNumber(totals.aje),
      toCleanNumber(totals.saldo),
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `Preview_Setoran_Pengantaran_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Preview Muatan',
        data: sheetData,
        baseCols: [
          { wch: 13 },
          { wch: 18 },
          { wch: 16 },
          { wch: 10 },
          { wch: 14 },
          { wch: 17 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 15 },
          { wch: 17 },
          { wch: 15 },
        ],
      },
    ],
  });
}

export function exportOverdueDeliveryToExcel(rows: OverdueDeliveryItem[]): void {
  const totals = rows.reduce(
    (acc, r) => {
      acc.invoiceCount += toCleanNumber(r.invoiceCount);
      acc.totalMuatan += toCleanNumber(r.totalMuatan);
      acc.sudahDisetor += toCleanNumber(r.sudahDisetor);
      acc.sisaBelumSetor += toCleanNumber(r.sisaBelumSetor);
      return acc;
    },
    { invoiceCount: 0, totalMuatan: 0, sudahDisetor: 0, sisaBelumSetor: 0 }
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
      toCleanNumber(r.umurHari),
      r.pic,
      r.dTeam,
      r.rit,
      r.divisi,
      toCleanNumber(r.invoiceCount),
      toCleanNumber(r.totalMuatan),
      toCleanNumber(r.sudahDisetor),
      toCleanNumber(r.sisaBelumSetor),
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${rows.length} Muatan)`,
      toCleanNumber(totals.invoiceCount),
      toCleanNumber(totals.totalMuatan),
      toCleanNumber(totals.sudahDisetor),
      toCleanNumber(totals.sisaBelumSetor),
    ],
  ];

  exportStyledExcel({
    fileName: `Pengantaran_Belum_Setor_6Hari_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'Pengantaran > 6 Hari',
        data: sheetData,
        baseCols: [
          { wch: 6 },
          { wch: 13 },
          { wch: 13 },
          { wch: 18 },
          { wch: 16 },
          { wch: 10 },
          { wch: 18 },
          { wch: 15 },
          { wch: 17 },
          { wch: 17 },
          { wch: 18 },
        ],
      },
    ],
  });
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
      toCleanNumber(r.totalRit),
      toCleanNumber(r.totalFakturCount),
      toCleanNumber(r.totalFakturNominal),
      toCleanNumber(r.suksesCount),
      toCleanNumber(r.suksesNominal),
      toCleanNumber(r.pendingCount),
      toCleanNumber(r.pendingNominal),
      toCleanNumber(r.returCount),
      toCleanNumber(r.returNominal),
      toCleanNumber(r.belumSetorCount),
      fmtPct(r.persenSuksesNota),
      fmtPct(r.persenSuksesNominal),
      fmtDays(r.avgHariSetor),
    ]),
    [
      '',
      `Total / Rata-rata (${summary.totalDTeam} D Team)`,
      toCleanNumber(summary.totalRit),
      toCleanNumber(summary.totalFakturCount),
      toCleanNumber(summary.totalFakturNominal),
      toCleanNumber(summary.totalSuksesCount),
      toCleanNumber(summary.totalSuksesNominal),
      toCleanNumber(summary.totalPendingCount),
      toCleanNumber(summary.totalPendingNominal),
      toCleanNumber(summary.totalReturCount),
      toCleanNumber(summary.totalReturNominal),
      toCleanNumber(summary.totalBelumSetorCount),
      fmtPct(summary.overallPersenSuksesNota),
      fmtPct(summary.overallPersenSuksesNominal),
      fmtDays(summary.overallAvgHariSetor),
    ],
  ];

  const kpiCols = [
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
  const totalPendingFaktur = pendingRows.reduce(
    (s, p) => s + toCleanNumber(p.jumlahFaktur),
    0
  );
  const totalPendingNominal = pendingRows.reduce(
    (s, p) => s + toCleanNumber(p.nominalPending),
    0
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
      toCleanNumber(p.jumlahFaktur),
      toCleanNumber(p.nominalPending),
      p.ketPending || '-',
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${pendingRows.length} Faktur Pending)`,
      toCleanNumber(totalPendingFaktur),
      toCleanNumber(totalPendingNominal),
      '',
    ],
  ];

  exportStyledExcel({
    fileName: `KPI_Performa_D_Team_${getTodayISO()}.xlsx`,
    sheets: [
      {
        name: 'KPI Performa D Team',
        data: sheet1,
        baseCols: kpiCols,
      },
      {
        name: 'Rincian Pending D Team',
        data: sheet2,
        baseCols: [
          { wch: 18 },
          { wch: 13 },
          { wch: 13 },
          { wch: 10 },
          { wch: 16 },
          { wch: 14 },
          { wch: 14 },
          { wch: 16 },
          { wch: 24 },
          { wch: 18 },
          { wch: 18 },
          { wch: 30 },
        ],
      },
    ],
  });
}

export interface LaporanPemuatanExportRow {
  tglMuat: string;
  divisi: string;
  pic: string;
  dTeamDisplay: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keterangan: string;
}

export function exportLaporanPemuatanToExcel(
  rows: LaporanPemuatanExportRow[],
  meta: {
    tglMuatStart: string;
    tglMuatEnd: string;
    divisi: string;
    pic: string;
    dTeam: string;
    area: string;
    searchQuery: string;
  }
): void {
  const totalJumlah = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlah), 0);

  const filterParts: string[] = [];
  if (meta.tglMuatStart || meta.tglMuatEnd) {
    filterParts.push(
      `Tgl Muat: ${meta.tglMuatStart ? formatDateDDMMYYYY(meta.tglMuatStart) : 'Awal'} s/d ${
        meta.tglMuatEnd ? formatDateDDMMYYYY(meta.tglMuatEnd) : 'Akhir'
      }`
    );
  }
  if (meta.divisi) filterParts.push(`Divisi: ${meta.divisi}`);
  if (meta.pic) filterParts.push(`PIC: ${meta.pic}`);
  if (meta.dTeam) filterParts.push(`D Team: ${meta.dTeam}`);
  if (meta.area) filterParts.push(`Area: ${meta.area}`);
  if (meta.searchQuery.trim()) filterParts.push(`Pencarian: "${meta.searchQuery.trim()}"`);

  const sheetData: (string | number)[][] = [
    [getCompanyName()],
    ['LAPORAN PEMUATAN / DELIVERY (SKPPF)'],
    [filterParts.length > 0 ? filterParts.join(' | ') : 'Semua Data Pemuatan'],
    [],
    [
      'Tgl Muat',
      'Divisi',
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
      r.tglMuat ? formatDateDDMMYYYY(r.tglMuat) : '-',
      r.divisi || '-',
      r.pic || '-',
      r.dTeamDisplay || '-',
      r.noRekap || '-',
      r.noFaktur || '-',
      r.namaToko || '-',
      r.area || '-',
      toCleanNumber(r.jumlah),
      r.keterangan || '-',
    ]),
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `Total (${rows.length} faktur)`,
      toCleanNumber(totalJumlah),
      '',
    ],
  ];

  const today = getTodayISO();
  const startLabel = meta.tglMuatStart ? meta.tglMuatStart.replace(/[^0-9-]/g, '') : 'Semua';
  const endLabel = meta.tglMuatEnd ? meta.tglMuatEnd.replace(/[^0-9-]/g, '') : today;

  exportStyledExcel({
    fileName: `Laporan_Pemuatan_${startLabel}_${endLabel}.xlsx`,
    sheets: [
      {
        name: 'Laporan Pemuatan',
        data: sheetData,
        baseCols: [
          { wch: 13 }, // Tgl Muat
          { wch: 15 }, // Divisi
          { wch: 18 }, // PIC
          { wch: 24 }, // D Team
          { wch: 16 }, // No Rekap
          { wch: 18 }, // No Faktur
          { wch: 28 }, // Nama Toko
          { wch: 18 }, // Area
          { wch: 18 }, // Jumlah
          { wch: 30 }, // Keterangan
        ],
      },
    ],
  });
}

