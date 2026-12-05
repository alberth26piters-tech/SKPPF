import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  activeFirebaseConfig,
  auth,
  googleProvider,
  resetStoredFirebaseConfig,
  SKPPF_FIRESTORE_COLLECTION,
} from '../firebase';
import {
  CloudSyncState,
  flushPendingUnauthDirtyKeys,
  hydrateLocalCacheOnly,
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
  user: User | null;
  authReady: boolean;
  isOnline: boolean;
  syncState: CloudSyncState;
  isSyncingManual: boolean;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  pushAllToCloud: (options?: {
    forceAll?: boolean;
  }) => Promise<{ uploadedCount: number; writesPerformed: number; failedKeys: string[] }>;
  pullDeltaFromCloud: () => Promise<{ pulledDocs: number; updatedKeys: string[] }>;
  resetCacheAndFullPullFromCloud: () => Promise<{ pulledDocs: number; updatedKeys: string[] }>;
  resetFirebaseConfig: () => void;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncingManual, setIsSyncingManual] = useState(false);
  const [syncRestartToken, setSyncRestartToken] = useState(0);
  const [syncState, setSyncState] = useState<CloudSyncState>({
    status: 'auth-required',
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

  // Track browser online/offline transitions
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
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

  // Observe Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Attach real-time Delta Sync listener ONLY when auth is ready AND user is signed in
  const userUid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady) return;
    if (!userUid) {
      hydrateLocalCacheOnly((nextState) => setSyncState(nextState));
      return;
    }
    const unsubscribe = startFirestoreRealtimeSync((nextState) => {
      setSyncState(nextState);
    });
    void flushPendingUnauthDirtyKeys();
    return () => unsubscribe();
  }, [authReady, userUid, syncRestartToken]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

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
      // Re-attach Delta Sync listener with the freshly established watermark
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
      user,
      authReady,
      isOnline,
      syncState,
      isSyncingManual,
      signInWithGoogle,
      signOutUser,
      pushAllToCloud,
      pullDeltaFromCloud,
      resetCacheAndFullPullFromCloud,
      resetFirebaseConfig,
    }),
    [
      user,
      authReady,
      isOnline,
      syncState,
      isSyncingManual,
      signInWithGoogle,
      signOutUser,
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
