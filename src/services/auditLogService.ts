import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  isOfflineNetworkError,
  isPermissionDeniedError,
  OperationType,
  SKPPF_AUDIT_LOGS_COLLECTION,
} from '../firebase';
import {
  AuditFieldDef,
  AuditLogAction,
  AuditLogInput,
  AuditLogModule,
  AuditLogRecord,
} from '../types/auditLog';
import {
  AUTH_SESSION_STORAGE_KEY,
  AuthSession,
  canRoleEditOperational,
  canRoleManageUsers,
  normalizeRole,
} from '../types/auth';
import { formatDateDDMMYYYY, formatNominal } from '../utils/format';
import { safeLocalStorageGet } from './appStorage';
import {
  adjustCachedAuditLogStats,
  estimateUtf8ByteLength,
  trackFirestoreDelete,
  trackFirestoreRead,
  trackFirestoreWrite,
  updateCachedAuditLogStats,
} from './firebaseUsageTracker';

export const AUDIT_SOURCE_WEB_VERCEL = 'Web Vercel';
const MAX_BATCH_OPS = 400;
const MAX_SUMMARY_LENGTH = 1500;
const MAX_REF_LENGTH = 240;

let currentAuditActor: AuthSession | null = null;

/**
 * Keeps the active logged-in actor synchronized with AuthContext so every
 * operational Save/Add/Import/Delete action attributes logs accurately.
 */
export function setAuditActorSession(session: AuthSession | null): void {
  currentAuditActor = session;
}

function getAuditActor(): AuthSession | null {
  if (currentAuditActor) return currentAuditActor;
  try {
    const raw = safeLocalStorageGet(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const id = typeof parsed.id === 'string' ? parsed.id.trim() : '';
    const username = typeof parsed.username === 'string' ? parsed.username.trim() : '';
    if (!id || !username) return null;
    const namaLengkap =
      typeof parsed.namaLengkap === 'string' && parsed.namaLengkap.trim()
        ? parsed.namaLengkap.trim()
        : username;
    return {
      id,
      username,
      namaLengkap,
      role: normalizeRole(parsed.role),
      loggedInAt:
        typeof parsed.loggedInAt === 'string' ? parsed.loggedInAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function clampString(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

function normalizeAuditAction(raw: unknown): AuditLogAction {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'TUTUP_BUKU' || upper === 'TUTUP BUKU') return 'TUTUP_BUKU';
  if (upper === 'TAMBAH' || upper === 'ADD' || upper === 'CREATE') return 'TAMBAH';
  if (upper === 'IMPORT') return 'IMPORT';
  if (upper === 'HAPUS' || upper === 'DELETE') return 'HAPUS';
  return 'EDIT';
}

function normalizeFieldComparable(val: unknown, type: AuditFieldDef<unknown>['type']): string | number | boolean {
  if (type === 'currency') {
    const num = Math.round(Number(val) || 0);
    return Number.isFinite(num) ? num : 0;
  }
  if (type === 'boolean') {
    return Boolean(val);
  }
  return String(val ?? '').trim();
}

function formatFieldDisplay(
  val: unknown,
  def: Pick<AuditFieldDef<unknown>, 'type' | 'trueLabel' | 'falseLabel'>
): string {
  if (def.type === 'currency') {
    const num = Math.round(Number(val) || 0);
    return formatNominal(Number.isFinite(num) ? num : 0);
  }
  if (def.type === 'date') {
    const str = String(val ?? '').trim();
    return str ? formatDateDDMMYYYY(str) : '-';
  }
  if (def.type === 'boolean') {
    return Boolean(val) ? def.trueLabel ?? 'Aktif' : def.falseLabel ?? 'Nonaktif';
  }
  const str = String(val ?? '').trim();
  return str || '-';
}

/**
 * Compares two records across declared fields and returns a concise human-readable
 * diff summary containing ONLY fields whose values actually changed.
 * Returns an empty string when there is no change (preventing wasted Firestore writes).
 */
export function buildFieldDiffSummary<T extends object>(
  before: T,
  after: T,
  fields: AuditFieldDef<T>[]
): string {
  const parts: string[] = [];

  for (const field of fields) {
    const prevRaw = before[field.key];
    const nextRaw = after[field.key];
    const prevNorm = normalizeFieldComparable(prevRaw, field.type);
    const nextNorm = normalizeFieldComparable(nextRaw, field.type);

    if (prevNorm === nextNorm) continue;

    const prevDisplay = formatFieldDisplay(prevRaw, field);
    const nextDisplay = formatFieldDisplay(nextRaw, field);
    parts.push(`${field.label}: ${prevDisplay} → ${nextDisplay}`);
  }

  return clampString(parts.join('; '), MAX_SUMMARY_LENGTH);
}

function buildAuditDocPayload(
  input: AuditLogInput,
  actor: AuthSession,
  nowMs: number,
  offsetMs = 0
): Omit<AuditLogRecord, 'id'> {
  const tsMs = nowMs + offsetMs;
  return {
    timestamp: new Date(tsMs).toISOString(),
    timestampMs: tsMs,
    username: actor.username,
    namaLengkap: actor.namaLengkap || actor.username,
    role: actor.role,
    modul: clampString(String(input.modul || 'Umum'), 60),
    aksi: input.aksi,
    referensi: clampString(input.referensi || '-', MAX_REF_LENGTH),
    ringkasanPerubahan: clampString(input.ringkasanPerubahan || '-', MAX_SUMMARY_LENGTH),
    sumberAplikasi: AUDIT_SOURCE_WEB_VERCEL,
  };
}

/**
 * Writes a single audit log entry to Firestore `skppf_audit_logs`.
 * Skips automatically for Viewer role or empty EDIT diffs to save Firestore write quota.
 */
export async function recordAuditLog(input: AuditLogInput): Promise<void> {
  const actor = getAuditActor();
  if (!actor || !canRoleEditOperational(actor.role)) return;

  const cleanSummary = input.ringkasanPerubahan.trim();
  if (input.aksi === 'EDIT' && !cleanSummary) return;

  const colRef = collection(db, SKPPF_AUDIT_LOGS_COLLECTION);
  const newDocRef = doc(colRef);
  const payload = buildAuditDocPayload(input, actor, Date.now());

  try {
    await setDoc(newDocRef, payload);
    trackFirestoreWrite(1);
    adjustCachedAuditLogStats(1, estimateUtf8ByteLength(JSON.stringify(payload)));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${SKPPF_AUDIT_LOGS_COLLECTION}/${newDocRef.id}`);
  }
}

/**
 * Writes multiple audit log entries cleanly in chunked Firestore batches.
 * Skips silently if entries is empty or actor lacks operational write rights.
 */
export async function recordAuditLogsBatch(inputs: AuditLogInput[]): Promise<void> {
  const actor = getAuditActor();
  if (!actor || !canRoleEditOperational(actor.role)) return;

  const validInputs = inputs.filter((item) => {
    if (item.aksi === 'EDIT' && !item.ringkasanPerubahan.trim()) return false;
    return true;
  });

  if (validInputs.length === 0) return;

  const colRef = collection(db, SKPPF_AUDIT_LOGS_COLLECTION);
  const baseMs = Date.now();

  try {
    for (let i = 0; i < validInputs.length; i += MAX_BATCH_OPS) {
      const slice = validInputs.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      let sliceBytes = 0;
      slice.forEach((entry, idx) => {
        const docRef = doc(colRef);
        const payload = buildAuditDocPayload(entry, actor, baseMs, i + idx);
        sliceBytes += estimateUtf8ByteLength(JSON.stringify(payload));
        batch.set(docRef, payload);
      });
      await batch.commit();
      trackFirestoreWrite(slice.length);
      adjustCachedAuditLogStats(slice.length, sliceBytes);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, SKPPF_AUDIT_LOGS_COLLECTION);
  }
}

export interface DiffRecordListParams<T extends object> {
  modul: AuditLogModule;
  beforeItems: T[];
  afterItems: T[];
  getId: (item: T) => string;
  getReferensi: (item: T) => string;
  fields: AuditFieldDef<T>[];
  formatAddedSummary?: (item: T) => string;
  formatDeletedSummary?: (item: T) => string;
}

/**
 * Diffs a collection of rows before and after an operational Save and automatically
 * writes ONLY the rows that were added, modified (with exact changed-field diffs),
 * or deleted. Unchanged rows produce 0 Firestore writes.
 */
export function diffAndLogRecordList<T extends object>({
  modul,
  beforeItems,
  afterItems,
  getId,
  getReferensi,
  fields,
  formatAddedSummary,
  formatDeletedSummary,
}: DiffRecordListParams<T>): void {
  const actor = getAuditActor();
  if (!actor || !canRoleEditOperational(actor.role)) return;

  const beforeMap = new Map<string, T>();
  beforeItems.forEach((item) => {
    const id = getId(item);
    if (id) beforeMap.set(id, item);
  });

  const afterMap = new Map<string, T>();
  afterItems.forEach((item) => {
    const id = getId(item);
    if (id) afterMap.set(id, item);
  });

  const entries: AuditLogInput[] = [];

  // 1. Modified & Added rows
  afterMap.forEach((afterItem, id) => {
    const beforeItem = beforeMap.get(id);
    if (!beforeItem) {
      const summary = formatAddedSummary
        ? formatAddedSummary(afterItem)
        : fields
            .map((f) => `${f.label}: ${formatFieldDisplay(afterItem[f.key], f)}`)
            .filter((part) => !part.endsWith(': -') && !part.endsWith(': 0'))
            .join('; ') || 'Data baru ditambahkan';
      entries.push({
        modul,
        aksi: 'TAMBAH',
        referensi: getReferensi(afterItem),
        ringkasanPerubahan: summary,
      });
      return;
    }

    const diffSummary = buildFieldDiffSummary(beforeItem, afterItem, fields);
    if (diffSummary) {
      entries.push({
        modul,
        aksi: 'EDIT',
        referensi: getReferensi(afterItem),
        ringkasanPerubahan: diffSummary,
      });
    }
  });

  // 2. Deleted rows
  beforeMap.forEach((beforeItem, id) => {
    if (afterMap.has(id)) return;
    const summary = formatDeletedSummary
      ? formatDeletedSummary(beforeItem)
      : 'Baris data dihapus permanen';
    entries.push({
      modul,
      aksi: 'HAPUS',
      referensi: getReferensi(beforeItem),
      ringkasanPerubahan: summary,
    });
  });

  if (entries.length > 0) {
    void recordAuditLogsBatch(entries);
  }
}

function mapDocToAuditLog(id: string, raw: Record<string, unknown>): AuditLogRecord {
  const tsIso =
    typeof raw.timestamp === 'string' && raw.timestamp.trim()
      ? raw.timestamp.trim()
      : typeof raw.timestampMs === 'number' && Number.isFinite(raw.timestampMs)
        ? new Date(raw.timestampMs).toISOString()
        : new Date(0).toISOString();

  const parsedMs = Date.parse(tsIso);
  const tsMs =
    typeof raw.timestampMs === 'number' && Number.isFinite(raw.timestampMs)
      ? raw.timestampMs
      : Number.isFinite(parsedMs)
        ? parsedMs
        : 0;

  return {
    id,
    timestamp: tsIso,
    timestampMs: tsMs,
    username: typeof raw.username === 'string' && raw.username.trim() ? raw.username.trim() : '-',
    namaLengkap:
      typeof raw.namaLengkap === 'string' && raw.namaLengkap.trim()
        ? raw.namaLengkap.trim()
        : typeof raw.username === 'string' && raw.username.trim()
          ? raw.username.trim()
          : '-',
    role: normalizeRole(raw.role),
    modul: typeof raw.modul === 'string' && raw.modul.trim() ? raw.modul.trim() : '-',
    aksi: normalizeAuditAction(raw.aksi),
    referensi: typeof raw.referensi === 'string' && raw.referensi.trim() ? raw.referensi.trim() : '-',
    ringkasanPerubahan:
      typeof raw.ringkasanPerubahan === 'string' ? raw.ringkasanPerubahan.trim() : '-',
    sumberAplikasi:
      typeof raw.sumberAplikasi === 'string' && raw.sumberAplikasi.trim()
        ? raw.sumberAplikasi.trim()
        : 'Web Vercel',
  };
}

/**
 * Loads chronological audit logs (newest first) from `skppf_audit_logs`.
 * Strictly restricted to Administrator role.
 */
export async function fetchAuditLogs(maxLimit = 1000): Promise<AuditLogRecord[]> {
  const actor = getAuditActor();
  if (!canRoleManageUsers(actor?.role)) {
    throw new Error('Akses ditolak. Hanya Administrator yang dapat melihat History Edit.');
  }

  try {
    const colRef = collection(db, SKPPF_AUDIT_LOGS_COLLECTION);
    const q = query(colRef, orderBy('timestamp', 'desc'), limit(maxLimit));
    const snap = await getDocs(q);
    if (!snap.metadata.fromCache) {
      trackFirestoreRead(Math.max(1, snap.size));
    }
    const list: AuditLogRecord[] = [];
    snap.forEach((docSnap) => {
      list.push(mapDocToAuditLog(docSnap.id, docSnap.data() as Record<string, unknown>));
    });
    list.sort((a, b) => b.timestampMs - a.timestampMs);
    updateCachedAuditLogStats(list.length, estimateUtf8ByteLength(JSON.stringify(list)));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, SKPPF_AUDIT_LOGS_COLLECTION);
    if (isPermissionDeniedError(err)) {
      throw new Error(
        `Akses ke koleksi "${SKPPF_AUDIT_LOGS_COLLECTION}" ditolak oleh Firestore Rules.`
      );
    }
    if (isOfflineNetworkError(err)) {
      throw new Error('Tidak dapat terhubung ke server Firebase. Periksa koneksi internet Anda.');
    }
    throw new Error('Gagal memuat riwayat perubahan dari Firebase.');
  }
}

/**
 * Deletes audit log documents older than `daysOld` (default 90 days) from `skppf_audit_logs`.
 * Strictly restricted to Administrator role.
 */
export async function purgeOldAuditLogs(daysOld = 90): Promise<{ deletedCount: number }> {
  const actor = getAuditActor();
  if (!canRoleManageUsers(actor?.role)) {
    throw new Error('Akses ditolak. Hanya Administrator yang dapat membersihkan log lama.');
  }

  const safeDays = Math.max(1, Math.round(daysOld));
  const cutoffMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
  const cutoffIso = new Date(cutoffMs).toISOString();

  try {
    const colRef = collection(db, SKPPF_AUDIT_LOGS_COLLECTION);
    const oldQuery = query(colRef, where('timestamp', '<', cutoffIso));
    const snap = await getDocs(oldQuery);
    if (!snap.metadata.fromCache) {
      trackFirestoreRead(Math.max(1, snap.size));
    }

    if (snap.empty) {
      return { deletedCount: 0 };
    }

    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += MAX_BATCH_OPS) {
      const slice = docs.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      let sliceBytes = 0;
      slice.forEach((d) => {
        sliceBytes += estimateUtf8ByteLength(JSON.stringify(d.data() ?? {}));
        batch.delete(d.ref);
      });
      await batch.commit();
      trackFirestoreDelete(slice.length);
      adjustCachedAuditLogStats(-slice.length, -sliceBytes);
    }

    return { deletedCount: docs.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, SKPPF_AUDIT_LOGS_COLLECTION);
    if (isPermissionDeniedError(err)) {
      throw new Error(
        `Firestore Rules menolak penghapusan pada koleksi "${SKPPF_AUDIT_LOGS_COLLECTION}".`
      );
    }
    if (isOfflineNetworkError(err)) {
      throw new Error('Gagal menghubungi server Firebase. Periksa koneksi internet Anda.');
    }
    throw new Error('Gagal membersihkan log audit lama di Firebase.');
  }
}
