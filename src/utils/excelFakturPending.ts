import * as XLSX from 'xlsx';
import { FakturPendingRow } from '../types/fakturPending';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../types/penjualan';
import { applyExcelNumberFormatAndCols } from './excelExports';
import { toCleanNumber } from './format';

export interface FakturPendingExportMeta {
  divisi: string;
  statusFilter: string;
}

export function exportFakturPendingToExcel(
  rows: FakturPendingRow[],
  meta: FakturPendingExportMeta
): void {
  let companyName = DEFAULT_COMPANY_NAME;
  try {
    const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) companyName = saved.trim();
  } catch {
    // fallback default
  }

  const totalPending = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlahPending), 0);

  const sheetData: (string | number)[][] = [
    [companyName],
    ['LIST FAKTUR PENDING (SKPPF)'],
    [`Divisi: ${meta.divisi || 'Semua Divisi'} | Status: ${meta.statusFilter}`],
    [],
    [
      'Divisi',
      'No Faktur',
      'Nama Toko',
      'Area',
      'Jumlah',
      'Keterangan Pending',
      'Keterangan Barang',
      'Ket Jumlah Pending',
      'Status',
    ],
    ...rows.map((r) => [
      r.divisi,
      r.noFaktur,
      r.namaToko,
      r.area,
      toCleanNumber(r.jumlahPending),
      r.keteranganPending || '',
      r.keteranganBarang || '',
      r.ketJumlahPending || '',
      r.status,
    ]),
    ['', '', '', `Total Pending (${rows.length} Faktur)`, toCleanNumber(totalPending), '', '', '', ''],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
  applyExcelNumberFormatAndCols(worksheet, [
    { wch: 14 },
    { wch: 18 },
    { wch: 26 },
    { wch: 24 },
    { wch: 18 },
    { wch: 24 },
    { wch: 26 },
    { wch: 22 },
    { wch: 15 },
  ]);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Faktur Pending');

  const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  XLSX.writeFile(workbook, `List_Faktur_Pending_${todayStamp}.xlsx`);
}
