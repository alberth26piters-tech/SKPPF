/**
 * Normalize any input value (number or formatted string with dot/comma thousand/decimal
 * separators such as "13.406.729", "1.250.000,50", or "1,250,000.50") into a pure JavaScript number.
 */
export function toCleanNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (val === null || val === undefined || val === '') {
    return 0;
  }

  const rawStr = String(val).trim();
  if (!rawStr) return 0;

  const isParenNegative = /^\(.*\)$/.test(rawStr);
  const hasMinus = rawStr.includes('-');
  const isNegative = isParenNegative || hasMinus;

  // Keep only digits, dots, and commas
  const cleaned = rawStr.replace(/[^0-9.,]/g, '');
  if (!cleaned) return 0;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Indonesian / European format: "1.250.000,50" -> "1250000.50"
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US / International format: "1,250,000.50" -> "1250000.50"
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const dotParts = cleaned.split('.');
    if (dotParts.length > 2) {
      // Multiple dots are thousand separators: "13.406.729" -> "13406729"
      normalized = cleaned.replace(/\./g, '');
    } else if (/^\d{1,3}\.\d{3}$/.test(cleaned)) {
      // Single dot with 3 trailing digits is thousand separator: "250.000" -> "250000"
      normalized = cleaned.replace(/\./g, '');
    }
  } else if (hasComma) {
    const commaParts = cleaned.split(',');
    if (commaParts.length > 2) {
      // Multiple commas are thousand separators: "13,406,729" -> "13406729"
      normalized = cleaned.replace(/,/g, '');
    } else if (/^\d{1,3},\d{3}$/.test(cleaned)) {
      // Single comma with 3 trailing digits is thousand separator: "250,000" -> "250000"
      normalized = cleaned.replace(/,/g, '');
    } else {
      // Single comma as decimal separator: "1250,50" -> "1250.50"
      normalized = cleaned.replace(',', '.');
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative && parsed !== 0 ? -Math.abs(parsed) : parsed;
}

/**
 * Format numeric amount with Indonesian thousand dot separator (e.g. 4.850.000)
 */
export function formatNominal(value: number): string {
  const clean = toCleanNumber(value);
  const safeValue = Number.isFinite(clean) ? Math.round(clean) : 0;
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(safeValue);
}

function isValidYMD(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Normalize ANY date string (`YYYY-MM-DD`, `YYYY/MM/DD`, ISO timestamp, `DD/MM/YYYY`,
 * `DD-MM-YYYY`, `DD.MM.YYYY`, `MM/DD/YYYY` like `12/18/2026`, or 2-digit year variants)
 * into strict internal ISO `YYYY-MM-DD` format for consistent storage, search, and reporting.
 */
export function normalizeDateISO(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s || s === '-') return '';

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (isValidYMD(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    // Recover swapped YYYY-DD-MM if month > 12 and day <= 12 (e.g. legacy corrupted "2026-18-12")
    if (m > 12 && d <= 12 && isValidYMD(y, d, m)) {
      return `${String(y).padStart(4, '0')}-${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}`;
    }
  }

  // 2. DD/MM/YYYY or MM/DD/YYYY (supports '/', '-', '.') with 2- or 4-digit year
  const dmyOrMdy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\s.*)?$/.exec(s);
  if (dmyOrMdy) {
    const a = Number(dmyOrMdy[1]);
    const b = Number(dmyOrMdy[2]);
    const rawYear = Number(dmyOrMdy[3]);
    const year = dmyOrMdy[3].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;

    // If second part > 12 and first <= 12 -> clearly MM/DD/YYYY (e.g. "12/18/2026")
    if (b > 12 && a <= 12 && isValidYMD(year, a, b)) {
      return `${String(year).padStart(4, '0')}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
    }
    // If first part > 12 and second <= 12 -> clearly DD/MM/YYYY (e.g. "18/12/2026")
    if (a > 12 && b <= 12 && isValidYMD(year, b, a)) {
      return `${String(year).padStart(4, '0')}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    }
    // Both <= 12 -> Indonesian standard DD/MM/YYYY
    if (isValidYMD(year, b, a)) {
      return `${String(year).padStart(4, '0')}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    }
    if (isValidYMD(year, a, b)) {
      return `${String(year).padStart(4, '0')}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
    }
  }

  return s;
}

/**
 * Format ISO date string (YYYY-MM-DD or any supported date string) to DD/MM/YYYY
 */
export function formatDateDDMMYYYY(isoDate: string): string {
  if (!isoDate) return '-';
  const normalized = normalizeDateISO(isoDate);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(normalized);
  if (!match) return isoDate;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

/**
 * Return today's date in YYYY-MM-DD format
 */
export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Format ISO timestamp string to DD/MM/YYYY HH:mm
 */
export function formatDateTimeID(isoTimestamp: string): string {
  if (!isoTimestamp) return '-';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const y = dt.getFullYear();
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${d}/${m}/${y} ${hh}:${mm}`;
}

/**
 * Generate a unique ID for Penjualan entries
 */
export function generateId(prefix = 'pj'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
