import { AuditLogRecord } from '../types/auditLog';
import { appStorageGetRaw } from '../services/appStorage';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../types/penjualan';
import { exportStyledExcel } from './excelStyled';
import { formatDateDDMMYYYY, formatDateTimeID, getTodayISO } from './format';

export interface AuditLogExportFilterMeta {
  startDate: string;
  endDate: string;
  user: string;
  modul: string;
  aksi: string;
  search: string;
}

/**
 * Neutralizes potential spreadsheet formula injection prefixes on free-text audit cells.
 */
function safeExcelText(raw: string): string {
  const val = String(raw ?? '').trim();
  if (!val) return '-';
  if (/^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

function getCompanyName(): string {
  try {
    const saved = appStorageGetRaw(COMPANY_NAME_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim() : DEFAULT_COMPANY_NAME;
  } catch {
    return DEFAULT_COMPANY_NAME;
  }
}

export function exportAuditLogsToExcel(
  logs: AuditLogRecord[],
  meta: AuditLogExportFilterMeta
): void {
  const companyName = getCompanyName();
  const periodLabel =
    meta.startDate || meta.endDate
      ? `${meta.startDate ? formatDateDDMMYYYY(meta.startDate) : 'Awal'} s/d ${meta.endDate ? formatDateDDMMYYYY(meta.endDate) : 'Akhir'}`
      : 'Semua Tanggal';

  const filterSummary = [
    `Periode: ${periodLabel}`,
    `User: ${meta.user || 'Semua User'}`,
    `Modul: ${meta.modul || 'Semua Modul'}`,
    `Aksi: ${meta.aksi || 'Semua Aksi'}`,
    meta.search ? `Kata Kunci: ${meta.search}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const sheetRows: (string | number)[][] = [
    [companyName],
    ['LAPORAN HISTORY EDIT (AUDIT LOG) — SKPPF'],
    [filterSummary],
    [`Dicetak: ${formatDateTimeID(new Date().toISOString())} · Total ${logs.length} baris log`],
    [],
    [
      'No',
      'Waktu',
      'Username',
      'Nama Lengkap',
      'Role',
      'Modul',
      'Aksi',
      'Referensi',
      'Ringkasan Perubahan',
      'Sumber Aplikasi',
    ],
  ];

  logs.forEach((log, idx) => {
    sheetRows.push([
      idx + 1,
      formatDateTimeID(log.timestamp),
      safeExcelText(log.username),
      safeExcelText(log.namaLengkap),
      safeExcelText(log.role),
      safeExcelText(log.modul),
      safeExcelText(log.aksi),
      safeExcelText(log.referensi),
      safeExcelText(log.ringkasanPerubahan),
      safeExcelText(log.sumberAplikasi),
    ]);
  });

  const today = getTodayISO().replace(/-/g, '');
  exportStyledExcel({
    fileName: `SKPPF_History_Edit_${today}.xlsx`,
    sheets: [
      {
        name: 'History Edit',
        data: sheetRows,
        baseCols: [
          { wch: 6 },
          { wch: 22 },
          { wch: 16 },
          { wch: 24 },
          { wch: 15 },
          { wch: 22 },
          { wch: 12 },
          { wch: 28 },
          { wch: 58 },
          { wch: 16 },
        ],
      },
    ],
  });
}
