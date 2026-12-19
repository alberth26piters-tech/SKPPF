import { IDBPDatabase, openDB } from 'idb';

const IDB_DB_NAME = 'skppf_local_persistence_v1';
const IDB_STORE_NAME = 'kv_store';
const IDB_VERSION = 1;

export interface IdbStoredEntry<T = unknown> {
  key: string;
  value: T;
  updatedAtMs: number;
}

type SkppfIdbInstance = IDBPDatabase<unknown>;

let dbPromise: Promise<SkppfIdbInstance | null> | null = null;

function openLocalIdb(): Promise<SkppfIdbInstance | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = openDB(IDB_DB_NAME, IDB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME, { keyPath: 'key' });
      }
    },
    terminated() {
      dbPromise = null;
    },
  }).catch(() => {
    dbPromise = null;
    return null;
  });

  return dbPromise;
}

export async function isIndexedDbAvailable(): Promise<boolean> {
  const db = await openLocalIdb();
  return db !== null;
}

export async function idbSetValue<T>(key: string, value: T): Promise<boolean> {
  const db = await openLocalIdb();
  if (!db) return false;

  try {
    const entry: IdbStoredEntry<T> = {
      key,
      value,
      updatedAtMs: Date.now(),
    };
    await db.put(IDB_STORE_NAME, entry);
    return true;
  } catch {
    return false;
  }
}

export async function idbSetManyEntries(
  entries: Array<{ key: string; value: unknown }>
): Promise<boolean> {
  if (entries.length === 0) return true;
  const db = await openLocalIdb();
  if (!db) return false;

  try {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const now = Date.now();
    for (const item of entries) {
      const entry: IdbStoredEntry = {
        key: item.key,
        value: item.value,
        updatedAtMs: now,
      };
      tx.store.put(entry);
    }
    await tx.done;
    return true;
  } catch {
    return false;
  }
}

export async function idbGetEntry<T = unknown>(key: string): Promise<IdbStoredEntry<T> | null> {
  const db = await openLocalIdb();
  if (!db) return null;

  try {
    const result = (await db.get(IDB_STORE_NAME, key)) as IdbStoredEntry<T> | undefined;
    return result && typeof result === 'object' ? result : null;
  } catch {
    return null;
  }
}

export async function idbGetAllEntries(): Promise<IdbStoredEntry[]> {
  const db = await openLocalIdb();
  if (!db) return [];

  try {
    const all = (await db.getAll(IDB_STORE_NAME)) as unknown[];
    return all.filter(
      (item): item is IdbStoredEntry =>
        Boolean(item) && typeof item === 'object' && typeof (item as IdbStoredEntry).key === 'string'
    );
  } catch {
    return [];
  }
}

export async function idbDeleteKey(key: string): Promise<boolean> {
  const db = await openLocalIdb();
  if (!db) return false;

  try {
    await db.delete(IDB_STORE_NAME, key);
    return true;
  } catch {
    return false;
  }
}
