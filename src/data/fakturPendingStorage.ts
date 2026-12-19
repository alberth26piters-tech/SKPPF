import {
  FAKTUR_PENDING_STATUS_STORAGE_KEY,
  FakturPendingStatusRecord,
} from '../types/fakturPending';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export function loadFakturPendingStatusMap(): Record<string, FakturPendingStatusRecord> {
  try {
    const raw = appStorageGetRaw(FAKTUR_PENDING_STATUS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, FakturPendingStatusRecord>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveFakturPendingStatusMap(
  map: Record<string, FakturPendingStatusRecord>
): void {
  try {
    appStorageSetRaw(FAKTUR_PENDING_STATUS_STORAGE_KEY, JSON.stringify(map));
    notifySkppfStorageChange(FAKTUR_PENDING_STATUS_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function upsertFakturPendingStatus(
  record: FakturPendingStatusRecord
): Record<string, FakturPendingStatusRecord> {
  const current = loadFakturPendingStatusMap();
  const next: Record<string, FakturPendingStatusRecord> = {
    ...current,
    [record.key]: {
      ...record,
      updatedAt: new Date().toISOString(),
    },
  };
  saveFakturPendingStatusMap(next);
  return next;
}
