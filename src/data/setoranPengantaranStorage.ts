import { DeliveryMode } from '../types/delivery';
import {
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SetoranPengantaranItem,
} from '../types/setoranPengantaran';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export { SETORAN_PENGANTARAN_STORAGE_KEY };

export function loadSetoranPengantaranFromStorage(): SetoranPengantaranItem[] {
  try {
    const raw = localStorage.getItem(SETORAN_PENGANTARAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSetoranPengantaranToStorage(items: SetoranPengantaranItem[]): void {
  try {
    localStorage.setItem(SETORAN_PENGANTARAN_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Upsert edited setoran rows into skppf_setoran_pengantaran by deliveryId
 * without overwriting saved records from other dates/PICs/divisions.
 */
export function upsertSetoranPengantaranRows(
  rowsToSave: SetoranPengantaranItem[]
): SetoranPengantaranItem[] {
  const existing = loadSetoranPengantaranFromStorage();
  const byDeliveryId = new Map<string, SetoranPengantaranItem>();

  existing.forEach((item) => {
    byDeliveryId.set(item.deliveryId, item);
  });

  rowsToSave.forEach((row) => {
    byDeliveryId.set(row.deliveryId, { ...row });
  });

  const merged = Array.from(byDeliveryId.values());
  saveSetoranPengantaranToStorage(merged);
  return merged;
}

function normKeyPart(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function makeDeliveryCascadeKey(row: {
  tglMuat?: string;
  pic?: string;
  rit?: string;
  noFaktur?: string;
}): string {
  return [
    (row.tglMuat ?? '').trim(),
    normKeyPart(row.pic),
    normKeyPart(row.rit),
    normKeyPart(row.noFaktur),
  ].join('||');
}

/**
 * Remove one or more setoran pengantaran records by deliveryId.
 */
export function deleteSetoranPengantaranByDeliveryIds(
  deliveryIds: string[]
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const idSet = new Set(deliveryIds.filter(Boolean));
  const existing = loadSetoranPengantaranFromStorage();
  if (idSet.size === 0) {
    return { remaining: existing, removedCount: 0 };
  }

  const remaining = existing.filter((item) => !idSet.has(item.deliveryId));
  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }
  return { remaining, removedCount };
}

/**
 * Remove all setoran pengantaran records belonging to a muatan group
 * matching either its deliveryIds or its exact (Tgl Muat + PIC + D Team + Rit + Divisi) tuple.
 */
export function deleteSetoranPengantaranByMuatanGroup(
  deliveryIds: string[],
  group: {
    tglMuat: string;
    pic: string;
    dTeam: string;
    rit: string;
    divisi: string;
  }
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const idSet = new Set(deliveryIds.filter(Boolean));
  const targetTgl = (group.tglMuat ?? '').trim();
  const targetPic = normKeyPart(group.pic);
  const targetDTeam = normKeyPart(group.dTeam);
  const targetRit = normKeyPart(group.rit);
  const targetDivisi = normKeyPart(group.divisi);

  const existing = loadSetoranPengantaranFromStorage();
  const remaining = existing.filter((item) => {
    if (idSet.has(item.deliveryId)) return false;

    const sameTuple =
      (item.tglMuat ?? '').trim() === targetTgl &&
      normKeyPart(item.pic) === targetPic &&
      normKeyPart(item.dTeam) === targetDTeam &&
      normKeyPart(item.rit) === targetRit &&
      normKeyPart(item.divisi) === targetDivisi;

    return !sameTuple;
  });

  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }
  return { remaining, removedCount };
}

/**
 * Cascade delete setoran pengantaran records when parent Delivery rows are deleted.
 * Matches by deliveryId OR exact (Tgl Muat + PIC + Rit + No Faktur) tuple.
 */
export function deleteSetoranPengantaranForDeliveries(
  deletedDeliveries: Array<{
    id: string;
    tipePengantaran?: DeliveryMode;
    tglMuat: string;
    pic: string;
    rit: string;
    noRekap?: string;
    noFaktur: string;
  }>
): { remaining: SetoranPengantaranItem[]; removedCount: number } {
  const existing = loadSetoranPengantaranFromStorage();
  if (deletedDeliveries.length === 0 || existing.length === 0) {
    return { remaining: existing, removedCount: 0 };
  }

  const deletedIdSet = new Set(deletedDeliveries.map((d) => d.id).filter(Boolean));
  const deletedTupleSet = new Set(deletedDeliveries.map((d) => makeDeliveryCascadeKey(d)));
  const deletedKanvasPrefixes = deletedDeliveries
    .filter((d) => d.tipePengantaran === 'kanvas' && d.id)
    .map((d) => `kanvas::${d.id}::`);

  const remaining = existing.filter((sp) => {
    if (sp.deliveryId && deletedIdSet.has(sp.deliveryId)) {
      return false;
    }
    if (
      sp.deliveryId &&
      deletedKanvasPrefixes.some((prefix) => sp.deliveryId.startsWith(prefix))
    ) {
      return false;
    }
    if (deletedTupleSet.has(makeDeliveryCascadeKey(sp))) {
      return false;
    }
    return true;
  });

  const removedCount = existing.length - remaining.length;
  if (removedCount > 0) {
    saveSetoranPengantaranToStorage(remaining);
  }
  return { remaining, removedCount };
}
