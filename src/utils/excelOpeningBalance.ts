import * as XLSX from 'xlsx';
import { OpeningKreditItem, OpeningPendingItem } from '../data/openingBalanceStorage';
import { generateId, getTodayISO } from './format';

export interface OpeningPendingParseResult {
  items: OpeningPendingItem[];
  skippedRows: number;
  intraFileDuplicates: number;
  warnings: string[];
}

export interface OpeningKreditParseResult {
  items: OpeningKreditItem[];
  skippedRows: number;
  intraFileDuplicates: number;
  warnings: string[];
}

const FAKTUR_PENDING_TEMPLATE_HEADERS = [
  'Poso/MW',
  'Divisi',
  'Tgl Faktur',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
  'Keterangan Pending',
  'Keterangan Barang',
  'Ket Jumlah Pending',
];

const LIST_KREDIT_TEMPLATE_HEADERS = [
  'Tgl Kredit',
  'PIC',
  'Poso/MW',
  'Divisi',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
  'Keterangan',
];

export function makeOpeningFakturKey(noFaktur?: string | null): string {
  return (noFaktur ?? '').trim().toLowerCase();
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

  // DD/MM/YY or DD-MM-YY
  const dmyShortMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2})$/.exec(str);
  if (dmyShortMatch) {
    const [, d, m, yy] = dmyShortMatch;
    const fullYear = Number(yy) >= 70 ? `19${yy}` : `20${yy}`;
    return `${fullYear}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const parsedDate = new Date(str);
  if (!Number.isNaN(parsedDate.getTime())) {
    const y = parsedDate.getFullYear();
    const m = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const d = String(parsedDate.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return fallbackToday ? getTodayISO() : '';
}

function parseNominalNumber(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  if (raw === null || raw === undefined) return 0;
  const cleaned = String(raw)
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned) return 0;

  // Handle Indonesian formatted thousands e.g. "1.250.000" or "1.250.000,00"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const num = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }
  // Handle US formatted thousands e.g. "1,250,000" or "1,250,000.00"
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const num = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }

  const digits = cleaned.replace(/[^0-9.-]/g, '');
  const num = Number(digits);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function readSheetRows(file: File): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          resolve([]);
          return;
        }
        const sheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: '',
          blankrows: false,
        });
        resolve(rows);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat.'));
    reader.readAsArrayBuffer(file);
  });
}

// ============================================================================
// 1. FAKTUR PENDING — TEMPLATE & PARSER
// ============================================================================

export function downloadFakturPendingTemplate(): void {
  const sampleRows = [
    FAKTUR_PENDING_TEMPLATE_HEADERS,
    [
      'Poso',
      'ABC PS',
      '25/11/2026',
      'RKP-2611-001',
      'FJ-PND-001',
      'Toko Sinar Poso',
      'Poso Kota',
      1850000,
      'Toko tutup saat pengantaran',
      'Barang utuh di gudang',
      '4 karton',
    ],
    [
      'MW',
      'M1 MW',
      '28/11/2026',
      'RKP-2611-014',
      'FJ-PND-002',
      'Toko Makmur Bungku',
      'Bungku Tengah',
      3200000,
      'Menunggu konfirmasi pemilik toko',
      'Simpan di gudang cabang',
      '6 karton',
    ],
    [
      '',
      'Nestle',
      '',
      '',
      'FJ-PND-003',
      'Toko Jaya Tentena',
      'Tentena',
      950000,
      'Jadwal kirim ulang minggu depan',
      '',
      '',
    ],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 11 }, // Poso/MW
    { wch: 14 }, // Divisi
    { wch: 13 }, // Tgl Faktur
    { wch: 16 }, // No Rekap
    { wch: 18 }, // No Faktur
    { wch: 26 }, // Nama Toko
    { wch: 16 }, // Area
    { wch: 15 }, // Jumlah
    { wch: 30 }, // Keterangan Pending
    { wch: 26 }, // Keterangan Barang
    { wch: 20 }, // Ket Jumlah Pending
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template Faktur Pending');
  XLSX.writeFile(workbook, 'Template_Import_Faktur_Pending_SKPPF.xlsx');
}

export async function parseFakturPendingFile(file: File): Promise<OpeningPendingParseResult> {
  const rawRows = await readSheetRows(file);
  if (rawRows.length === 0) {
    return { items: [], skippedRows: 0, intraFileDuplicates: 0, warnings: [] };
  }

  // Locate header row within first 15 rows
  let headerRowIdx = -1;
  let colMap: Record<string, number> = {};

  const maxScan = Math.min(rawRows.length, 15);
  for (let i = 0; i < maxScan; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const candidateMap: Record<string, number> = {};
    row.forEach((cell, cIdx) => {
      const norm = normalizeHeader(String(cell ?? ''));
      if (!norm) return;
      if (['posomw', 'poso', 'wilayah', 'cabang'].includes(norm)) {
        candidateMap.posoMw = cIdx;
      } else if (['divisi', 'div', 'principal'].includes(norm)) {
        candidateMap.divisi = cIdx;
      } else if (
        ['tglfaktur', 'tanggalfaktur', 'tgl', 'tanggal', 'tglsetor'].includes(norm)
      ) {
        candidateMap.tglFaktur = cIdx;
      } else if (['norekap', 'rekap', 'nopl', 'pl'].includes(norm)) {
        candidateMap.noRekap = cIdx;
      } else if (['nofaktur', 'faktur', 'noinvoice', 'invoice', 'nonota'].includes(norm)) {
        candidateMap.noFaktur = cIdx;
      } else if (
        ['namatoko', 'toko', 'outlet', 'customer', 'pelanggan'].includes(norm)
      ) {
        candidateMap.namaToko = cIdx;
      } else if (['area', 'rayon', 'rute'].includes(norm)) {
        candidateMap.area = cIdx;
      } else if (
        ['jumlah', 'nominal', 'jumlahpending', 'total', 'nilai', 'tagihan'].includes(norm)
      ) {
        candidateMap.jumlah = cIdx;
      } else if (
        ['keteranganpending', 'ketpending', 'alasanpending', 'keterangan'].includes(norm)
      ) {
        candidateMap.keteranganPending = cIdx;
      } else if (
        ['keteranganbarang', 'ketbarang', 'barang', 'kondisibarang'].includes(norm)
      ) {
        candidateMap.keteranganBarang = cIdx;
      } else if (
        [
          'ketjumlahpending',
          'keteranganjumlahpending',
          'qtypending',
          'jumlahbarangpending',
        ].includes(norm)
      ) {
        candidateMap.ketJumlahPending = cIdx;
      }
    });

    if (
      candidateMap.noFaktur !== undefined &&
      (candidateMap.namaToko !== undefined || candidateMap.jumlah !== undefined)
    ) {
      headerRowIdx = i;
      colMap = candidateMap;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Header kolom tidak dikenali. Pastikan file memiliki minimal kolom "No Faktur", "Nama Toko", dan "Jumlah" sesuai Template Excel Faktur Pending.'
    );
  }

  const items: OpeningPendingItem[] = [];
  const seenKeys = new Set<string>();
  let skippedRows = 0;
  let intraFileDuplicates = 0;
  const warnings: string[] = [];

  for (let i = headerRowIdx + 1; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;

    const getCell = (key: string) =>
      colMap[key] !== undefined ? row[colMap[key]] : undefined;
    const getStr = (key: string) => String(getCell(key) ?? '').trim();

    const noFaktur = getStr('noFaktur');
    const namaToko = getStr('namaToko');
    const jumlah = parseNominalNumber(getCell('jumlah'));

    if (!noFaktur && !namaToko && jumlah === 0) {
      continue;
    }

    if (!noFaktur || noFaktur === '-') {
      skippedRows += 1;
      continue;
    }

    // Skip summary/total rows if user imported an exported sheet
    const lowerFaktur = noFaktur.toLowerCase();
    const lowerToko = namaToko.toLowerCase();
    if (
      lowerFaktur.startsWith('total') ||
      lowerToko.startsWith('total pending') ||
      lowerToko.startsWith('grand total')
    ) {
      skippedRows += 1;
      continue;
    }

    const dupKey = makeOpeningFakturKey(noFaktur);
    if (seenKeys.has(dupKey)) {
      intraFileDuplicates += 1;
      continue;
    }
    seenKeys.add(dupKey);

    const tglFaktur = parseExcelDateToISO(getCell('tglFaktur'), true);
    const posoMw = getStr('posoMw');
    const divisi = getStr('divisi') || '-';
    const noRekap = getStr('noRekap');
    const area = getStr('area') || '-';
    const keteranganPending = getStr('keteranganPending');
    const keteranganBarang = getStr('keteranganBarang');
    const ketJumlahPending = getStr('ketJumlahPending');

    if (jumlah <= 0) {
      warnings.push(`Baris ${i + 1} (${noFaktur}): Jumlah bernilai 0.`);
    }

    items.push({
      id: generateId('fpa'),
      posoMw,
      divisi,
      tglFaktur,
      tglSetor: tglFaktur,
      noRekap,
      noFaktur,
      namaToko: namaToko || '-',
      area,
      jumlah,
      keteranganPending,
      keteranganBarang,
      ketJumlahPending,
      status: 'Masih Pending',
      source: 'Saldo Awal',
    });
  }

  return {
    items,
    skippedRows,
    intraFileDuplicates,
    warnings: warnings.slice(0, 5),
  };
}

// ============================================================================
// 2. LIST KREDIT — TEMPLATE & PARSER
// ============================================================================

export function downloadListKreditTemplate(): void {
  const sampleRows = [
    LIST_KREDIT_TEMPLATE_HEADERS,
    [
      '20/11/2026',
      'Budi Santoso',
      'Poso',
      'ABC PS',
      'RKP-2611-005',
      'FJ-KRD-001',
      'Toko Sinar Poso',
      'Poso Kota',
      4500000,
      'TOP 14 Hari - Saldo Awal Kredit',
    ],
    [
      '24/11/2026',
      'Hendra Wijaya',
      'MW',
      'M1 MW',
      'RKP-2611-019',
      'FJ-KRD-002',
      'Toko Jaya Abadi Bungku',
      'Bungku Tengah',
      6250000,
      'Jatuh tempo awal bulan depan',
    ],
    [
      '',
      'Saldo Awal',
      '',
      'Nestle',
      '',
      'FJ-KRD-003',
      'Toko Rahmat Tentena',
      '',
      1750000,
      '',
    ],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 13 }, // Tgl Kredit
    { wch: 18 }, // PIC
    { wch: 11 }, // Poso/MW
    { wch: 14 }, // Divisi
    { wch: 16 }, // No Rekap
    { wch: 18 }, // No Faktur
    { wch: 26 }, // Nama Toko
    { wch: 16 }, // Area
    { wch: 15 }, // Jumlah
    { wch: 30 }, // Keterangan
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Template List Kredit');
  XLSX.writeFile(workbook, 'Template_Import_List_Kredit_SKPPF.xlsx');
}

export async function parseListKreditFile(file: File): Promise<OpeningKreditParseResult> {
  const rawRows = await readSheetRows(file);
  if (rawRows.length === 0) {
    return { items: [], skippedRows: 0, intraFileDuplicates: 0, warnings: [] };
  }

  let headerRowIdx = -1;
  let colMap: Record<string, number> = {};

  const maxScan = Math.min(rawRows.length, 15);
  for (let i = 0; i < maxScan; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const candidateMap: Record<string, number> = {};
    row.forEach((cell, cIdx) => {
      const norm = normalizeHeader(String(cell ?? ''));
      if (!norm) return;
      if (
        [
          'tglkredit',
          'tanggalkredit',
          'tglfaktur',
          'tanggalfaktur',
          'tglsetor',
          'tgl',
          'tanggal',
        ].includes(norm)
      ) {
        candidateMap.tglKredit = cIdx;
      } else if (
        ['pic', 'sales', 'salesman', 'collector', 'penagih', 'pengantar'].includes(norm)
      ) {
        candidateMap.pic = cIdx;
      } else if (['posomw', 'poso', 'wilayah', 'cabang'].includes(norm)) {
        candidateMap.posoMw = cIdx;
      } else if (['divisi', 'div', 'principal'].includes(norm)) {
        candidateMap.divisi = cIdx;
      } else if (['norekap', 'rekap', 'nopl', 'pl'].includes(norm)) {
        candidateMap.noRekap = cIdx;
      } else if (['nofaktur', 'faktur', 'noinvoice', 'invoice', 'nonota'].includes(norm)) {
        candidateMap.noFaktur = cIdx;
      } else if (
        ['namatoko', 'toko', 'outlet', 'customer', 'pelanggan'].includes(norm)
      ) {
        candidateMap.namaToko = cIdx;
      } else if (['area', 'rayon', 'rute'].includes(norm)) {
        candidateMap.area = cIdx;
      } else if (
        [
          'jumlah',
          'nominal',
          'jumlahkredit',
          'sisakredit',
          'kredit',
          'piutang',
          'total',
          'nilai',
        ].includes(norm)
      ) {
        candidateMap.jumlah = cIdx;
      } else if (['keterangan', 'ket', 'catatan', 'notes', 'jatuhtempo'].includes(norm)) {
        candidateMap.keterangan = cIdx;
      }
    });

    if (
      candidateMap.noFaktur !== undefined &&
      (candidateMap.namaToko !== undefined || candidateMap.jumlah !== undefined)
    ) {
      headerRowIdx = i;
      colMap = candidateMap;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Header kolom tidak dikenali. Pastikan file memiliki minimal kolom "No Faktur", "Nama Toko", dan "Jumlah" sesuai Template Excel List Kredit.'
    );
  }

  const items: OpeningKreditItem[] = [];
  const seenKeys = new Set<string>();
  let skippedRows = 0;
  let intraFileDuplicates = 0;
  const warnings: string[] = [];

  for (let i = headerRowIdx + 1; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;

    const getCell = (key: string) =>
      colMap[key] !== undefined ? row[colMap[key]] : undefined;
    const getStr = (key: string) => String(getCell(key) ?? '').trim();

    const noFaktur = getStr('noFaktur');
    const namaToko = getStr('namaToko');
    const jumlah = parseNominalNumber(getCell('jumlah'));

    if (!noFaktur && !namaToko && jumlah === 0) {
      continue;
    }

    if (!noFaktur || noFaktur === '-') {
      skippedRows += 1;
      continue;
    }

    const lowerFaktur = noFaktur.toLowerCase();
    const lowerToko = namaToko.toLowerCase();
    if (
      lowerFaktur.startsWith('total') ||
      lowerToko.startsWith('total kredit') ||
      lowerToko.startsWith('grand total')
    ) {
      skippedRows += 1;
      continue;
    }

    const dupKey = makeOpeningFakturKey(noFaktur);
    if (seenKeys.has(dupKey)) {
      intraFileDuplicates += 1;
      continue;
    }
    seenKeys.add(dupKey);

    const tglKredit = parseExcelDateToISO(getCell('tglKredit'), true);
    const pic = getStr('pic') || 'Saldo Awal';
    const posoMw = getStr('posoMw');
    const divisi = getStr('divisi') || '-';
    const noRekap = getStr('noRekap');
    const area = getStr('area');
    const keterangan = getStr('keterangan');

    if (jumlah <= 0) {
      warnings.push(`Baris ${i + 1} (${noFaktur}): Jumlah kredit bernilai 0.`);
    }

    items.push({
      id: generateId('lka'),
      tglKredit,
      tglSetor: tglKredit,
      pic,
      posoMw,
      divisi,
      noRekap,
      noFaktur,
      namaToko: namaToko || '-',
      area,
      jumlah,
      keterangan,
      source: 'Saldo Awal',
    });
  }

  return {
    items,
    skippedRows,
    intraFileDuplicates,
    warnings: warnings.slice(0, 5),
  };
}
