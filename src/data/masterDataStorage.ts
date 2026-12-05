import { notifySkppfStorageChange } from '../services/firestoreSync';

export const MASTER_DIVISI_STORAGE_KEY = 'skppf_master_divisi';
export const MASTER_KAS_STORAGE_KEY = 'skppf_master_kas';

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
  'PS 2',
  'Mw 2',
  'MMD',
];

export function loadMasterDivisi(): string[] {
  try {
    const raw = localStorage.getItem(MASTER_DIVISI_STORAGE_KEY);
    if (raw === null) {
      localStorage.setItem(MASTER_DIVISI_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_DIVISI));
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
    localStorage.setItem(MASTER_DIVISI_STORAGE_KEY, JSON.stringify(list));
    notifySkppfStorageChange(MASTER_DIVISI_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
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
    const raw = localStorage.getItem(MASTER_KAS_STORAGE_KEY);
    if (raw === null) {
      localStorage.setItem(MASTER_KAS_STORAGE_KEY, JSON.stringify(DEFAULT_MASTER_KAS));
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
    localStorage.setItem(MASTER_KAS_STORAGE_KEY, JSON.stringify(list));
    notifySkppfStorageChange(MASTER_KAS_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
  }
}
