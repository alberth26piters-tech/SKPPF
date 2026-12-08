import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  activeFirebaseConfig,
  resetStoredFirebaseConfig,
  SKPPF_FIRESTORE_COLLECTION,
} from '../firebase';
import {
  CloudSyncState,
  loadLastSyncAt,
  pullDeltaCloudDataToLocal,
  pushAllLocalDataToCloud,
  resetCacheAndFullPull,
  startFirestoreRealtimeSync,
} from '../services/firestoreSync';

interface FirebaseContextValue {
  projectId: string;
  authDomain: string;
  storageBucket: string;
  collectionName: string;
  isOnline: boolean;
  syncState: CloudSyncState;
  isSyncingManual: boolean;
  pushAllToCloud: (options?: {
    forceAll?: boolean;
  }) => Promise<{ uploadedCount: number; writesPerformed: number; failedKeys: string[] }>;
  pullDeltaFromCloud: () => Promise<{ pulledDocs: number; updatedKeys: string[] }>;
  resetCacheAndFullPullFromCloud: () => Promise<{ pulledDocs: number; updatedKeys: string[] }>;
  resetFirebaseConfig: () => void;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncingManual, setIsSyncingManual] = useState(false);
  const [syncRestartToken, setSyncRestartToken] = useState(0);
  const [syncState, setSyncState] = useState<CloudSyncState>({
    status: typeof navigator !== 'undefined' && navigator.onLine ? 'connecting' : 'offline',
    fromCache: true,
    lastSyncedAt: loadLastSyncAt(),
    syncedDocCount: 0,
    errorMessage: null,
    quota: {
      serverReads: 0,
      serverWrites: 0,
      localCacheModulesLoaded: 0,
      localCacheRecordsLoaded: 0,
      cachedChunkCount: 0,
      lastSyncAt: loadLastSyncAt(),
    },
  });

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSyncRestartToken((t) => t + 1);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncState((prev) => ({
        ...prev,
        status: 'offline',
        fromCache: true,
      }));
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Automatically start real-time Delta Sync with skppf-18448 (default) without login gate
  useEffect(() => {
    const unsubscribe = startFirestoreRealtimeSync((nextState) => {
      setSyncState(nextState);
    });
    return () => unsubscribe();
  }, [syncRestartToken]);

  const pushAllToCloud = useCallback(async (options?: { forceAll?: boolean }) => {
    setIsSyncingManual(true);
    try {
      return await pushAllLocalDataToCloud(options);
    } finally {
      setIsSyncingManual(false);
    }
  }, []);

  const pullDeltaFromCloud = useCallback(async () => {
    setIsSyncingManual(true);
    try {
      return await pullDeltaCloudDataToLocal();
    } finally {
      setIsSyncingManual(false);
    }
  }, []);

  const resetCacheAndFullPullFromCloud = useCallback(async () => {
    setIsSyncingManual(true);
    try {
      const result = await resetCacheAndFullPull();
      setSyncRestartToken((t) => t + 1);
      return result;
    } finally {
      setIsSyncingManual(false);
    }
  }, []);

  const resetFirebaseConfig = useCallback(() => {
    resetStoredFirebaseConfig();
  }, []);

  const value = useMemo<FirebaseContextValue>(
    () => ({
      projectId: activeFirebaseConfig.projectId,
      authDomain: activeFirebaseConfig.authDomain,
      storageBucket: activeFirebaseConfig.storageBucket,
      collectionName: SKPPF_FIRESTORE_COLLECTION,
      isOnline,
      syncState,
      isSyncingManual,
      pushAllToCloud,
      pullDeltaFromCloud,
      resetCacheAndFullPullFromCloud,
      resetFirebaseConfig,
    }),
    [
      isOnline,
      syncState,
      isSyncingManual,
      pushAllToCloud,
      pullDeltaFromCloud,
      resetCacheAndFullPullFromCloud,
      resetFirebaseConfig,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase harus digunakan di dalam FirebaseProvider.');
  }
  return ctx;
}
