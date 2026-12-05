import { TANDA_TERIMA_STORAGE_KEY, TandaTerimaItem } from '../types/tandaTerima';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export function loadTandaTerimaFromStorage(): TandaTerimaItem[] {
  try {
    const raw = localStorage.getItem(TANDA_TERIMA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTandaTerimaToStorage(items: TandaTerimaItem[]): void {
  try {
    localStorage.setItem(TANDA_TERIMA_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(TANDA_TERIMA_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Generate next sequential No Tanda Terima based on date (e.g. TT-261203-001)
 */
export function generateNextNoTandaTerima(
  existingItems: TandaTerimaItem[],
  dateISO: string
): string {
  const cleanDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateISO);
  const datePart = cleanDate
    ? `${cleanDate[1].slice(2)}${cleanDate[2]}${cleanDate[3]}`
    : new Date().toISOString().slice(2, 10).replace(/-/g, '');

  const prefix = `TT-${datePart}-`;

  // Count distinct No Tanda Terima sharing the same prefix and find highest numeric suffix
  let maxSeq = 0;
  existingItems.forEach((item) => {
    if (item.noTandaTerima.startsWith(prefix)) {
      const suffix = Number(item.noTandaTerima.slice(prefix.length));
      if (Number.isFinite(suffix) && suffix > maxSeq) {
        maxSeq = suffix;
      }
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}
