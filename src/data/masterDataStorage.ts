import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export type CabangWilayah = 'PS' | 'MW';

export const MASTER_DIVISI_STORAGE_KEY = 'skppf_master_divisi';
export const MASTER_KAS_STORAGE_KEY = 'skppf_master_kas';
export const MASTER_KAS_WILAYAH_STORAGE_KEY = 'skppf_master_kas_wilayah';
export const MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY = 'skppf_master_divisi_default_kas';
export const DIVISI_DEFAULT_KAS_STORAGE_KEY = MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY;

export type KasWilayahMap = Record<string, CabangWilayah>;

export interface DivisiDefaultKasEntry {
  ps?: string;
  mw?: string;
}

export type DivisiDefaultKasMap = Record<string, DivisiDefaultKasEntry>;

export const DEFAULT_MASTER_DIVISI: string[] = [
  'M1 MW',
  'M2 MW',
  'M3 MW',
  'NESTLE MW',
  'UNIFAM',
  'ABC PS',
  'ABC MW',
  'UCI PS',
  'UVE PS',
  'Yuri',
];

export const DEFAULT_MASTER_KAS: string[] = [
  'PS 1',
  'Mw 1',
  'MMD',
  'PS 2',
  'Mw 2',
  'MMD 2',
];

export const DEFAULT_KAS_OPTIONS: string[] = DEFAULT_MASTER_KAS;

/**
 * Default Seri 1 (Poso / PS) vs Seri 2 (Morowali / MW) heuristic for Kas books
 * when no explicit override is saved in `skppf_master_kas_wilayah`.
 * Preserves existing Kas codes (`PS 1`, `Mw 1`, `MMD`, `PS 2`, `Mw 2`, `MMD 2`).
 */
export function inferDefaultWilayahForKas(kasName: string | undefined | null): CabangWilayah {
  const clean = (kasName ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!clean || clean === '-') return 'MW';

  // Seri 2 -> Morowali (MW): e.g. "PS 2", "MW 2", "MMD 2", "... 2"
  if (/(^|\s|[-_])2$/.test(clean)) return 'MW';
  // Seri 1 -> Poso (PS): e.g. "PS 1", "MW 1", "MMD 1", "MMD"
  if (/(^|\s|[-_])1$/.test(clean) || clean === 'MMD') return 'PS';

  if (clean.includes('POSO') || clean.startsWith('PS')) return 'PS';
  if (clean.includes('MOROWALI') || clean.startsWith('MW')) return 'MW';

  return 'MW';
}

export function loadKasWilayahMap(masterKas?: readonly string[]): KasWilayahMap {
  const clean: KasWilayahMap = {};
  try {
    const raw = appStorageGetRaw(MASTER_KAS_WILAYAH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const kasKey = k.trim();
          const upper = String(v ?? '').trim().toUpperCase();
          if (kasKey && (upper === 'PS' || upper === 'MW')) {
            clean[kasKey] = upper;
          }
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }

  if (masterKas && masterKas.length > 0) {
    masterKas.forEach((k) => {
      const kasKey = k.trim();
      if (!kasKey) return;
      const existing = Object.entries(clean).find(
        ([ek]) => ek.trim().toLowerCase() === kasKey.toLowerCase()
      );
      if (!existing) {
        clean[kasKey] = inferDefaultWilayahForKas(kasKey);
      } else if (!clean[kasKey]) {
        clean[kasKey] = existing[1];
      }
    });
  }
  return clean;
}

export function saveKasWilayahMap(map: KasWilayahMap): void {
  try {
    const clean: KasWilayahMap = {};
    for (const [k, v] of Object.entries(map)) {
      const kasKey = k.trim();
      if (kasKey && (v === 'PS' || v === 'MW')) {
        clean[kasKey] = v;
      }
    }
    appStorageSetRaw(MASTER_KAS_WILAYAH_STORAGE_KEY, JSON.stringify(clean));
    notifySkppfStorageChange(MASTER_KAS_WILAYAH_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function getWilayahForKas(
  kasName: string | undefined | null,
  wilayahMap?: KasWilayahMap
): CabangWilayah {
  const clean = (kasName ?? '').trim();
  if (!clean || clean === '-') return 'MW';
  const map = wilayahMap ?? loadKasWilayahMap();

  if (map[clean]) return map[clean];
  const lower = clean.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === lower) {
      return v;
    }
  }
  return inferDefaultWilayahForKas(clean);
}

export function loadMasterDivisi(): string[] {
  try {
    const raw = appStorageGetRaw(MASTER_DIVISI_STORAGE_KEY);
    if (raw === null) {
      appStorageSetRaw(MASTER_DIVISI_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_DIVISI));
      return [...DEFAULT_MASTER_DIVISI];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    }
    return [...DEFAULT_MASTER_DIVISI];
  } catch {
    return [...DEFAULT_MASTER_DIVISI];
  }
}

export function saveMasterDivisi(list: string[]): void {
  try {
    appStorageSetRaw(MASTER_DIVISI_STORAGE_KEY, JSON.stringify(list));
    notifySkppfStorageChange(MASTER_DIVISI_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

/**
 * Return divisi names from input that do not yet exist in master Divisi (case-insensitive)
 */
export function findUnregisteredDivisi(divisiValues: string[], masterList?: string[]): string[] {
  const existing = masterList ?? loadMasterDivisi();
  const existingLower = new Set(existing.map((d) => d.trim().toLowerCase()));
  const seenNew = new Set<string>();
  const missing: string[] = [];

  divisiValues.forEach((raw) => {
    const cleaned = raw.trim();
    if (!cleaned || cleaned === '-') return;
    const lower = cleaned.toLowerCase();
    if (!existingLower.has(lower) && !seenNew.has(lower)) {
      seenNew.add(lower);
      missing.push(cleaned);
    }
  });

  return missing;
}

/**
 * Append missing divisi values into skppf_master_divisi and return updated list
 */
export function addMissingDivisiToMaster(divisiValues: string[]): string[] {
  const current = loadMasterDivisi();
  const missing = findUnregisteredDivisi(divisiValues, current);
  if (missing.length === 0) return current;
  const updated = [...current, ...missing];
  saveMasterDivisi(updated);
  return updated;
}

export function loadMasterKas(): string[] {
  try {
    const raw = appStorageGetRaw(MASTER_KAS_STORAGE_KEY);
    if (raw === null) {
      appStorageSetRaw(MASTER_KAS_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_KAS));
      return [...DEFAULT_MASTER_KAS];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    }
    return [...DEFAULT_MASTER_KAS];
  } catch {
    return [...DEFAULT_MASTER_KAS];
  }
}

export function saveMasterKas(list: string[]): void {
  try {
    appStorageSetRaw(MASTER_KAS_STORAGE_KEY, JSON.stringify(list));
    notifySkppfStorageChange(MASTER_KAS_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

function normalizeDefaultKasEntry(
  divisiKey: string,
  rawVal: unknown,
  kasWilayahMap: KasWilayahMap
): DivisiDefaultKasEntry | null {
  if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed || trimmed === '-') return null;
    // Backward-compatible migration of legacy single-string Kas Default:
    const upperDiv = divisiKey.trim().toUpperCase();
    if (/(^|\s)PS$/.test(upperDiv)) {
      return { ps: trimmed };
    }
    if (/(^|\s)MW$/.test(upperDiv)) {
      return { mw: trimmed };
    }
    const kasWilayah = getWilayahForKas(trimmed, kasWilayahMap);
    return kasWilayah === 'PS' ? { ps: trimmed } : { mw: trimmed };
  }

  if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    const obj = rawVal as Record<string, unknown>;
    const ps = typeof obj.ps === 'string' ? obj.ps.trim() : '';
    const mw = typeof obj.mw === 'string' ? obj.mw.trim() : '';
    const entry: DivisiDefaultKasEntry = {};
    if (ps && ps !== '-') entry.ps = ps;
    if (mw && mw !== '-') entry.mw = mw;
    if (entry.ps || entry.mw) return entry;
  }

  return null;
}

export function loadDivisiDefaultKasMap(): DivisiDefaultKasMap {
  try {
    const raw = appStorageGetRaw(MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const kasWilayahMap = loadKasWilayahMap();
    const clean: DivisiDefaultKasMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const divKey = k.trim();
      if (!divKey) continue;
      const entry = normalizeDefaultKasEntry(divKey, v, kasWilayahMap);
      if (entry) {
        clean[divKey] = entry;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveDivisiDefaultKasMap(map: DivisiDefaultKasMap): void {
  try {
    const clean: DivisiDefaultKasMap = {};
    for (const [k, v] of Object.entries(map)) {
      const divKey = k.trim();
      if (!divKey || !v) continue;
      const ps = (v.ps ?? '').trim();
      const mw = (v.mw ?? '').trim();
      const entry: DivisiDefaultKasEntry = {};
      if (ps && ps !== '-') entry.ps = ps;
      if (mw && mw !== '-') entry.mw = mw;
      if (entry.ps || entry.mw) {
        clean[divKey] = entry;
      }
    }
    appStorageSetRaw(MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY, JSON.stringify(clean));
    notifySkppfStorageChange(MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function getDualDefaultKasForDivisi(
  divisi: string | undefined | null,
  defaultKasMap?: DivisiDefaultKasMap
): DivisiDefaultKasEntry {
  const cleanDivisi = (divisi ?? '').trim();
  if (!cleanDivisi || cleanDivisi === '-') return {};
  const map = defaultKasMap ?? loadDivisiDefaultKasMap();

  const direct = map[cleanDivisi];
  if (direct) {
    return {
      ps: direct.ps?.trim() || undefined,
      mw: direct.mw?.trim() || undefined,
    };
  }

  const targetLower = cleanDivisi.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === targetLower) {
      return {
        ps: v.ps?.trim() || undefined,
        mw: v.mw?.trim() || undefined,
      };
    }
  }
  return {};
}

/**
 * Look up the configured default Kas for a given Divisi name & branch (`PS` or `MW`).
 * - When `wilayah` is specified (`'PS'` or `'MW'`), prefers that branch's default Kas.
 * - When `wilayah` is omitted, falls back gracefully to `mw || ps` for backward compatibility.
 */
export function getDefaultKasForDivisi(
  divisi: string | undefined | null,
  defaultKasMap?: DivisiDefaultKasMap,
  wilayah?: CabangWilayah
): string {
  const dual = getDualDefaultKasForDivisi(divisi, defaultKasMap);
  if (wilayah === 'PS') {
    return dual.ps || '';
  }
  if (wilayah === 'MW') {
    return dual.mw || '';
  }
  return dual.mw || dual.ps || '';
}

/**
 * Resolve the Kas column value following SKPPF dual-branch auto-fill rules:
 * - Only auto-fills when real cash/bank payment (Tunai, Transfer, or Cek) > 0 and Kas is still empty ('').
 * - Uses dual default Kas per Divisi according to `wilayah` (`PS` or `MW`) and respects `allowedKas` if provided.
 * - Never auto-fills when only non-cash columns (Pending, Kredit, Retur, Aje) are filled.
 * - Clears Kas back to '' when Tunai, Transfer, and Cek are all 0 and admin has not manually chosen Kas.
 * - Never overrides a non-empty Kas that admin already selected, and never locks the Kas dropdown.
 */
export function resolveAutoKasValue(params: {
  divisi?: string;
  wilayah?: CabangWilayah;
  allowedKas?: readonly string[];
  tunai: number;
  transfer: number;
  cek: number;
  currentKas: string;
  isManualKas: boolean;
  defaultKasMap?: DivisiDefaultKasMap;
  fallbackKas?: string;
}): string {
  const hasRealCash =
    (Number(params.tunai) || 0) > 0 ||
    (Number(params.transfer) || 0) > 0 ||
    (Number(params.cek) || 0) > 0;
  const trimmedCurrent = (params.currentKas ?? '').trim();

  const isKasAllowed = (candidate: string): boolean => {
    const clean = candidate.trim();
    if (!clean) return false;
    if (!params.allowedKas || params.allowedKas.length === 0) return true;
    const lower = clean.toLowerCase();
    return params.allowedKas.some((k) => k.trim().toLowerCase() === lower);
  };

  if (hasRealCash) {
    if (trimmedCurrent) {
      return trimmedCurrent;
    }

    const divisiDefault = getDefaultKasForDivisi(
      params.divisi,
      params.defaultKasMap,
      params.wilayah
    );
    if (divisiDefault && isKasAllowed(divisiDefault)) {
      return divisiDefault;
    }

    // If wilayah wasn't specified or didn't match, try the alternate branch default only if allowed
    if (!params.wilayah) {
      const dual = getDualDefaultKasForDivisi(params.divisi, params.defaultKasMap);
      if (dual.ps && isKasAllowed(dual.ps)) return dual.ps;
      if (dual.mw && isKasAllowed(dual.mw)) return dual.mw;
    }

    const fallback = (params.fallbackKas ?? '').trim();
    if (fallback && isKasAllowed(fallback)) {
      return fallback;
    }

    return '';
  }

  if (!params.isManualKas) {
    return '';
  }

  return trimmedCurrent;
}
