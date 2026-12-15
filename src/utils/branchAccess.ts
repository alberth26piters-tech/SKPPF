import {
  CabangWilayah,
  getWilayahForKas,
  KasWilayahMap,
  loadKasWilayahMap,
} from '../data/masterDataStorage';

export function normalizeCabangWilayah(raw: unknown): CabangWilayah | null {
  const val = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (!val || val === '-') return null;
  if (val === 'PS' || val === 'POSO' || val.startsWith('POSO ') || val.includes('(PS)')) {
    return 'PS';
  }
  if (
    val === 'MW' ||
    val === 'MOROWALI' ||
    val.startsWith('MOROWALI ') ||
    val.includes('(MW)')
  ) {
    return 'MW';
  }
  return null;
}

export function cabangToPosoMwLabel(cabang: CabangWilayah): 'Poso' | 'MW' {
  return cabang === 'PS' ? 'Poso' : 'MW';
}

export function formatCabangShortLabel(cabang: CabangWilayah): string {
  return cabang === 'PS' ? 'Poso (PS)' : 'Morowali (MW)';
}

/**
 * Detect an explicit branch token (`PS`/`POSO` or `MW`/`MOROWALI`) embedded in a division name
 * (e.g., `M3 MW`, `M1 MW`, `NESTLE MW`, `ABC MW`, `M1 PS`, `ABC PS`).
 * Returns `null` for divisions without an explicit PS/MW token.
 */
export function inferStrictDivisiCabang(divisi: string | undefined | null): CabangWilayah | null {
  const clean = (divisi ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!clean || clean === '-') return null;
  if (/(^|\s|[-_(/])PS(\)|$|\/|\s)/.test(clean) || clean.includes('POSO')) return 'PS';
  if (/(^|\s|[-_(/])MW(\)|$|\/|\s)/.test(clean) || clean.includes('MOROWALI')) return 'MW';
  return null;
}

/**
 * Infer default branch from division names when transaction-level branch is not explicitly set.
 * - Divisions with `PS` / `POSO` -> `PS`
 * - Divisions with `MW` / `MOROWALI` or `UNIFAM` -> `MW`
 * - Shared divisions (`ABC`, `UNICHARM`, `UNIVENUS`, `Yuri`) return `null` so transaction-level
 *   `posoMw` / `cabang` decides their branch without splitting names.
 */
export function inferCabangFromDivisi(divisi: string | undefined | null): CabangWilayah | null {
  const strict = inferStrictDivisiCabang(divisi);
  if (strict) return strict;

  const clean = (divisi ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!clean || clean === '-') return null;
  if (clean === 'UNIFAM' || clean.startsWith('UNIFAM ')) return 'MW';
  return null;
}

/**
 * Resolve `Poso` vs `MW` during imports (Penjualan, Kanvas, Delivery, Tanda Terima, Opening Balance):
 * - Uses explicit `rawWilayah` when present, unless `divisi` itself explicitly embeds `MW`/`PS`
 *   and `rawWilayah` was left blank.
 * - Automatically detects `MW` for `M1 MW`, `M2 MW`, `M3 MW`, `NESTLE MW`, `UNIFAM`, etc.,
 *   and `Poso` for `M1 PS`, `M2 PS`, `M3 PS`, `NESTLE PS`, etc.
 */
export function resolveWilayahForImport(
  rawWilayah: unknown,
  divisi?: string | null,
  fallback?: string | null
): string {
  const explicit = normalizeCabangWilayah(rawWilayah);
  if (explicit) return cabangToPosoMwLabel(explicit);

  const fromDivisi = inferCabangFromDivisi(divisi);
  if (fromDivisi) return cabangToPosoMwLabel(fromDivisi);

  const fbNorm = normalizeCabangWilayah(fallback);
  if (fbNorm) return cabangToPosoMwLabel(fbNorm);

  return '';
}

/**
 * Resolve exact branch (`PS` or `MW`) without forcing a default fallback on untagged records.
 * Returns `null` if the record has no branch/wilayah/kas/branch-divisi metadata at all,
 * preventing untagged or MW records from leaking into PS views.
 */
export function resolveExactRecordCabang(params: {
  cabang?: string | null;
  posoMw?: string | null;
  linkedPosoMw?: string | null;
  kas?: string | null;
  divisi?: string | null;
  kasWilayahMap?: KasWilayahMap;
}): CabangWilayah | null {
  const explicitCabang = normalizeCabangWilayah(params.cabang);
  if (explicitCabang) return explicitCabang;

  const explicitPosoMw = normalizeCabangWilayah(params.posoMw);
  if (explicitPosoMw) return explicitPosoMw;

  const linkedPoso = normalizeCabangWilayah(params.linkedPosoMw);
  if (linkedPoso) return linkedPoso;

  const cleanKas = (params.kas ?? '').trim();
  if (cleanKas && cleanKas !== '-') {
    return getWilayahForKas(cleanKas, params.kasWilayahMap);
  }

  return inferCabangFromDivisi(params.divisi);
}

/**
 * Strict exact branch matcher:
 * - Multi-branch users (`['PS', 'MW']`) see all records.
 * - Single-branch users (`['PS']` or `['MW']`) ONLY see records whose resolved branch
 *   matches their branch exactly (`cabang === 'PS'` or `cabang === 'MW'`).
 *   Untagged (`null`) or opposite-branch records never leak in.
 */
export function isExactBranchMatch(
  cabang: CabangWilayah | null,
  allowedBranches: readonly CabangWilayah[]
): boolean {
  if (!allowedBranches || allowedBranches.length === 0) return true;
  if (allowedBranches.length >= 2) return true;
  if (!cabang) return false;
  return cabang === allowedBranches[0];
}

/**
 * Resolve the effective branch (`PS` or `MW`) of any transaction record while
 * preserving compatibility with callers expecting a non-null `CabangWilayah`.
 */
export function resolveRecordCabang(params: {
  cabang?: string | null;
  posoMw?: string | null;
  linkedPosoMw?: string | null;
  kas?: string | null;
  divisi?: string | null;
  kasWilayahMap?: KasWilayahMap;
  fallback?: CabangWilayah;
}): CabangWilayah {
  const exact = resolveExactRecordCabang(params);
  if (exact) return exact;
  return params.fallback ?? 'MW';
}

export function isBranchInAllowedList(
  cabang: CabangWilayah | null,
  allowedBranches: readonly CabangWilayah[]
): boolean {
  return isExactBranchMatch(cabang, allowedBranches);
}

/**
 * Filter Kas dropdown options according to user's `aksesKas` list.
 * Always keeps `currentValue` selectable if a historical record already holds a value outside `allowedKas`.
 */
export function filterAllowedKasOptions(
  masterKas: readonly string[],
  allowedKas: readonly string[] | null | undefined,
  currentValue?: string | null
): string[] {
  const base =
    !allowedKas || allowedKas.length === 0
      ? [...masterKas]
      : masterKas.filter((k) => {
          const lower = k.trim().toLowerCase();
          return allowedKas.some((a) => a.trim().toLowerCase() === lower);
        });

  const cur = (currentValue ?? '').trim();
  if (cur && !base.some((k) => k.trim().toLowerCase() === cur.toLowerCase())) {
    return [cur, ...base];
  }
  return base;
}

/**
 * Determine which branch's default Kas should be used when auto-filling Kas during settlement:
 * - If the logged-in user has a specific homebase (`PS` or `MW`), use the user's homebase
 *   (so cross-branch settlement by Admin Poso automatically picks Poso Seri 1 Kas!).
 * - If Administrator (`ALL`), use the record's own branch (`recordCabang`).
 */
export function resolveActiveSettlementWilayah(
  homebaseCabang: 'PS' | 'MW' | 'ALL',
  recordCabangOrBranches?: CabangWilayah | readonly CabangWilayah[],
  kasWilayahMapOrKasName?: KasWilayahMap | string,
  allowedKas?: readonly string[]
): CabangWilayah {
  if (homebaseCabang === 'PS' || homebaseCabang === 'MW') {
    return homebaseCabang;
  }
  if (typeof kasWilayahMapOrKasName === 'string') {
    const cleanKas = kasWilayahMapOrKasName.trim();
    if (cleanKas && cleanKas !== '-') {
      return getWilayahForKas(cleanKas);
    }
  }
  if (Array.isArray(recordCabangOrBranches)) {
    if (recordCabangOrBranches.length === 1) {
      return recordCabangOrBranches[0];
    }
  } else if (recordCabangOrBranches === 'PS' || recordCabangOrBranches === 'MW') {
    return recordCabangOrBranches;
  }
  if (allowedKas && allowedKas.length > 0) {
    const map =
      kasWilayahMapOrKasName && typeof kasWilayahMapOrKasName === 'object'
        ? kasWilayahMapOrKasName
        : loadKasWilayahMap();
    const first = getWilayahForKas(allowedKas[0], map);
    const allSame = allowedKas.every((k) => getWilayahForKas(k, map) === first);
    if (allSame) return first;
  }
  return 'MW';
}
