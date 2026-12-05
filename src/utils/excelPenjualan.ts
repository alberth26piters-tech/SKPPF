import * as XLSX from 'xlsx';
import { PenjualanItem } from '../types/penjualan';
import { generateId, getTodayISO } from './format';

export interface ParseResult {
  items: PenjualanItem[];
  skippedRows: number;
  warnings: string[];
}

const TEMPLATE_HEADERS = [
  'Poso/MW',
  'Divisi',
  'Tgl Faktur',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
];

/**
 * Download an Excel (.xlsx) template file with exact SKPPF Penjualan columns
 */
export function downloadPenjualanTemplate(): void {
  const sampleRows = [
    TEMPLATE_HEADERS,
    ['Poso', 'ABC PS', '01/12/2026', 'RKP-2612-010', 'FJ-ABC-2612010', 'Toko Sinar Poso', 'Poso Kota', 3750000],
    ['MW', 'M1 MW', '02/12/2026', 'RKP-2612-011', 'FJ-M1-2612011', 'Toko Jaya Abadi Bungku', 'Bungku', 5200000],
    ['MW', 'NESTLE MW', '03/12/2026', 'RKP-2612-012', 'FJ-NST-2612012', 'Minimarket Bahodopi Mart', 'Bahodopi', 4150000],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 18 },
    { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Penjualan');
  XLSX.writeFile(workbook, 'Template_Import_Penjualan_SKPPF.xlsx');
}

function normalizeHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseWilayah(raw: unknown): string {
  const val = String(raw ?? '').trim();
  if (!val) return 'Poso';
  const lower = val.toLowerCase();
  if (lower === 'mw' || lower.includes('morowali')) return 'MW';
  if (lower.includes('poso')) return 'Poso';
  return val;
}

function parseExcelDateToISO(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') {
    return getTodayISO();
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

  return getTodayISO();
}

function parseNominal(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.round(raw);
  }
  const str = String(raw ?? '').trim();
  if (!str) return 0;

  // Strip currency prefix and whitespace
  const cleaned = str.replace(/rp\.?/gi, '').replace(/\s+/g, '');

  // If format is Indonesian thousand dots like "4.250.000" or "4.250.000,00"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const withoutDots = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(withoutDots);
    return Number.isFinite(num) ? Math.round(num) : 0;
  }

  // If format uses commas for thousands like "4,250,000"
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const withoutCommas = cleaned.replace(/,/g, '');
    const num = Number(withoutCommas);
    return Number.isFinite(num) ? Math.round(num) : 0;
  }

  const numericOnly = cleaned.replace(/[^0-9.-]/g, '');
  const parsed = Number(numericOnly);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

/**
 * Parse an uploaded Excel (.xlsx, .xls) or CSV file into PenjualanItem records
 */
export async function parsePenjualanFile(file: File): Promise<ParseResult> {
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

  const items: PenjualanItem[] = [];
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

    const posoMwRaw = getVal('posomw', 'wilayah', 'cabang', 'poso', 'mw');
    const divisi = String(getVal('divisi', 'division', 'principal', 'brand') ?? '').trim();
    const tglFakturRaw = getVal('tglfaktur', 'tanggalfaktur', 'tanggal', 'tgl', 'date');
    const noRekap = String(getVal('norekap', 'rekap', 'nomorrekap') ?? '').trim();
    const noFaktur = String(getVal('nofaktur', 'faktur', 'nomorfaktur', 'invoice', 'noinvoice') ?? '').trim();
    const namaToko = String(getVal('namatoko', 'toko', 'pelanggan', 'customer', 'outlet') ?? '').trim();
    const area = String(getVal('area', 'daerah', 'lokasi', 'kecamatan', 'kota') ?? '').trim();
    const jumlahRaw = getVal('jumlah', 'nominal', 'total', 'nilaifaktur', 'nilai', 'amount');

    // Skip completely empty rows
    const isRowEmpty = !divisi && !noRekap && !noFaktur && !namaToko && !area && !jumlahRaw;
    if (isRowEmpty) {
      skippedRows += 1;
      return;
    }

    if (!noFaktur && !namaToko) {
      skippedRows += 1;
      warnings.push(`Baris ${index + 2} dilewati karena No Faktur dan Nama Toko kosong.`);
      return;
    }

    items.push({
      id: generateId('imp'),
      posoMw: parseWilayah(posoMwRaw),
      divisi: divisi || '-',
      tglFaktur: parseExcelDateToISO(tglFakturRaw),
      noRekap: noRekap || '-',
      noFaktur: noFaktur || '-',
      namaToko: namaToko || '-',
      area: area || '-',
      jumlah: parseNominal(jumlahRaw),
    });
  });

  return { items, skippedRows, warnings };
}
