import { FakturPendingRow } from '../types/fakturPending';
import { appStorageGetRaw } from '../services/appStorage';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../types/penjualan';
import { exportStyledExcel } from './excelStyled';
import { formatDateDDMMYYYY, toCleanNumber } from './format';

export interface FakturPendingExportMeta {
  divisi: string;
  statusFilter: string;
  startDate?: string;
  endDate?: string;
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

function formatPeriodeMeta(startDate?: string, endDate?: string): string {
  const s = (startDate ?? '').trim();
  const e = (endDate ?? '').trim();
  if (s && e) return `Periode: ${formatDateDDMMYYYY(s)} s/d ${formatDateDDMMYYYY(e)}`;
  if (s) return `Periode: Mulai ${formatDateDDMMYYYY(s)}`;
  if (e) return `Periode: Sampai ${formatDateDDMMYYYY(e)}`;
  return '';
}

export function exportFakturPendingToExcel(
  rows: FakturPendingRow[],
  meta: FakturPendingExportMeta
): void {
  let companyName = DEFAULT_COMPANY_NAME;
  try {
    const saved = appStorageGetRaw(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) companyName = saved.trim();
  } catch {
    // fallback default
  }

  const totalPending = rows.reduce((sum, r) => sum + toCleanNumber(r.jumlahPending), 0);
  const periodeText = formatPeriodeMeta(meta.startDate, meta.endDate);
  const filterMetaParts = [
    `Divisi: ${meta.divisi || 'Semua Divisi'}`,
    ...(periodeText ? [periodeText] : []),
    `Status Pengantaran: ${meta.statusFilter}`,
  ];

  const sheetData: (string | number)[][] = [
    [companyName],
    ['LIST FAKTUR PENDING (SKPPF)'],
    [filterMetaParts.join(' | ')],
    [],
    [
      'Divisi',
      'Tgl Faktur',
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
    ...rows.map((r) => {
      const effDate = (r.tglFaktur || '').trim() || (r.tglSetor || '').trim();
      return [
        r.divisi,
        effDate ? formatDateDDMMYYYY(effDate) : '-',
        r.noFaktur,
        r.namaToko,
        r.area,
        toCleanNumber(r.jumlahPending),
        r.keteranganPending || '',
        r.keteranganBarang || '',
        r.ketJumlahPending || '',
        r.settledReason === 'retur_full' ? 'Selesai / Lunas (Retur Full)' : r.status,
        formatReloadSummary(r),
      ];
    }),
    [
      '',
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

  const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  exportStyledExcel({
    fileName: `List_Faktur_Pending_${todayStamp}.xlsx`,
    sheets: [
      {
        name: 'Faktur Pending',
        data: sheetData,
        baseCols: [
          { wch: 14 }, // Divisi
          { wch: 13 }, // Tgl Faktur
          { wch: 18 }, // No Faktur
          { wch: 26 }, // Nama Toko
          { wch: 24 }, // Area
          { wch: 18 }, // Jumlah
          { wch: 24 }, // Keterangan Pending
          { wch: 26 }, // Keterangan Barang
          { wch: 22 }, // Ket Jumlah Pending
          { wch: 24 }, // Status Pengantaran
          { wch: 38 }, // Info Pengantaran Ulang
        ],
      },
    ],
  });
}
