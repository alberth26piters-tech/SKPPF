import { DELIVERY_STORAGE_KEY, DeliveryItem } from '../types/delivery';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export { DELIVERY_STORAGE_KEY };

export function loadDeliveryFromStorage(): DeliveryItem[] {
  try {
    const raw = localStorage.getItem(DELIVERY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDeliveryToStorage(items: DeliveryItem[]): void {
  try {
    localStorage.setItem(DELIVERY_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(DELIVERY_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
  }
}
