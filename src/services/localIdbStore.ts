const IDB_DB_NAME = 'skppf_local_persistence_v1';
const IDB_STORE_NAME = 'kv_store';
const IDB_VERSION = 1;

export interface IdbStoredEntry<T = unknown> {
  key: string;
  value: T;
  updatedAtMs: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openLocalIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbSetValue<T>(key: string, value: T): Promise<boolean> {
  const db = await openLocalIdb();
  if (!db) return false;

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      const entry: IdbStoredEntry<T> = {
        key,
        value,
        updatedAtMs: Date.now(),
      };
      store.put(entry);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbGetEntry<T = unknown>(key: string): Promise<IdbStoredEntry<T> | null> {
  const db = await openLocalIdb();
  if (!db) return null;

  return new Promise<IdbStoredEntry<T> | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = req.result as IdbStoredEntry<T> | undefined;
        resolve(result && typeof result === 'object' ? result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
