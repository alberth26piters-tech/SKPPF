import { loadDeliveryFromStorage } from '../data/deliveryStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import {
  loadOpeningKreditItems,
  loadOpeningPendingItems,
  OpeningKreditItem,
  OpeningPendingItem,
} from '../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { loadSetoranPenagihanFromStorage } from '../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../data/tandaTerimaStorage';
import { testFirestoreConnection } from '../firebase';
import { AuthSession, canRoleManageUsers } from '../types/auth';
import {
  DELIVERY_STORAGE_KEY,
  DeliveryItem,
  isDeliveryConfirmedSelesai,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isLinkedFromFakturMenyusul,
  isMergedDelivery,
} from '../types/delivery';
import {
  FAKTUR_PENDING_STATUS_STORAGE_KEY,
  FakturPendingStatusRecord,
} from '../types/fakturPending';
import {
  COMPANY_NAME_STORAGE_KEY,
  DEFAULT_COMPANY_NAME,
  isPenjualanConfirmedSelesai,
  PENJUALAN_STORAGE_KEY,
  PenjualanItem,
} from '../types/penjualan';
import {
  computePelunasanTotal,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import {
  computeSetoranSaldo,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SetoranPengantaranItem,
} from '../types/setoranPengantaran';
import {
  isTandaTerimaConfirmedSelesai,
  TANDA_TERIMA_STORAGE_KEY,
  TandaTerimaItem,
} from '../types/tandaTerima';
import {
  ActiveInvoiceSummaryItem,
  FilteredDeliveryManifestSummary,
  TUTUP_BUKU_META_STORAGE_KEY,
  TutupBukuExecutionResult,
  TutupBukuMetadata,
  TutupBukuModuleCountBreakdown,
  TutupBukuPreviewResult,
  TutupBukuProgressState,
} from '../types/tutupBuku';
import {
  BackupPayload,
  collectLiveSkppfData,
  computeModuleStats,
  saveLastBackupTimestamp,
} from '../utils/backupRestore';
import { buildResolvedFakturPendingRows } from '../utils/deliveryPendingSync';
import { formatDateDDMMYYYY, formatNominal } from '../utils/format';
import { getLinkedPenjualanForKanvas } from '../utils/kanvasSync';
import {
  buildLaporanLKRows,
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LaporanLKRow,
  LaporanLKStatus,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
} from '../utils/laporanLK';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../utils/partialInvoice';
import { recordAuditLog } from './auditLogService';
import { commitStorageKeysInChunkedBatches } from './firestoreSync';
import {
  isNormalSingleTTAutoSelesai,
  requiresManualKonfirmasiSelesai,
} from './konfirmasiSelesaiService';

const INDONESIAN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agt',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const SETTLED_LK_STATUSES = new Set<LaporanLKStatus>([
  'Lunas By Setoran Pengantaran',
  'Lunas By Setoran Penagihan',
  'Retur Full',
]);

interface ReturFullRecord {
  id?: string;
  penjualanId?: string;
  noFaktur?: string;
  tglRetur?: string;
  tglFaktur?: string;
  [key: string]: unknown;
}

interface TutupBukuNextState {
  penjualan: PenjualanItem[];
  tandaTerima: TandaTerimaItem[];
  delivery: DeliveryItem[];
  setoranPengantaran: SetoranPengantaranItem[];
  setoranPenagihan: SetoranPenagihanItem[];
  returFull: unknown[];
  pendingAwal: OpeningPendingItem[];
  kreditAwal: OpeningKreditItem[];
  pendingStatusMap: Record<string, FakturPendingStatusRecord>;
}

interface TutupBukuPlan {
  preview: TutupBukuPreviewResult;
  nextState: TutupBukuNextState;
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function toIsoDateLocal(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Default dates for Tutup Buku:
 * - closingDate: last day of previous month
 * - newPeriodStartDate: 1st day of current month
 */
export function getDefaultTutupBukuDates(): {
  closingDate: string;
  newPeriodStartDate: string;
} {
  const now = new Date();
  const firstOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastOfPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0);
  return {
    closingDate: toIsoDateLocal(lastOfPrevMonth),
    newPeriodStartDate: toIsoDateLocal(firstOfCurrentMonth),
  };
}

/**
 * Build human-readable Saldo Awal tag for the new period, e.g. "Saldo Awal Faktur Des 2026".
 */
export function formatSaldoAwalPeriodLabel(newPeriodStartDate: string): string {
  if (!isValidIsoDate(newPeriodStartDate)) {
    return 'Saldo Awal Faktur Periode Baru';
  }
  const [y, m] = newPeriodStartDate.split('-').map(Number);
  const monthName = INDONESIAN_MONTHS_SHORT[m - 1] ?? String(m);
  return `Saldo Awal Faktur ${monthName} ${y}`;
}

/**
 * Append or replace the `[Saldo Awal Faktur ...]` tag cleanly in a keterangan string
 * without overwriting user operational notes.
 */
function appendSaldoAwalTag(existing: string | undefined, tagLabel: string): string {
  const base = (existing ?? '').trim();
  const bracketedTag = `[${tagLabel}]`;
  const cleaned = base.replace(/\s*\[Saldo Awal Faktur[^\]]*\]/gi, '').trim();
  if (!cleaned || cleaned === '-') return bracketedTag;
  return `${cleaned} ${bracketedTag}`;
}

function isDateStrictlyAfter(dateStr: string | undefined, closingDate: string): boolean {
  const clean = (dateStr ?? '').trim().slice(0, 10);
  if (!ISO_DATE_PATTERN.test(clean) || !ISO_DATE_PATTERN.test(closingDate)) return false;
  return clean > closingDate;
}

function loadRawReturFullList(): unknown[] {
  try {
    const raw = localStorage.getItem(RETUR_FULL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function extractReturFakturKey(entry: unknown): string {
  if (typeof entry === 'string') return normInvoiceKey(entry);
  if (entry && typeof entry === 'object') {
    const rec = entry as ReturFullRecord;
    return normInvoiceKey(typeof rec.noFaktur === 'string' ? rec.noFaktur : '');
  }
  return '';
}

function extractReturPenjualanId(entry: unknown): string {
  if (entry && typeof entry === 'object') {
    const rec = entry as ReturFullRecord;
    return typeof rec.penjualanId === 'string' ? rec.penjualanId.trim() : '';
  }
  return '';
}

function isReturRecordAfterClosing(entry: unknown, closingDate: string): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const rec = entry as ReturFullRecord;
  return (
    isDateStrictlyAfter(typeof rec.tglRetur === 'string' ? rec.tglRetur : '', closingDate) ||
    isDateStrictlyAfter(typeof rec.tglFaktur === 'string' ? rec.tglFaktur : '', closingDate)
  );
}

function makeDeliveryManifestKey(dlv: DeliveryItem): string {
  const norm = (v?: string) => (v ?? '').trim().toLowerCase();
  return `${norm(dlv.tglMuat)}||${norm(dlv.pic)}||${norm(dlv.dTeam)}||${norm(dlv.rit)}||${norm(dlv.divisi)}`;
}

function makeTandaTerimaPackageKey(tt: Pick<TandaTerimaItem, 'noRekap' | 'noTandaTerima'>): string {
  const noTT = normInvoiceKey(tt.noTandaTerima);
  if (!noTT || noTT === '-') return '';
  const noRekap = normInvoiceKey(tt.noRekap) || '-';
  return `${noRekap}::${noTT}`;
}

/**
 * Defensively filter any embedded invoice array (`items`, `daftarFaktur`, `fakturList`)
 * if a Delivery document carries nested invoice sub-items.
 */
function filterEmbeddedDeliveryArrays(
  dlv: DeliveryItem,
  protectedFakturs: Set<string>
): DeliveryItem {
  const candidateFields = ['items', 'daftarFaktur', 'fakturList'] as const;
  const rawObj = dlv as unknown as Record<string, unknown>;
  let patched: Record<string, unknown> | null = null;

  for (const field of candidateFields) {
    const val = rawObj[field];
    if (!Array.isArray(val)) continue;
    const filtered = val.filter((entry) => {
      if (typeof entry === 'string') {
        const fk = normInvoiceKey(entry);
        return !fk || protectedFakturs.has(fk);
      }
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const fk = normInvoiceKey(typeof obj.noFaktur === 'string' ? obj.noFaktur : '');
        return !fk || protectedFakturs.has(fk);
      }
      return true;
    });
    if (filtered.length !== val.length) {
      if (!patched) patched = { ...rawObj };
      patched[field] = filtered;
    }
  }

  return patched ? (patched as unknown as DeliveryItem) : dlv;
}

export function loadTutupBukuMetadata(): TutupBukuMetadata | null {
  try {
    const raw = localStorage.getItem(TUTUP_BUKU_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const m = parsed as Record<string, unknown>;
    if (typeof m.lastClosingDate !== 'string' || !m.lastClosingDate.trim()) return null;
    return {
      lastClosingDate: m.lastClosingDate.trim(),
      lastNewPeriodStartDate: String(m.lastNewPeriodStartDate ?? '').trim(),
      lastPeriodTagLabel: String(m.lastPeriodTagLabel ?? '').trim(),
      lastExecutedAt: String(m.lastExecutedAt ?? '').trim(),
      lastExecutedBy: String(m.lastExecutedBy ?? '').trim() || 'Administrator',
      lastBackupFileName: String(m.lastBackupFileName ?? '').trim(),
      lastSettledFakturDeleted: Math.max(0, Number(m.lastSettledFakturDeleted) || 0),
      lastDeliveryManifestsFiltered: Math.max(0, Number(m.lastDeliveryManifestsFiltered) || 0),
      lastSaldoAwalFakturCount: Math.max(0, Number(m.lastSaldoAwalFakturCount) || 0),
      lastSaldoAwalNominal: Math.max(0, Number(m.lastSaldoAwalNominal) || 0),
    };
  } catch {
    return null;
  }
}

function emptyBreakdown(): TutupBukuModuleCountBreakdown {
  return {
    penjualan: 0,
    delivery: 0,
    tandaTerima: 0,
    setoranPengantaran: 0,
    setoranPenagihan: 0,
    retur: 0,
    pendingAwal: 0,
    kreditAwal: 0,
  };
}

/**
 * Core analyzer + planner for Tutup Buku Periode Kontrol Faktur.
 * Builds the exact protected whitelist, computes non-double-counted Saldo Awal nominal,
 * filters combined Delivery manifests safely, and produces the exact next state for all
 * 9 invoice-scoped storage keys (never touching cash, master data, users, or audit logs).
 */
function buildTutupBukuPlan(
  closingDate: string,
  newPeriodStartDate: string,
  executedAtIso?: string
): TutupBukuPlan {
  const periodTagLabel = formatSaldoAwalPeriodLabel(newPeriodStartDate);
  const tagTimestamp = executedAtIso ?? new Date().toISOString();

  const penjualanList = loadPenjualanFromStorage();
  const tandaTerimaList = loadTandaTerimaFromStorage();
  const deliveryList = loadDeliveryFromStorage();
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = loadSetoranPenagihanFromStorage();
  const returFullList = loadRawReturFullList();
  const pendingAwalList = loadOpeningPendingItems();
  const kreditAwalList = loadOpeningKreditItems();
  const pendingStatusMap = loadFakturPendingStatusMap();

  const lkRows = buildLaporanLKRows();
  const resolvedPendingRows = buildResolvedFakturPendingRows({
    deliveries: deliveryList,
    setoranList: setoranPengantaranList,
    penjualanList,
    openingPendingList: pendingAwalList,
    pendingStatusMap,
  });

  // Lookup helpers
  const returFullFakturs = new Set<string>();
  returFullList.forEach((entry) => {
    const fk = extractReturFakturKey(entry);
    if (fk) returFullFakturs.add(fk);
  });

  const spByDeliveryId = new Map<string, SetoranPengantaranItem>();
  const spByFaktur = new Map<string, SetoranPengantaranItem[]>();
  setoranPengantaranList.forEach((sp) => {
    if (sp.deliveryId) spByDeliveryId.set(sp.deliveryId, sp);
    const fk = normInvoiceKey(sp.noFaktur);
    if (fk && fk !== '-') {
      const arr = spByFaktur.get(fk) ?? [];
      arr.push(sp);
      spByFaktur.set(fk, arr);
    }
  });

  const penagihanByDeliveryId = new Map<string, SetoranPenagihanItem[]>();
  const penagihanByFaktur = new Map<string, SetoranPenagihanItem[]>();
  setoranPenagihanList.forEach((pg) => {
    if (pg.deliveryId) {
      const arr = penagihanByDeliveryId.get(pg.deliveryId) ?? [];
      arr.push(pg);
      penagihanByDeliveryId.set(pg.deliveryId, arr);
    }
    const fk = normInvoiceKey(pg.noFaktur);
    if (fk && fk !== '-') {
      const arr = penagihanByFaktur.get(fk) ?? [];
      arr.push(pg);
      penagihanByFaktur.set(fk, arr);
    }
  });

  // Track split Tanda Terima count per faktur
  const ttCountByFaktur = new Map<string, number>();
  const ttByFaktur = new Map<string, TandaTerimaItem[]>();
  tandaTerimaList.forEach((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    if (!fk || fk === '-') return;
    ttCountByFaktur.set(fk, (ttCountByFaktur.get(fk) ?? 0) + 1);
    const arr = ttByFaktur.get(fk) ?? [];
    arr.push(tt);
    ttByFaktur.set(fk, arr);
  });

  const penjualanByFaktur = new Map<string, PenjualanItem>();
  const penjualanById = new Map<string, PenjualanItem>();
  penjualanList.forEach((inv) => {
    penjualanById.set(inv.id, inv);
    const fk = normInvoiceKey(inv.noFaktur);
    if (fk && fk !== '-' && !penjualanByFaktur.has(fk)) {
      penjualanByFaktur.set(fk, inv);
    }
  });

  // Track all seen invoice numbers + earliest & latest known dates per invoice
  const allSeenFakturs = new Set<string>();
  const earliestDateByFaktur = new Map<string, string>();
  const futurePeriodFakturs = new Set<string>();
  const displayFakturByKey = new Map<string, string>();

  const registerFakturDate = (rawFaktur: string | undefined, ...dates: (string | undefined)[]) => {
    const fk = normInvoiceKey(rawFaktur);
    if (!fk || fk === '-') return;
    allSeenFakturs.add(fk);
    if (rawFaktur && rawFaktur.trim() && !displayFakturByKey.has(fk)) {
      displayFakturByKey.set(fk, rawFaktur.trim());
    }
    dates.forEach((d) => {
      const clean = (d ?? '').trim().slice(0, 10);
      if (!ISO_DATE_PATTERN.test(clean)) return;
      const prev = earliestDateByFaktur.get(fk);
      if (!prev || clean < prev) {
        earliestDateByFaktur.set(fk, clean);
      }
      if (isDateStrictlyAfter(clean, closingDate)) {
        futurePeriodFakturs.add(fk);
      }
    });
  };

  penjualanList.forEach((inv) => registerFakturDate(inv.noFaktur, inv.tglFaktur));
  tandaTerimaList.forEach((tt) => registerFakturDate(tt.noFaktur, tt.tglTandaTerima, tt.tglFaktur));
  deliveryList.forEach((dlv) => {
    if (!isKanvasParentDelivery(dlv) && !isFakturMenyusulDelivery(dlv)) {
      registerFakturDate(dlv.noFaktur, dlv.tglMuat, dlv.tglFaktur);
    }
    if (isMergedDelivery(dlv) && dlv.merged_into_faktur) {
      registerFakturDate(dlv.merged_into_faktur, dlv.tglMuat);
    }
  });
  setoranPengantaranList.forEach((sp) => registerFakturDate(sp.noFaktur, sp.tglSetor, sp.tglMuat));
  setoranPenagihanList.forEach((pg) => registerFakturDate(pg.noFaktur, pg.tglSetor, pg.tglFaktur));
  returFullList.forEach((entry) => {
    const fk = extractReturFakturKey(entry);
    if (fk) {
      allSeenFakturs.add(fk);
      if (isReturRecordAfterClosing(entry, closingDate)) {
        futurePeriodFakturs.add(fk);
      }
    }
  });
  pendingAwalList.forEach((p) => registerFakturDate(p.noFaktur, p.tglFaktur, p.tglSetor));
  kreditAwalList.forEach((k) => registerFakturDate(k.noFaktur, k.tglKredit, k.tglSetor));
  Object.values(pendingStatusMap).forEach((rec) => {
    if (rec && rec.noFaktur) {
      registerFakturDate(rec.noFaktur, rec.tglSetor);
    }
  });

  // =========================================================================
  // STEP A: Collect ALL Active / Unpaid Invoices (Full History-Chain Whitelist)
  // =========================================================================
  const activeUnpaidFakturs = new Set<string>();
  const activeStatusesByFaktur = new Map<string, Set<string>>();

  const markActiveFaktur = (rawFaktur: string | undefined, statusLabel: string) => {
    const fk = normInvoiceKey(rawFaktur);
    if (!fk || fk === '-') return;
    activeUnpaidFakturs.add(fk);
    allSeenFakturs.add(fk);
    if (rawFaktur && rawFaktur.trim() && !displayFakturByKey.has(fk)) {
      displayFakturByKey.set(fk, rawFaktur.trim());
    }
    const set = activeStatusesByFaktur.get(fk) ?? new Set<string>();
    set.add(statusLabel);
    activeStatusesByFaktur.set(fk, set);
  };

  // A1. From Laporan LK (covers Penjualan, Tanda Terima including split TT, Delivery, Pending, Kredit, Opening balances)
  const activeLkRowsByFaktur = new Map<string, LaporanLKRow[]>();
  lkRows.forEach((row) => {
    if (SETTLED_LK_STATUSES.has(row.status)) return;
    row.memberFakturs.forEach((f) => {
      const fk = normInvoiceKey(f);
      if (!fk || fk === '-') return;
      markActiveFaktur(f, row.status);
      const arr = activeLkRowsByFaktur.get(fk) ?? [];
      arr.push(row);
      activeLkRowsByFaktur.set(fk, arr);
    });
  });

  // A2. From Resolved Faktur Pending (Masih Pending or Dalam Pengantaran)
  const activePendingNominalByFaktur = new Map<string, number>();
  resolvedPendingRows.forEach((row) => {
    if (row.status === 'Selesai') return;
    const fk = normInvoiceKey(row.noFaktur);
    if (!fk || fk === '-') return;
    const label =
      row.status === 'Dalam Pengantaran' ? 'Dalam Pengantaran (Muat Ulang)' : 'Pending';
    markActiveFaktur(row.noFaktur, label);
    activePendingNominalByFaktur.set(
      fk,
      (activePendingNominalByFaktur.get(fk) ?? 0) + Math.max(0, Number(row.jumlahPending) || 0)
    );
  });

  // A3. From Kredit (Setoran Pengantaran kredit > 0 & Opening Kredit) minus Setoran Penagihan payments
  const remainingKreditByFaktur = new Map<string, number>();
  const creditDeliveryIdsSeen = new Set<string>();

  setoranPengantaranList.forEach((sp) => {
    const kreditVal = Math.max(0, Number(sp.kredit) || 0);
    if (kreditVal <= 0) return;
    const fk = normInvoiceKey(sp.noFaktur);
    if (!fk || fk === '-' || returFullFakturs.has(fk)) return;

    if (sp.deliveryId) creditDeliveryIdsSeen.add(sp.deliveryId);

    const matchedPg = sp.deliveryId ? (penagihanByDeliveryId.get(sp.deliveryId) ?? []) : [];
    const paid = matchedPg.reduce((sum, pg) => sum + computePelunasanTotal(pg), 0);
    const sisa = Math.max(0, kreditVal - paid);

    if (sisa > 0) {
      markActiveFaktur(sp.noFaktur, 'Kredit');
      remainingKreditByFaktur.set(fk, (remainingKreditByFaktur.get(fk) ?? 0) + sisa);
    }
  });

  kreditAwalList.forEach((ka) => {
    const fk = normInvoiceKey(ka.noFaktur);
    if (!fk || fk === '-' || returFullFakturs.has(fk)) return;
    const kaNominal = Math.max(0, Number(ka.jumlah) || 0);
    if (kaNominal <= 0) return;

    // Subtract penagihan payments not already consumed by a Setoran Pengantaran deliveryId
    const unmatchedPg = (penagihanByFaktur.get(fk) ?? []).filter(
      (pg) => !pg.deliveryId || !creditDeliveryIdsSeen.has(pg.deliveryId)
    );
    const paid = unmatchedPg.reduce((sum, pg) => sum + computePelunasanTotal(pg), 0);
    const sisa = Math.max(0, kaNominal - paid);
    if (sisa > 0) {
      markActiveFaktur(ka.noFaktur, 'Kredit');
      remainingKreditByFaktur.set(fk, (remainingKreditByFaktur.get(fk) ?? 0) + sisa);
    }
  });

  // A4. From Setoran Pengantaran with unbalanced positive remaining saldo
  setoranPengantaranList.forEach((sp) => {
    const fk = normInvoiceKey(sp.noFaktur);
    if (!fk || fk === '-' || returFullFakturs.has(fk)) return;
    const saldo = computeSetoranSaldo(sp);
    if (saldo > 0) {
      markActiveFaktur(sp.noFaktur, 'Dalam Pengantaran (Delivery)');
    }
  });

  // A5. From regular Delivery rows without any Setoran Pengantaran yet
  deliveryList.forEach((dlv) => {
    if (isKanvasParentDelivery(dlv) || isFakturMenyusulDelivery(dlv) || isMergedDelivery(dlv)) {
      return;
    }
    const fk = normInvoiceKey(dlv.noFaktur);
    if (!fk || fk === '-' || returFullFakturs.has(fk)) return;
    if (!spByDeliveryId.has(dlv.id)) {
      markActiveFaktur(dlv.noFaktur, 'Dalam Pengantaran (Delivery)');
    }
  });

  // Precompute linked Faktur Menyusul (Surat Jalan) & Tanda Terima allocation maps
  // so A6–A8 apply one consistent rule:
  // - Normal single-TT exact match (`ttCount === 1 && ttTotalManual === nilaiFaktur && !hasFM`)
  //   is automatically considered complete (only financial settlement is required).
  // - Special cases (multi-TT split, excess/bonus `ttTotalManual > nilaiFaktur`, or linked SJ)
  //   STRICTLY require `isConfirmedSelesai === true` on the parent `noFaktur` PLUS full financial settlement.
  const invoiceAllocationMap = buildInvoiceAllocationMap(penjualanList, tandaTerimaList);
  const faktursWithLinkedFM = new Set<string>();
  const penjualanIdsWithLinkedFM = new Set<string>();
  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return;
    if (dlv.penjualanId) penjualanIdsWithLinkedFM.add(dlv.penjualanId);
    const fk = normInvoiceKey(dlv.noFaktur);
    if (fk && fk !== '-') faktursWithLinkedFM.add(fk);
    (dlv.merged_into_faktur ?? '')
      .split(',')
      .map((part) => normInvoiceKey(part))
      .filter((part) => part && part !== '-')
      .forEach((part) => faktursWithLinkedFM.add(part));
  });

  const isParentAutoNormalSingleTT = (parentInv: PenjualanItem): boolean => {
    const alloc = invoiceAllocationMap.get(parentInv.id);
    const fk = normInvoiceKey(parentInv.noFaktur);
    const hasFM =
      penjualanIdsWithLinkedFM.has(parentInv.id) || (fk !== '' && faktursWithLinkedFM.has(fk));
    return isNormalSingleTTAutoSelesai({
      ttCount: alloc?.entries.length ?? 0,
      ttTotalManual: alloc?.allocatedManual ?? 0,
      nilaiFaktur: Math.max(0, Number(parentInv.jumlah) || 0),
      sjCount: hasFM ? 1 : 0,
    });
  };

  // A6. STRICT RULE — Tanda Terima & Parent Nomor Induk (`noFaktur`):
  //     Special-case parent invoices require `isConfirmedSelesai === true` (`isPenjualanConfirmedSelesai`),
  //     normal single-TT exact matches auto-pass the manual flag, and EVERY Tanda Terima must be
  //     financially settled/lunas before the chain may be deleted.
  const deliveriesByTTId = new Map<string, DeliveryItem[]>();
  const deliveriesByTTFakturKey = new Map<string, DeliveryItem[]>();
  deliveryList.forEach((dlv) => {
    if (dlv.tandaTerimaId) {
      const arr = deliveriesByTTId.get(dlv.tandaTerimaId) ?? [];
      arr.push(dlv);
      deliveriesByTTId.set(dlv.tandaTerimaId, arr);
    }
    const noTT = normInvoiceKey(dlv.noTandaTerima);
    const dlvFk = normInvoiceKey(dlv.noFaktur);
    if (noTT && noTT !== '-' && dlvFk && dlvFk !== '-') {
      const comp = `${noTT}::${dlvFk}`;
      const arr = deliveriesByTTFakturKey.get(comp) ?? [];
      arr.push(dlv);
      deliveriesByTTFakturKey.set(comp, arr);
    }
  });

  const isDeliveryRowFinanciallySettled = (dlv: DeliveryItem): boolean => {
    const dlvFk = normInvoiceKey(dlv.noFaktur);
    if (dlvFk && returFullFakturs.has(dlvFk)) return true;
    const sp = spByDeliveryId.get(dlv.id);
    if (!sp) return false;
    if (computeSetoranSaldo(sp) > 0) return false;
    if ((Number(sp.pending) || 0) > 0) return false;
    const kredit = Math.max(0, Number(sp.kredit) || 0);
    if (kredit > 0) {
      const paid = (penagihanByDeliveryId.get(dlv.id) ?? []).reduce(
        (sum, pg) => sum + computePelunasanTotal(pg),
        0
      );
      if (kredit - paid > 0) return false;
    }
    return true;
  };

  const unconfirmedTTIds = new Set<string>();
  tandaTerimaList.forEach((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    const parentInv =
      (tt.penjualanId ? penjualanById.get(tt.penjualanId) : undefined) ??
      (fk ? penjualanByFaktur.get(fk) : undefined);

    const isStandaloneNormalExact =
      !parentInv &&
      (Number(tt.jumlahFaktur) || 0) > 0 &&
      (Number(tt.jumlahManual) || 0) === (Number(tt.jumlahFaktur) || 0) &&
      (ttCountByFaktur.get(fk) ?? 1) === 1;

    const isConfirmationSatisfied = parentInv
      ? isPenjualanConfirmedSelesai(parentInv) || isParentAutoNormalSingleTT(parentInv)
      : isTandaTerimaConfirmedSelesai(tt) || isStandaloneNormalExact;

    if (!isConfirmationSatisfied) {
      unconfirmedTTIds.add(tt.id);
      const label = parentInv
        ? 'Nomor Induk Belum Konfirmasi Selesai'
        : 'Tanda Terima Belum Konfirmasi Selesai';
      markActiveFaktur(tt.noFaktur, label);
      if (parentInv) {
        markActiveFaktur(parentInv.noFaktur, label);
      }
      return;
    }

    // Verify this Tanda Terima is financially settled/lunas
    if (fk && returFullFakturs.has(fk)) return;
    const noTT = normInvoiceKey(tt.noTandaTerima);
    const comp = noTT && noTT !== '-' && fk && fk !== '-' ? `${noTT}::${fk}` : '';
    const linkedDeliveries =
      deliveriesByTTId.get(tt.id) ?? (comp ? deliveriesByTTFakturKey.get(comp) : undefined) ?? [];

    const ttSettled =
      linkedDeliveries.length > 0 && linkedDeliveries.every((dlv) => isDeliveryRowFinanciallySettled(dlv));

    if (!ttSettled) {
      unconfirmedTTIds.add(tt.id);
      const label =
        linkedDeliveries.length === 0
          ? 'Tanda Terima Belum Dikirim (Gudang)'
          : 'Tanda Terima Belum Lunas';
      markActiveFaktur(tt.noFaktur, label);
      if (parentInv) {
        markActiveFaktur(parentInv.noFaktur, label);
      }
    }
  });

  // A7. STRICT RULE — Faktur Menyusul (Surat Jalan, including multi-SJ & merged supporting rows):
  //     Every linked Faktur Menyusul Delivery row is a special case requiring `isConfirmedSelesai === true`
  //     on its parent `noFaktur` (or fallback `isDeliveryConfirmedSelesai` if standalone) AND
  //     its primary delivery settled/lunas before the chain may be deleted.
  const unconfirmedFMDeliveryIds = new Set<string>();
  deliveryList.forEach((dlv) => {
    if (!isLinkedFromFakturMenyusul(dlv)) return;
    const fk = normInvoiceKey(dlv.noFaktur);
    const mergedParts = (dlv.merged_into_faktur ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);

    const parentInv =
      (dlv.penjualanId ? penjualanById.get(dlv.penjualanId) : undefined) ??
      (fk ? penjualanByFaktur.get(fk) : undefined) ??
      mergedParts.map((part) => penjualanByFaktur.get(normInvoiceKey(part))).find(Boolean);

    const isParentConfirmed = parentInv
      ? isPenjualanConfirmedSelesai(parentInv)
      : isDeliveryConfirmedSelesai(dlv);

    if (!isParentConfirmed) {
      unconfirmedFMDeliveryIds.add(dlv.id);
      const label = parentInv
        ? 'Nomor Induk Belum Konfirmasi Selesai'
        : 'Faktur Menyusul Belum Konfirmasi Selesai';
      markActiveFaktur(dlv.noFaktur, label);
      mergedParts.forEach((part) => markActiveFaktur(part, label));
      if (parentInv) {
        markActiveFaktur(parentInv.noFaktur, label);
      }
      return;
    }

    // Even when parent noFaktur is confirmed Selesai, verify primary FM delivery is financially settled/lunas
    if (!isMergedDelivery(dlv) && !isDeliveryRowFinanciallySettled(dlv)) {
      unconfirmedFMDeliveryIds.add(dlv.id);
      const label = 'Delivery Faktur Menyusul Belum Lunas';
      markActiveFaktur(dlv.noFaktur, label);
      mergedParts.forEach((part) => markActiveFaktur(part, label));
      if (parentInv) {
        markActiveFaktur(parentInv.noFaktur, label);
      }
    }
  });

  // A8. STRICT RULE — Faktur Penjualan Induk (`noFaktur`):
  //     Special-case parent invoices (multi-TT, excess/bonus, or linked SJ) or partial-TT invoices
  //     may ONLY be deleted if `isConfirmedSelesai === true` on the parent `noFaktur` AND
  //     all linked Tanda Terima & Delivery records are settled/lunas.
  penjualanList.forEach((inv) => {
    const alloc = invoiceAllocationMap.get(inv.id);
    const ttCount = alloc?.entries.length ?? 0;
    const hasTT = ttCount > 0;
    const fk = normInvoiceKey(inv.noFaktur);
    const hasFM =
      penjualanIdsWithLinkedFM.has(inv.id) || (fk !== '' && faktursWithLinkedFM.has(fk));

    if (!hasTT && !hasFM) return;
    if (isPenjualanConfirmedSelesai(inv)) return;
    if (!fk || fk === '-') return;

    const needsManual = requiresManualKonfirmasiSelesai({
      ttCount,
      ttTotalManual: alloc?.allocatedManual ?? 0,
      nilaiFaktur: Math.max(0, Number(inv.jumlah) || 0),
      sjCount: hasFM ? 1 : 0,
    });
    const isPartialTT = hasTT && (alloc?.sisaNominal ?? 0) > 0;

    if (!needsManual && !isPartialTT) return;

    markActiveFaktur(
      inv.noFaktur,
      isPartialTT
        ? 'Tanda Terima Parsial (Belum Konfirmasi Selesai)'
        : 'Nomor Induk Belum Konfirmasi Selesai'
    );
  });

  // Protected whitelist = ALL active unpaid invoices + ALL invoices with activity after closingDate
  const protectedFakturs = new Set<string>([...activeUnpaidFakturs, ...futurePeriodFakturs]);

  // Also protect all sibling invoices inside any grouped Tanda Terima package that contains a protected invoice
  const protectedTTPackageKeys = new Set<string>();
  tandaTerimaList.forEach((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    const pkgKey = makeTandaTerimaPackageKey(tt);
    if (!pkgKey) return;
    if (
      (fk && protectedFakturs.has(fk)) ||
      isDateStrictlyAfter(tt.tglTandaTerima, closingDate) ||
      isDateStrictlyAfter(tt.tglFaktur, closingDate)
    ) {
      protectedTTPackageKeys.add(pkgKey);
    }
  });

  // If a grouped TT package is protected, ensure every member faktur of that package is also protected
  // so no Tanda Terima package is ever left half-orphaned.
  tandaTerimaList.forEach((tt) => {
    const pkgKey = makeTandaTerimaPackageKey(tt);
    if (pkgKey && protectedTTPackageKeys.has(pkgKey)) {
      const fk = normInvoiceKey(tt.noFaktur);
      if (fk && fk !== '-') {
        protectedFakturs.add(fk);
      }
    }
  });

  // Separate unpaid invoices carried forward as Saldo Awal (originated on/before closingDate)
  // vs invoices originating strictly in the new period (after closingDate)
  const saldoAwalFakturs = new Set<string>();
  activeUnpaidFakturs.forEach((fk) => {
    const earliest = earliestDateByFaktur.get(fk);
    if (!earliest || !isDateStrictlyAfter(earliest, closingDate)) {
      saldoAwalFakturs.add(fk);
    }
  });

  const futureOnlyFakturs = new Set<string>();
  futurePeriodFakturs.forEach((fk) => {
    if (!saldoAwalFakturs.has(fk)) {
      futureOnlyFakturs.add(fk);
    }
  });

  const settledDeletableFakturs = new Set<string>();
  allSeenFakturs.forEach((fk) => {
    if (!protectedFakturs.has(fk)) {
      settledDeletableFakturs.add(fk);
    }
  });

  // =========================================================================
  // STEP B: Compute Accurate Non-Double-Counted Sisa Tagihan per Saldo Awal Invoice
  // =========================================================================
  const computeFakturSisaTagihan = (fk: string): number => {
    const kreditSisa = remainingKreditByFaktur.get(fk) ?? 0;
    const pendingSisa = activePendingNominalByFaktur.get(fk) ?? 0;
    const activeRows = activeLkRowsByFaktur.get(fk) ?? [];

    let gudangOrDeliverySisa = 0;
    activeRows.forEach((row) => {
      if (row.status === 'Kredit' || row.status === 'Pending') {
        return; // Already accounted for via kreditSisa / pendingSisa
      }

      if (row.memberFakturs.length === 1) {
        // Subtract already-settled cash/retur/credit/pending if partial setoran exists
        const spList = spByFaktur.get(fk) ?? [];
        const hasPendingReload = pendingSisa > 0 && row.status === 'Dalam Pengantaran (Delivery)';
        if (hasPendingReload) {
          // Pending reload nominal is already captured in pendingSisa
          return;
        }
        const alreadyPaidNonKreditNonPending = spList.reduce(
          (sum, sp) =>
            sum +
            (Number(sp.tunai) || 0) +
            (Number(sp.transfer) || 0) +
            (Number(sp.cek) || 0) +
            (Number(sp.retur) || 0) +
            (Number(sp.aje) || 0),
          0
        );
        const rawNominal = Math.max(0, Number(row.jumlah) || 0);
        // Only subtract SP payments if this row isn't a partial remainder (remainder already excluded TT)
        const net = row.isPartialRemainder
          ? rawNominal
          : Math.max(0, rawNominal - (kreditSisa > 0 ? 0 : alreadyPaidNonKreditNonPending));
        gudangOrDeliverySisa += net;
      } else {
        // Multi-faktur grouped TT row: attribute strictly this invoice's TT jumlahManual
        const matchingTT = (ttByFaktur.get(fk) ?? []).filter(
          (tt) => normInvoiceKey(tt.noTandaTerima) === normInvoiceKey(row.noTandaTerima)
        );
        const ttSum = matchingTT.reduce(
          (sum, tt) => sum + Math.max(0, Number(tt.jumlahManual) || 0),
          0
        );
        gudangOrDeliverySisa += ttSum;
      }
    });

    const total = Math.round(kreditSisa + pendingSisa + gudangOrDeliverySisa);
    if (total > 0) return total;

    // If retained solely because items are settled financially (Rp 0) and awaiting manual Konfirmasi Selesai,
    // do not overstate unpaid receivable balance while still keeping the full invoice, TT, & Delivery chain protected.
    const manualConfirmationOnlyStatuses = new Set([
      'Nomor Induk Belum Konfirmasi Selesai',
      'Tanda Terima Belum Konfirmasi Selesai',
      'Faktur Menyusul Belum Konfirmasi Selesai',
      'Faktur Induk Belum Konfirmasi Selesai',
      'Dalam Tanda Terima (Belum Konfirmasi Selesai)',
    ]);
    const statusSet = activeStatusesByFaktur.get(fk);
    if (
      statusSet &&
      statusSet.size > 0 &&
      Array.from(statusSet).every((s) => manualConfirmationOnlyStatuses.has(s))
    ) {
      return 0;
    }

    // Fallback: if marked active (e.g., standalone delivery without LK match), use Penjualan or Delivery nominal
    const inv = penjualanByFaktur.get(fk);
    if (inv && inv.jumlah > 0) return Math.round(inv.jumlah);

    const matchingDlv = deliveryList.find(
      (d) => !isKanvasParentDelivery(d) && !isFakturMenyusulDelivery(d) && normInvoiceKey(d.noFaktur) === fk
    );
    return matchingDlv ? Math.max(0, Math.round(Number(matchingDlv.jumlah) || 0)) : 0;
  };

  // Build ActiveInvoiceSummaryItem list for UI inspection
  const activeInvoices: ActiveInvoiceSummaryItem[] = [];
  saldoAwalFakturs.forEach((fk) => {
    const inv = penjualanByFaktur.get(fk);
    const firstTT = (ttByFaktur.get(fk) ?? [])[0];
    const firstSP = (spByFaktur.get(fk) ?? [])[0];
    const firstPending = resolvedPendingRows.find((p) => normInvoiceKey(p.noFaktur) === fk);
    const firstKreditAwal = kreditAwalList.find((k) => normInvoiceKey(k.noFaktur) === fk);
    const firstLk = (activeLkRowsByFaktur.get(fk) ?? [])[0];

    const noFaktur =
      inv?.noFaktur ||
      firstTT?.noFaktur ||
      firstSP?.noFaktur ||
      firstPending?.noFaktur ||
      firstKreditAwal?.noFaktur ||
      displayFakturByKey.get(fk) ||
      fk.toUpperCase();

    const namaToko =
      inv?.namaToko ||
      firstTT?.namaToko ||
      firstSP?.namaToko ||
      firstPending?.namaToko ||
      firstKreditAwal?.namaToko ||
      firstLk?.namaToko ||
      '-';

    const divisi =
      inv?.divisi ||
      firstTT?.divisi ||
      firstSP?.divisi ||
      firstPending?.divisi ||
      firstKreditAwal?.divisi ||
      firstLk?.divisi ||
      '-';

    const tglFaktur =
      inv?.tglFaktur ||
      firstTT?.tglFaktur ||
      firstPending?.tglFaktur ||
      firstKreditAwal?.tglKredit ||
      earliestDateByFaktur.get(fk) ||
      '';

    const statusList = Array.from(activeStatusesByFaktur.get(fk) ?? []);
    const statusLabel = statusList.length > 0 ? statusList.join(', ') : 'Belum Lunas';

    activeInvoices.push({
      noFaktur,
      namaToko,
      divisi,
      tglFaktur,
      statusLabel,
      sisaTagihan: computeFakturSisaTagihan(fk),
      hasSplitTandaTerima: (ttCountByFaktur.get(fk) ?? 0) > 1,
    });
  });

  activeInvoices.sort((a, b) => {
    const cmpDiv = (a.divisi || '').localeCompare(b.divisi || '', 'id');
    if (cmpDiv !== 0) return cmpDiv;
    const cmpDate = (a.tglFaktur || '').localeCompare(b.tglFaktur || '');
    if (cmpDate !== 0) return cmpDate;
    return a.noFaktur.localeCompare(b.noFaktur, 'id', { numeric: true });
  });

  const totalSisaTagihanSaldoAwal = activeInvoices.reduce((sum, item) => sum + item.sisaTagihan, 0);

  // =========================================================================
  // STEP C: Filter & Tag Each of the 9 Invoice-Scoped Collections
  // =========================================================================
  const keptCounts = emptyBreakdown();
  const saldoAwalHistoryCounts = emptyBreakdown();
  const deletedCounts = emptyBreakdown();

  // 1. Penjualan
  const nextPenjualan: PenjualanItem[] = [];
  penjualanList.forEach((inv) => {
    const fk = normInvoiceKey(inv.noFaktur);
    const isAfterClosing = isDateStrictlyAfter(inv.tglFaktur, closingDate);
    const isProtected = (fk && protectedFakturs.has(fk)) || isAfterClosing;

    if (!isProtected) {
      deletedCounts.penjualan += 1;
      return;
    }

    keptCounts.penjualan += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.penjualan += 1;
      nextPenjualan.push({
        ...inv,
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextPenjualan.push(inv);
    }
  });

  // 2. Tanda Terima (full chain protection — including settled split TT parts of an unpaid invoice)
  const nextTandaTerima: TandaTerimaItem[] = [];
  tandaTerimaList.forEach((tt) => {
    const fk = normInvoiceKey(tt.noFaktur);
    const pkgKey = makeTandaTerimaPackageKey(tt);
    const isAfterClosing =
      isDateStrictlyAfter(tt.tglTandaTerima, closingDate) ||
      isDateStrictlyAfter(tt.tglFaktur, closingDate);
    const isProtected =
      unconfirmedTTIds.has(tt.id) ||
      (fk && protectedFakturs.has(fk)) ||
      (pkgKey !== '' && protectedTTPackageKeys.has(pkgKey)) ||
      isAfterClosing;

    if (!isProtected) {
      deletedCounts.tandaTerima += 1;
      return;
    }

    keptCounts.tandaTerima += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.tandaTerima += 1;
      nextTandaTerima.push({
        ...tt,
        keterangan: appendSaldoAwalTag(tt.keterangan, periodTagLabel),
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextTandaTerima.push(tt);
    }
  });

  // 3. Delivery (with Combined Manifest Filtering + Kanvas + Faktur Menyusul + Merged + Reload Chain)
  // First pass: determine directly protected delivery IDs so reload/merge parent pointers are preserved
  const directlyKeptDeliveryIds = new Set<string>();
  const shouldKeepDelivery = (dlv: DeliveryItem): boolean => {
    if (isFakturMenyusulDelivery(dlv) || unconfirmedFMDeliveryIds.has(dlv.id)) {
      return true; // Unlinked Kirim Dulu or unconfirmed linked Faktur Menyusul is never deleted
    }
    if (isDateStrictlyAfter(dlv.tglMuat, closingDate)) {
      return true;
    }
    if (isKanvasParentDelivery(dlv)) {
      const linked = getLinkedPenjualanForKanvas(dlv, penjualanList);
      if (linked.length === 0) return true; // Open Kanvas load with no invoices yet
      return linked.some((inv) => {
        const fk = normInvoiceKey(inv.noFaktur);
        return (fk && protectedFakturs.has(fk)) || isDateStrictlyAfter(inv.tglFaktur, closingDate);
      });
    }
    if (isMergedDelivery(dlv)) {
      const targetFk = normInvoiceKey(dlv.merged_into_faktur);
      return Boolean(targetFk && protectedFakturs.has(targetFk));
    }
    const fk = normInvoiceKey(dlv.noFaktur);
    if (fk && protectedFakturs.has(fk)) return true;
    if (dlv.noTandaTerima) {
      const pkgKey = makeTandaTerimaPackageKey({
        noRekap: dlv.noRekap,
        noTandaTerima: dlv.noTandaTerima,
      });
      if (pkgKey && protectedTTPackageKeys.has(pkgKey)) return true;
    }
    return false;
  };

  deliveryList.forEach((dlv) => {
    if (shouldKeepDelivery(dlv)) {
      directlyKeptDeliveryIds.add(dlv.id);
    }
  });

  // Preserve transitive reload / merge parent links
  let expandedLinks = true;
  while (expandedLinks) {
    expandedLinks = false;
    deliveryList.forEach((dlv) => {
      if (!directlyKeptDeliveryIds.has(dlv.id)) return;
      if (dlv.reloadedFromDeliveryId && !directlyKeptDeliveryIds.has(dlv.reloadedFromDeliveryId)) {
        directlyKeptDeliveryIds.add(dlv.reloadedFromDeliveryId);
        expandedLinks = true;
      }
      if (dlv.merged_into_delivery_id && !directlyKeptDeliveryIds.has(dlv.merged_into_delivery_id)) {
        directlyKeptDeliveryIds.add(dlv.merged_into_delivery_id);
        expandedLinks = true;
      }
    });
  }

  // Group deliveries by manifest key to analyze full delete vs combined manifest filtering
  const manifestGroups = new Map<string, DeliveryItem[]>();
  deliveryList.forEach((dlv) => {
    const key = makeDeliveryManifestKey(dlv);
    const list = manifestGroups.get(key) ?? [];
    list.push(dlv);
    manifestGroups.set(key, list);
  });

  let deliveryManifestsFullDeleted = 0;
  let deliveryManifestsFiltered = 0;
  let deliveryManifestsKeptIntact = 0;
  const filteredDeliveryManifests: FilteredDeliveryManifestSummary[] = [];

  manifestGroups.forEach((groupRows, manifestKey) => {
    const keptRows: DeliveryItem[] = [];
    const deletedRows: DeliveryItem[] = [];
    groupRows.forEach((r) => {
      if (directlyKeptDeliveryIds.has(r.id)) keptRows.push(r);
      else deletedRows.push(r);
    });

    if (keptRows.length === 0) {
      deliveryManifestsFullDeleted += 1;
    } else if (deletedRows.length === 0) {
      deliveryManifestsKeptIntact += 1;
    } else {
      deliveryManifestsFiltered += 1;
      const sample = keptRows[0] ?? groupRows[0];
      filteredDeliveryManifests.push({
        manifestKey,
        tglMuat: sample.tglMuat || '',
        pic: sample.pic || '-',
        dTeam: sample.dTeam || '-',
        rit: sample.rit || '-',
        divisi: sample.divisi || '-',
        totalRowsBefore: groupRows.length,
        keptRowsCount: keptRows.length,
        deletedRowsCount: deletedRows.length,
        keptFakturs: keptRows.map((r) => r.noFaktur || r.noRekap || '-'),
        deletedFakturs: deletedRows.map((r) => r.noFaktur || r.noRekap || '-'),
      });
    }
  });

  filteredDeliveryManifests.sort((a, b) => (b.tglMuat || '').localeCompare(a.tglMuat || ''));

  const nextDelivery: DeliveryItem[] = [];
  deliveryList.forEach((dlv) => {
    if (!directlyKeptDeliveryIds.has(dlv.id)) {
      deletedCounts.delivery += 1;
      return;
    }

    keptCounts.delivery += 1;
    const cleanedDlv = filterEmbeddedDeliveryArrays(dlv, protectedFakturs);
    const fk = normInvoiceKey(cleanedDlv.noFaktur);
    const isAfterClosing = isDateStrictlyAfter(cleanedDlv.tglMuat, closingDate);
    const isSaldoAwalRow =
      !isAfterClosing &&
      ((fk !== '' && saldoAwalFakturs.has(fk)) ||
        isFakturMenyusulDelivery(cleanedDlv) ||
        isKanvasParentDelivery(cleanedDlv));

    if (isSaldoAwalRow) {
      saldoAwalHistoryCounts.delivery += 1;
      nextDelivery.push({
        ...cleanedDlv,
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextDelivery.push(cleanedDlv);
    }
  });

  // 4. Setoran Pengantaran
  const nextSetoranPengantaran: SetoranPengantaranItem[] = [];
  setoranPengantaranList.forEach((sp) => {
    const fk = normInvoiceKey(sp.noFaktur);
    const isAfterClosing =
      isDateStrictlyAfter(sp.tglSetor, closingDate) ||
      isDateStrictlyAfter(sp.tglMuat, closingDate);
    const isProtected =
      (fk && protectedFakturs.has(fk)) ||
      (sp.deliveryId && directlyKeptDeliveryIds.has(sp.deliveryId)) ||
      isAfterClosing;

    if (!isProtected) {
      deletedCounts.setoranPengantaran += 1;
      return;
    }

    keptCounts.setoranPengantaran += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.setoranPengantaran += 1;
      nextSetoranPengantaran.push({
        ...sp,
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextSetoranPengantaran.push(sp);
    }
  });

  // 5. Setoran Penagihan
  const nextSetoranPenagihan: SetoranPenagihanItem[] = [];
  setoranPenagihanList.forEach((pg) => {
    const fk = normInvoiceKey(pg.noFaktur);
    const isAfterClosing =
      isDateStrictlyAfter(pg.tglSetor, closingDate) ||
      isDateStrictlyAfter(pg.tglFaktur, closingDate);
    const isProtected =
      (fk && protectedFakturs.has(fk)) ||
      (pg.deliveryId && directlyKeptDeliveryIds.has(pg.deliveryId)) ||
      isAfterClosing;

    if (!isProtected) {
      deletedCounts.setoranPenagihan += 1;
      return;
    }

    keptCounts.setoranPenagihan += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.setoranPenagihan += 1;
      nextSetoranPenagihan.push({
        ...pg,
        keterangan: appendSaldoAwalTag(pg.keterangan, periodTagLabel),
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextSetoranPenagihan.push(pg);
    }
  });

  // 6. Retur Full
  const nextReturFull: unknown[] = [];
  returFullList.forEach((entry) => {
    const fk = extractReturFakturKey(entry);
    const pid = extractReturPenjualanId(entry);
    const linkedInv = pid ? penjualanById.get(pid) : undefined;
    const invFk = linkedInv ? normInvoiceKey(linkedInv.noFaktur) : '';
    const isAfterClosing =
      isReturRecordAfterClosing(entry, closingDate) ||
      (linkedInv ? isDateStrictlyAfter(linkedInv.tglFaktur, closingDate) : false);

    const isProtected =
      (fk !== '' && protectedFakturs.has(fk)) ||
      (invFk !== '' && protectedFakturs.has(invFk)) ||
      isAfterClosing;

    if (!isProtected) {
      deletedCounts.retur += 1;
      return;
    }

    keptCounts.retur += 1;
    if ((fk && saldoAwalFakturs.has(fk)) || (invFk && saldoAwalFakturs.has(invFk))) {
      saldoAwalHistoryCounts.retur += 1;
    }
    nextReturFull.push(entry);
  });

  // 7. Opening Pending (skppf_faktur_pending_awal)
  const nextPendingAwal: OpeningPendingItem[] = [];
  pendingAwalList.forEach((rec) => {
    const fk = normInvoiceKey(rec.noFaktur);
    const isAfterClosing =
      isDateStrictlyAfter(rec.tglSetor, closingDate) ||
      isDateStrictlyAfter(rec.tglFaktur, closingDate);
    const isProtected = (fk && protectedFakturs.has(fk)) || isAfterClosing;

    if (!isProtected) {
      deletedCounts.pendingAwal += 1;
      return;
    }

    keptCounts.pendingAwal += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.pendingAwal += 1;
      nextPendingAwal.push({
        ...rec,
        keteranganPending: appendSaldoAwalTag(rec.keteranganPending, periodTagLabel),
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextPendingAwal.push(rec);
    }
  });

  // 8. Opening Kredit (skppf_list_kredit_awal)
  const nextKreditAwal: OpeningKreditItem[] = [];
  kreditAwalList.forEach((rec) => {
    const fk = normInvoiceKey(rec.noFaktur);
    const isAfterClosing =
      isDateStrictlyAfter(rec.tglKredit, closingDate) ||
      isDateStrictlyAfter(rec.tglSetor, closingDate);
    const isProtected = (fk && protectedFakturs.has(fk)) || isAfterClosing;

    if (!isProtected) {
      deletedCounts.kreditAwal += 1;
      return;
    }

    keptCounts.kreditAwal += 1;
    if (fk && saldoAwalFakturs.has(fk) && !isAfterClosing) {
      saldoAwalHistoryCounts.kreditAwal += 1;
      nextKreditAwal.push({
        ...rec,
        keterangan: appendSaldoAwalTag(rec.keterangan, periodTagLabel),
        saldoAwalPeriode: periodTagLabel,
        tutupBukuAt: tagTimestamp,
      });
    } else {
      nextKreditAwal.push(rec);
    }
  });

  // 9. Faktur Pending Status Map (skppf_faktur_pending_status)
  const nextPendingStatusMap: Record<string, FakturPendingStatusRecord> = {};
  Object.entries(pendingStatusMap).forEach(([mapKey, rec]) => {
    if (!rec || typeof rec !== 'object') return;
    const fk = normInvoiceKey(rec.noFaktur);
    const isAfterClosing = isDateStrictlyAfter(rec.tglSetor, closingDate);
    if ((fk && protectedFakturs.has(fk)) || isAfterClosing) {
      nextPendingStatusMap[mapKey] = rec;
    }
  });

  const totalDeletedDocs =
    deletedCounts.penjualan +
    deletedCounts.delivery +
    deletedCounts.tandaTerima +
    deletedCounts.setoranPengantaran +
    deletedCounts.setoranPenagihan +
    deletedCounts.retur +
    deletedCounts.pendingAwal +
    deletedCounts.kreditAwal;

  const preview: TutupBukuPreviewResult = {
    closingDate,
    newPeriodStartDate,
    periodTagLabel,
    activeUnpaidFakturCount: saldoAwalFakturs.size,
    totalSisaTagihanSaldoAwal,
    futurePeriodFakturCount: futureOnlyFakturs.size,
    settledFakturCount: settledDeletableFakturs.size,
    keptCounts,
    saldoAwalHistoryCounts,
    deletedCounts,
    totalDeletedDocs,
    deliveryManifestsFullDeleted,
    deliveryManifestsFiltered,
    deliveryManifestsKeptIntact,
    filteredDeliveryManifests,
    activeInvoices,
  };

  return {
    preview,
    nextState: {
      penjualan: nextPenjualan,
      tandaTerima: nextTandaTerima,
      delivery: nextDelivery,
      setoranPengantaran: nextSetoranPengantaran,
      setoranPenagihan: nextSetoranPenagihan,
      returFull: nextReturFull,
      pendingAwal: nextPendingAwal,
      kreditAwal: nextKreditAwal,
      pendingStatusMap: nextPendingStatusMap,
    },
  };
}

/**
 * Preview impact of Tutup Buku Periode Kontrol Faktur without modifying any data.
 */
export function analyzeTutupBukuPreview(
  closingDate: string,
  newPeriodStartDate: string
): TutupBukuPreviewResult {
  return buildTutupBukuPlan(closingDate, newPeriodStartDate).preview;
}

/**
 * Stage 1 Mandatory Backup Generator & Verifier.
 * Produces `Backup_Tutup_Buku_Faktur_YYYY-MM-DD.json`, validates non-empty JSON structure
 * before triggering download, and aborts automatically if verification fails.
 */
export function createAndDownloadClosingBackup(closingDate: string): {
  fileName: string;
  bytes: number;
  totalRecords: number;
  backupDate: string;
} {
  const safeDate = isValidIsoDate(closingDate)
    ? closingDate
    : toIsoDateLocal(new Date());
  const fileName = `Backup_Tutup_Buku_Faktur_${safeDate}.json`;
  const backupDate = new Date().toISOString();

  const data = collectLiveSkppfData();
  const { moduleCounts, totalRecords } = computeModuleStats(data);
  const companyName =
    typeof data[COMPANY_NAME_STORAGE_KEY] === 'string' &&
    data[COMPANY_NAME_STORAGE_KEY].trim()
      ? data[COMPANY_NAME_STORAGE_KEY].trim()
      : DEFAULT_COMPANY_NAME;

  const payload: BackupPayload = {
    app_name: 'SKPPF',
    schema_version: 1,
    backup_date: backupDate,
    company_name: companyName,
    total_records: totalRecords,
    module_counts: moduleCounts,
    data,
  };

  let jsonString: string;
  try {
    jsonString = JSON.stringify(payload, null, 2);
  } catch {
    throw new Error('Gagal membuat file JSON backup sebelum Tutup Buku. Proses dibatalkan.');
  }

  if (!jsonString || jsonString.trim().length < 20) {
    throw new Error('File backup yang dihasilkan kosong. Tutup Buku dibatalkan demi keamanan data.');
  }

  // Re-parse JSON to strictly verify integrity before touching any operational record
  let reparsed: unknown;
  try {
    reparsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Verifikasi struktur JSON backup gagal. Tutup Buku dibatalkan otomatis.');
  }

  if (
    !reparsed ||
    typeof reparsed !== 'object' ||
    Array.isArray(reparsed) ||
    (reparsed as Record<string, unknown>).app_name !== 'SKPPF' ||
    !(reparsed as Record<string, unknown>).data ||
    typeof (reparsed as Record<string, unknown>).data !== 'object' ||
    Object.keys((reparsed as Record<string, unknown>).data as Record<string, unknown>).length === 0
  ) {
    throw new Error('Isi file backup tidak lengkap atau korup. Tutup Buku dibatalkan otomatis.');
  }

  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  if (blob.size <= 0) {
    throw new Error('Ukuran file backup 0 byte. Tutup Buku dibatalkan otomatis.');
  }

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  saveLastBackupTimestamp(backupDate);

  return {
    fileName,
    bytes: blob.size,
    totalRecords,
    backupDate,
  };
}

export interface ExecuteTutupBukuParams {
  closingDate: string;
  newPeriodStartDate: string;
  confirmationText: string;
  actor: AuthSession | null;
  onProgress?: (progress: TutupBukuProgressState) => void;
}

/**
 * Execute the 3-Stage Anti-Crash Tutup Buku Periode Kontrol Faktur:
 * - Strict Administrator RBAC guard + exact "TUTUP BUKU" confirmation + online check
 * - Stage 1: Mandatory verified .json backup download (abort if failed)
 * - Stage 2: Tag carried-over unpaid invoices as Saldo Awal Periode Baru
 * - Stage 3: Chunked Firestore batch commit (max 350 ops/batch, 500ms delay, merge: true)
 * - Audit log recording in `skppf_audit_logs` (`aksi: 'TUTUP_BUKU'`)
 */
export async function executeTutupBukuPeriode(
  params: ExecuteTutupBukuParams
): Promise<TutupBukuExecutionResult> {
  const { closingDate, newPeriodStartDate, confirmationText, actor, onProgress } = params;

  // 1. Strict Administrator Guard (fail-closed)
  if (!actor || !canRoleManageUsers(actor.role)) {
    throw new Error('Akses ditolak. Hanya Administrator yang berwenang menjalankan Tutup Buku.');
  }

  // 2. Strict Confirmation Input Check
  if (confirmationText.trim() !== 'TUTUP BUKU') {
    throw new Error('Konfirmasi tidak valid. Ketik tepat "TUTUP BUKU" untuk melanjutkan.');
  }

  // 3. Validate Period Dates
  if (!isValidIsoDate(closingDate) || !isValidIsoDate(newPeriodStartDate)) {
    throw new Error('Format tanggal periode Tutup Buku tidak valid.');
  }
  if (newPeriodStartDate <= closingDate) {
    throw new Error(
      'Tanggal Mulai Periode Baru harus lebih besar daripada Tanggal Akhir Periode Tutup Buku.'
    );
  }

  // 4. Mandatory Online & Live Server Connectivity Verification
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'Perangkat sedang offline. Tutup Buku wajib dijalankan saat terkoneksi internet aktif.'
    );
  }

  onProgress?.({
    stage: 'verifying-connection',
    message: 'Memverifikasi koneksi langsung ke server Firebase...',
    currentBatch: 0,
    totalBatches: 0,
    percent: 5,
  });

  const conn = await testFirestoreConnection();
  if (!conn.reachable || conn.offline) {
    throw new Error(
      'Server Firebase tidak dapat dijangkau saat ini. Periksa koneksi internet sebelum menjalankan Tutup Buku.'
    );
  }
  if (conn.permissionDenied) {
    throw new Error(
      'Izin akses Firestore ditolak. Pastikan Firestore Rules mengizinkan sinkronisasi data.'
    );
  }

  // Build fresh execution plan right before Stage 1
  const executedAtIso = new Date().toISOString();
  const plan = buildTutupBukuPlan(closingDate, newPeriodStartDate, executedAtIso);
  const { preview, nextState } = plan;

  // =========================================================================
  // STAGE 1: Mandatory Backup Download & Integrity Verification
  // =========================================================================
  onProgress?.({
    stage: 'stage-1-backup',
    message: `Tahap 1/3: Membuat & memverifikasi backup wajib (${`Backup_Tutup_Buku_Faktur_${closingDate}.json`})...`,
    currentBatch: 0,
    totalBatches: 0,
    percent: 18,
  });

  const backupResult = createAndDownloadClosingBackup(closingDate);
  if (!backupResult.fileName || backupResult.bytes <= 0) {
    throw new Error('Backup wajib gagal diverifikasi. Proses Tutup Buku dibatalkan.');
  }

  // =========================================================================
  // STAGE 2: Prepare Tagged Saldo Awal & Closing Metadata
  // =========================================================================
  onProgress?.({
    stage: 'stage-2-tagging',
    message: `Tahap 2/3: Menandai ${preview.activeUnpaidFakturCount} faktur belum lunas sebagai "${preview.periodTagLabel}"...`,
    currentBatch: 0,
    totalBatches: 0,
    percent: 32,
  });

  const metadata: TutupBukuMetadata = {
    lastClosingDate: closingDate,
    lastNewPeriodStartDate: newPeriodStartDate,
    lastPeriodTagLabel: preview.periodTagLabel,
    lastExecutedAt: executedAtIso,
    lastExecutedBy: actor.namaLengkap || actor.username,
    lastBackupFileName: backupResult.fileName,
    lastSettledFakturDeleted: preview.settledFakturCount,
    lastDeliveryManifestsFiltered: preview.deliveryManifestsFiltered,
    lastSaldoAwalFakturCount: preview.activeUnpaidFakturCount,
    lastSaldoAwalNominal: preview.totalSisaTagihanSaldoAwal,
  };

  // Only the 9 invoice-scoped collections + closing metadata are written.
  // Cash (Penerimaan Lainnya, Pengeluaran), Master Data, Users, and Audit Logs are untouched.
  const updates: Record<string, unknown> = {
    [PENJUALAN_STORAGE_KEY]: nextState.penjualan,
    [TANDA_TERIMA_STORAGE_KEY]: nextState.tandaTerima,
    [DELIVERY_STORAGE_KEY]: nextState.delivery,
    [SETORAN_PENGANTARAN_STORAGE_KEY]: nextState.setoranPengantaran,
    [SETORAN_PENAGIHAN_STORAGE_KEY]: nextState.setoranPenagihan,
    [RETUR_FULL_STORAGE_KEY]: nextState.returFull,
    [FAKTUR_PENDING_AWAL_STORAGE_KEY]: nextState.pendingAwal,
    [LIST_KREDIT_AWAL_STORAGE_KEY]: nextState.kreditAwal,
    [FAKTUR_PENDING_STATUS_STORAGE_KEY]: nextState.pendingStatusMap,
    [TUTUP_BUKU_META_STORAGE_KEY]: metadata,
  };

  // =========================================================================
  // STAGE 3: Chunked Firestore Batch Write (Max 350 ops/batch, 500ms delay)
  // =========================================================================
  onProgress?.({
    stage: 'stage-3-batch-sync',
    message: 'Tahap 3/3: Menyimpan perubahan & membersihkan faktur lunas ke Firebase...',
    currentBatch: 0,
    totalBatches: 1,
    percent: 40,
  });

  const batchResult = await commitStorageKeysInChunkedBatches(updates, {
    maxOpsPerBatch: 350,
    delayMsBetweenBatches: 500,
    onBatchProgress: (currentBatch, totalBatches) => {
      const ratio = totalBatches > 0 ? currentBatch / totalBatches : 1;
      const percent = Math.min(92, Math.round(40 + ratio * 52));
      onProgress?.({
        stage: 'stage-3-batch-sync',
        message: `Tahap 3/3: Memproses batch ${currentBatch} dari ${totalBatches}...`,
        currentBatch,
        totalBatches,
        percent,
      });
    },
  });

  // =========================================================================
  // AUDIT LOG: Record Permanent TUTUP_BUKU Event in `skppf_audit_logs`
  // =========================================================================
  onProgress?.({
    stage: 'recording-audit',
    message: 'Mencatat ringkasan Tutup Buku ke History Edit (Audit Log)...',
    currentBatch: batchResult.totalBatches,
    totalBatches: batchResult.totalBatches,
    percent: 96,
  });

  const auditSummary = [
    `Periode Tutup: s/d ${formatDateDDMMYYYY(closingDate)} (Mulai Baru: ${formatDateDDMMYYYY(newPeriodStartDate)})`,
    `Faktur Lunas Dihapus: ${preview.settledFakturCount} faktur (${preview.totalDeletedDocs} dokumen: Penjualan ${preview.deletedCounts.penjualan}, Delivery ${preview.deletedCounts.delivery}, TT ${preview.deletedCounts.tandaTerima}, Setoran Pengantaran ${preview.deletedCounts.setoranPengantaran}, Setoran Penagihan ${preview.deletedCounts.setoranPenagihan}, Retur ${preview.deletedCounts.retur})`,
    `Manifest Delivery Gabungan Disaring: ${preview.deliveryManifestsFiltered} manifest (Dihapus Penuh: ${preview.deliveryManifestsFullDeleted})`,
    `Saldo Awal Dipertahankan: ${preview.activeUnpaidFakturCount} faktur belum lunas senilai Rp ${formatNominal(preview.totalSisaTagihanSaldoAwal)}`,
    `Backup: ${backupResult.fileName}`,
  ].join(' | ');

  await recordAuditLog({
    modul: 'Tutup Buku',
    aksi: 'TUTUP_BUKU',
    referensi: `Tutup Buku s/d ${formatDateDDMMYYYY(closingDate)}`,
    ringkasanPerubahan: auditSummary,
  });

  onProgress?.({
    stage: 'completed',
    message: 'Tutup Buku Periode Kontrol Faktur berhasil diselesaikan.',
    currentBatch: batchResult.totalBatches,
    totalBatches: batchResult.totalBatches,
    percent: 100,
  });

  return {
    backupFileName: backupResult.fileName,
    backupBytes: backupResult.bytes,
    settledFakturDeleted: preview.settledFakturCount,
    totalDocsDeleted: preview.totalDeletedDocs,
    deliveryManifestsFiltered: preview.deliveryManifestsFiltered,
    deliveryManifestsFullDeleted: preview.deliveryManifestsFullDeleted,
    saldoAwalFakturCount: preview.activeUnpaidFakturCount,
    saldoAwalNominal: preview.totalSisaTagihanSaldoAwal,
    totalFirestoreBatches: batchResult.totalBatches,
    totalFirestoreOps: batchResult.totalOps,
    metadata,
  };
}
