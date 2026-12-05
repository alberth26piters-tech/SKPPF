import * as XLSX from 'xlsx';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { loadTandaTerimaFromStorage } from '../data/tandaTerimaStorage';
import { DeliveryItem } from '../types/delivery';
import { PenjualanItem } from '../types/penjualan';
import { TandaTerimaItem } from '../types/tandaTerima';
import { generateId, getTodayISO } from './format';

export interface DeliveryParseResult {
  items: DeliveryItem[];
  skippedRows: number;
  intraFileDuplicates: number;
  warnings: string[];
}

const TEMPLATE_HEADERS = [
  'Tgl Muat',
  'PIC',
  'D Team',
  'Rit',
  'Divisi',
  'No Tanda Terima',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
];

/**
 * Unique deduplication key for Delivery rows: (Tgl Muat + PIC + Rit + No Faktur)
 */
export function makeDeliveryDuplicateKey(
  item: Pick<DeliveryItem, 'tglMuat' | 'pic' | 'rit' | 'noFaktur'>
): string {
  const norm = (val?: string | null) => (val ?? '').trim().toLowerCase();
  return `${norm(item.tglMuat)}|${norm(item.pic)}|${norm(item.rit)}|${norm(item.noFaktur)}`;
}

/**
 * Download an Excel (.xlsx) template file with exact SKPPF Delivery import columns
 */
export function downloadDeliveryTemplate(): void {
  const sampleRows = [
    TEMPLATE_HEADERS,
    [
      '01/12/2026',
      'Budi Santoso',
      'Andi / Rahmat',
      'Rit 1',
      'ABC PS',
      'TT-261201-001',
      'PL-001',
      'FJ-DLV-001',
      'Toko Sinar Poso',
      'Poso Kota',
      3500000,
    ],
    [
      '01/12/2026',
      'Budi Santoso',
      'Andi / Rahmat',
      'Rit 1',
      'ABC PS',
      '',
      'PL-002',
      'FJ-DLV-002',
      'Toko Makmur Tentena',
      'Tentena',
      2150000,
    ],
    [
      '02/12/2026',
      'Hendra Wijaya',
      'Dedi',
      'Rit 2',
      'M1 MW',
      '',
      'PL-003',
      'FJ-DLV-003',
      'Toko Jaya Abadi Bungku',
      '',
      4800000,
    ],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 13 }, // Tgl Muat
    { wch: 18 }, // PIC
    { wch: 18 }, // D Team
    { wch: 10 }, // Rit
    { wch: 14 }, // Divisi
    { wch: 18 }, // No Tanda Terima
    { wch: 14 }, // No Rekap
    { wch: 18 }, // No Faktur
    { wch: 26 }, // Nama Toko
    { wch: 16 }, // Area
    { wch: 16 }, // Jumlah
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Delivery');
  XLSX.writeFile(workbook, 'Template_Import_Delivery_SKPPF.xlsx');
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

  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const withoutDots = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(withoutDots);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }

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
 * Parse an uploaded Excel (.xlsx, .xls) or CSV file into DeliveryItem records.
 * Deduplicates intra-file rows by (Tgl Muat + PIC + Rit + No Faktur).
 */
export async function parseDeliveryFile(file: File): Promise<DeliveryParseResult> {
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

  // Optional enrichment lookups against Penjualan & Tanda Terima
  const penjualanByFaktur = new Map<string, PenjualanItem>();
  loadPenjualanFromStorage().forEach((inv) => {
    const fKey = (inv.noFaktur || '').trim().toLowerCase();
    if (fKey && fKey !== '-' && !penjualanByFaktur.has(fKey)) {
      penjualanByFaktur.set(fKey, inv);
    }
  });

  const ttByNoTTAndFaktur = new Map<string, TandaTerimaItem>();
  loadTandaTerimaFromStorage().forEach((tt) => {
    const ttKey = (tt.noTandaTerima || '').trim().toLowerCase();
    const fKey = (tt.noFaktur || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && fKey && fKey !== '-') {
      ttByNoTTAndFaktur.set(`${ttKey}|${fKey}`, tt);
    }
  });

  const items: DeliveryItem[] = [];
  const warnings: string[] = [];
  const seenInFile = new Set<string>();
  let skippedRows = 0;
  let intraFileDuplicates = 0;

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

    const tglMuatRaw = getVal('tglmuat', 'tanggalmuat', 'tgldelivery', 'tanggal', 'tgl', 'date');
    const pic = String(getVal('pic', 'driver', 'supir', 'sales', 'penanggungjawab') ?? '').trim();
    const dTeam = String(getVal('dteam', 'team', 'timdelivery', 'helper', 'kernet') ?? '').trim();
    const rit = String(getVal('rit', 'trip', 'pengiriman') ?? '').trim();
    const divisi = String(getVal('divisi', 'division', 'principal', 'brand') ?? '').trim();
    const noTandaTerima = String(
      getVal('notandaterima', 'nomortandaterima', 'nott', 'tandaterima', 'notamanual') ?? ''
    ).trim();
    const noRekap = String(getVal('norekap', 'rekap', 'nomorrekap') ?? '').trim();
    const noFaktur = String(
      getVal('nofaktur', 'faktur', 'nomorfaktur', 'invoice', 'noinvoice') ?? ''
    ).trim();
    const namaToko = String(
      getVal('namatoko', 'toko', 'pelanggan', 'customer', 'outlet') ?? ''
    ).trim();
    const area = String(getVal('area', 'daerah', 'lokasi', 'kecamatan', 'kota') ?? '').trim();
    const jumlahRaw = getVal('jumlah', 'nominal', 'total', 'nilaifaktur', 'nilai', 'amount');
    const tglFakturRaw = getVal('tglfaktur', 'tanggalfaktur');
    const keterangan = String(getVal('keterangan', 'ket', 'catatan', 'status') ?? '').trim();

    const isRowEmpty =
      !pic &&
      !dTeam &&
      !rit &&
      !divisi &&
      !noTandaTerima &&
      !noRekap &&
      !noFaktur &&
      !namaToko &&
      !area &&
      !jumlahRaw;

    if (isRowEmpty) {
      skippedRows += 1;
      return;
    }

    if (!noFaktur) {
      skippedRows += 1;
      warnings.push(`Baris ${index + 2} dilewati karena No Faktur kosong.`);
      return;
    }

    const tglMuat = parseExcelDateToISO(tglMuatRaw, true);
    const resolvedPic = pic || '-';
    const resolvedRit = rit || 'Rit 1';

    const dupKey = makeDeliveryDuplicateKey({
      tglMuat,
      pic: resolvedPic,
      rit: resolvedRit,
      noFaktur,
    });

    if (seenInFile.has(dupKey)) {
      intraFileDuplicates += 1;
      warnings.push(
        `Baris ${index + 2} (${noFaktur}) dilewati karena duplikat di dalam file (${tglMuat} · ${resolvedPic} · ${resolvedRit}).`
      );
      return;
    }
    seenInFile.add(dupKey);

    const matchedPenjualan = penjualanByFaktur.get(noFaktur.toLowerCase());
    const matchedTT =
      noTandaTerima && noTandaTerima !== '-'
        ? ttByNoTTAndFaktur.get(`${noTandaTerima.toLowerCase()}|${noFaktur.toLowerCase()}`)
        : undefined;

    const parsedTglFaktur = parseExcelDateToISO(tglFakturRaw, false);
    const resolvedTglFaktur =
      parsedTglFaktur ||
      matchedTT?.tglFaktur ||
      matchedPenjualan?.tglFaktur ||
      tglMuat;

    items.push({
      id: generateId('dlvimp'),
      tglMuat,
      rit: resolvedRit,
      tglFaktur: resolvedTglFaktur,
      pic: resolvedPic,
      dTeam: dTeam || '-',
      noRekap: noRekap || matchedTT?.noRekap || matchedPenjualan?.noRekap || '-',
      noFaktur,
      namaToko: namaToko || matchedTT?.namaToko || matchedPenjualan?.namaToko || '-',
      area: area || matchedTT?.area || matchedPenjualan?.area || '-',
      jumlah: parseNominal(jumlahRaw),
      keterangan: keterangan || 'Dalam Pengantaran',
      divisi: divisi || matchedTT?.divisi || matchedPenjualan?.divisi || '-',
      penjualanId: matchedTT?.penjualanId ?? matchedPenjualan?.id,
      noTandaTerima: noTandaTerima && noTandaTerima !== '-' ? noTandaTerima : undefined,
      tandaTerimaId: matchedTT?.id,
    });
  });

  return { items, skippedRows, intraFileDuplicates, warnings };
}
