import * as XLSX from 'xlsx';
import { PenjualanItem } from '../types/penjualan';
import { exportStyledExcel } from './excelStyled';
import { generateId, getTodayISO, toCleanNumber } from './format';

export interface KanvasFakturParseResult {
  items: PenjualanItem[];
  skippedRows: number;
  warnings: string[];
}

export interface KanvasFakturImportContext {
  kanvasCode: string;
  divisi: string;
  defaultPosoMw: string;
}

const KANVAS_TEMPLATE_HEADERS = [
  'Tgl Faktur',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
  'Poso/MW',
];

/**
 * Download an Excel (.xlsx) template specifically for importing Kanvas invoices
 * directly inside Setoran Pengantaran.
 */
export function downloadKanvasFakturTemplate(kanvasCode?: string, defaultPosoMw = 'Poso'): void {
  const safeCode = (kanvasCode || 'KANVAS-001').trim();
  const sampleRows = [
    KANVAS_TEMPLATE_HEADERS,
    ['05/12/2026', 'FJ-KVS-001', 'Toko Sinar Poso', 'Poso Kota', 2450000, defaultPosoMw],
    ['05/12/2026', 'FJ-KVS-002', 'UD. Berkah Tentena', 'Tentena', 1875000, defaultPosoMw],
    ['06/12/2026', 'FJ-KVS-003', 'Kios Sumber Rezeki', 'Lage', 3120000, defaultPosoMw],
  ];

  const fileSuffix = safeCode.replace(/[^a-zA-Z0-9_-]+/g, '_');
  exportStyledExcel({
    fileName: `Template_Faktur_Kanvas_${fileSuffix}.xlsx`,
    sheets: [
      {
        name: 'Faktur Kanvas',
        data: sampleRows,
        headerRowIndex: 0,
        baseCols: [
          { wch: 14 },
          { wch: 18 },
          { wch: 28 },
          { wch: 18 },
          { wch: 16 },
          { wch: 12 },
        ],
      },
    ],
  });
}

function normalizeHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseWilayah(raw: unknown, fallback: string): string {
  const val = String(raw ?? '').trim();
  if (!val) return fallback || 'Poso';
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

  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(str);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(str);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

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
 * Parse an uploaded Excel/CSV file into PenjualanItem records bound to a specific Kanvas load.
 * Accepts both the simplified Kanvas template (Tgl Faktur | No Faktur | Nama Toko | Area | Jumlah | Poso/MW)
 * and standard Penjualan Excel exports.
 */
export async function parseKanvasFakturFile(
  file: File,
  context: KanvasFakturImportContext
): Promise<KanvasFakturParseResult> {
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
    const tglFakturRaw = getVal('tglfaktur', 'tanggalfaktur', 'tanggal', 'tgl', 'date');
    const noFaktur = String(
      getVal('nofaktur', 'faktur', 'nomorfaktur', 'invoice', 'noinvoice') ?? ''
    ).trim();
    const namaToko = String(
      getVal('namatoko', 'toko', 'pelanggan', 'customer', 'outlet') ?? ''
    ).trim();
    const area = String(getVal('area', 'daerah', 'lokasi', 'kecamatan', 'kota') ?? '').trim();
    const jumlahRaw = getVal('jumlah', 'nominal', 'total', 'nilaifaktur', 'nilai', 'amount');

    const isRowEmpty = !noFaktur && !namaToko && !area && !jumlahRaw;
    if (isRowEmpty) {
      skippedRows += 1;
      return;
    }

    if (!noFaktur) {
      skippedRows += 1;
      warnings.push(`Baris ${index + 2} dilewati karena No Faktur kosong.`);
      return;
    }

    items.push({
      id: generateId('pj_kvs'),
      posoMw: parseWilayah(posoMwRaw, context.defaultPosoMw),
      divisi: context.divisi || '-',
      tglFaktur: parseExcelDateToISO(tglFakturRaw),
      noRekap: context.kanvasCode,
      noFaktur,
      namaToko: namaToko || '-',
      area: area || '-',
      jumlah: parseNominal(jumlahRaw),
    });
  });

  return { items, skippedRows, warnings };
}
