import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentSingleTabManager,
} from 'firebase/firestore';
import {
  purgeStaleFirestoreLocalStorageKeys,
  safeLocalStorageGet,
  safeLocalStorageSet,
} from './services/appStorage';

export interface FirebaseProjectConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export const FIREBASE_CONFIG_STORAGE_KEY = 'skppf_firebase_config';
export const SKPPF_FIRESTORE_COLLECTION = 'skppf_data';
export const SKPPF_USERS_COLLECTION = 'skppf_users';
export const SKPPF_AUDIT_LOGS_COLLECTION = 'skppf_audit_logs';

export const DEFAULT_FIREBASE_CONFIG: FirebaseProjectConfig = {
  apiKey: 'AIzaSyB0Na5aBJiM4KN7gqdNHvi0E2JtokkYD0g',
  authDomain: 'skppf-18448.firebaseapp.com',
  projectId: 'skppf-18448',
  storageBucket: 'skppf-18448.firebasestorage.app',
  messagingSenderId: '962535760685',
  appId: '1:962535760685:web:ad13ac9ff396f8968369a4',
};

function isValidFirebaseConfig(raw: unknown): raw is FirebaseProjectConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const cfg = raw as Record<string, unknown>;
  return (
    typeof cfg.apiKey === 'string' &&
    cfg.apiKey.trim().length > 0 &&
    typeof cfg.authDomain === 'string' &&
    cfg.authDomain.trim().length > 0 &&
    typeof cfg.projectId === 'string' &&
    cfg.projectId.trim().length > 0 &&
    typeof cfg.storageBucket === 'string' &&
    cfg.storageBucket.trim().length > 0 &&
    typeof cfg.messagingSenderId === 'string' &&
    cfg.messagingSenderId.trim().length > 0 &&
    typeof cfg.appId === 'string' &&
    cfg.appId.trim().length > 0
  );
}

/**
 * Load Firebase configuration from localStorage, automatically migrating any missing
 * or outdated project configuration permanently to skppf-18448 (without custom databaseId).
 */
export function loadAndSyncFirebaseConfig(): FirebaseProjectConfig {
  try {
    const raw = safeLocalStorageGet(FIREBASE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (
        isValidFirebaseConfig(parsed) &&
        parsed.projectId.trim() === DEFAULT_FIREBASE_CONFIG.projectId &&
        parsed.appId.trim() === DEFAULT_FIREBASE_CONFIG.appId
      ) {
        const cleanConfig: FirebaseProjectConfig = {
          apiKey: parsed.apiKey.trim(),
          authDomain: parsed.authDomain.trim(),
          projectId: parsed.projectId.trim(),
          storageBucket: parsed.storageBucket.trim(),
          messagingSenderId: parsed.messagingSenderId.trim(),
          appId: parsed.appId.trim(),
        };
        if ('firestoreDatabaseId' in (parsed as unknown as Record<string, unknown>)) {
          safeLocalStorageSet(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(cleanConfig));
        }
        return cleanConfig;
      }
    }
    safeLocalStorageSet(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(DEFAULT_FIREBASE_CONFIG));
  } catch {
    // Fallback cleanly if localStorage is unavailable
  }
  return { ...DEFAULT_FIREBASE_CONFIG };
}

export function resetStoredFirebaseConfig(): FirebaseProjectConfig {
  const next = { ...DEFAULT_FIREBASE_CONFIG };
  safeLocalStorageSet(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(next));
  return next;
}

// Purge any stale multi-tab `firestore_targets_*` keys from localStorage before SDK init
purgeStaleFirestoreLocalStorageKeys();

export const activeFirebaseConfig: FirebaseProjectConfig = loadAndSyncFirebaseConfig();

const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(activeFirebaseConfig);

function initDefaultOfflineFirestore(firebaseApp: FirebaseApp): Firestore {
  // Always use the (default) database of skppf-18448 (no custom databaseId).
  // Use persistentSingleTabManager({}) so Firestore relies purely on IndexedDB
  // and NEVER writes multi-tab `firestore_targets_*` metadata into localStorage
  // (preventing QuotaExceededError & Firestore INTERNAL ASSERTION FAILED b815).
  try {
    return initializeFirestore(firebaseApp, {
      experimentalForceLongPolling: true,
      localCache: persistentLocalCache({
        tabManager: persistentSingleTabManager({}),
      }),
    });
  } catch {
    // IndexedDB persistence may be unavailable in restricted/iframe contexts;
    // retry with memoryLocalCache while keeping long-polling active.
    try {
      return initializeFirestore(firebaseApp, {
        experimentalForceLongPolling: true,
        localCache: memoryLocalCache(),
      });
    } catch {
      // Firestore was already initialized for this app instance
      return getFirestore(firebaseApp);
    }
  }
}

export const firebaseApp: FirebaseApp = app;
export const db: Firestore = initDefaultOfflineFirestore(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  options?: { rethrow?: boolean }
): FirestoreErrorInfo {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (options?.rethrow) {
    throw new Error(JSON.stringify(errInfo));
  }
  return errInfo;
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = String((error as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String((error as { message?: unknown }).message ?? '').toLowerCase();
  return code.includes('permission-denied') || msg.includes('missing or insufficient permissions');
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = String((error as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String((error as { message?: unknown }).message ?? '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('backend didn\'t respond') ||
    msg.includes('network')
  );
}

export async function testFirestoreConnection(): Promise<{
  reachable: boolean;
  permissionDenied: boolean;
  offline: boolean;
}> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { reachable: true, permissionDenied: false, offline: false };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return { reachable: true, permissionDenied: true, offline: false };
    }
    if (isOfflineNetworkError(error)) {
      return { reachable: false, permissionDenied: false, offline: true };
    }
    return { reachable: false, permissionDenied: false, offline: false };
  }
}
