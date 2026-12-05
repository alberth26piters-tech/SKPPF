import * as XLSX from 'xlsx';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { PenjualanItem } from '../types/penjualan';
import { TandaTerimaItem } from '../types/tandaTerima';
import { generateId, getTodayISO } from './format';

export interface TandaTerimaParseResult {
  items: TandaTerimaItem[];
  skippedRows: number;
  warnings: string[];
}

const TEMPLATE_HEADERS = [
  'Divisi',
  'Tgl Tanda Terima',
  'No Tanda Terima',
  'Tgl Faktur',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah Manual',
  'Keterangan',
];

/**
 * Download an Excel (.xlsx) template file with exact SKPPF Tanda Terima import columns
 */
export function downloadTandaTerimaTemplate(): void {
  const sampleRows = [
    TEMPLATE_HEADERS,
    [
      'ABC PS',
      '01/12/2026',
      'TT-261201-001',
      '28/11/2026',
      'PL-001',
      'FJ-OLD-001',
      'Toko Sinar Poso',
      'Poso Kota',
      2500000,
      'Saldo awal tanda terima lama',
    ],
    [
      'ABC PS',
      '01/12/2026',
      'TT-261201-001',
      '28/11/2026',
      'PL-001',
      'FJ-OLD-002',
      'Toko Sinar Poso',
      'Poso Kota',
      1750000,
      'Saldo awal tanda terima lama',
    ],
    [
      'M1 MW',
      '02/12/2026',
      'TT-261202-001',
      '',
      'PL-002',
      'FJ-OLD-003',
      'Toko Jaya Abadi Bungku',
      'Bungku',
      3200000,
      'Nota manual tanpa data penjualan',
    ],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 14 }, // Divisi
    { wch: 18 }, // Tgl Tanda Terima
    { wch: 18 }, // No Tanda Terima
    { wch: 14 }, // Tgl Faktur
    { wch: 14 }, // No Rekap
    { wch: 18 }, // No Faktur
    { wch: 26 }, // Nama Toko
    { wch: 16 }, // Area
    { wch: 16 }, // Jumlah Manual
    { wch: 28 }, // Keterangan
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Tanda Terima');
  XLSX.writeFile(workbook, 'Template_Import_Tanda_Terima_SKPPF.xlsx');
}

function normalizeHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseExcelDateToISO(raw: unknown, fallbackToday: boolean): string {
  if (raw === null || raw === undefined || raw === '') {
    return fallbackToday ? getTodayISO() : '';
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  const str = String(raw).trim();
  if (!str || str === '-') {
    return fallbackToday ? getTodayISO() : '';
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(str);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(str);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // Fallback JS Date parse
  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return fallbackToday ? getTodayISO() : '';
}

function parseNominal(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const str = String(raw ?? '').trim();
  if (!str) return 0;

  const cleaned = str.replace(/rp\.?/gi, '').replace(/\s+/g, '');

  // Indonesian thousands separator e.g. "2.500.000" or "2.500.000,00"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const withoutDots = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(withoutDots);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }

  // Comma thousands separator e.g. "2,500,000"
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const withoutCommas = cleaned.replace(/,/g, '');
    const num = Number(withoutCommas);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }

  const numericOnly = cleaned.replace(/[^0-9.-]/g, '');
  const parsed = Number(numericOnly);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

/**
 * Parse an uploaded Excel (.xlsx, .xls) or CSV file into TandaTerimaItem records.
 * Supports both standalone opening-balance records (no Penjualan record) and records matching skppf_penjualan.
 */
export async function parseTandaTerimaFile(file: File): Promise<TandaTerimaParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];

  if (!firstSheetName) {
    throw new Error('File tidak memiliki lembar kerja (sheet) yang dapat dibaca.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  if (rawRows.length === 0) {
    throw new Error('File kosong atau tidak memiliki baris data di bawah header.');
  }

  // Optional lookup to link matching Penjualan records if No Faktur already exists
  const penjualanByFaktur = new Map<string, PenjualanItem>();
  loadPenjualanFromStorage().forEach((inv) => {
    const key = (inv.noFaktur || '').trim().toLowerCase();
    if (key && key !== '-' && !penjualanByFaktur.has(key)) {
      penjualanByFaktur.set(key, inv);
    }
  });

  const items: TandaTerimaItem[] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  rawRows.forEach((row, index) => {
    const normalizedMap = new Map<string, unknown>();
    Object.entries(row).forEach(([key, val]) => {
      normalizedMap.set(normalizeHeader(key), val);
    });

    const getVal = (...aliases: string[]): unknown => {
      for (const alias of aliases) {
        if (normalizedMap.has(alias)) {
          return normalizedMap.get(alias);
        }
      }
      return '';
    };

    const divisi = String(getVal('divisi', 'division', 'principal', 'brand') ?? '').trim();
    const tglTTRaw = getVal(
      'tgltandaterima',
      'tanggaltandaterima',
      'tgltt',
      'tanggaltt',
      'tgl',
      'tanggal'
    );
    const noTandaTerima = String(
      getVal('notandaterima', 'nomortandaterima', 'nott', 'tandaterima', 'notamanual') ?? ''
    ).trim();
    const tglFakturRaw = getVal('tglfaktur', 'tanggalfaktur', 'datefaktur');
    const noRekap = String(getVal('norekap', 'rekap', 'nomorrekap') ?? '').trim();
    const noFaktur = String(
      getVal('nofaktur', 'faktur', 'nomorfaktur', 'invoice', 'noinvoice') ?? ''
    ).trim();
    const namaToko = String(
      getVal('namatoko', 'toko', 'pelanggan', 'customer', 'outlet') ?? ''
    ).trim();
    const area = String(getVal('area', 'daerah', 'lokasi', 'kecamatan', 'kota') ?? '').trim();
    const jumlahManualRaw = getVal(
      'jumlahmanual',
      'nominalmanual',
      'jumlah',
      'nominal',
      'total',
      'nilai',
      'amount'
    );
    const keterangan = String(getVal('keterangan', 'ket', 'catatan', 'notes', 'note') ?? '').trim();

    const isRowEmpty =
      !divisi &&
      !noTandaTerima &&
      !noRekap &&
      !noFaktur &&
      !namaToko &&
      !area &&
      !jumlahManualRaw &&
      !keterangan;

    if (isRowEmpty) {
      skippedRows += 1;
      return;
    }

    if (!noTandaTerima) {
      skippedRows += 1;
      warnings.push(`Baris ${index + 2} dilewati karena No Tanda Terima kosong.`);
      return;
    }

    if (!noFaktur && !namaToko) {
      skippedRows += 1;
      warnings.push(`Baris ${index + 2} dilewati karena No Faktur dan Nama Toko kosong.`);
      return;
    }

    const jumlahManual = parseNominal(jumlahManualRaw);
    const tglTandaTerima = parseExcelDateToISO(tglTTRaw, true);
    const tglFaktur = parseExcelDateToISO(tglFakturRaw, false);

    const matchedPenjualan = noFaktur
      ? penjualanByFaktur.get(noFaktur.toLowerCase())
      : undefined;

    items.push({
      id: generateId('ttimp'),
      tglTandaTerima,
      divisi: divisi || matchedPenjualan?.divisi || '-',
      noTandaTerima,
      noRekap: noRekap || matchedPenjualan?.noRekap || '-',
      noFaktur: noFaktur || '-',
      namaToko: namaToko || matchedPenjualan?.namaToko || '-',
      area: area || matchedPenjualan?.area || '-',
      tglFaktur: tglFaktur || matchedPenjualan?.tglFaktur || '',
      jumlahFaktur: matchedPenjualan ? Number(matchedPenjualan.jumlah) || jumlahManual : jumlahManual,
      jumlahManual,
      keterangan,
      penjualanId: matchedPenjualan?.id,
      source: 'import',
    });
  });

  return { items, skippedRows, warnings };
}
