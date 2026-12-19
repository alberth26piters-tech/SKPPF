import {
  AUDIT_NOMOR_NOTES_STORAGE_KEY,
  AuditNoteRecord,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
} from '../types/audit';
import { appStorageGetRaw, appStorageRemove, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export function loadCutoffAuditDate(): string {
  try {
    const raw = appStorageGetRaw(CUTOFF_AUDIT_DATE_STORAGE_KEY);
    if (!raw) return '';
    const trimmed = raw.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
  } catch {
    return '';
  }
}

export function saveCutoffAuditDate(isoDate: string): void {
  try {
    const trimmed = isoDate.trim();
    if (!trimmed) {
      appStorageRemove(CUTOFF_AUDIT_DATE_STORAGE_KEY);
    } else {
      appStorageSetRaw(CUTOFF_AUDIT_DATE_STORAGE_KEY, trimmed);
    }
    notifySkppfStorageChange(CUTOFF_AUDIT_DATE_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}

export function loadAuditNotesMap(): Record<string, AuditNoteRecord> {
  try {
    const raw = appStorageGetRaw(AUDIT_NOMOR_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, AuditNoteRecord>;
  } catch {
    return {};
  }
}

export function saveAuditNotesMap(map: Record<string, AuditNoteRecord>): void {
  try {
    appStorageSetRaw(AUDIT_NOMOR_NOTES_STORAGE_KEY, JSON.stringify(map));
    notifySkppfStorageChange(AUDIT_NOMOR_NOTES_STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}

export function upsertAuditNote(record: AuditNoteRecord): Record<string, AuditNoteRecord> {
  const current = loadAuditNotesMap();
  const next: Record<string, AuditNoteRecord> = {
    ...current,
    [record.key]: record,
  };
  saveAuditNotesMap(next);
  return next;
}

export function removeAuditNote(key: string): Record<string, AuditNoteRecord> {
  const current = loadAuditNotesMap();
  if (!(key in current)) return current;
  const next = { ...current };
  delete next[key];
  saveAuditNotesMap(next);
  return next;
}
