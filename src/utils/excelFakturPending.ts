import * as XLSX from 'xlsx';
import { FakturPendingRow } from '../types/fakturPending';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../types/penjualan';
import { applyExcelNumberFormatAndCols } from './excelExports';
import { formatDateDDMMYYYY, toCleanNumber } from './format';

export interface FakturPendingExportMeta {
  divisi: string;
  statusFilter: string;
}

function formatReloadSummary(row: FakturPendingRow): string {
  if (!row.reloadInfo) {
    if (row.settledReason === 'retur_full') return 'Retur Full';
    if (row.settledReason === 'manual') return 'Diselesaikan Manual';
    return '-';
  }

  const parts: string[] = [];
  if (row.reloadInfo.tglMuat) {
    parts.push(`Muat ${formatDateDDMMYYYY(row.reloadInfo.tglMuat)}`);
  }
  if (row.reloadInfo.pic && row.reloadInfo.pic !== '-') {
    parts.push(`PIC: ${row.reloadInfo.pic}`);
  }
  if (row.reloadInfo.dTeam && row.reloadInfo.dTeam !== '-') {
    const teamLabel =
      row.reloadInfo.rit &&
      !row.reloadInfo.dTeam.toLowerCase().includes(row.reloadInfo.rit.toLowerCase())
        ? `${row.reloadInfo.dTeam} (${row.reloadInfo.rit})`
        : row.reloadInfo.dTeam;
    parts.push(`D Team: ${teamLabel}`);
  }
  if (row.status === 'Selesai' && row.reloadInfo.tglSetor) {
    parts.push(`Lunas ${formatDateDDMMYYYY(row.reloadInfo.tglSetor)}`);
  }
  return parts.length > 0 ? parts.join(' | ') : '-';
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
    [`Divisi: ${meta.divisi || 'Semua Divisi'} | Status Pengantaran: ${meta.statusFilter}`],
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
      'Status Pengantaran',
      'Info Pengantaran Ulang',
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
      formatReloadSummary(r),
    ]),
    [
      '',
      '',
      '',
      `Total Pending (${rows.length} Faktur)`,
      toCleanNumber(totalPending),
      '',
      '',
      '',
      '',
      '',
    ],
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
    { wch: 20 },
    { wch: 38 },
  ]);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Faktur Pending');

  const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  XLSX.writeFile(workbook, `List_Faktur_Pending_${todayStamp}.xlsx`);
}
