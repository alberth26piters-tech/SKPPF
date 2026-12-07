import * as XLSX from 'xlsx';
import { PenjualanItem } from '../types/penjualan';
import { applyExcelNumberFormatAndCols } from './excelExports';
import { generateId, getTodayISO, toCleanNumber } from './format';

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
  applyExcelNumberFormatAndCols(worksheet, [
    { wch: 12 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
    { wch: 18 },
    { wch: 16 },
  ]);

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
  return Math.max(0, Math.round(toCleanNumber(raw)));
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

/**
 * Normalize No Faktur for duplicate detection (case-insensitive & space-insensitive).
 * Returns empty string for blank or placeholder "-" values.
 */
export function normalizePenjualanFakturKey(raw?: string | null): string {
  const cleaned = (raw ?? '').trim().replace(/\s+/g, '').toUpperCase();
  return !cleaned || cleaned === '-' ? '' : cleaned;
}

export type DuplicateReason = 'database' | 'intra_file' | 'both';

export interface QuarantinedDuplicateItem {
  quarantineId: string;
  incoming: PenjualanItem;
  existing: PenjualanItem;
  reason: DuplicateReason;
  statusLabel: string;
  normalizedFaktur: string;
}

export interface DuplicatePartitionResult {
  validItems: PenjualanItem[];
  quarantinedItems: QuarantinedDuplicateItem[];
}

/**
 * Separate parsed Penjualan import rows into:
 * 1. `validItems`: new unique invoices ready to be saved immediately
 * 2. `quarantinedItems`: duplicate No Faktur rows (against database and/or within the same import)
 *    held back for explicit user review & approval.
 */
export function partitionPenjualanDuplicates(params: {
  incomingItems: PenjualanItem[];
  existingItems: PenjualanItem[];
  importMode: 'append' | 'replace';
  sourceType: 'file' | 'paste';
}): DuplicatePartitionResult {
  const { incomingItems, existingItems, importMode, sourceType } = params;

  const existingByFaktur = new Map<string, PenjualanItem>();
  if (importMode === 'append') {
    existingItems.forEach((inv) => {
      const key = normalizePenjualanFakturKey(inv.noFaktur);
      if (key && !existingByFaktur.has(key)) {
        existingByFaktur.set(key, inv);
      }
    });
  }

  const seenInBatch = new Map<string, PenjualanItem>();
  const validItems: PenjualanItem[] = [];
  const quarantinedItems: QuarantinedDuplicateItem[] = [];
  const intraLabel =
    sourceType === 'paste' ? 'Dobel di dalam data paste' : 'Dobel di dalam file Excel';

  incomingItems.forEach((row, idx) => {
    const normF = normalizePenjualanFakturKey(row.noFaktur);
    if (!normF) {
      validItems.push(row);
      return;
    }

    const dbMatch = existingByFaktur.get(normF);
    const batchMatch = seenInBatch.get(normF);

    if (dbMatch && batchMatch) {
      quarantinedItems.push({
        quarantineId: `q-${idx}-${row.id}`,
        incoming: row,
        existing: dbMatch,
        reason: 'both',
        statusLabel:
          sourceType === 'paste'
            ? 'Sudah ada di database & dobel di paste'
            : 'Sudah ada di database & dobel di file',
        normalizedFaktur: normF,
      });
      return;
    }

    if (dbMatch) {
      seenInBatch.set(normF, row);
      quarantinedItems.push({
        quarantineId: `q-${idx}-${row.id}`,
        incoming: row,
        existing: dbMatch,
        reason: 'database',
        statusLabel: 'Sudah ada di database',
        normalizedFaktur: normF,
      });
      return;
    }

    if (batchMatch) {
      quarantinedItems.push({
        quarantineId: `q-${idx}-${row.id}`,
        incoming: row,
        existing: batchMatch,
        reason: 'intra_file',
        statusLabel: intraLabel,
        normalizedFaktur: normF,
      });
      return;
    }

    seenInBatch.set(normF, row);
    validItems.push(row);
  });

  return { validItems, quarantinedItems };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }

  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 5);
  const tabCount = sample.reduce((sum, l) => sum + (l.split('\t').length - 1), 0);
  if (tabCount > 0) return '\t';
  const semiCount = sample.reduce((sum, l) => sum + (l.split(';').length - 1), 0);
  const commaCount = sample.reduce((sum, l) => sum + (l.split(',').length - 1), 0);
  return semiCount >= commaCount && semiCount > 0 ? ';' : ',';
}

const KNOWN_HEADER_ALIASES = new Set([
  'posomw',
  'wilayah',
  'cabang',
  'poso',
  'mw',
  'divisi',
  'division',
  'principal',
  'brand',
  'tglfaktur',
  'tanggalfaktur',
  'tanggal',
  'tgl',
  'date',
  'norekap',
  'rekap',
  'nomorrekap',
  'nofaktur',
  'faktur',
  'nomorfaktur',
  'invoice',
  'noinvoice',
  'namatoko',
  'toko',
  'pelanggan',
  'customer',
  'outlet',
  'area',
  'daerah',
  'lokasi',
  'kecamatan',
  'kota',
  'jumlah',
  'nominal',
  'total',
  'nilaifaktur',
  'nilai',
  'amount',
]);

/**
 * Parse tab/semicolon/comma-delimited text pasted from Excel, Google Sheets, or CSV
 * into PenjualanItem records. Supports both headered and headerless pasted tables.
 */
export function parsePenjualanPastedText(rawText: string): ParseResult {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');

  if (lines.length === 0) {
    throw new Error('Data paste masih kosong. Salin baris tabel dari Excel lalu tempel di kolom di atas.');
  }

  const delimiter = detectDelimiter(lines);
  const matrix = lines.map((line) => splitDelimitedLine(line, delimiter));

  // Detect whether row 0 is a header row
  const firstRowNormalized = matrix[0].map((cell) => normalizeHeader(cell));
  const headerMatches = firstRowNormalized.filter((h) => KNOWN_HEADER_ALIASES.has(h)).length;
  const hasHeader = headerMatches >= 2;

  const dataRows = hasHeader ? matrix.slice(1) : matrix;
  if (dataRows.length === 0) {
    throw new Error('Hanya ditemukan baris header tanpa baris data penjualan.');
  }

  const items: PenjualanItem[] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  dataRows.forEach((cells, idx) => {
    const rowNumber = hasHeader ? idx + 2 : idx + 1;
    let posoMwRaw = '';
    let divisi = '';
    let tglFakturRaw = '';
    let noRekap = '';
    let noFaktur = '';
    let namaToko = '';
    let area = '';
    let jumlahRaw = '';

    if (hasHeader) {
      const normalizedMap = new Map<string, string>();
      firstRowNormalized.forEach((h, colIdx) => {
        if (h && !normalizedMap.has(h)) {
          normalizedMap.set(h, cells[colIdx] ?? '');
        }
      });

      const getVal = (...aliases: string[]): string => {
        for (const alias of aliases) {
          if (normalizedMap.has(alias)) {
            return normalizedMap.get(alias) ?? '';
          }
        }
        return '';
      };

      posoMwRaw = getVal('posomw', 'wilayah', 'cabang', 'poso', 'mw');
      divisi = getVal('divisi', 'division', 'principal', 'brand').trim();
      tglFakturRaw = getVal('tglfaktur', 'tanggalfaktur', 'tanggal', 'tgl', 'date');
      noRekap = getVal('norekap', 'rekap', 'nomorrekap').trim();
      noFaktur = getVal('nofaktur', 'faktur', 'nomorfaktur', 'invoice', 'noinvoice').trim();
      namaToko = getVal('namatoko', 'toko', 'pelanggan', 'customer', 'outlet').trim();
      area = getVal('area', 'daerah', 'lokasi', 'kecamatan', 'kota').trim();
      jumlahRaw = getVal('jumlah', 'nominal', 'total', 'nilaifaktur', 'nilai', 'amount');
    } else if (cells.length >= 8) {
      // Standard 8-column order: Poso/MW | Divisi | Tgl Faktur | No Rekap | No Faktur | Nama Toko | Area | Jumlah
      [posoMwRaw, divisi, tglFakturRaw, noRekap, noFaktur, namaToko, area, jumlahRaw] = cells;
    } else if (cells.length === 7) {
      // 7-column order without Poso/MW: Divisi | Tgl Faktur | No Rekap | No Faktur | Nama Toko | Area | Jumlah
      posoMwRaw = 'Poso';
      [divisi, tglFakturRaw, noRekap, noFaktur, namaToko, area, jumlahRaw] = cells;
    } else {
      skippedRows += 1;
      warnings.push(
        `Baris ${rowNumber} dilewati karena jumlah kolom kurang (${cells.length} kolom, minimal 7-8 kolom).`
      );
      return;
    }

    const isRowEmpty = !divisi && !noRekap && !noFaktur && !namaToko && !area && !jumlahRaw;
    if (isRowEmpty) {
      skippedRows += 1;
      return;
    }

    if (!noFaktur && !namaToko) {
      skippedRows += 1;
      warnings.push(`Baris ${rowNumber} dilewati karena No Faktur dan Nama Toko kosong.`);
      return;
    }

    items.push({
      id: generateId('imp'),
      posoMw: parseWilayah(posoMwRaw),
      divisi: divisi.trim() || '-',
      tglFaktur: parseExcelDateToISO(tglFakturRaw),
      noRekap: noRekap.trim() || '-',
      noFaktur: noFaktur.trim() || '-',
      namaToko: namaToko.trim() || '-',
      area: area.trim() || '-',
      jumlah: parseNominal(jumlahRaw),
    });
  });

  return { items, skippedRows, warnings };
}
