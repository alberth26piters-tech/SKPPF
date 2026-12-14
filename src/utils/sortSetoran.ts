export interface RekapFakturSortable {
  noRekap?: string | null;
  noFaktur?: string | null;
}

function normalizeNaturalKey(value?: string | null): string {
  const trimmed = (value ?? '').trim();
  return trimmed === '-' ? '' : trimmed;
}

/**
 * Multi-level natural ascending comparator:
 * 1. Primary: `noRekap` ascending (natural numeric sort, case-insensitive)
 *    - Rows with a populated `noRekap` appear before rows with empty/`-` `noRekap`.
 * 2. Secondary: `noFaktur` ascending (natural numeric sort, case-insensitive)
 *    - Used when `noRekap` matches or when `noRekap` is empty.
 */
export function compareByNoRekapAndNoFaktur(
  a: RekapFakturSortable,
  b: RekapFakturSortable
): number {
  const rekapA = normalizeNaturalKey(a.noRekap);
  const rekapB = normalizeNaturalKey(b.noRekap);

  if (rekapA !== rekapB) {
    if (!rekapA) return 1;
    if (!rekapB) return -1;
    const cmpRekap = rekapA.localeCompare(rekapB, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (cmpRekap !== 0) return cmpRekap;
  }

  const fakturA = normalizeNaturalKey(a.noFaktur);
  const fakturB = normalizeNaturalKey(b.noFaktur);

  if (fakturA !== fakturB) {
    if (!fakturA) return 1;
    if (!fakturB) return -1;
    return fakturA.localeCompare(fakturB, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }

  return 0;
}

/**
 * Returns a new array sorted by `noRekap` ascending, then `noFaktur` ascending
 * using natural numeric comparison (`localeCompare(..., undefined, { numeric: true, sensitivity: 'base' })`).
 */
export function sortByNoRekapAndNoFaktur<T extends RekapFakturSortable>(rows: readonly T[]): T[] {
  return [...rows].sort(compareByNoRekapAndNoFaktur);
}
