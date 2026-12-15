import * as XLSX from 'xlsx';
import { getTodayISO, toCleanNumber } from './format';

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  peb: 2,
  pebruari: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agt: 8,
  agus: 8,
  agustus: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  nop: 11,
  nopember: 11,
  dec: 12,
  december: 12,
  des: 12,
  desember: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function resolveDayMonthYear(a: number, b: number, year: number): string | null {
  // Smart disambiguation between DD/MM/YYYY (Indonesian default) and MM/DD/YYYY (US Excel locale):
  // - If b > 12 and a <= 12 -> clearly MM/DD/YYYY
  // - If a > 12 and b <= 12 -> clearly DD/MM/YYYY
  // - If both <= 12 -> prefer DD/MM/YYYY (Indonesian standard)
  if (b > 12 && a <= 12) {
    return isValidCalendarDate(year, a, b) ? formatYMD(year, a, b) : null;
  }
  if (a > 12 && b <= 12) {
    return isValidCalendarDate(year, b, a) ? formatYMD(year, b, a) : null;
  }
  if (isValidCalendarDate(year, b, a)) {
    return formatYMD(year, b, a);
  }
  if (isValidCalendarDate(year, a, b)) {
    return formatYMD(year, a, b);
  }
  return null;
}

function parseExcelSerialToISO(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 100000) {
    return null;
  }
  const parsed = XLSX.SSF.parse_date_code(serial);
  if (parsed && isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
    return formatYMD(parsed.y, parsed.m, parsed.d);
  }
  return null;
}

/**
 * Normalize ANY Excel cell value (Excel serial number, Date object, YYYY-MM-DD,
 * DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY, DD.MM.YYYY, DD/MM/YY, or named months
 * in Indonesian/English) into strict ISO `YYYY-MM-DD` so period filters always match.
 */
export function normalizeExcelDateToISO(raw: unknown, fallbackToday = true): string {
  const fallback = () => (fallbackToday ? getTodayISO() : '');

  if (raw === null || raw === undefined || raw === '') {
    return fallback();
  }

  // 1. JavaScript Date instance (compensate SheetJS LMT/UTC midnight -1 day drift)
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const adjusted =
      raw.getHours() >= 18
        ? new Date(raw.getTime() + 6 * 60 * 60 * 1000)
        : raw;
    const y = adjusted.getFullYear();
    const m = adjusted.getMonth() + 1;
    const d = adjusted.getDate();
    if (isValidCalendarDate(y, m, d)) {
      return formatYMD(y, m, d);
    }
    return fallback();
  }

  // 2. Pure numeric Excel serial date (e.g. 46370 or 46370.42)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return parseExcelSerialToISO(raw) ?? fallback();
  }

  const rawStr = String(raw).trim();
  if (!rawStr || rawStr === '-') {
    return fallback();
  }

  // 3. Numeric string that represents an Excel serial date (e.g. "46370")
  if (/^\d{4,6}(\.\d+)?$/.test(rawStr)) {
    const asNum = Number(rawStr);
    if (asNum >= 20000 && asNum <= 90000) {
      const fromSerial = parseExcelSerialToISO(asNum);
      if (fromSerial) return fromSerial;
    }
  }

  // Strip optional trailing time component (e.g. "14/12/2026 10:22:00" or "2026-12-14T10:22:00Z")
  const datePart = rawStr
    .replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(AM|PM|am|pm|WIB|WITA|WIT|Z|[+-]\d{2}:?\d{2})?$/i, '')
    .trim();

  // 4. ISO format: YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(datePart);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return formatYMD(y, m, d);
    }
    // Handle swapped YYYY-DD-MM gracefully if month > 12
    if (m > 12 && isValidCalendarDate(y, d, m)) {
      return formatYMD(y, d, m);
    }
  }

  // 5. Four-digit year: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, MM/DD/YYYY
  const dmyMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(datePart);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    const resolved = resolveDayMonthYear(a, b, y);
    if (resolved) return resolved;
  }

  // 6. Two-digit year: DD/MM/YY, DD-MM-YY, MM/DD/YY
  const shortYearMatch = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/.exec(datePart);
  if (shortYearMatch) {
    const a = Number(shortYearMatch[1]);
    const b = Number(shortYearMatch[2]);
    const yy = Number(shortYearMatch[3]);
    const y = yy >= 70 ? 1900 + yy : 2000 + yy;
    const resolved = resolveDayMonthYear(a, b, y);
    if (resolved) return resolved;
  }

  // 7. Named month format: "14 Des 2026", "14-Dec-2026", "14 Desember 2026"
  const dayMonthYearText = /^(\d{1,2})[\s,-/]+([a-zA-Z]+)[\s,-/]+(\d{2,4})$/.exec(datePart);
  if (dayMonthYearText) {
    const day = Number(dayMonthYearText[1]);
    const month = MONTH_NAME_MAP[dayMonthYearText[2].toLowerCase()];
    const rawYear = Number(dayMonthYearText[3]);
    const year = rawYear < 100 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    if (month && isValidCalendarDate(year, month, day)) {
      return formatYMD(year, month, day);
    }
  }

  // 8. Named month first: "Dec 14, 2026" or "Desember 14 2026"
  const monthDayYearText = /^([a-zA-Z]+)[\s,-/]+(\d{1,2}),?[\s,-/]+(\d{2,4})$/.exec(datePart);
  if (monthDayYearText) {
    const month = MONTH_NAME_MAP[monthDayYearText[1].toLowerCase()];
    const day = Number(monthDayYearText[2]);
    const rawYear = Number(monthDayYearText[3]);
    const year = rawYear < 100 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    if (month && isValidCalendarDate(year, month, day)) {
      return formatYMD(year, month, day);
    }
  }

  // 9. Last-resort native JS Date parse
  const dt = new Date(rawStr);
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = dt.getMonth() + 1;
    const d = dt.getDate();
    if (isValidCalendarDate(y, m, d)) {
      return formatYMD(y, m, d);
    }
  }

  return fallback();
}

/**
 * Clean currency / thousand-formatted Excel numbers (e.g. "Rp 1.250.000", "1,250,000.00")
 * into a pure finite integer Number.
 */
export function normalizeExcelNumber(raw: unknown, allowNegative = false): number {
  const clean = Math.round(toCleanNumber(raw));
  if (!Number.isFinite(clean)) return 0;
  return allowNegative ? clean : Math.max(0, clean);
}

/**
 * Normalize date & numeric fields on any generic imported record (used during
 * recovery / re-import from history logs so legacy records also conform to YYYY-MM-DD & Number).
 */
export function normalizeImportedRecordFields(
  row: Record<string, unknown>
): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...row };
  const requiredDateFields = ['tglFaktur', 'tglTandaTerima', 'tglMuat', 'tglRetur', 'tglKredit', 'tglSetor'];
  const numericFields = [
    'jumlah',
    'jumlahFaktur',
    'jumlahManual',
    'total',
    'saldo',
    'tunai',
    'transfer',
    'giro',
    'retur',
    'kredit',
    'pending',
    'potongan',
  ];

  for (const field of requiredDateFields) {
    if (field in copy && copy[field] !== undefined && copy[field] !== '') {
      copy[field] = normalizeExcelDateToISO(copy[field], false) || String(copy[field] ?? '');
    }
  }

  for (const field of numericFields) {
    if (field in copy && copy[field] !== undefined && copy[field] !== null && copy[field] !== '') {
      copy[field] = normalizeExcelNumber(copy[field], field === 'saldo');
    }
  }

  return copy;
}
