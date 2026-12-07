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

/**
 * Format ISO date string (YYYY-MM-DD) to DD/MM/YYYY
 */
export function formatDateDDMMYYYY(isoDate: string): string {
  if (!isoDate) return '-';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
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
