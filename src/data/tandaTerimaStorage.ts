import { TANDA_TERIMA_STORAGE_KEY, TandaTerimaItem } from '../types/tandaTerima';

export { TANDA_TERIMA_STORAGE_KEY };
import { DELIVERY_STORAGE_KEY, DeliveryItem } from '../types/delivery';
import { PENJUALAN_STORAGE_KEY, PenjualanItem } from '../types/penjualan';
import {
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SetoranPengantaranItem,
} from '../types/setoranPengantaran';
import {
  SETORAN_PENAGIHAN_STORAGE_KEY,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export function loadTandaTerimaFromStorage(): TandaTerimaItem[] {
  try {
    const raw = appStorageGetRaw(TANDA_TERIMA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTandaTerimaToStorage(items: TandaTerimaItem[]): void {
  try {
    appStorageSetRaw(TANDA_TERIMA_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(TANDA_TERIMA_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

function safeReadArray<T>(key: string): T[] {
  try {
    const raw = appStorageGetRaw(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Collect all unique store names across Penjualan, Tanda Terima, Delivery,
 * Setoran Pengantaran, and Setoran Penagihan for autocomplete suggestions.
 */
export function loadAllKnownStoreNames(): string[] {
  const seen = new Map<string, string>();
  const addStore = (raw?: string | null) => {
    const clean = (raw || '').trim();
    if (!clean || clean === '-') return;
    const norm = clean.toLowerCase();
    if (!seen.has(norm)) {
      seen.set(norm, clean);
    }
  };

  safeReadArray<PenjualanItem>(PENJUALAN_STORAGE_KEY).forEach((p) => addStore(p.namaToko));
  safeReadArray<TandaTerimaItem>(TANDA_TERIMA_STORAGE_KEY).forEach((tt) => {
    addStore(tt.namaToko);
    addStore(tt.namaTokoAsli);
  });
  safeReadArray<DeliveryItem>(DELIVERY_STORAGE_KEY).forEach((d) => addStore(d.namaToko));
  safeReadArray<SetoranPengantaranItem>(SETORAN_PENGANTARAN_STORAGE_KEY).forEach((sp) =>
    addStore(sp.namaToko)
  );
  safeReadArray<SetoranPenagihanItem>(SETORAN_PENAGIHAN_STORAGE_KEY).forEach((spn) =>
    addStore(spn.namaToko)
  );

  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'id'));
}

/**
 * Propagate updated Tanda Terima recipient store names to downstream Delivery,
 * Setoran Pengantaran, and Setoran Penagihan rows explicitly linked to those
 * Tanda Terima records, without ever modifying original Penjualan invoices.
 */
export function syncTandaTerimaStoreNamesToDownstream(
  updatedItems: TandaTerimaItem[],
  previousItems: TandaTerimaItem[]
): void {
  const prevById = new Map<string, TandaTerimaItem>();
  previousItems.forEach((row) => prevById.set(row.id, row));

  const changedById = new Map<string, string>();
  const changedByTTAndFaktur = new Map<string, string>();

  updatedItems.forEach((row) => {
    const nextStore = row.namaToko.trim();
    if (!nextStore) return;
    const prev = prevById.get(row.id);
    if (!prev || prev.namaToko.trim() === nextStore) return;

    changedById.set(row.id, nextStore);
    const ttKey = row.noTandaTerima.trim().toLowerCase();
    const fKey = row.noFaktur.trim().toLowerCase();
    if (ttKey && ttKey !== '-' && fKey) {
      changedByTTAndFaktur.set(`${ttKey}::${fKey}`, nextStore);
    }
  });

  if (changedById.size === 0) return;

  try {
    // 1. Sync linked Delivery rows
    const deliveries = safeReadArray<DeliveryItem>(DELIVERY_STORAGE_KEY);
    const updatedDeliveryStoreById = new Map<string, string>();
    let deliveryChanged = false;

    const nextDeliveries = deliveries.map((dlv) => {
      let nextStore: string | undefined;
      if (dlv.tandaTerimaId && changedById.has(dlv.tandaTerimaId)) {
        nextStore = changedById.get(dlv.tandaTerimaId);
      } else if (dlv.noTandaTerima && dlv.noFaktur) {
        const compKey = `${dlv.noTandaTerima.trim().toLowerCase()}::${dlv.noFaktur.trim().toLowerCase()}`;
        nextStore = changedByTTAndFaktur.get(compKey);
      }

      if (nextStore && dlv.namaToko !== nextStore) {
        deliveryChanged = true;
        updatedDeliveryStoreById.set(dlv.id, nextStore);
        return { ...dlv, namaToko: nextStore };
      }
      if (nextStore) {
        updatedDeliveryStoreById.set(dlv.id, nextStore);
      }
      return dlv;
    });

    if (deliveryChanged) {
      appStorageSetRaw(DELIVERY_STORAGE_KEY, JSON.stringify(nextDeliveries));
      notifySkppfStorageChange(DELIVERY_STORAGE_KEY);
    }

    if (updatedDeliveryStoreById.size === 0) return;

    // 2. Sync linked Setoran Pengantaran rows
    const setoranList = safeReadArray<SetoranPengantaranItem>(SETORAN_PENGANTARAN_STORAGE_KEY);
    let spChanged = false;
    const nextSetoran = setoranList.map((sp) => {
      const nextStore = updatedDeliveryStoreById.get(sp.deliveryId);
      if (nextStore && sp.namaToko !== nextStore) {
        spChanged = true;
        return { ...sp, namaToko: nextStore };
      }
      return sp;
    });
    if (spChanged) {
      appStorageSetRaw(SETORAN_PENGANTARAN_STORAGE_KEY, JSON.stringify(nextSetoran));
      notifySkppfStorageChange(SETORAN_PENGANTARAN_STORAGE_KEY);
    }

    // 3. Sync linked Setoran Penagihan rows
    const penagihanList = safeReadArray<SetoranPenagihanItem>(SETORAN_PENAGIHAN_STORAGE_KEY);
    let spnChanged = false;
    const nextPenagihan = penagihanList.map((spn) => {
      const nextStore = updatedDeliveryStoreById.get(spn.deliveryId);
      if (nextStore && spn.namaToko !== nextStore) {
        spnChanged = true;
        return { ...spn, namaToko: nextStore };
      }
      return spn;
    });
    if (spnChanged) {
      appStorageSetRaw(SETORAN_PENAGIHAN_STORAGE_KEY, JSON.stringify(nextPenagihan));
      notifySkppfStorageChange(SETORAN_PENAGIHAN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors cleanly
  }
}

/**
 * Generate next sequential No Tanda Terima based on date (e.g. TT-261203-001)
 */
export function generateNextNoTandaTerima(
  existingItems: TandaTerimaItem[],
  dateISO: string
): string {
  const cleanDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateISO);
  const datePart = cleanDate
    ? `${cleanDate[1].slice(2)}${cleanDate[2]}${cleanDate[3]}`
    : new Date().toISOString().slice(2, 10).replace(/-/g, '');

  const prefix = `TT-${datePart}-`;

  // Count distinct No Tanda Terima sharing the same prefix and find highest numeric suffix
  let maxSeq = 0;
  existingItems.forEach((item) => {
    if (item.noTandaTerima.startsWith(prefix)) {
      const suffix = Number(item.noTandaTerima.slice(prefix.length));
      if (Number.isFinite(suffix) && suffix > maxSeq) {
        maxSeq = suffix;
      }
    }
  });

  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}
