import { useCallback, useEffect, useRef, useState } from 'react';
import { CLOUD_SYNC_EVENT_NAME } from '../services/firestoreSync';

interface CloudSyncEventDetail {
  keys?: string[];
  fromCache?: boolean;
}

export interface UseBackgroundSyncOptions {
  /**
   * When true (form/modal open or inline editing active), incoming background
   * updates will NOT trigger `onSilentRefresh`. Instead `hasBackgroundUpdate`
   * becomes true so the UI can show a non-intrusive notice banner.
   */
  isLocked: boolean;
  /** Optional list of storage keys relevant to this component. Empty/omitted matches all keys. */
  watchKeys?: readonly string[];
  /** Called silently when a matching background update arrives while `isLocked` is false. */
  onSilentRefresh?: (updatedKeys: string[]) => void;
  /** Alias for `onSilentRefresh`. */
  onBackgroundRefresh?: (updatedKeys: string[]) => void;
}

export interface UseBackgroundSyncResult {
  hasBackgroundUpdate: boolean;
  pendingKeys: string[];
  clearBackgroundUpdate: () => void;
  /** Alias for `clearBackgroundUpdate`. */
  markSynced: () => void;
}

/**
 * Isolates live Firestore / localStorage background updates from active forms and modals.
 * - While `isLocked` is false, invokes `onSilentRefresh` silently so background tables stay fresh.
 * - While `isLocked` is true, holds the draft intact and flips `hasBackgroundUpdate = true`
 *   so the admin can manually reload when ready.
 */
export function useBackgroundSync({
  isLocked,
  watchKeys,
  onSilentRefresh,
  onBackgroundRefresh,
}: UseBackgroundSyncOptions): UseBackgroundSyncResult {
  const [hasBackgroundUpdate, setHasBackgroundUpdate] = useState(false);
  const [pendingKeys, setPendingKeys] = useState<string[]>([]);

  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;

  const watchKeysRef = useRef(watchKeys);
  watchKeysRef.current = watchKeys;

  const onSilentRefreshRef = useRef(onSilentRefresh ?? onBackgroundRefresh);
  onSilentRefreshRef.current = onSilentRefresh ?? onBackgroundRefresh;

  const clearBackgroundUpdate = useCallback(() => {
    setHasBackgroundUpdate(false);
    setPendingKeys([]);
  }, []);

  useEffect(() => {
    const handleSync = (event: Event) => {
      const detail = (event as CustomEvent<CloudSyncEventDetail>).detail;
      const incomingKeys = Array.isArray(detail?.keys) ? detail.keys : [];
      const watched = watchKeysRef.current;

      if (watched && watched.length > 0 && incomingKeys.length > 0) {
        const hasMatch = incomingKeys.some((k) => watched.includes(k));
        if (!hasMatch) return;
      }

      if (isLockedRef.current) {
        setHasBackgroundUpdate(true);
        if (incomingKeys.length > 0) {
          setPendingKeys((prev) => Array.from(new Set([...prev, ...incomingKeys])));
        }
        return;
      }

      onSilentRefreshRef.current?.(incomingKeys);
    };

    const handleStorage = (event: StorageEvent) => {
      if (!event.key) return;
      const watched = watchKeysRef.current;
      if (watched && watched.length > 0 && !watched.includes(event.key)) {
        return;
      }
      if (isLockedRef.current) {
        setHasBackgroundUpdate(true);
        setPendingKeys((prev) => (prev.includes(event.key!) ? prev : [...prev, event.key!]));
        return;
      }
      onSilentRefreshRef.current?.([event.key]);
    };

    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return {
    hasBackgroundUpdate,
    pendingKeys,
    clearBackgroundUpdate,
    markSynced: clearBackgroundUpdate,
  };
}
