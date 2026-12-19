import {
  idbDeleteKey,
  idbGetAllEntries,
  idbSetManyEntries,
  idbSetValue,
  isIndexedDbAvailable,
} from './localIdbStore';

/**
 * Explicit allowlist of tiny metadata/session keys that stay in localStorage.
 * Every other `skppf_*` operational dataset (Penjualan, Delivery, Tanda Terima,
 * Setoran Pengantaran, Setoran Penagihan, Retur Full, Faktur Pending, List Kredit,
 * Kas Transaksi, Import History, Audit Logs, Master Data, Sync Chunk Hashes, etc.)
 * is stored exclusively in IndexedDB via `idb` and NEVER written to localStorage.
 */
export const TINY_LOCALSTORAGE_KEYS = new Set<string>([
  'skppf_auth_session_v1',
  'skppf_firebase_config',
  'skppf_last_sync_at',
  'skppf_firebase_usage_v1',
  'skppf_firebase_daily_ops',
  'skppf_audit_logs_cache_stats',
  'skppf_last_backup',
  'skppf_last_backup_at',
  'skppf_sidebar_collapsed',
]);

const STORAGE_BROADCAST_CHANNEL = 'skppf_idb_storage_sync_v1';

const idbMemoryCache = new Map<string, string>();
let bootstrapPromise: Promise<void> | null = null;
let idbAvailable = false;
let broadcastChannel: BroadcastChannel | null = null;

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = String(err.name ?? '');
  const message = String(err.message ?? '').toLowerCase();
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014 ||
    message.includes('quota') ||
    message.includes('exceeded the quota')
  );
}

export function isTinyLocalStorageKey(key: string): boolean {
  return TINY_LOCALSTORAGE_KEYS.has(key);
}

function getLocalStorageSafe(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Purges stale Firebase Firestore multi-tab coordination keys (`firestore_*`)
 * from localStorage so they never bloat the 5 MB quota or trigger
 * QuotaExceededError / Firestore b815 assertion errors.
 */
export function purgeStaleFirestoreLocalStorageKeys(): number {
  const ls = getLocalStorageSafe();
  if (!ls) return 0;

  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k) continue;
      if (k.toLowerCase().startsWith('firestore_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      try {
        ls.removeItem(k);
        removed += 1;
      } catch {
        // Ignore individual remove errors
      }
    }
  } catch {
    // Ignore enumeration errors
  }
  return removed;
}

/**
 * Purges any large operational `skppf_*` keys still sitting in localStorage
 * once they are mirrored in memory/IndexedDB.
 */
export function purgeMigratedLargeLocalStorageKeys(): number {
  const ls = getLocalStorageSafe();
  if (!ls) return 0;

  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k) continue;
      if (k.startsWith('skppf_') && !TINY_LOCALSTORAGE_KEYS.has(k)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      try {
        // Preserve in memory mirror before removing from localStorage
        if (!idbMemoryCache.has(k)) {
          const existing = ls.getItem(k);
          if (existing !== null) {
            idbMemoryCache.set(k, existing);
            void idbSetValue(k, existing);
          }
        }
        ls.removeItem(k);
        removed += 1;
      } catch {
        // Ignore individual remove errors
      }
    }
  } catch {
    // Ignore enumeration errors
  }
  return removed;
}

export function safeLocalStorageGet(key: string): string | null {
  const ls = getLocalStorageSafe();
  if (!ls) return null;
  try {
    return ls.getItem(key);
  } catch {
    return null;
  }
}

export function safeLocalStorageRemove(key: string): void {
  const ls = getLocalStorageSafe();
  if (!ls) return;
  try {
    ls.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

/**
 * Crash-safe localStorage writer for tiny settings/session keys.
 * Automatically purges stale `firestore_*` and migrated large `skppf_*` keys
 * on QuotaExceededError and retries cleanly without ever throwing.
 */
export function safeLocalStorageSet(key: string, value: string): boolean {
  const ls = getLocalStorageSafe();
  if (!ls) return false;

  try {
    ls.setItem(key, value);
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      purgeStaleFirestoreLocalStorageKeys();
      purgeMigratedLargeLocalStorageKeys();
      try {
        ls.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

function initCrossTabChannel(): void {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return;
  try {
    broadcastChannel = new BroadcastChannel(STORAGE_BROADCAST_CHANNEL);
    broadcastChannel.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: 'set'; key: string; raw: string }
        | { type: 'remove'; key: string }
        | undefined;
      if (!msg || typeof msg.key !== 'string') return;
      if (msg.type === 'set' && typeof msg.raw === 'string') {
        idbMemoryCache.set(msg.key, msg.raw);
      } else if (msg.type === 'remove') {
        idbMemoryCache.delete(msg.key);
      }
    };
  } catch {
    broadcastChannel = null;
  }
}

function normalizeIdbRawValue(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

/**
 * Must be awaited once before React mounts (`src/main.tsx`).
 * 1. Immediately removes stale `firestore_*` localStorage keys.
 * 2. Hydrates all persisted IndexedDB datasets into the synchronous RAM mirror.
 * 3. Automatically migrates any legacy large `skppf_*` keys from localStorage
 *    into IndexedDB and deletes them from localStorage once committed.
 */
export function bootstrapAppStorage(): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    purgeStaleFirestoreLocalStorageKeys();
    initCrossTabChannel();

    idbAvailable = await isIndexedDbAvailable();

    // 1. Load existing IndexedDB records into synchronous RAM mirror
    if (idbAvailable) {
      const entries = await idbGetAllEntries();
      for (const entry of entries) {
        if (TINY_LOCALSTORAGE_KEYS.has(entry.key)) continue;
        const normalized = normalizeIdbRawValue(entry.value);
        if (normalized !== null) {
          idbMemoryCache.set(entry.key, normalized);
        }
      }
    }

    // 2. One-time zero-loss migration of legacy large `skppf_*` keys out of localStorage
    const ls = getLocalStorageSafe();
    if (!ls) return;

    const toMigrateToIdb: Array<{ key: string; value: string }> = [];
    const legacyLargeKeysInLs: string[] = [];

    try {
      for (let i = 0; i < ls.length; i++) {
        const key = ls.key(i);
        if (!key) continue;
        if (!key.startsWith('skppf_') || TINY_LOCALSTORAGE_KEYS.has(key)) continue;

        legacyLargeKeysInLs.push(key);
        const raw = ls.getItem(key);
        if (raw === null) continue;

        // Only populate cache/IDB from localStorage if IDB did not already hold a newer copy
        if (!idbMemoryCache.has(key)) {
          idbMemoryCache.set(key, raw);
          toMigrateToIdb.push({ key, value: raw });
        }
      }
    } catch {
      // Ignore enumeration errors
    }

    if (idbAvailable) {
      let migrationCommitted = true;
      if (toMigrateToIdb.length > 0) {
        migrationCommitted = await idbSetManyEntries(toMigrateToIdb);
      }

      // Free the 5 MB localStorage quota only after IndexedDB safely persisted the data
      if (migrationCommitted && legacyLargeKeysInLs.length > 0) {
        for (const key of legacyLargeKeysInLs) {
          safeLocalStorageRemove(key);
        }
      }
    }
  })();

  return bootstrapPromise;
}

/**
 * Synchronous read for any SKPPF key:
 * - Tiny keys -> safe localStorage read
 * - Large operational keys -> IndexedDB-backed synchronous memory mirror
 *   (falls back to localStorage only if called before bootstrap finished)
 */
export function appStorageGetRaw(key: string): string | null {
  if (TINY_LOCALSTORAGE_KEYS.has(key)) {
    return safeLocalStorageGet(key);
  }
  const cached = idbMemoryCache.get(key);
  if (cached !== undefined) return cached;

  // Fallback in case a module reads synchronously before bootstrapAppStorage completes
  const legacyRaw = safeLocalStorageGet(key);
  if (legacyRaw !== null) {
    idbMemoryCache.set(key, legacyRaw);
    return legacyRaw;
  }
  return null;
}

/**
 * Synchronous-safe write for any SKPPF key:
 * - Tiny keys -> crash-safe localStorage write with QuotaExceededError recovery
 * - Large operational keys -> updates synchronous memory mirror immediately,
 *   persists asynchronously to IndexedDB via `idb`, and NEVER writes to localStorage.
 */
export function appStorageSetRaw(key: string, rawValue: string): boolean {
  if (TINY_LOCALSTORAGE_KEYS.has(key)) {
    return safeLocalStorageSet(key, rawValue);
  }

  idbMemoryCache.set(key, rawValue);

  // Ensure no legacy duplicate remains in localStorage
  if (safeLocalStorageGet(key) !== null) {
    safeLocalStorageRemove(key);
  }

  void idbSetValue(key, rawValue);

  try {
    broadcastChannel?.postMessage({ type: 'set', key, raw: rawValue });
  } catch {
    // Ignore BroadcastChannel postMessage failures
  }

  return true;
}

/**
 * Async write variant when callers want to await IndexedDB transaction completion.
 */
export async function appStorageSetRawAsync(key: string, rawValue: string): Promise<boolean> {
  if (TINY_LOCALSTORAGE_KEYS.has(key)) {
    return safeLocalStorageSet(key, rawValue);
  }

  idbMemoryCache.set(key, rawValue);
  if (safeLocalStorageGet(key) !== null) {
    safeLocalStorageRemove(key);
  }

  const persisted = await idbSetValue(key, rawValue);

  try {
    broadcastChannel?.postMessage({ type: 'set', key, raw: rawValue });
  } catch {
    // Ignore BroadcastChannel postMessage failures
  }

  return persisted || true;
}

export function appStorageRemove(key: string): void {
  if (TINY_LOCALSTORAGE_KEYS.has(key)) {
    safeLocalStorageRemove(key);
    return;
  }

  idbMemoryCache.delete(key);
  safeLocalStorageRemove(key);
  void idbDeleteKey(key);

  try {
    broadcastChannel?.postMessage({ type: 'remove', key });
  } catch {
    // Ignore BroadcastChannel postMessage failures
  }
}

export function appStorageGetJson<T>(key: string, fallback: T): T {
  const raw = appStorageGetRaw(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function appStorageSetJson(key: string, value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    return appStorageSetRaw(key, serialized);
  } catch {
    return false;
  }
}

/**
 * Returns all known `skppf_*` keys across IndexedDB cache and tiny localStorage keys.
 */
export function appStorageKeys(prefix = ''): string[] {
  const keySet = new Set<string>();

  for (const k of idbMemoryCache.keys()) {
    if (!prefix || k.startsWith(prefix)) {
      keySet.add(k);
    }
  }

  const ls = getLocalStorageSafe();
  if (ls) {
    try {
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (!k) continue;
        if (!prefix || k.startsWith(prefix)) {
          keySet.add(k);
        }
      }
    } catch {
      // Ignore enumeration errors
    }
  }

  return Array.from(keySet);
}

/**
 * Estimates total UTF-16 byte size of all stored keys matching prefix.
 */
export function appStorageEstimateBytes(prefix = 'skppf_'): number {
  let totalBytes = 0;
  const keys = appStorageKeys(prefix);
  for (const key of keys) {
    const val = appStorageGetRaw(key);
    if (val !== null) {
      totalBytes += (key.length + val.length) * 2;
    }
  }
  return totalBytes;
}
