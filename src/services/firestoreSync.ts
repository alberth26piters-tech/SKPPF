import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  isOfflineNetworkError,
  isPermissionDeniedError,
  OperationType,
  SKPPF_FIRESTORE_COLLECTION,
} from '../firebase';
import {
  AUDIT_NOMOR_NOTES_STORAGE_KEY,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
} from '../types/audit';
import { DELIVERY_STORAGE_KEY } from '../types/delivery';
import { FAKTUR_PENDING_STATUS_STORAGE_KEY } from '../types/fakturPending';
import { IMPORT_HISTORY_STORAGE_KEY } from '../types/importHistory';
import {
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PENGELUARAN_STORAGE_KEY,
} from '../types/kasTransaksi';
import {
  COMPANY_NAME_STORAGE_KEY,
  PENJUALAN_STORAGE_KEY,
} from '../types/penjualan';
import { SETORAN_PENAGIHAN_STORAGE_KEY } from '../types/setoranPenagihan';
import {
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
} from '../types/setoranPengantaran';
import { TANDA_TERIMA_STORAGE_KEY } from '../types/tandaTerima';
import { TUTUP_BUKU_META_STORAGE_KEY } from '../types/tutupBuku';
import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
} from '../types/storageKeys';
import { trackFirestoreRead, trackFirestoreWrite } from './firebaseUsageTracker';
import { idbGetEntry, idbSetValue } from './localIdbStore';

const MASTER_DIVISI_STORAGE_KEY = 'skppf_master_divisi';
const MASTER_KAS_STORAGE_KEY = 'skppf_master_kas';
const MASTER_KAS_WILAYAH_STORAGE_KEY = 'skppf_master_kas_wilayah';
const MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY = 'skppf_master_divisi_default_kas';

export const CLOUD_SYNC_EVENT_NAME = 'skppf-cloud-sync';
export const LAST_SYNC_AT_STORAGE_KEY = 'skppf_last_sync_at';
export const SYNC_CHUNK_HASHES_STORAGE_KEY = 'skppf_sync_chunk_hashes';

export const SYNCED_SKPPF_KEYS: readonly string[] = [
  PENJUALAN_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
  TANDA_TERIMA_STORAGE_KEY,
  DELIVERY_STORAGE_KEY,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  FAKTUR_PENDING_STATUS_STORAGE_KEY,
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PENGELUARAN_STORAGE_KEY,
  MASTER_DIVISI_STORAGE_KEY,
  MASTER_KAS_STORAGE_KEY,
  MASTER_KAS_WILAYAH_STORAGE_KEY,
  MASTER_DIVISI_DEFAULT_KAS_STORAGE_KEY,
  IMPORT_HISTORY_STORAGE_KEY,
  AUDIT_NOMOR_NOTES_STORAGE_KEY,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
  COMPANY_NAME_STORAGE_KEY,
  TUTUP_BUKU_META_STORAGE_KEY,
] as const;

const SYNCED_KEY_SET = new Set<string>(SYNCED_SKPPF_KEYS);

/**
 * Large transactional array modules stored as packet/chunk documents inside `skppf_data`
 * (max ~250 rows / ~200 KB per packet) to enable Smart Dirty-Chunk Writes and Delta Sync.
 */
export const CHUNKED_SKPPF_KEYS = new Set<string>([
  PENJUALAN_STORAGE_KEY,
  DELIVERY_STORAGE_KEY,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
  TANDA_TERIMA_STORAGE_KEY,
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PENGELUARAN_STORAGE_KEY,
  IMPORT_HISTORY_STORAGE_KEY,
]);

/**
 * Modules where new items are prepended to index 0.
 * Chunking from the tail (oldest-first) ensures prepending new rows only dirties the newest chunk
 * while all older historical chunks keep identical hashes (0 extra writes).
 */
const TAIL_FIRST_CHUNK_KEYS = new Set<string>([
  PENJUALAN_STORAGE_KEY,
  DELIVERY_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
  TANDA_TERIMA_STORAGE_KEY,
  IMPORT_HISTORY_STORAGE_KEY,
]);

const STRING_STORAGE_KEYS = new Set<string>([
  COMPANY_NAME_STORAGE_KEY,
  CUTOFF_AUDIT_DATE_STORAGE_KEY,
]);

const MAX_ROWS_PER_CHUNK = 250;
const MAX_BYTES_PER_CHUNK = 200_000; // ~200 KB — well below Firestore's 1 MiB limit
const PUSH_DEBOUNCE_MS = 1500; // 1.5s debounce for non-form edits
const CHUNK_DOC_DELIMITER = '__chunk_';

export const SESSION_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export type ChunkOrderMode = 'head-first' | 'tail-first';

export type CloudSyncStatus =
  | 'connecting'
  | 'connected'
  | 'offline'
  | 'permission-denied'
  | 'error';

export interface QuotaMetrics {
  serverReads: number;
  serverWrites: number;
  localCacheModulesLoaded: number;
  localCacheRecordsLoaded: number;
  cachedChunkCount: number;
  lastSyncAt: string | null;
}

export interface CloudSyncState {
  status: CloudSyncStatus;
  fromCache: boolean;
  lastSyncedAt: string | null;
  syncedDocCount: number;
  errorMessage: string | null;
  quota: QuotaMetrics;
}

interface PersistedKeySyncMeta {
  totalChunks: number;
  orderMode: ChunkOrderMode;
  chunkHashes: Record<string, string>;
  singleDocHash?: string;
}

type PersistedHashRegistry = Record<string, PersistedKeySyncMeta>;

interface ChunkPacket {
  chunkIndex: number;
  items: unknown[];
  hash: string;
}

let isApplyingRemoteSnapshot = false;
let firestoreWriteAllowed = false;
const debounceTimers = new Map<string, number>();
const activeCommitKeys = new Set<string>();

/**
 * Enforce role-based write guard at the sync layer:
 * Only authenticated Admin sessions may push operational writes to Firestore.
 */
export function setFirestoreWriteAllowed(allowed: boolean): void {
  firestoreWriteAllowed = allowed;
  if (!allowed) {
    debounceTimers.forEach((timerId) => window.clearTimeout(timerId));
    debounceTimers.clear();
  }
}

// In-memory cache of chunks per storage key so delta updates merge cleanly without re-reading unchanged chunks
const memoryChunkMap = new Map<string, Map<number, unknown[]>>();
const memoryChunkMeta = new Map<string, { totalChunks: number; orderMode: ChunkOrderMode }>();

// Authoritative in-memory store for critical keys (e.g. Setoran Pengantaran & Rekap Map)
// so writes NEVER read stale localStorage if the browser's 5MB localStorage quota is tight.
const authoritativeLocalValues = new Map<string, unknown>();

const IDB_MIRRORED_KEYS: readonly string[] = [
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
];

export function setAuthoritativeLocalValue(key: string, value: unknown): void {
  if (!SYNCED_KEY_SET.has(key)) return;
  authoritativeLocalValues.set(key, value);
}

export function getAuthoritativeLocalValue<T = unknown>(key: string): T | undefined {
  if (!authoritativeLocalValues.has(key)) return undefined;
  return authoritativeLocalValues.get(key) as T;
}

export function clearAuthoritativeLocalValue(key: string): void {
  authoritativeLocalValues.delete(key);
}

/**
 * Reclaim browser localStorage quota by compacting bulky rolled-back / older snapshots
 * inside `skppf_import_history` without ever deleting active operational transactions.
 */
export function reclaimLocalStorageQuota(): boolean {
  try {
    const rawHistory = localStorage.getItem(IMPORT_HISTORY_STORAGE_KEY);
    if (!rawHistory) return false;
    const parsed = JSON.parse(rawHistory);
    if (!Array.isArray(parsed) || parsed.length === 0) return false;

    const compacted = parsed.map((rec: Record<string, unknown>, idx: number) => {
      if (!rec || typeof rec !== 'object') return rec;
      if (rec.status === 'rolled_back') {
        return { ...rec, previousSnapshot: [], importedItems: [] };
      }
      if (idx >= 10) {
        return { ...rec, previousSnapshot: [], importedItems: [] };
      }
      if (Array.isArray(rec.previousSnapshot) && rec.previousSnapshot.length > 0) {
        return { ...rec, previousSnapshot: [] };
      }
      return rec;
    });

    const nextSerialized = JSON.stringify(compacted);
    if (nextSerialized.length < rawHistory.length) {
      localStorage.setItem(IMPORT_HISTORY_STORAGE_KEY, nextSerialized);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

let sessionMetrics: QuotaMetrics = {
  serverReads: 0,
  serverWrites: 0,
  localCacheModulesLoaded: 0,
  localCacheRecordsLoaded: 0,
  cachedChunkCount: 0,
  lastSyncAt: null,
};

let latestSyncState: CloudSyncState = {
  status: typeof navigator !== 'undefined' && navigator.onLine ? 'connecting' : 'offline',
  fromCache: true,
  lastSyncedAt: null,
  syncedDocCount: 0,
  errorMessage: null,
  quota: { ...sessionMetrics },
};

const stateListeners = new Set<(state: CloudSyncState) => void>();

function emitStateUpdate(patch?: Partial<CloudSyncState>): void {
  latestSyncState = {
    ...latestSyncState,
    ...patch,
    quota: { ...sessionMetrics },
  };
  stateListeners.forEach((cb) => cb(latestSyncState));
}

export function getCloudSyncState(): CloudSyncState {
  return {
    ...latestSyncState,
    quota: { ...sessionMetrics },
  };
}

export function subscribeCloudSyncState(
  listener: (state: CloudSyncState) => void
): () => void {
  stateListeners.add(listener);
  listener(getCloudSyncState());
  return () => {
    stateListeners.delete(listener);
  };
}

function getOrderModeForKey(key: string): ChunkOrderMode {
  return TAIL_FIRST_CHUNK_KEYS.has(key) ? 'tail-first' : 'head-first';
}

function makeChunkDocId(storageKey: string, chunkIndex: number): string {
  return `${storageKey}${CHUNK_DOC_DELIMITER}${chunkIndex}`;
}

function parseChunkDocId(docId: string): { storageKey: string; chunkIndex: number } | null {
  const splitIdx = docId.lastIndexOf(CHUNK_DOC_DELIMITER);
  if (splitIdx <= 0) return null;
  const storageKey = docId.slice(0, splitIdx);
  const idxNum = Number(docId.slice(splitIdx + CHUNK_DOC_DELIMITER.length));
  if (!SYNCED_KEY_SET.has(storageKey) || !Number.isInteger(idxNum) || idxNum < 0) {
    return null;
  }
  return { storageKey, chunkIndex: idxNum };
}

/**
 * Fast deterministic FNV-1a 32-bit hash + length fingerprint for dirty-chunk comparison.
 */
function fastHashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${input.length}`;
}

export function sanitizeForFirestore(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirestore(item));
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      clean[k] = sanitizeForFirestore(v);
    }
    return clean;
  }
  return String(value);
}

function estimateUtf8Bytes(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 2;
  }
}

export function loadLastSyncAt(): string | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_AT_STORAGE_KEY);
    if (!raw || !raw.trim()) return null;
    const d = new Date(raw.trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  } catch {
    return null;
  }
}

function saveLastSyncAt(iso: string | null): void {
  try {
    if (!iso) {
      localStorage.removeItem(LAST_SYNC_AT_STORAGE_KEY);
      sessionMetrics.lastSyncAt = null;
    } else {
      localStorage.setItem(LAST_SYNC_AT_STORAGE_KEY, iso);
      sessionMetrics.lastSyncAt = iso;
    }
  } catch {
    // Ignore storage quota errors
  }
}

function advanceLastSyncAt(candidateMs: number): void {
  if (!Number.isFinite(candidateMs) || candidateMs <= 0) return;
  const currentIso = loadLastSyncAt();
  const currentMs = currentIso ? new Date(currentIso).getTime() : 0;
  if (candidateMs > currentMs) {
    saveLastSyncAt(new Date(candidateMs).toISOString());
  }
}

function loadHashRegistry(): PersistedHashRegistry {
  try {
    const raw = localStorage.getItem(SYNC_CHUNK_HASHES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as PersistedHashRegistry;
    }
    return {};
  } catch {
    return {};
  }
}

function saveHashRegistry(registry: PersistedHashRegistry): void {
  try {
    localStorage.setItem(SYNC_CHUNK_HASHES_STORAGE_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage quota errors
  }
}

function readLocalKeyValue(key: string): { exists: boolean; raw: string; parsed: unknown } {
  if (authoritativeLocalValues.has(key)) {
    const val = authoritativeLocalValues.get(key);
    const serialized = serializeForLocalStorage(key, val);
    return {
      exists: val !== null && val !== undefined,
      raw: serialized ?? '',
      parsed: val,
    };
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) {
      return { exists: false, raw: '', parsed: STRING_STORAGE_KEYS.has(key) ? '' : null };
    }
    if (STRING_STORAGE_KEYS.has(key)) {
      return { exists: true, raw, parsed: raw };
    }
    try {
      return { exists: true, raw, parsed: JSON.parse(raw) };
    } catch {
      return { exists: true, raw, parsed: raw };
    }
  } catch {
    return { exists: false, raw: '', parsed: null };
  }
}

function serializeForLocalStorage(key: string, value: unknown): string | null {
  if (STRING_STORAGE_KEYS.has(key)) {
    return typeof value === 'string' ? value : '';
  }
  if (value === null || value === undefined) {
    return null;
  }
  return JSON.stringify(value);
}

/**
 * Partition an array into deterministic packets (max 250 rows & ~200 KB per packet).
 * For prepend-heavy modules (`tail-first`), chunk 0 holds the oldest tail items so
 * prepending new rows at index 0 only dirties the highest chunk index.
 */
function partitionArrayIntoChunks(items: unknown[], orderMode: ChunkOrderMode): ChunkPacket[] {
  const sanitized = items.map((item) => sanitizeForFirestore(item));
  const ordered = orderMode === 'tail-first' ? [...sanitized].reverse() : sanitized;

  if (ordered.length === 0) {
    const emptyJson = '[]';
    return [{ chunkIndex: 0, items: [], hash: fastHashString(emptyJson) }];
  }

  const packets: ChunkPacket[] = [];
  let bucket: unknown[] = [];
  let bucketBytes = 2;

  for (const item of ordered) {
    const itemStr = JSON.stringify(item) ?? 'null';
    const itemBytes = estimateUtf8Bytes(itemStr) + 2;

    if (
      bucket.length > 0 &&
      (bucket.length >= MAX_ROWS_PER_CHUNK || bucketBytes + itemBytes > MAX_BYTES_PER_CHUNK)
    ) {
      const storedBucket = orderMode === 'tail-first' ? [...bucket].reverse() : bucket;
      packets.push({
        chunkIndex: packets.length,
        items: storedBucket,
        hash: fastHashString(JSON.stringify(storedBucket)),
      });
      bucket = [];
      bucketBytes = 2;
    }

    bucket.push(item);
    bucketBytes += itemBytes;
  }

  if (bucket.length > 0) {
    const storedBucket = orderMode === 'tail-first' ? [...bucket].reverse() : bucket;
    packets.push({
      chunkIndex: packets.length,
      items: storedBucket,
      hash: fastHashString(JSON.stringify(storedBucket)),
    });
  }

  return packets;
}

/**
 * Reconstruct the full array from cached chunk packets preserving original array ordering.
 */
function reassembleChunks(
  chunkMap: Map<number, unknown[]>,
  totalChunks: number,
  orderMode: ChunkOrderMode
): unknown[] {
  const result: unknown[] = [];
  if (orderMode === 'tail-first') {
    for (let i = totalChunks - 1; i >= 0; i -= 1) {
      const part = chunkMap.get(i);
      if (Array.isArray(part)) {
        result.push(...part);
      }
    }
  } else {
    for (let i = 0; i < totalChunks; i += 1) {
      const part = chunkMap.get(i);
      if (Array.isArray(part)) {
        result.push(...part);
      }
    }
  }
  return result;
}

/**
 * Hydrate local chunk cache directly from localStorage at startup (0 Firestore reads).
 */
function hydrateLocalCacheAtStartup(): void {
  let modulesLoaded = 0;
  let recordsLoaded = 0;
  let totalChunks = 0;

  for (const key of SYNCED_SKPPF_KEYS) {
    const { exists, parsed } = readLocalKeyValue(key);
    if (!exists) continue;
    modulesLoaded += 1;

    if (Array.isArray(parsed)) {
      recordsLoaded += parsed.length;
      if (CHUNKED_SKPPF_KEYS.has(key)) {
        const orderMode = getOrderModeForKey(key);
        const chunks = partitionArrayIntoChunks(parsed, orderMode);
        const map = new Map<number, unknown[]>();
        chunks.forEach((c) => map.set(c.chunkIndex, c.items));
        memoryChunkMap.set(key, map);
        memoryChunkMeta.set(key, { totalChunks: chunks.length, orderMode });
        totalChunks += chunks.length;
      }
    } else if (parsed && typeof parsed === 'object') {
      recordsLoaded += Object.keys(parsed as Record<string, unknown>).length;
    } else if (typeof parsed === 'string' && parsed.trim()) {
      recordsLoaded += 1;
    }
  }

  sessionMetrics = {
    ...sessionMetrics,
    localCacheModulesLoaded: modulesLoaded,
    localCacheRecordsLoaded: recordsLoaded,
    cachedChunkCount: totalChunks,
    lastSyncAt: loadLastSyncAt(),
  };
}

/**
 * Smart Dirty-Chunk Write:
 * - For chunked array modules, computes deterministic chunk hashes and writes ONLY modified chunks
 *   plus tombstones/updates for any shrunk trailing chunks.
 * - For compact non-chunked modules (Master Divisi/Kas, Company Name, Audit Notes, etc.),
 *   skips write completely when content hash hasn't changed.
 */
async function writeKeyToFirestore(
  key: string,
  options?: { forceFullPush?: boolean }
): Promise<{ ok: boolean; writesPerformed: number; errorMessage?: string }> {
  if (!SYNCED_KEY_SET.has(key)) {
    return { ok: false, writesPerformed: 0, errorMessage: `Kunci ${key} tidak terdaftar untuk sinkronisasi.` };
  }

  const force = Boolean(options?.forceFullPush);
  const { exists, parsed } = readLocalKeyValue(key);
  const registry = loadHashRegistry();
  const prevMeta = registry[key];
  const nowIso = new Date().toISOString();

  // Case A: Chunked Array Module (packetized into `skppf_data/{key}__chunk_{i}`)
  if (CHUNKED_SKPPF_KEYS.has(key)) {
    const arr = exists && Array.isArray(parsed) ? parsed : [];
    const orderMode = getOrderModeForKey(key);
    const packets = partitionArrayIntoChunks(arr, orderMode);
    const prevTotalChunks = prevMeta?.totalChunks ?? 0;
    const prevHashes = prevMeta?.chunkHashes ?? {};
    const totalChunksChanged = prevTotalChunks !== packets.length;

    const dirtyPackets: ChunkPacket[] = [];
    packets.forEach((pkt, idx) => {
      const prevHash = prevHashes[String(pkt.chunkIndex)];
      const isLastAndTotalChanged = totalChunksChanged && idx === packets.length - 1;
      if (force || prevHash !== pkt.hash || isLastAndTotalChanged) {
        dirtyPackets.push(pkt);
      }
    });

    // If chunk count shrank, mark obsolete trailing chunks as empty so remote clients drop them via Delta Sync
    const obsoleteIndices: number[] = [];
    if (prevTotalChunks > packets.length) {
      for (let i = packets.length; i < prevTotalChunks; i += 1) {
        obsoleteIndices.push(i);
      }
    }

    if (dirtyPackets.length === 0 && obsoleteIndices.length === 0) {
      // Update in-memory chunk store cleanly without hitting Firestore
      const map = new Map<number, unknown[]>();
      packets.forEach((p) => map.set(p.chunkIndex, p.items));
      memoryChunkMap.set(key, map);
      memoryChunkMeta.set(key, { totalChunks: packets.length, orderMode });
      return { ok: true, writesPerformed: 0 };
    }

    const writesNeeded = dirtyPackets.length + obsoleteIndices.length;

    try {
      const ops: Array<{ docId: string; payload: Record<string, unknown> }> = [];

      dirtyPackets.forEach((pkt) => {
        ops.push({
          docId: makeChunkDocId(key, pkt.chunkIndex),
          payload: {
            storageKey: key,
            key,
            isChunk: true,
            chunkIndex: pkt.chunkIndex,
            totalChunks: packets.length,
            orderMode,
            items: pkt.items,
            chunkHash: pkt.hash,
            deleted: false,
            updatedAt: serverTimestamp(),
            updatedAtIso: nowIso,
            updatedBySession: SESSION_ID,
          },
        });
      });

      obsoleteIndices.forEach((obsoleteIdx) => {
        ops.push({
          docId: makeChunkDocId(key, obsoleteIdx),
          payload: {
            storageKey: key,
            key,
            isChunk: true,
            chunkIndex: obsoleteIdx,
            totalChunks: packets.length,
            orderMode,
            items: [],
            chunkHash: 'deleted',
            deleted: true,
            updatedAt: serverTimestamp(),
            updatedAtIso: nowIso,
            updatedBySession: SESSION_ID,
          },
        });
      });

      // Commit sequentially in safe 300-doc batches (below Firestore 500-op batch limit)
      const MAX_BATCH_DOCS = 300;
      for (let i = 0; i < ops.length; i += MAX_BATCH_DOCS) {
        const slice = ops.slice(i, i + MAX_BATCH_DOCS);
        const batch = writeBatch(db);
        slice.forEach((op) => {
          const ref = doc(db, SKPPF_FIRESTORE_COLLECTION, op.docId);
          batch.set(ref, op.payload, { merge: true });
        });
        await batch.commit();
      }

      // Update local chunk store & persisted hashes
      const nextMap = new Map<number, unknown[]>();
      const nextHashes: Record<string, string> = {};
      packets.forEach((p) => {
        nextMap.set(p.chunkIndex, p.items);
        nextHashes[String(p.chunkIndex)] = p.hash;
      });
      memoryChunkMap.set(key, nextMap);
      memoryChunkMeta.set(key, { totalChunks: packets.length, orderMode });

      registry[key] = {
        totalChunks: packets.length,
        orderMode,
        chunkHashes: nextHashes,
      };
      saveHashRegistry(registry);

      sessionMetrics.serverWrites += writesNeeded;
      trackFirestoreWrite(writesNeeded);
      recomputeCachedChunkCount();
      emitStateUpdate({
        lastSyncedAt: nowIso,
      });

      return { ok: true, writesPerformed: writesNeeded };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${SKPPF_FIRESTORE_COLLECTION}/${key}`);
      const errorMessage = isPermissionDeniedError(error)
        ? 'Akses tulis ke Firestore ditolak oleh Security Rules.'
        : isOfflineNetworkError(error)
          ? 'Koneksi offline — data disimpan di perangkat lokal dan akan disinkronkan saat online.'
          : error instanceof Error
            ? error.message
            : 'Gagal menulis perubahan ke Firebase Firestore.';
      return { ok: false, writesPerformed: 0, errorMessage };
    }
  }

  // Case B: Compact Non-Chunked Module (Master Divisi, Master Kas, Company Name, Audit Notes, Pending Status)
  const sanitizedVal = exists
    ? sanitizeForFirestore(parsed)
    : STRING_STORAGE_KEYS.has(key)
      ? ''
      : null;
  const serializedForHash = JSON.stringify(sanitizedVal);
  const currentHash = fastHashString(serializedForHash);

  if (!force && prevMeta?.singleDocHash === currentHash) {
    return { ok: true, writesPerformed: 0 };
  }

  const docPath = `${SKPPF_FIRESTORE_COLLECTION}/${key}`;
  try {
    await setDoc(
      doc(db, SKPPF_FIRESTORE_COLLECTION, key),
      {
        storageKey: key,
        key,
        isChunk: false,
        value: sanitizedVal,
        chunkIndex: 0,
        totalChunks: 1,
        updatedAt: serverTimestamp(),
        updatedAtIso: nowIso,
        updatedBySession: SESSION_ID,
      },
      { merge: true }
    );

    registry[key] = {
      totalChunks: 1,
      orderMode: 'head-first',
      chunkHashes: {},
      singleDocHash: currentHash,
    };
    saveHashRegistry(registry);

    sessionMetrics.serverWrites += 1;
    trackFirestoreWrite(1);
    emitStateUpdate({
      lastSyncedAt: nowIso,
    });

    return { ok: true, writesPerformed: 1 };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
    const errorMessage = isPermissionDeniedError(error)
      ? 'Akses tulis ke Firestore ditolak oleh Security Rules.'
      : isOfflineNetworkError(error)
        ? 'Koneksi offline — data disimpan di perangkat lokal dan akan disinkronkan saat online.'
        : error instanceof Error
          ? error.message
          : 'Gagal menulis perubahan ke Firebase Firestore.';
    return { ok: false, writesPerformed: 0, errorMessage };
  }
}

function recomputeCachedChunkCount(): void {
  let count = 0;
  memoryChunkMap.forEach((m) => {
    count += m.size;
  });
  sessionMetrics.cachedChunkCount = count;
}

/**
 * Notify the Firestore sync engine that a local SKPPF storage key was updated.
 * Debounced (1.500 ms) per key and strictly ignores writes triggered by remote snapshots.
 */
export function notifySkppfStorageChange(key: string): void {
  if (isApplyingRemoteSnapshot) return;
  if (activeCommitKeys.has(key)) return;
  if (!SYNCED_KEY_SET.has(key)) return;

  // Keep in-memory chunk cache immediately synchronized with localStorage so no incoming
  // snapshot can ever reassemble stale chunks over a recent local save/import.
  if (CHUNKED_SKPPF_KEYS.has(key)) {
    const { exists, parsed } = readLocalKeyValue(key);
    if (exists && Array.isArray(parsed)) {
      const orderMode = getOrderModeForKey(key);
      const packets = partitionArrayIntoChunks(parsed, orderMode);
      const map = new Map<number, unknown[]>();
      packets.forEach((p) => map.set(p.chunkIndex, p.items));
      memoryChunkMap.set(key, map);
      memoryChunkMeta.set(key, { totalChunks: packets.length, orderMode });
    }
  }

  if (!firestoreWriteAllowed) return;

  const existingTimer = debounceTimers.get(key);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
  }

  const timerId = window.setTimeout(() => {
    debounceTimers.delete(key);
    void writeKeyToFirestore(key);
  }, PUSH_DEBOUNCE_MS);

  debounceTimers.set(key, timerId);
}

/**
 * Notify multiple keys at once (e.g. after Restore Backup or Database Reset).
 */
export function notifyMultipleSkppfStorageChanges(keys: string[]): void {
  keys.forEach((k) => notifySkppfStorageChange(k));
}

/**
 * Immediately flush a pending debounced storage key write to Firestore
 * (used on explicit Save/Reset button clicks so reloading right after Save never loses the cloud write).
 * Holds `activeCommitKeys` while committing so no incoming onSnapshot can race/overwrite fresh local data.
 */
export async function flushSkppfStorageKey(
  key: string
): Promise<{ ok: boolean; writesPerformed: number; errorMessage?: string }> {
  if (isApplyingRemoteSnapshot) return { ok: true, writesPerformed: 0 };
  if (activeCommitKeys.has(key)) return { ok: true, writesPerformed: 0 };
  if (!SYNCED_KEY_SET.has(key)) {
    return { ok: false, writesPerformed: 0, errorMessage: `Kunci ${key} tidak valid.` };
  }
  if (!firestoreWriteAllowed) {
    return { ok: true, writesPerformed: 0 };
  }

  const existingTimer = debounceTimers.get(key);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
    debounceTimers.delete(key);
  }

  activeCommitKeys.add(key);
  try {
    return await writeKeyToFirestore(key);
  } finally {
    activeCommitKeys.delete(key);
  }
}

/**
 * Immediately flush multiple storage keys to Firestore in parallel.
 */
export async function flushMultipleSkppfStorageKeys(
  keys: string[]
): Promise<{ ok: boolean; writesPerformed: number; errorMessage?: string }> {
  const results = await Promise.all(keys.map((k) => flushSkppfStorageKey(k)));
  const writesPerformed = results.reduce((sum, r) => sum + r.writesPerformed, 0);
  const failed = results.find((r) => !r.ok);
  return {
    ok: !failed,
    writesPerformed,
    ...(failed?.errorMessage ? { errorMessage: failed.errorMessage } : {}),
  };
}

function extractUpdatedAtMs(data: Record<string, unknown>): number {
  const rawTs = data.updatedAt as { toMillis?: () => number } | undefined;
  if (rawTs && typeof rawTs.toMillis === 'function') {
    const ms = rawTs.toMillis();
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (typeof data.updatedAtIso === 'string') {
    const parsed = new Date(data.updatedAtIso).getTime();
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Apply incoming Firestore documents (both chunked packets and single-doc/legacy docs)
 * into the local chunk cache & localStorage, returning which SKPPF keys changed.
 */
function applyIncomingDocsToLocal(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  options?: { ignoreOwnSession?: boolean; isFullResetPull?: boolean }
): { changedKeys: string[]; maxServerMs: number } {
  const ignoreOwn = options?.ignoreOwnSession ?? true;
  const isFullResetPull = options?.isFullResetPull ?? false;

  let maxServerMs = 0;
  const registry = loadHashRegistry();

  if (isFullResetPull) {
    memoryChunkMap.clear();
    memoryChunkMeta.clear();
  }

  // Group incoming docs into chunked updates vs single-doc updates
  const touchedChunkedKeys = new Set<string>();
  const singleDocUpdates = new Map<string, unknown>();

  for (const entry of docs) {
    const data = entry.data;
    const docUpdatedMs = extractUpdatedAtMs(data);
    if (docUpdatedMs > maxServerMs) {
      maxServerMs = docUpdatedMs;
    }

    // Anti-Echo Loop: ignore events written by this exact browser session
    const writerSession = String(data.updatedBySession ?? data.updatedByClientId ?? '');
    if (ignoreOwn && writerSession && writerSession === SESSION_ID) {
      continue;
    }

    const parsedChunkId = parseChunkDocId(entry.id);
    if (data.isChunk === true || parsedChunkId) {
      const storageKey = String(data.storageKey ?? data.key ?? parsedChunkId?.storageKey ?? '');
      const chunkIndex =
        typeof data.chunkIndex === 'number'
          ? data.chunkIndex
          : (parsedChunkId?.chunkIndex ?? -1);
      if (!SYNCED_KEY_SET.has(storageKey) || chunkIndex < 0) continue;

      // Never let a delayed/older snapshot overwrite a key currently being imported or pending local write
      if (!isFullResetPull && (activeCommitKeys.has(storageKey) || debounceTimers.has(storageKey))) {
        continue;
      }

      const totalChunks = Math.max(1, Number(data.totalChunks) || 1);
      const orderMode: ChunkOrderMode =
        data.orderMode === 'tail-first' || data.orderMode === 'head-first'
          ? data.orderMode
          : getOrderModeForKey(storageKey);

      let keyMap = memoryChunkMap.get(storageKey);
      if (!keyMap) {
        keyMap = new Map<number, unknown[]>();
        memoryChunkMap.set(storageKey, keyMap);
      }

      if (data.deleted === true || chunkIndex >= totalChunks) {
        keyMap.delete(chunkIndex);
      } else if (Array.isArray(data.items)) {
        keyMap.set(chunkIndex, data.items);
      }

      // Trim any stale chunks beyond the latest totalChunks
      for (const existingIdx of Array.from(keyMap.keys())) {
        if (existingIdx >= totalChunks) {
          keyMap.delete(existingIdx);
        }
      }

      memoryChunkMeta.set(storageKey, { totalChunks, orderMode });
      touchedChunkedKeys.add(storageKey);

      // Keep persisted chunk hash registry aligned so we never rewrite untouched remote chunks
      const existingReg: PersistedKeySyncMeta = registry[storageKey] ?? {
        totalChunks,
        orderMode,
        chunkHashes: {},
      };
      existingReg.totalChunks = totalChunks;
      existingReg.orderMode = orderMode;
      if (data.deleted === true || chunkIndex >= totalChunks) {
        delete existingReg.chunkHashes[String(chunkIndex)];
      } else if (Array.isArray(data.items)) {
        existingReg.chunkHashes[String(chunkIndex)] =
          typeof data.chunkHash === 'string' && data.chunkHash
            ? data.chunkHash
            : fastHashString(JSON.stringify(data.items));
      }
      registry[storageKey] = existingReg;
      continue;
    }

    // Compact single-doc or legacy non-chunked document (`skppf_data/{storageKey}`)
    const storageKey = String(data.storageKey ?? data.key ?? entry.id);
    if (!SYNCED_KEY_SET.has(storageKey)) continue;
    if (!isFullResetPull && (activeCommitKeys.has(storageKey) || debounceTimers.has(storageKey))) {
      continue;
    }
    if (data.value !== undefined) {
      singleDocUpdates.set(storageKey, data.value);
    }
  }

  const changedKeys: string[] = [];

  isApplyingRemoteSnapshot = true;
  try {
    // 1. Reassemble & persist any chunked keys touched by incoming docs
    touchedChunkedKeys.forEach((storageKey) => {
      const keyMap = memoryChunkMap.get(storageKey);
      const meta = memoryChunkMeta.get(storageKey);
      if (!keyMap || !meta) return;

      const reassembled = reassembleChunks(keyMap, meta.totalChunks, meta.orderMode);
      const serialized = JSON.stringify(reassembled);
      const currentRaw = localStorage.getItem(storageKey);
      if (authoritativeLocalValues.has(storageKey) || IDB_MIRRORED_KEYS.includes(storageKey)) {
        authoritativeLocalValues.set(storageKey, reassembled);
      }
      if (IDB_MIRRORED_KEYS.includes(storageKey)) {
        void idbSetValue(storageKey, reassembled);
      }
      if (currentRaw !== serialized) {
        if (!safeSetLocalStorageWithQuotaRecovery(storageKey, serialized)) {
          reclaimLocalStorageQuota();
          try {
            localStorage.setItem(storageKey, serialized);
          } catch {
            // Authoritative memory + IDB mirror retains full remote state
          }
        }
        changedKeys.push(storageKey);
      }
    });

    // 2. Apply compact single-doc updates (skip if chunked version already took precedence)
    singleDocUpdates.forEach((value, storageKey) => {
      if (touchedChunkedKeys.has(storageKey)) return;

      const serialized = serializeForLocalStorage(storageKey, value);
      const currentRaw = localStorage.getItem(storageKey);
      if (authoritativeLocalValues.has(storageKey) || IDB_MIRRORED_KEYS.includes(storageKey)) {
        authoritativeLocalValues.set(storageKey, value);
      }
      if (IDB_MIRRORED_KEYS.includes(storageKey)) {
        void idbSetValue(storageKey, value);
      }

      if (serialized === null || (STRING_STORAGE_KEYS.has(storageKey) && serialized === '')) {
        if (currentRaw !== null && STRING_STORAGE_KEYS.has(storageKey)) {
          localStorage.removeItem(storageKey);
          changedKeys.push(storageKey);
        }
      } else if (currentRaw !== serialized) {
        if (!safeSetLocalStorageWithQuotaRecovery(storageKey, serialized)) {
          reclaimLocalStorageQuota();
          try {
            localStorage.setItem(storageKey, serialized);
          } catch {
            // Authoritative memory + IDB mirror retains full remote state
          }
        }
        changedKeys.push(storageKey);
      }

      // If a legacy array arrived for a chunked key, hydrate its chunk store immediately
      if (CHUNKED_SKPPF_KEYS.has(storageKey) && Array.isArray(value)) {
        const orderMode = getOrderModeForKey(storageKey);
        const packets = partitionArrayIntoChunks(value, orderMode);
        const map = new Map<number, unknown[]>();
        const hashes: Record<string, string> = {};
        packets.forEach((p) => {
          map.set(p.chunkIndex, p.items);
          hashes[String(p.chunkIndex)] = p.hash;
        });
        memoryChunkMap.set(storageKey, map);
        memoryChunkMeta.set(storageKey, { totalChunks: packets.length, orderMode });
        registry[storageKey] = {
          totalChunks: packets.length,
          orderMode,
          chunkHashes: hashes,
        };
      } else {
        registry[storageKey] = {
          totalChunks: 1,
          orderMode: 'head-first',
          chunkHashes: {},
          singleDocHash: fastHashString(JSON.stringify(value)),
        };
      }
    });
  } catch {
    // Ignore localStorage quota errors cleanly
  } finally {
    isApplyingRemoteSnapshot = false;
  }

  saveHashRegistry(registry);
  recomputeCachedChunkCount();

  if (maxServerMs > 0) {
    advanceLastSyncAt(maxServerMs);
  }

  if (changedKeys.length > 0) {
    window.dispatchEvent(
      new CustomEvent(CLOUD_SYNC_EVENT_NAME, {
        detail: { keys: changedKeys, fromCache: false },
      })
    );
  }

  return { changedKeys, maxServerMs };
}

/**
 * Subscribe to real-time Delta Sync updates from Firestore collection `skppf_data`:
 * 1. Hydrates instantly from local cache (0 server reads).
 * 2. If `skppf_last_sync_at` exists -> attaches ONLY `where("updatedAt", ">", lastSyncTimestamp)`
 *    with `includeMetadataChanges: false` so 0 unchanged historical documents are ever re-read.
 * 3. If `skppf_last_sync_at` is absent (first device boot or after explicit Reset Cache) ->
 *    runs a one-time bootstrap pull, records `skppf_last_sync_at`, then switches to Delta Sync.
 */
export function startFirestoreRealtimeSync(
  onStateChange: (state: CloudSyncState) => void
): Unsubscribe {
  stateListeners.add(onStateChange);
  hydrateLocalCacheAtStartup();

  let cancelled = false;
  let activeUnsub: Unsubscribe | null = null;

  // Recover any durable IndexedDB snapshot for Setoran Pengantaran / Rekap Map if localStorage lost it to quota
  void (async () => {
    const recoveredKeys: string[] = [];
    for (const key of IDB_MIRRORED_KEYS) {
      if (cancelled) return;
      try {
        const idbEntry = await idbGetEntry(key);
        if (!idbEntry || idbEntry.value === undefined || idbEntry.value === null) continue;
        if (authoritativeLocalValues.has(key)) continue;

        const local = readLocalKeyValue(key);
        const idbCount = Array.isArray(idbEntry.value)
          ? idbEntry.value.length
          : typeof idbEntry.value === 'object'
            ? Object.keys(idbEntry.value as Record<string, unknown>).length
            : 0;
        const localCount = Array.isArray(local.parsed)
          ? local.parsed.length
          : local.parsed && typeof local.parsed === 'object'
            ? Object.keys(local.parsed as Record<string, unknown>).length
            : 0;

        if (!local.exists || idbCount > localCount) {
          authoritativeLocalValues.set(key, idbEntry.value);
          const serialized = serializeForLocalStorage(key, idbEntry.value);
          if (serialized !== null) {
            safeSetLocalStorageWithQuotaRecovery(key, serialized);
          }
          if (CHUNKED_SKPPF_KEYS.has(key) && Array.isArray(idbEntry.value)) {
            const orderMode = getOrderModeForKey(key);
            const packets = partitionArrayIntoChunks(idbEntry.value, orderMode);
            const map = new Map<number, unknown[]>();
            packets.forEach((p) => map.set(p.chunkIndex, p.items));
            memoryChunkMap.set(key, map);
            memoryChunkMeta.set(key, { totalChunks: packets.length, orderMode });
          }
          recoveredKeys.push(key);
        }
      } catch {
        // Ignore IDB startup recovery errors cleanly
      }
    }
    if (!cancelled && recoveredKeys.length > 0) {
      window.dispatchEvent(
        new CustomEvent(CLOUD_SYNC_EVENT_NAME, {
          detail: { keys: recoveredKeys, fromCache: true },
        })
      );
    }
  })();

  emitStateUpdate({
    status: navigator.onLine ? 'connecting' : 'offline',
    fromCache: true,
    lastSyncedAt: loadLastSyncAt(),
    errorMessage: null,
  });

  const attachDeltaListener = (watermarkIso: string) => {
    if (cancelled) return;
    const watermarkDate = new Date(watermarkIso);
    const watermarkTs = Timestamp.fromDate(
      Number.isNaN(watermarkDate.getTime()) ? new Date() : watermarkDate
    );

    const deltaQuery = query(
      collection(db, SKPPF_FIRESTORE_COLLECTION),
      where('updatedAt', '>', watermarkTs),
      orderBy('updatedAt', 'asc'),
      limit(200)
    );

    activeUnsub = onSnapshot(
      deltaQuery,
      { includeMetadataChanges: false },
      (snapshot) => {
        if (cancelled) return;

        const changes = snapshot
          .docChanges()
          .filter((c) => c.type === 'added' || c.type === 'modified');

        if (!snapshot.metadata.fromCache && changes.length > 0) {
          sessionMetrics.serverReads += changes.length;
          trackFirestoreRead(changes.length);
        }

        if (changes.length > 0) {
          const incoming = changes.map((c) => ({
            id: c.doc.id,
            data: c.doc.data() as Record<string, unknown>,
          }));
          applyIncomingDocsToLocal(incoming, { ignoreOwnSession: true });
        }

        emitStateUpdate({
          status: !navigator.onLine ? 'offline' : 'connected',
          fromCache: snapshot.metadata.fromCache,
          lastSyncedAt: loadLastSyncAt() ?? new Date().toISOString(),
          syncedDocCount: snapshot.size,
          errorMessage: null,
        });
      },
      (error) => {
        if (cancelled) return;
        handleFirestoreError(error, OperationType.LIST, SKPPF_FIRESTORE_COLLECTION);
        if (isPermissionDeniedError(error)) {
          emitStateUpdate({
            status: 'permission-denied',
            fromCache: true,
            errorMessage:
              'Akses Firestore ditolak oleh Security Rules proyek skppf-18448. Pastikan aturan akses koleksi skppf_data pada database (default) di Firebase Console mengizinkan baca & tulis.',
          });
        } else if (isOfflineNetworkError(error)) {
          emitStateUpdate({
            status: 'offline',
            fromCache: true,
            errorMessage:
              'Mode offline aktif. Perubahan disimpan di cache lokal dan akan tersinkronisasi saat koneksi kembali.',
          });
        } else {
          emitStateUpdate({
            status: 'error',
            fromCache: true,
            errorMessage: error.message || 'Gagal menyambungkan sinkronisasi Delta Firestore.',
          });
        }
      }
    );
  };

  void (async () => {
    const existingWatermark = loadLastSyncAt();
    if (existingWatermark) {
      // Returning session: 0 historical docs read — go straight to Delta Sync!
      attachDeltaListener(existingWatermark);
      return;
    }

    // First-time device bootstrap: one-time bounded pull to establish watermark
    try {
      const snap = await getDocs(query(collection(db, SKPPF_FIRESTORE_COLLECTION), limit(500)));
      if (cancelled) return;

      if (!snap.metadata.fromCache) {
        sessionMetrics.serverReads += snap.size;
        trackFirestoreRead(Math.max(1, snap.size));
      }

      const incoming = snap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));

      const { maxServerMs } = applyIncomingDocsToLocal(incoming, {
        ignoreOwnSession: false,
      });

      const watermarkIso =
        maxServerMs > 0 ? new Date(maxServerMs).toISOString() : new Date().toISOString();
      saveLastSyncAt(watermarkIso);

      emitStateUpdate({
        status: !navigator.onLine ? 'offline' : 'connected',
        fromCache: snap.metadata.fromCache,
        lastSyncedAt: watermarkIso,
        syncedDocCount: snap.size,
        errorMessage: null,
      });

      attachDeltaListener(watermarkIso);
    } catch (error) {
      if (cancelled) return;
      if (isOfflineNetworkError(error)) {
        emitStateUpdate({
          status: 'offline',
          fromCache: true,
          errorMessage:
            'Mode offline aktif. Data tetap dimuat dari cache lokal dan akan tersinkronisasi otomatis saat koneksi kembali.',
        });
        return;
      }
      handleFirestoreError(error, OperationType.LIST, SKPPF_FIRESTORE_COLLECTION);
      if (isPermissionDeniedError(error)) {
        emitStateUpdate({
          status: 'permission-denied',
          fromCache: true,
          errorMessage:
            'Akses Firestore ditolak oleh Security Rules proyek skppf-18448. Pastikan aturan akses koleksi skppf_data pada database (default) di Firebase Console mengizinkan baca & tulis.',
        });
      } else {
        emitStateUpdate({
          status: 'error',
          fromCache: true,
          errorMessage:
            error instanceof Error
              ? error.message
              : 'Gagal memuat data awal dari Firestore.',
        });
      }
    }
  })();

  return () => {
    cancelled = true;
    stateListeners.delete(onStateChange);
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}

/**
 * Upload local SKPPF keys to Firestore using Smart Dirty-Chunk Writes.
 * Pass `forceAll: true` to push every local key/chunk regardless of prior hash cache.
 */
export async function pushAllLocalDataToCloud(options?: {
  forceAll?: boolean;
}): Promise<{
  uploadedCount: number;
  writesPerformed: number;
  failedKeys: string[];
}> {
  if (!firestoreWriteAllowed) {
    return { uploadedCount: 0, writesPerformed: 0, failedKeys: [] };
  }

  let uploadedCount = 0;
  let totalWrites = 0;
  const failedKeys: string[] = [];

  for (const key of SYNCED_SKPPF_KEYS) {
    const { exists } = readLocalKeyValue(key);
    if (!exists) continue;

    const res = await writeKeyToFirestore(key, {
      forceFullPush: Boolean(options?.forceAll),
    });
    if (res.ok) {
      uploadedCount += 1;
      totalWrites += res.writesPerformed;
    } else {
      failedKeys.push(key);
    }
  }

  return { uploadedCount, writesPerformed: totalWrites, failedKeys };
}

/**
 * Delta-pull only documents newer than `skppf_last_sync_at` (or full pull if never synced).
 */
export async function pullDeltaCloudDataToLocal(): Promise<{
  pulledDocs: number;
  updatedKeys: string[];
}> {
  const existingWatermark = loadLastSyncAt();
  try {
    const q = existingWatermark
      ? query(
          collection(db, SKPPF_FIRESTORE_COLLECTION),
          where('updatedAt', '>', Timestamp.fromDate(new Date(existingWatermark))),
          orderBy('updatedAt', 'asc'),
          limit(200)
        )
      : query(collection(db, SKPPF_FIRESTORE_COLLECTION), limit(500));

    const snap = await getDocs(q);
    if (!snap.metadata.fromCache) {
      sessionMetrics.serverReads += snap.size;
      trackFirestoreRead(Math.max(1, snap.size));
    }

    const incoming = snap.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));

    const { changedKeys, maxServerMs } = applyIncomingDocsToLocal(incoming, {
      ignoreOwnSession: false,
    });

    const nextWatermark =
      maxServerMs > 0
        ? new Date(maxServerMs).toISOString()
        : existingWatermark ?? new Date().toISOString();
    saveLastSyncAt(nextWatermark);

    emitStateUpdate({
      status: 'connected',
      fromCache: snap.metadata.fromCache,
      lastSyncedAt: nextWatermark,
      syncedDocCount: snap.size,
      errorMessage: null,
    });

    return { pulledDocs: snap.size, updatedKeys: changedKeys };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, SKPPF_FIRESTORE_COLLECTION, { rethrow: true });
    return { pulledDocs: 0, updatedKeys: [] };
  }
}

/**
 * Explicit "Reset Cache & Tarik Ulang Penuh":
 * Clears `skppf_last_sync_at` & local chunk hashes, downloads all active docs from `skppf_data`,
 * rebuilds localStorage completely, and resets the Delta Sync watermark.
 */
export async function resetCacheAndFullPull(): Promise<{
  pulledDocs: number;
  updatedKeys: string[];
}> {
  try {
    localStorage.removeItem(LAST_SYNC_AT_STORAGE_KEY);
    localStorage.removeItem(SYNC_CHUNK_HASHES_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
  memoryChunkMap.clear();
  memoryChunkMeta.clear();

  try {
    const snap = await getDocs(query(collection(db, SKPPF_FIRESTORE_COLLECTION), limit(500)));
    if (!snap.metadata.fromCache) {
      sessionMetrics.serverReads += snap.size;
      trackFirestoreRead(Math.max(1, snap.size));
    }

    const incoming = snap.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));

    const { changedKeys, maxServerMs } = applyIncomingDocsToLocal(incoming, {
      ignoreOwnSession: false,
      isFullResetPull: true,
    });

    const nextWatermark =
      maxServerMs > 0 ? new Date(maxServerMs).toISOString() : new Date().toISOString();
    saveLastSyncAt(nextWatermark);

    emitStateUpdate({
      status: 'connected',
      fromCache: snap.metadata.fromCache,
      lastSyncedAt: nextWatermark,
      syncedDocCount: snap.size,
      errorMessage: null,
    });

    return { pulledDocs: snap.size, updatedKeys: changedKeys };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, SKPPF_FIRESTORE_COLLECTION, { rethrow: true });
    return { pulledDocs: 0, updatedKeys: [] };
  }
}

export interface ChunkedBatchCommitOptions {
  maxOpsPerBatch?: number;
  delayMsBetweenBatches?: number;
  onBatchProgress?: (currentBatch: number, totalBatches: number, opsInBatch: number) => void;
}

export interface ChunkedBatchCommitResult {
  totalBatches: number;
  totalOps: number;
  updatedKeys: string[];
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Commits multiple SKPPF storage keys directly to Firestore using chunked `writeBatch`
 * (max 350 ops per batch, 500ms delay between batches, `{ merge: true }` writes) and
 * updates localStorage + chunk caches atomically after Firestore succeeds.
 * Designed for heavy maintenance operations such as Tutup Buku Periode Kontrol Faktur.
 */
export async function commitStorageKeysInChunkedBatches(
  updates: Record<string, unknown>,
  options?: ChunkedBatchCommitOptions
): Promise<ChunkedBatchCommitResult> {
  if (!firestoreWriteAllowed) {
    throw new Error('Akses tulis Firestore tidak diizinkan untuk peran pengguna saat ini.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Koneksi internet terputus. Tutup Buku wajib dijalankan dalam kondisi online.');
  }

  const maxOpsPerBatch = Math.min(350, Math.max(1, Math.round(options?.maxOpsPerBatch ?? 350)));
  const delayMs = Math.max(0, Math.round(options?.delayMsBetweenBatches ?? 500));

  const validEntries = Object.entries(updates).filter(([key]) => SYNCED_KEY_SET.has(key));
  if (validEntries.length === 0) {
    return { totalBatches: 0, totalOps: 0, updatedKeys: [] };
  }

  // Cancel any pending debounced writes on affected keys to prevent race conditions
  validEntries.forEach(([key]) => {
    const existingTimer = debounceTimers.get(key);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      debounceTimers.delete(key);
    }
  });

  const nowIso = new Date().toISOString();
  const registry = loadHashRegistry();

  interface PreparedWriteOp {
    docId: string;
    payload: Record<string, unknown>;
  }

  interface PreparedKeyLocalState {
    key: string;
    value: unknown;
    isChunked: boolean;
    orderMode: ChunkOrderMode;
    packets?: ChunkPacket[];
    singleDocHash?: string;
  }

  const allOps: PreparedWriteOp[] = [];
  const preparedLocalStates: PreparedKeyLocalState[] = [];

  for (const [key, rawValue] of validEntries) {
    const prevMeta = registry[key];

    if (CHUNKED_SKPPF_KEYS.has(key)) {
      const arr = Array.isArray(rawValue) ? rawValue : [];
      const orderMode = getOrderModeForKey(key);
      const packets = partitionArrayIntoChunks(arr, orderMode);
      const prevTotalChunks = Math.max(
        prevMeta?.totalChunks ?? 0,
        memoryChunkMeta.get(key)?.totalChunks ?? 0
      );

      packets.forEach((pkt) => {
        allOps.push({
          docId: makeChunkDocId(key, pkt.chunkIndex),
          payload: {
            storageKey: key,
            key,
            isChunk: true,
            chunkIndex: pkt.chunkIndex,
            totalChunks: packets.length,
            orderMode,
            items: pkt.items,
            chunkHash: pkt.hash,
            deleted: false,
            updatedAt: serverTimestamp(),
            updatedAtIso: nowIso,
            updatedBySession: SESSION_ID,
          },
        });
      });

      if (prevTotalChunks > packets.length) {
        for (let obsoleteIdx = packets.length; obsoleteIdx < prevTotalChunks; obsoleteIdx += 1) {
          allOps.push({
            docId: makeChunkDocId(key, obsoleteIdx),
            payload: {
              storageKey: key,
              key,
              isChunk: true,
              chunkIndex: obsoleteIdx,
              totalChunks: packets.length,
              orderMode,
              items: [],
              chunkHash: 'deleted',
              deleted: true,
              updatedAt: serverTimestamp(),
              updatedAtIso: nowIso,
              updatedBySession: SESSION_ID,
            },
          });
        }
      }

      preparedLocalStates.push({
        key,
        value: arr,
        isChunked: true,
        orderMode,
        packets,
      });
    } else {
      const sanitizedVal =
        rawValue === null || rawValue === undefined
          ? STRING_STORAGE_KEYS.has(key)
            ? ''
            : null
          : sanitizeForFirestore(rawValue);
      const singleDocHash = fastHashString(JSON.stringify(sanitizedVal));

      allOps.push({
        docId: key,
        payload: {
          storageKey: key,
          key,
          isChunk: false,
          value: sanitizedVal,
          chunkIndex: 0,
          totalChunks: 1,
          updatedAt: serverTimestamp(),
          updatedAtIso: nowIso,
          updatedBySession: SESSION_ID,
        },
      });

      preparedLocalStates.push({
        key,
        value: rawValue,
        isChunked: false,
        orderMode: 'head-first',
        singleDocHash,
      });
    }
  }

  const totalOps = allOps.length;
  const totalBatches = Math.max(1, Math.ceil(totalOps / maxOpsPerBatch));

  try {
    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx += 1) {
      const start = batchIdx * maxOpsPerBatch;
      const slice = allOps.slice(start, start + maxOpsPerBatch);

      options?.onBatchProgress?.(batchIdx + 1, totalBatches, slice.length);

      if (slice.length > 0) {
        const batch = writeBatch(db);
        slice.forEach((op) => {
          const ref = doc(db, SKPPF_FIRESTORE_COLLECTION, op.docId);
          batch.set(ref, op.payload, { merge: true });
        });
        await batch.commit();
        sessionMetrics.serverWrites += slice.length;
        trackFirestoreWrite(slice.length);
      }

      if (batchIdx < totalBatches - 1 && delayMs > 0) {
        await sleepMs(delayMs);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, SKPPF_FIRESTORE_COLLECTION);
    if (isPermissionDeniedError(error)) {
      throw new Error(
        `Akses tulis ke koleksi "${SKPPF_FIRESTORE_COLLECTION}" ditolak oleh Firestore Rules.`
      );
    }
    if (isOfflineNetworkError(error)) {
      throw new Error(
        'Koneksi ke server Firebase terputus saat memproses batch. Data lokal tidak diubah.'
      );
    }
    throw new Error(
      error instanceof Error ? error.message : 'Gagal menyimpan batch Tutup Buku ke Firestore.'
    );
  }

  // Firestore commits succeeded — now update localStorage, memory caches, and hash registry cleanly
  const updatedKeys: string[] = [];
  isApplyingRemoteSnapshot = true;
  try {
    for (const item of preparedLocalStates) {
      const serialized = serializeForLocalStorage(item.key, item.value);
      if (serialized === null) {
        localStorage.removeItem(item.key);
      } else {
        localStorage.setItem(item.key, serialized);
      }
      updatedKeys.push(item.key);

      if (item.isChunked && item.packets) {
        const nextMap = new Map<number, unknown[]>();
        const nextHashes: Record<string, string> = {};
        item.packets.forEach((pkt) => {
          nextMap.set(pkt.chunkIndex, pkt.items);
          nextHashes[String(pkt.chunkIndex)] = pkt.hash;
        });
        memoryChunkMap.set(item.key, nextMap);
        memoryChunkMeta.set(item.key, {
          totalChunks: item.packets.length,
          orderMode: item.orderMode,
        });
        registry[item.key] = {
          totalChunks: item.packets.length,
          orderMode: item.orderMode,
          chunkHashes: nextHashes,
        };
      } else {
        registry[item.key] = {
          totalChunks: 1,
          orderMode: 'head-first',
          chunkHashes: {},
          singleDocHash: item.singleDocHash,
        };
      }
    }
  } finally {
    isApplyingRemoteSnapshot = false;
  }

  saveHashRegistry(registry);
  recomputeCachedChunkCount();
  advanceLastSyncAt(Date.now());
  emitStateUpdate({
    status: 'connected',
    fromCache: false,
    lastSyncedAt: nowIso,
    errorMessage: null,
  });

  if (updatedKeys.length > 0) {
    window.dispatchEvent(
      new CustomEvent(CLOUD_SYNC_EVENT_NAME, {
        detail: { keys: updatedKeys, fromCache: false },
      })
    );
  }

  return {
    totalBatches,
    totalOps,
    updatedKeys,
  };
}

export interface CommitVerifiedImportParams {
  targetStorageKey: string;
  nextTargetItems: unknown[];
  expectedBatchId?: string;
  expectedImportedIds?: string[];
  expectedImportedCount: number;
  nextImportHistory?: unknown[];
  extraUpdates?: Record<string, unknown>;
  maxOpsPerBatch?: number;
  onProgress?: (message: string) => void;
}

export interface CommitVerifiedImportResult {
  ok: boolean;
  verifiedTotalRows: number;
  verifiedBatchRows: number;
  expectedBatchRows: number;
  totalBatches: number;
  totalOps: number;
  verifiedFromServer: boolean;
  errorMessage?: string;
}

function safeSetLocalStorageWithQuotaRecovery(key: string, serialized: string): boolean {
  try {
    localStorage.setItem(key, serialized);
    return true;
  } catch {
    // Attempt to reclaim space from rolled_back previousSnapshots in skppf_import_history
    try {
      const rawHistory = localStorage.getItem(IMPORT_HISTORY_STORAGE_KEY);
      if (rawHistory) {
        const parsed = JSON.parse(rawHistory);
        if (Array.isArray(parsed)) {
          const compacted = parsed.map((rec: Record<string, unknown>, idx: number) => {
            if (rec && rec.status === 'rolled_back') {
              return { ...rec, previousSnapshot: [], importedItems: [] };
            }
            if (idx >= 25 && rec && Array.isArray(rec.previousSnapshot)) {
              return { ...rec, previousSnapshot: [] };
            }
            return rec;
          });
          localStorage.setItem(IMPORT_HISTORY_STORAGE_KEY, JSON.stringify(compacted));
        }
      }
      localStorage.setItem(key, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Atomic, anti-loss Import commit pipeline for ALL modules:
 * 1. Locks target & history keys so incoming `onSnapshot` listeners CANNOT overwrite local state during import.
 * 2. Sequentially writes target data in `writeBatch` chunks (max 300 docs/batch) with `await batch.commit()`.
 * 3. Automatically verifies post-import persistence by reading back committed chunk docs from Firestore server
 *    and verifying the exact row count of the imported batch before marking the import as succeeded.
 * 4. ONLY AFTER target data is confirmed saved & verified, commits `skppf_import_history` and updates
 *    `localStorage`, `memoryChunkMap`, and hash registry atomically.
 */
export async function commitVerifiedImportToFirestore(
  params: CommitVerifiedImportParams
): Promise<CommitVerifiedImportResult> {
  const {
    targetStorageKey,
    nextTargetItems,
    expectedBatchId,
    expectedImportedIds = [],
    expectedImportedCount,
    nextImportHistory,
    extraUpdates,
    maxOpsPerBatch = 300,
    onProgress,
  } = params;

  if (!SYNCED_KEY_SET.has(targetStorageKey)) {
    return {
      ok: false,
      verifiedTotalRows: 0,
      verifiedBatchRows: 0,
      expectedBatchRows: expectedImportedCount,
      totalBatches: 0,
      totalOps: 0,
      verifiedFromServer: false,
      errorMessage: `Kunci penyimpanan "${targetStorageKey}" tidak terdaftar dalam sinkronisasi Firebase.`,
    };
  }

  const safeBatchSize = Math.min(350, Math.max(50, Math.round(maxOpsPerBatch)));
  const lockedKeys = new Set<string>([targetStorageKey]);
  if (nextImportHistory !== undefined) {
    lockedKeys.add(IMPORT_HISTORY_STORAGE_KEY);
  }
  if (extraUpdates) {
    Object.keys(extraUpdates).forEach((k) => {
      if (SYNCED_KEY_SET.has(k)) lockedKeys.add(k);
    });
  }

  // Acquire snapshot lock & cancel any pending debounced writes on locked keys
  lockedKeys.forEach((k) => {
    activeCommitKeys.add(k);
    const existingTimer = debounceTimers.get(k);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      debounceTimers.delete(k);
    }
  });

  const nowIso = new Date().toISOString();
  const registry = loadHashRegistry();

  interface PreparedOp {
    docId: string;
    payload: Record<string, unknown>;
  }

  interface PreparedState {
    key: string;
    value: unknown;
    isChunked: boolean;
    orderMode: ChunkOrderMode;
    packets?: ChunkPacket[];
    singleDocHash?: string;
  }

  const buildOpsForEntries = (
    entries: Array<[string, unknown]>
  ): { ops: PreparedOp[]; states: PreparedState[] } => {
    const ops: PreparedOp[] = [];
    const states: PreparedState[] = [];

    for (const [key, rawValue] of entries) {
      const prevMeta = registry[key];
      if (CHUNKED_SKPPF_KEYS.has(key)) {
        const arr = Array.isArray(rawValue) ? rawValue : [];
        const orderMode = getOrderModeForKey(key);
        const packets = partitionArrayIntoChunks(arr, orderMode);
        const prevTotalChunks = Math.max(
          prevMeta?.totalChunks ?? 0,
          memoryChunkMeta.get(key)?.totalChunks ?? 0
        );

        packets.forEach((pkt) => {
          ops.push({
            docId: makeChunkDocId(key, pkt.chunkIndex),
            payload: {
              storageKey: key,
              key,
              isChunk: true,
              chunkIndex: pkt.chunkIndex,
              totalChunks: packets.length,
              orderMode,
              items: pkt.items,
              chunkHash: pkt.hash,
              deleted: false,
              updatedAt: serverTimestamp(),
              updatedAtIso: nowIso,
              updatedBySession: SESSION_ID,
            },
          });
        });

        if (prevTotalChunks > packets.length) {
          for (let obsoleteIdx = packets.length; obsoleteIdx < prevTotalChunks; obsoleteIdx += 1) {
            ops.push({
              docId: makeChunkDocId(key, obsoleteIdx),
              payload: {
                storageKey: key,
                key,
                isChunk: true,
                chunkIndex: obsoleteIdx,
                totalChunks: packets.length,
                orderMode,
                items: [],
                chunkHash: 'deleted',
                deleted: true,
                updatedAt: serverTimestamp(),
                updatedAtIso: nowIso,
                updatedBySession: SESSION_ID,
              },
            });
          }
        }

        states.push({
          key,
          value: arr,
          isChunked: true,
          orderMode,
          packets,
        });
      } else {
        const sanitizedVal =
          rawValue === null || rawValue === undefined
            ? STRING_STORAGE_KEYS.has(key)
              ? ''
              : null
            : sanitizeForFirestore(rawValue);
        const singleDocHash = fastHashString(JSON.stringify(sanitizedVal));
        ops.push({
          docId: key,
          payload: {
            storageKey: key,
            key,
            isChunk: false,
            value: sanitizedVal,
            chunkIndex: 0,
            totalChunks: 1,
            updatedAt: serverTimestamp(),
            updatedAtIso: nowIso,
            updatedBySession: SESSION_ID,
          },
        });
        states.push({
          key,
          value: rawValue,
          isChunked: false,
          orderMode: 'head-first',
          singleDocHash,
        });
      }
    }

    return { ops, states };
  };

  let totalBatches = 0;
  let totalOps = 0;
  let verifiedTotalRows = nextTargetItems.length;
  let verifiedBatchRows = expectedImportedCount;
  let verifiedFromServer = false;

  try {
    // 1. Prepare Stage 1 entries: target collection + any side-effect collections (NOT import history yet)
    const stage1Entries: Array<[string, unknown]> = [[targetStorageKey, nextTargetItems]];
    if (extraUpdates) {
      Object.entries(extraUpdates).forEach(([k, v]) => {
        if (SYNCED_KEY_SET.has(k) && k !== targetStorageKey && k !== IMPORT_HISTORY_STORAGE_KEY) {
          stage1Entries.push([k, v]);
        }
      });
    }

    const stage1 = buildOpsForEntries(stage1Entries);
    const targetPrepared = stage1.states.find((s) => s.key === targetStorageKey);
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

    if (firestoreWriteAllowed && isOnline) {
      // 2. Commit Stage 1 sequentially in writeBatch chunks
      const stage1Batches = Math.max(1, Math.ceil(stage1.ops.length / safeBatchSize));
      for (let b = 0; b < stage1Batches; b += 1) {
        const slice = stage1.ops.slice(b * safeBatchSize, (b + 1) * safeBatchSize);
        if (slice.length === 0) continue;
        onProgress?.(`Menyimpan data ke Firebase (batch ${b + 1}/${stage1Batches})...`);
        const batch = writeBatch(db);
        slice.forEach((op) => {
          batch.set(doc(db, SKPPF_FIRESTORE_COLLECTION, op.docId), op.payload, { merge: true });
        });
        await batch.commit();
        sessionMetrics.serverWrites += slice.length;
        trackFirestoreWrite(slice.length);
        totalBatches += 1;
        totalOps += slice.length;
      }

      // 3. Automatic Post-Import Verification against Firestore server
      if (targetPrepared?.isChunked && targetPrepared.packets) {
        onProgress?.('Memverifikasi kelengkapan data di server Firebase...');
        const verifiedChunkMap = new Map<number, unknown[]>();
        const expectedChunks = targetPrepared.packets.length;

        for (let idx = 0; idx < expectedChunks; idx += 1) {
          const docRef = doc(db, SKPPF_FIRESTORE_COLLECTION, makeChunkDocId(targetStorageKey, idx));
          let snap;
          try {
            snap = await getDocFromServer(docRef);
          } catch {
            snap = await getDoc(docRef);
          }
          if (!snap.metadata.fromCache) {
            sessionMetrics.serverReads += 1;
            trackFirestoreRead(1);
            verifiedFromServer = true;
          }
          if (snap.exists()) {
            const d = snap.data() as Record<string, unknown>;
            if (Array.isArray(d.items)) {
              verifiedChunkMap.set(idx, d.items);
            }
          }
        }

        const verifiedItems = reassembleChunks(
          verifiedChunkMap,
          expectedChunks,
          targetPrepared.orderMode
        );
        verifiedTotalRows = verifiedItems.length;

        if (expectedImportedCount > 0) {
          const expectedIdSet = new Set(expectedImportedIds.filter(Boolean));
          verifiedBatchRows = verifiedItems.filter((rawRow) => {
            if (!rawRow || typeof rawRow !== 'object') return false;
            const r = rawRow as Record<string, unknown>;
            if (expectedBatchId && String(r.import_batch_id ?? '').trim() === expectedBatchId) {
              return true;
            }
            const rid = String(r.id ?? '').trim();
            return Boolean(rid && expectedIdSet.has(rid));
          }).length;

          if (verifiedBatchRows < expectedImportedCount) {
            return {
              ok: false,
              verifiedTotalRows,
              verifiedBatchRows,
              expectedBatchRows: expectedImportedCount,
              totalBatches,
              totalOps,
              verifiedFromServer,
              errorMessage: `Verifikasi pasca-import gagal: hanya ${verifiedBatchRows} dari ${expectedImportedCount} baris yang terkonfirmasi tersimpan di Firebase. Riwayat import tidak dicatat sebagai sukses — silakan ulangi import.`,
            };
          }
        }
      }
    }

    // 4. Target data verified! Now prepare & commit Stage 2 (`skppf_import_history`) if provided
    const stage2 =
      nextImportHistory !== undefined
        ? buildOpsForEntries([[IMPORT_HISTORY_STORAGE_KEY, nextImportHistory]])
        : { ops: [], states: [] };

    if (firestoreWriteAllowed && isOnline && stage2.ops.length > 0) {
      onProgress?.('Mencatat riwayat batch import ke Firebase...');
      const stage2Batches = Math.max(1, Math.ceil(stage2.ops.length / safeBatchSize));
      for (let b = 0; b < stage2Batches; b += 1) {
        const slice = stage2.ops.slice(b * safeBatchSize, (b + 1) * safeBatchSize);
        if (slice.length === 0) continue;
        const batch = writeBatch(db);
        slice.forEach((op) => {
          batch.set(doc(db, SKPPF_FIRESTORE_COLLECTION, op.docId), op.payload, { merge: true });
        });
        await batch.commit();
        sessionMetrics.serverWrites += slice.length;
        trackFirestoreWrite(slice.length);
        totalBatches += 1;
        totalOps += slice.length;
      }
    }

    // 5. Atomically persist target data + history to localStorage, memoryChunkMap, and hashRegistry
    const allStates = [...stage1.states, ...stage2.states];
    let localPersistOk = true;

    isApplyingRemoteSnapshot = true;
    try {
      for (const item of allStates) {
        const serialized = serializeForLocalStorage(item.key, item.value);
        if (serialized === null) {
          localStorage.removeItem(item.key);
        } else {
          const ok = safeSetLocalStorageWithQuotaRecovery(item.key, serialized);
          if (!ok && item.key === targetStorageKey) {
            localPersistOk = false;
          }
        }

        if (item.isChunked && item.packets) {
          const nextMap = new Map<number, unknown[]>();
          const nextHashes: Record<string, string> = {};
          item.packets.forEach((pkt) => {
            nextMap.set(pkt.chunkIndex, pkt.items);
            nextHashes[String(pkt.chunkIndex)] = pkt.hash;
          });
          memoryChunkMap.set(item.key, nextMap);
          memoryChunkMeta.set(item.key, {
            totalChunks: item.packets.length,
            orderMode: item.orderMode,
          });
          registry[item.key] = {
            totalChunks: item.packets.length,
            orderMode: item.orderMode,
            chunkHashes: nextHashes,
          };
        } else {
          registry[item.key] = {
            totalChunks: 1,
            orderMode: 'head-first',
            chunkHashes: {},
            singleDocHash: item.singleDocHash,
          };
        }
      }
    } finally {
      isApplyingRemoteSnapshot = false;
    }

    if (!localPersistOk) {
      return {
        ok: false,
        verifiedTotalRows,
        verifiedBatchRows,
        expectedBatchRows: expectedImportedCount,
        totalBatches,
        totalOps,
        verifiedFromServer,
        errorMessage:
          'Penyimpanan cache lokal browser penuh (QuotaExceeded). Hapus riwayat import lama atau jalankan Tutup Buku terlebih dahulu.',
      };
    }

    saveHashRegistry(registry);
    recomputeCachedChunkCount();
    if (firestoreWriteAllowed && isOnline) {
      advanceLastSyncAt(Date.now());
      emitStateUpdate({
        status: 'connected',
        fromCache: false,
        lastSyncedAt: nowIso,
        errorMessage: null,
      });
    }

    return {
      ok: true,
      verifiedTotalRows,
      verifiedBatchRows,
      expectedBatchRows: expectedImportedCount,
      totalBatches,
      totalOps,
      verifiedFromServer,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${SKPPF_FIRESTORE_COLLECTION}/${targetStorageKey}`);
    let msg = 'Gagal menyimpan batch import ke Firebase Firestore.';
    if (isPermissionDeniedError(error)) {
      msg = `Akses tulis ke koleksi "${SKPPF_FIRESTORE_COLLECTION}" ditolak oleh Firestore Rules. Riwayat import tidak dicatat.`;
    } else if (isOfflineNetworkError(error)) {
      msg =
        'Koneksi ke server Firebase terputus saat menyimpan batch import. Pastikan internet stabil lalu coba lagi.';
    } else if (error instanceof Error && error.message) {
      msg = `Gagal menyimpan import ke Firebase: ${error.message}`;
    }
    return {
      ok: false,
      verifiedTotalRows: 0,
      verifiedBatchRows: 0,
      expectedBatchRows: expectedImportedCount,
      totalBatches,
      totalOps,
      verifiedFromServer,
      errorMessage: msg,
    };
  } finally {
    lockedKeys.forEach((k) => {
      activeCommitKeys.delete(k);
    });
  }
}


