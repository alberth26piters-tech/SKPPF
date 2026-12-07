import * as XLSX from 'xlsx';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../types/penjualan';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import { applyExcelNumberFormatAndCols } from './excelExports';
import { formatDateDDMMYYYY, toCleanNumber } from './format';

export interface ListKreditExportMeta {
  startDate: string;
  endDate: string;
  pic: string;
  divisi: string;
  noFaktur: string;
}

export function exportListKreditToExcel(
  rows: SetoranPengantaranItem[],
  meta: ListKreditExportMeta
): void {
  let companyName = DEFAULT_COMPANY_NAME;
  try {
    const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) companyName = saved.trim();
  } catch {
    // fallback default
  }

  const periodeLabel =
    meta.startDate && meta.endDate
      ? `${formatDateDDMMYYYY(meta.startDate)} s/d ${formatDateDDMMYYYY(meta.endDate)}`
      : meta.startDate
        ? `Mulai ${formatDateDDMMYYYY(meta.startDate)}`
        : meta.endDate
          ? `Sampai ${formatDateDDMMYYYY(meta.endDate)}`
          : 'Semua Periode';

  const totalKredit = rows.reduce((sum, r) => sum + toCleanNumber(r.kredit), 0);

  const sheetData: (string | number)[][] = [
    [companyName],
    ['LAPORAN LIST KREDIT (SKPPF)'],
    [`Periode Tgl Kredit: ${periodeLabel} | PIC: ${meta.pic || 'Semua PIC'} | Divisi: ${meta.divisi || 'Semua Divisi'}`],
    [],
    ['Divisi', 'No Rekap', 'No Faktur', 'Nama Toko', 'Jumlah', 'Keterangan'],
    ...rows.map((r) => [
      r.divisi,
      r.noRekap,
      r.noFaktur,
      r.namaToko,
      toCleanNumber(r.kredit),
      r.ketPending || '',
    ]),
    ['', '', '', `Total Kredit (${rows.length} Faktur)`, toCleanNumber(totalKredit), ''],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
  applyExcelNumberFormatAndCols(worksheet, [
    { wch: 16 },
    { wch: 18 },
    { wch: 20 },
    { wch: 28 },
    { wch: 18 },
    { wch: 28 },
  ]);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'List Kredit');

  const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  XLSX.writeFile(workbook, `Laporan_List_Kredit_${todayStamp}.xlsx`);
}
