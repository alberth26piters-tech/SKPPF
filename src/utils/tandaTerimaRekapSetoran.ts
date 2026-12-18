import {
  DeliveryItem,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isMergedDelivery,
} from '../types/delivery';
import {
  computePelunasanTotal,
  CreditInvoiceCandidate,
  getPenagihanTagihanNominal,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import {
  findSetoranRekapRecord,
  loadSetoranRekapMapFromStorage,
  makeRekapMapEntryKey,
  makeRekapMuatanPart,
  makeRekapRecordId,
} from '../data/setoranPengantaranStorage';
import {
  SetoranPengantaranItem,
  SetoranRekapMap,
  SetoranRekapRecord,
} from '../types/setoranPengantaran';
import { detectTandaTerimaJenis, TandaTerimaItem } from '../types/tandaTerima';
import { generateId, normalizeDateISO } from './format';
import { normInvoiceKey } from './partialInvoice';
import { sortByNoRekapAndNoFaktur } from './sortSetoran';

export interface TandaTerimaRekapDocInfo {
  groupKey: string;
  ttId: string;
  noTandaTerima: string;
  isRekap: boolean;
  divisi: string;
  noRekap: string;
  storeSummary: string;
  allStores: string[];
  memberFakturs: string[];
  totalFakturInDoc: number;
}

export interface TandaTerimaRekapCatalog {
  byNoTT: Map<string, TandaTerimaRekapDocInfo>;
  byTTId: Map<string, TandaTerimaRekapDocInfo>;
  byFakturAndRekap: Map<string, TandaTerimaRekapDocInfo>;
  byFakturUniqueRekap: Map<string, TandaTerimaRekapDocInfo>;
}

/**
 * Display row for Setoran Pengantaran Detail Panel.
 * Either a regular 1-invoice row OR a compact 1-row Tanda Terima Rekap aggregating its member rows.
 */
export interface DisplaySetoranPengantaranRow extends SetoranPengantaranItem {
  isTTRekapGroup?: boolean;
  fakturCount?: number;
  memberFakturs?: string[];
  memberDeliveryIds?: string[];
  memberRows?: SetoranPengantaranItem[];
  allStoresLabel?: string;
}

/**
 * Display row for Setoran Penagihan Table.
 * Either a regular 1-invoice row OR a compact 1-row Tanda Terima Rekap aggregating its member rows.
 */
export interface DisplaySetoranPenagihanRow extends SetoranPenagihanItem {
  isTTRekapGroup?: boolean;
  fakturCount?: number;
  memberFakturs?: string[];
  memberRowIds?: string[];
  memberRows?: SetoranPenagihanItem[];
  allStoresLabel?: string;
}

function cleanStr(val?: string | null): string {
  const s = (val ?? '').trim();
  return s === '-' ? '' : s;
}

export function makeRekapPengantaranBucketKey(params: {
  noTT: string;
  tglMuat?: string;
  pic?: string;
  dTeam?: string;
  rit?: string;
}): string {
  return [
    normInvoiceKey(params.noTT),
    normalizeDateISO(params.tglMuat) || (params.tglMuat || '').trim(),
    (params.pic || '').trim().toLowerCase(),
    (params.dTeam || '').trim().toLowerCase(),
    (params.rit || '').trim().toLowerCase(),
  ].join('::');
}

export function makeRekapPengantaranGroupId(params: {
  noTT: string;
  tglMuat?: string;
  pic?: string;
  dTeam?: string;
  rit?: string;
}): string {
  return `tt-rekap-sp::${makeRekapPengantaranBucketKey(params)}`;
}

/**
 * Deduplicate store names (case-insensitive) and format as:
 * - "TOKO A" if 1 unique store
 * - "TOKO A (+N toko lainnya)" if multiple unique stores
 */
export function formatRekapStoreSummary(rawStores: readonly (string | undefined | null)[]): {
  summary: string;
  uniqueStores: string[];
} {
  const seen = new Set<string>();
  const uniqueStores: string[] = [];

  for (const raw of rawStores) {
    const clean = cleanStr(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueStores.push(clean);
  }

  if (uniqueStores.length === 0) {
    return { summary: '-', uniqueStores: [] };
  }
  if (uniqueStores.length === 1) {
    return { summary: uniqueStores[0], uniqueStores };
  }
  return {
    summary: `${uniqueStores[0]} (+${uniqueStores.length - 1} toko lainnya)`,
    uniqueStores,
  };
}

/**
 * Auto-detect all Tanda Terima documents (both new & legacy) using the exact same rules
 * as the Tanda Terima module:
 * - `jenisTT === 'REKAP'`, OR
 * - legacy document (no explicit `jenisTT`) where `noRekap` is filled AND/OR more than 1 unique `noFaktur`
 *   exists under the same `noTandaTerima`.
 */
export function buildTandaTerimaRekapCatalog(
  tandaTerimaList: readonly TandaTerimaItem[]
): TandaTerimaRekapCatalog {
  const byNoTT = new Map<string, TandaTerimaRekapDocInfo>();
  const byTTId = new Map<string, TandaTerimaRekapDocInfo>();
  const byFakturAndRekap = new Map<string, TandaTerimaRekapDocInfo>();
  const fakturRekapCandidates = new Map<string, TandaTerimaRekapDocInfo[]>();

  const grouped = new Map<string, TandaTerimaItem[]>();
  for (const tt of tandaTerimaList) {
    const rawNo = (tt.noTandaTerima || '').trim();
    const key = normInvoiceKey(rawNo);
    if (!key || key === '-') continue;
    const list = grouped.get(key) ?? [];
    list.push(tt);
    grouped.set(key, list);
  }

  grouped.forEach((groupRows, groupKey) => {
    const uniqueFakturs = Array.from(
      new Set(groupRows.map((r) => (r.noFaktur || '').trim()).filter((f) => f && f !== '-'))
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    const explicitValues = groupRows
      .map((r) => r.jenisTT)
      .filter((v): v is 'REKAP' | 'FAKTUR' => v === 'REKAP' || v === 'FAKTUR');

    const detected = detectTandaTerimaJenis(groupRows);
    const isRekap =
      detected === 'REKAP' ||
      (explicitValues.length === 0 && uniqueFakturs.length > 1);

    const uniqueRekaps = Array.from(
      new Set(groupRows.map((r) => cleanStr(r.noRekap)).filter(Boolean))
    );
    const uniqueDivisis = Array.from(
      new Set(groupRows.map((r) => cleanStr(r.divisi)).filter(Boolean))
    );
    const { summary: storeSummary, uniqueStores } = formatRekapStoreSummary(
      groupRows.map((r) => r.namaToko)
    );

    const canonicalTtId = `tt-doc::${groupKey}`;
    const info: TandaTerimaRekapDocInfo = {
      groupKey,
      ttId: canonicalTtId,
      noTandaTerima: groupRows[0]?.noTandaTerima?.trim() || groupKey,
      isRekap,
      divisi: uniqueDivisis[0] || '-',
      noRekap: uniqueRekaps[0] || '-',
      storeSummary,
      allStores: uniqueStores,
      memberFakturs: uniqueFakturs,
      totalFakturInDoc: uniqueFakturs.length || groupRows.length,
    };

    byNoTT.set(groupKey, info);
    byTTId.set(canonicalTtId, info);

    for (const row of groupRows) {
      if (row.id) byTTId.set(row.id, info);
      if (isRekap) {
        const fk = normInvoiceKey(row.noFaktur);
        const rk = normInvoiceKey(row.noRekap);
        if (fk && fk !== '-') {
          if (rk && rk !== '-') {
            const pairKey = `${fk}::${rk}`;
            if (!byFakturAndRekap.has(pairKey)) {
              byFakturAndRekap.set(pairKey, info);
            }
          }
          const arr = fakturRekapCandidates.get(fk) ?? [];
          if (!arr.some((c) => c.groupKey === info.groupKey)) {
            arr.push(info);
            fakturRekapCandidates.set(fk, arr);
          }
        }
      }
    }
  });

  const byFakturUniqueRekap = new Map<string, TandaTerimaRekapDocInfo>();
  fakturRekapCandidates.forEach((arr, fk) => {
    if (arr.length === 1) {
      byFakturUniqueRekap.set(fk, arr[0]);
    }
  });

  return {
    byNoTT,
    byTTId,
    byFakturAndRekap,
    byFakturUniqueRekap,
  };
}

/**
 * Resolve whether a Delivery / Setoran row belongs to a Tanda Terima Rekap.
 * Returns null for `Tanda Terima Faktur` (satuan/pecahan) or regular non-TT invoices.
 */
export function resolveRekapDocForRow(
  row: {
    deliveryId?: string;
    noTandaTerima?: string;
    noTT?: string;
    tandaTerimaId?: string;
    ttId?: string;
    rekapId?: string;
    isRekapGroup?: boolean;
    isTTRekapGrouped?: boolean;
    noFakturList?: string[];
    noFaktur?: string;
    noRekap?: string;
  },
  catalog: TandaTerimaRekapCatalog,
  peerFakturCountByNoTT?: ReadonlyMap<string, number>
): TandaTerimaRekapDocInfo | null {
  if (row.ttId) {
    const byTtId = catalog.byTTId.get(row.ttId);
    if (byTtId) return byTtId.isRekap ? byTtId : null;
  }

  if (row.tandaTerimaId) {
    const byId = catalog.byTTId.get(row.tandaTerimaId);
    if (byId) return byId.isRekap ? byId : null;
  }

  const rawNoTT = cleanStr(row.noTT) || cleanStr(row.noTandaTerima);
  const ttKey = normInvoiceKey(rawNoTT);
  if (ttKey && ttKey !== '-') {
    const byNo = catalog.byNoTT.get(ttKey);
    if (byNo) return byNo.isRekap ? byNo : null;
    // Explicit Rekap tag OR archived-TT fallback (noRekap filled or >1 sibling fakturs or noFakturList)
    const rk = cleanStr(row.noRekap);
    const peerCount = peerFakturCountByNoTT?.get(ttKey) ?? 0;
    const explicitRekap =
      row.isRekapGroup === true ||
      row.isTTRekapGrouped === true ||
      Boolean(cleanStr(row.rekapId)) ||
      Boolean(row.deliveryId && row.deliveryId.startsWith('tt-rekap-sp::')) ||
      (row.noFakturList && row.noFakturList.length > 1);
    if (explicitRekap || rk || peerCount > 1) {
      const listFakturs =
        row.noFakturList && row.noFakturList.length > 0
          ? row.noFakturList
          : row.noFaktur
            ? [row.noFaktur.trim()]
            : [];
      return {
        groupKey: ttKey,
        ttId: cleanStr(row.ttId) || `tt-doc::${ttKey}`,
        noTandaTerima: rawNoTT,
        isRekap: true,
        divisi: '-',
        noRekap: rk || '-',
        storeSummary: '-',
        allStores: [],
        memberFakturs: listFakturs,
        totalFakturInDoc: Math.max(1, peerCount, listFakturs.length),
      };
    }
    return null;
  }

  // Direct Rekap fallback if row itself carries explicit Rekap flags without noTandaTerima
  if (
    row.isRekapGroup === true ||
    row.isTTRekapGrouped === true ||
    (row.deliveryId && row.deliveryId.startsWith('tt-rekap-sp::'))
  ) {
    const fallbackLabel = cleanStr(row.noFaktur) || cleanStr(row.rekapId);
    const fallbackKey = normInvoiceKey(fallbackLabel);
    if (fallbackKey) {
      const listFakturs =
        row.noFakturList && row.noFakturList.length > 0
          ? row.noFakturList
          : row.noFaktur
            ? [row.noFaktur.trim()]
            : [];
      return {
        groupKey: fallbackKey,
        ttId: cleanStr(row.ttId) || `tt-doc::${fallbackKey}`,
        noTandaTerima: fallbackLabel,
        isRekap: true,
        divisi: '-',
        noRekap: cleanStr(row.noRekap) || '-',
        storeSummary: '-',
        allStores: [],
        memberFakturs: listFakturs,
        totalFakturInDoc: Math.max(1, listFakturs.length),
      };
    }
  }

  // Legacy fallback: Delivery/Setoran rows created before `noTandaTerima` field existed
  const fk = normInvoiceKey(row.noFaktur);
  if (!fk || fk === '-') return null;
  const rk = normInvoiceKey(row.noRekap);
  if (rk && rk !== '-') {
    const pair = catalog.byFakturAndRekap.get(`${fk}::${rk}`);
    if (pair && pair.isRekap) return pair;
  }

  const uniqueRekap = catalog.byFakturUniqueRekap.get(fk);
  if (uniqueRekap && uniqueRekap.isRekap) return uniqueRekap;

  return null;
}

/**
 * Returns true if a SetoranPengantaranItem has ANY filled settlement activity (> 0, or non-zero aje).
 */
export function hasSetoranPengantaranPaymentActivity(
  row: SetoranPengantaranItem | undefined
): boolean {
  if (!row) return false;
  return (
    (Number(row.tunai) || 0) > 0 ||
    (Number(row.transfer) || 0) > 0 ||
    (Number(row.cek) || 0) > 0 ||
    (Number(row.retur) || 0) > 0 ||
    (Number(row.pending) || 0) > 0 ||
    (Number(row.kredit) || 0) > 0 ||
    (Number(row.aje) || 0) !== 0
  );
}

/**
 * Index saved SetoranPengantaran rows by multiple consistent keys so reload matching
 * never relies solely on a single `noFaktur` string or fragile `deliveryId`:
 * 1. Exact `deliveryId`
 * 2. Canonical `rekap_${noRekap}` / `rekapId` and `(noRekap + muatan)`
 * 3. Composite `(noTT/noTandaTerima + noFaktur + muatan)` and `(noRekap + noFaktur + muatan)`
 * 4. Composite `(noFaktur + muatan)`
 */
export function buildSavedSetoranLookupIndex(savedList: readonly SetoranPengantaranItem[]) {
  const byDeliveryId = new Map<string, SetoranPengantaranItem>();
  const byTTMemberTuple = new Map<string, SetoranPengantaranItem>();
  const byRekapMemberTuple = new Map<string, SetoranPengantaranItem>();
  const byFakturMuatanTuple = new Map<string, SetoranPengantaranItem>();
  const byRekapId = new Map<string, SetoranPengantaranItem[]>();
  const byNoRekapMuatan = new Map<string, SetoranPengantaranItem[]>();
  const byNoRekap = new Map<string, SetoranPengantaranItem[]>();
  const byTTMuatan = new Map<string, SetoranPengantaranItem[]>();

  const pushToMap = (
    map: Map<string, SetoranPengantaranItem[]>,
    key: string,
    item: SetoranPengantaranItem
  ) => {
    if (!key) return;
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  };

  for (const item of savedList) {
    if (item.deliveryId) {
      byDeliveryId.set(item.deliveryId, item);
    }

    const isSynthetic =
      item.deliveryId?.startsWith('tt-rekap-sp::') || item.deliveryId?.startsWith('rekap_');
    const muatanPart = makeRekapMuatanPart(item);
    const fk = normInvoiceKey(item.noFaktur);
    const noTTKey = normInvoiceKey(item.noTT || item.noTandaTerima);
    const noRekapKey = normInvoiceKey(item.noRekap);
    const canonicalRekapId = makeRekapRecordId(item.noRekap, item.noTT || item.noTandaTerima);

    if (noTTKey && noTTKey !== '-') {
      const ttMuatanKey = `${noTTKey}::${muatanPart}`;
      pushToMap(byTTMuatan, ttMuatanKey, item);

      if (fk && fk !== '-' && !isSynthetic) {
        byTTMemberTuple.set(`${ttMuatanKey}::${fk}`, item);
      }
    }

    if (noRekapKey && noRekapKey !== '-') {
      const rkMuatanKey = `${noRekapKey}::${muatanPart}`;
      pushToMap(byNoRekapMuatan, rkMuatanKey, item);
      pushToMap(byNoRekap, noRekapKey, item);

      if (fk && fk !== '-' && !isSynthetic) {
        byRekapMemberTuple.set(`${rkMuatanKey}::${fk}`, item);
      }
    }

    if (canonicalRekapId) {
      pushToMap(byRekapId, canonicalRekapId.toLowerCase(), item);
      pushToMap(byRekapId, `${canonicalRekapId.toLowerCase()}::${muatanPart}`, item);
    }

    if (item.rekapId?.trim()) {
      const rkIdLower = item.rekapId.trim().toLowerCase();
      if (rkIdLower !== canonicalRekapId.toLowerCase()) {
        pushToMap(byRekapId, rkIdLower, item);
      }
    } else if (isSynthetic && item.deliveryId) {
      pushToMap(byRekapId, item.deliveryId.trim().toLowerCase(), item);
    }

    if (fk && fk !== '-' && !isSynthetic) {
      const fmKey = `${muatanPart}::${fk}`;
      if (!byFakturMuatanTuple.has(fmKey) || hasSetoranPengantaranPaymentActivity(item)) {
        byFakturMuatanTuple.set(fmKey, item);
      }
    }
  }

  const findForDelivery = (dlv: {
    id: string;
    noTandaTerima?: string;
    noRekap?: string;
    noFaktur?: string;
    tglMuat?: string;
    pic?: string;
    dTeam?: string;
    rit?: string;
  }): SetoranPengantaranItem | undefined => {
    const exact = byDeliveryId.get(dlv.id);
    if (exact) return exact;

    const muatanPart = makeRekapMuatanPart(dlv);
    const fk = normInvoiceKey(dlv.noFaktur);
    const noTTKey = normInvoiceKey(dlv.noTandaTerima);
    const noRekapKey = normInvoiceKey(dlv.noRekap);

    if (noRekapKey && noRekapKey !== '-' && fk && fk !== '-') {
      const byRk = byRekapMemberTuple.get(`${noRekapKey}::${muatanPart}::${fk}`);
      if (byRk) return byRk;
    }

    if (noTTKey && noTTKey !== '-' && fk && fk !== '-') {
      const byTT = byTTMemberTuple.get(`${noTTKey}::${muatanPart}::${fk}`);
      if (byTT) return byTT;
    }

    if (fk && fk !== '-') {
      const byFm = byFakturMuatanTuple.get(`${muatanPart}::${fk}`);
      if (byFm) return byFm;
    }

    return undefined;
  };

  return {
    byDeliveryId,
    byTTMemberTuple,
    byRekapMemberTuple,
    byFakturMuatanTuple,
    byRekapId,
    byNoRekapMuatan,
    byNoRekap,
    byTTMuatan,
    findForDelivery,
  };
}

/**
 * Build the display rows for Setoran Pengantaran Detail Panel & Laporan Pengantaran:
 * - Groups member rows belonging to a `Tanda Terima Rekap` into 1 compact row per `noTandaTerima`
 *   when:
 *     (a) none of its members have prior per-invoice payment activity (new or legacy unpaid muatan), OR
 *     (b) its saved settlements were committed via 1-row Rekap mode (`isTTRekapGrouped === true` or `isRekapGroup === true`).
 * - Matches saved records robustly by `deliveryId`, `rekapId`, `ttId`, `noTT`/`noTandaTerima`, and member keys
 *   so values (`Pending`, `Kredit`, `Tunai`, `Transfer`, `Cek`, `Aje`) NEVER reset to `0` on reload.
 * - Protects legacy Setoran Pengantaran rows that already have per-invoice settlements
 *   (`hasPaymentActivity && !isTTRekapGrouped && !isRekapGroup`) by keeping them expanded per-invoice untouched.
 * - Keeps `Tanda Terima Faktur` (satuan/pecahan), regular non-TT invoices, Faktur Menyusul,
 *   and Merged rows as individual per-invoice rows.
 */
export function buildDisplaySetoranPengantaranRows(params: {
  rawRows: readonly SetoranPengantaranItem[];
  deliveryMetaById: Record<string, DeliveryItem>;
  savedRowIds: ReadonlySet<string>;
  tandaTerimaList: readonly TandaTerimaItem[];
  allSavedSetoran?: readonly SetoranPengantaranItem[];
  rekapMap?: SetoranRekapMap;
}): {
  displayRows: DisplaySetoranPengantaranRow[];
  displaySavedIds: Set<string>;
} {
  const { rawRows, deliveryMetaById, savedRowIds, tandaTerimaList, allSavedSetoran, rekapMap } =
    params;
  const catalog = buildTandaTerimaRekapCatalog(tandaTerimaList);
  const savedIndex = allSavedSetoran ? buildSavedSetoranLookupIndex(allSavedSetoran) : null;
  const effectiveRekapMap = rekapMap ?? loadSetoranRekapMapFromStorage();

  // Pre-count unique fakturs per explicit noTandaTerima in rawRows as archived-TT fallback
  const peerFaktursByNoTT = new Map<string, Set<string>>();
  for (const row of rawRows) {
    const meta = deliveryMetaById[row.deliveryId];
    const ttKey = normInvoiceKey(meta?.noTandaTerima || row.noTT || row.noTandaTerima);
    if (!ttKey || ttKey === '-') continue;
    const set = peerFaktursByNoTT.get(ttKey) ?? new Set<string>();
    const fk = normInvoiceKey(row.noFaktur) || row.deliveryId;
    set.add(fk);
    if (Array.isArray(row.noFakturList)) {
      row.noFakturList.forEach((f) => {
        const nf = normInvoiceKey(f);
        if (nf) set.add(nf);
      });
    }
    peerFaktursByNoTT.set(ttKey, set);
  }
  const peerFakturCountByNoTT = new Map<string, number>();
  peerFaktursByNoTT.forEach((set, k) => peerFakturCountByNoTT.set(k, set.size));

  const rekapBuckets = new Map<
    string,
    { bucketKey: string; docInfo: TandaTerimaRekapDocInfo; rows: SetoranPengantaranItem[] }
  >();
  const nonRekapRows: DisplaySetoranPengantaranRow[] = [];
  const displaySavedIds = new Set<string>();

  for (const row of rawRows) {
    const meta = deliveryMetaById[row.deliveryId];
    // Never group Kanvas, Faktur Menyusul, or Merged supporting delivery rows
    if (
      isKanvasParentDelivery(meta) ||
      isFakturMenyusulDelivery(meta) ||
      isMergedDelivery(meta)
    ) {
      nonRekapRows.push(row);
      if (savedRowIds.has(row.deliveryId)) displaySavedIds.add(row.deliveryId);
      continue;
    }

    const docInfo = resolveRekapDocForRow(
      {
        deliveryId: row.deliveryId,
        noTandaTerima: meta?.noTandaTerima || row.noTandaTerima,
        noTT: row.noTT,
        tandaTerimaId: meta?.tandaTerimaId,
        ttId: row.ttId,
        rekapId: row.rekapId,
        isRekapGroup: row.isRekapGroup,
        isTTRekapGrouped: row.isTTRekapGrouped,
        noFakturList: row.noFakturList,
        noFaktur: row.noFaktur,
        noRekap: row.noRekap,
      },
      catalog,
      peerFakturCountByNoTT
    );

    if (!docInfo || !docInfo.isRekap) {
      nonRekapRows.push(row);
      if (savedRowIds.has(row.deliveryId)) displaySavedIds.add(row.deliveryId);
      continue;
    }

    // Scope bucket per muatan (tglMuat + pic + dTeam + rit) so multi-muatan views (e.g. Laporan)
    // never merge separate trips of the same Tanda Terima Rekap
    const bucketKey = makeRekapPengantaranBucketKey({
      noTT: docInfo.noTandaTerima,
      tglMuat: row.tglMuat,
      pic: row.pic,
      dTeam: row.dTeam,
      rit: row.rit,
    });

    const bucket = rekapBuckets.get(bucketKey);
    if (bucket) {
      bucket.rows.push(row);
    } else {
      rekapBuckets.set(bucketKey, { bucketKey, docInfo, rows: [row] });
    }
  }

  const collapsedRekapRows: DisplaySetoranPengantaranRow[] = [];

  rekapBuckets.forEach(({ bucketKey, docInfo, rows: rawMembers }) => {
    // Deduplicate: if both distributed member rows AND a legacy synthetic `tt-rekap-sp::...` / `rekap_...` doc
    // coexist in the same bucket, keep only the real member rows so totals are NEVER double-counted!
    const isSynthRow = (m: SetoranPengantaranItem) =>
      m.deliveryId.startsWith('tt-rekap-sp::') || m.deliveryId.startsWith('rekap_');
    const realMembers = rawMembers.filter((m) => !isSynthRow(m));
    const syntheticGroupRows = rawMembers.filter((m) => isSynthRow(m));
    const members = realMembers.length > 0 ? realMembers : syntheticGroupRows;

    // Requirement #2: Protect legacy Setoran Pengantaran rows that already have per-invoice settlements
    const hasLegacyPerInvoiceSettlement = members.some(
      (m) =>
        hasSetoranPengantaranPaymentActivity(m) &&
        m.isTTRekapGrouped !== true &&
        m.isRekapGroup !== true
    );

    if (hasLegacyPerInvoiceSettlement) {
      members.forEach((m) => {
        nonRekapRows.push(m);
        if (savedRowIds.has(m.deliveryId)) displaySavedIds.add(m.deliveryId);
      });
      return;
    }

    // Sort members deterministically by No Faktur ascending
    const sortedMembers = sortByNoRekapAndNoFaktur(members);
    const first = sortedMembers[0];
    const resolvedNoRekap =
      cleanStr(docInfo.noRekap) || cleanStr(first.noRekap) || '-';
    const canonicalRekapId =
      makeRekapRecordId(resolvedNoRekap, docInfo.noTandaTerima) ||
      `tt-rekap-sp::${bucketKey}`;
    const groupDeliveryId = `tt-rekap-sp::${bucketKey}`;

    let totalJumlah = 0;
    let totalPending = 0;
    let totalRetur = 0;
    let totalKredit = 0;
    let totalTunai = 0;
    let totalTransfer = 0;
    let totalCek = 0;
    let totalAje = 0;
    let latestTglSetor = '';
    let firstKas = '';
    let firstKetPending = '';
    let anyMemberSaved = false;

    const memberFaktursSet = new Set<string>();
    const memberDeliveryIds: string[] = [];
    const storeCandidates: string[] = [];

    sortedMembers.forEach((m) => {
      totalJumlah += Number(m.jumlah) || 0;
      totalPending += Number(m.pending) || 0;
      totalRetur += Number(m.retur) || 0;
      totalKredit += Number(m.kredit) || 0;
      totalTunai += Number(m.tunai) || 0;
      totalTransfer += Number(m.transfer) || 0;
      totalCek += Number(m.cek) || 0;
      totalAje += Number(m.aje) || 0;

      const normMemberDate = normalizeDateISO(m.tglSetor);
      if (normMemberDate && normMemberDate > latestTglSetor) latestTglSetor = normMemberDate;
      if (!firstKas && (m.kas || '').trim()) firstKas = m.kas.trim();
      if (!firstKetPending && (m.ketPending || '').trim()) {
        firstKetPending = m.ketPending.trim();
      }
      if (savedRowIds.has(m.deliveryId)) anyMemberSaved = true;

      if (isSynthRow(m) && Array.isArray(m.noFakturList) && m.noFakturList.length > 0) {
        m.noFakturList.forEach((f) => {
          if (f?.trim()) memberFaktursSet.add(f.trim());
        });
      } else if (m.noFaktur?.trim()) {
        memberFaktursSet.add(m.noFaktur.trim());
      }
      memberDeliveryIds.push(m.deliveryId);
      if (m.namaToko?.trim()) storeCandidates.push(m.namaToko.trim());
    });

    // Primary deterministic lookup from canonical `rekap_${noRekap}` map (anti-reset to 0!)
    const canonicalRec = findSetoranRekapRecord(effectiveRekapMap, {
      noRekap: resolvedNoRekap,
      noTandaTerima: docInfo.noTandaTerima,
      rekapId: canonicalRekapId,
      tglMuat: first.tglMuat,
      pic: first.pic,
      dTeam: first.dTeam,
      rit: first.rit,
    });
    const canonicalHasValues = Boolean(
      canonicalRec &&
        ((Number(canonicalRec.pending) || 0) !== 0 ||
          (Number(canonicalRec.retur) || 0) !== 0 ||
          (Number(canonicalRec.kredit) || 0) !== 0 ||
          (Number(canonicalRec.tunai) || 0) !== 0 ||
          (Number(canonicalRec.transfer) || 0) !== 0 ||
          (Number(canonicalRec.cek) || 0) !== 0 ||
          (Number(canonicalRec.aje) || 0) !== 0 ||
          (canonicalRec.kas || '').trim() !== '' ||
          (canonicalRec.ketPending || '').trim() !== '')
    );

    const hasMemberActivity =
      totalPending !== 0 ||
      totalRetur !== 0 ||
      totalKredit !== 0 ||
      totalTunai !== 0 ||
      totalTransfer !== 0 ||
      totalCek !== 0 ||
      totalAje !== 0;

    let effectiveMembers = sortedMembers;
    let hydratedFromCanonicalOrFallback = false;

    if (!hasMemberActivity && canonicalRec && canonicalHasValues) {
      // Hydrate directly from `rekap_${noRekap}` canonical snapshot so reload NEVER resets to 0
      totalPending = Math.max(0, Math.round(Number(canonicalRec.pending) || 0));
      totalRetur = Math.max(0, Math.round(Number(canonicalRec.retur) || 0));
      totalKredit = Math.max(0, Math.round(Number(canonicalRec.kredit) || 0));
      totalTunai = Math.max(0, Math.round(Number(canonicalRec.tunai) || 0));
      totalTransfer = Math.max(0, Math.round(Number(canonicalRec.transfer) || 0));
      totalCek = Math.max(0, Math.round(Number(canonicalRec.cek) || 0));
      totalAje = Math.round(Number(canonicalRec.aje) || 0);
      const normCanonDate = normalizeDateISO(canonicalRec.tglSetor);
      if (normCanonDate) latestTglSetor = normCanonDate;
      if (canonicalRec.kas?.trim()) firstKas = canonicalRec.kas.trim();
      if (canonicalRec.ketPending?.trim()) firstKetPending = canonicalRec.ketPending.trim();
      anyMemberSaved = true;
      hydratedFromCanonicalOrFallback = true;
    } else if (!hasMemberActivity && (syntheticGroupRows.length > 0 || savedIndex)) {
      const recoveredCandidates: SetoranPengantaranItem[] = [];
      if (syntheticGroupRows.length > 0) {
        recoveredCandidates.push(...syntheticGroupRows);
      } else if (savedIndex) {
        const muatanPart = makeRekapMuatanPart(first);
        const normRk = normInvoiceKey(resolvedNoRekap);
        const byCanonWithMuatan =
          savedIndex.byRekapId.get(`${canonicalRekapId.toLowerCase()}::${muatanPart}`) ?? [];
        const byRkMuatan =
          normRk && normRk !== '-'
            ? savedIndex.byNoRekapMuatan.get(`${normRk}::${muatanPart}`) ?? []
            : [];
        const byGroupId = savedIndex.byRekapId.get(groupDeliveryId.toLowerCase()) ?? [];
        const byTtM = savedIndex.byTTMuatan.get(bucketKey.toLowerCase()) ?? [];
        const firstNormMuat = normalizeDateISO(first.tglMuat);
        const byCanonBare =
          byCanonWithMuatan.length === 0 && byRkMuatan.length === 0
            ? (savedIndex.byRekapId.get(canonicalRekapId.toLowerCase()) ?? []).filter(
                (c) => !firstNormMuat || !c.tglMuat || normalizeDateISO(c.tglMuat) === firstNormMuat
              )
            : [];

        const seenRecIds = new Set<string>();
        for (const cand of [
          ...byCanonWithMuatan,
          ...byRkMuatan,
          ...byGroupId,
          ...byTtM,
          ...byCanonBare,
        ]) {
          const cid = cand.deliveryId || cand.id;
          if (seenRecIds.has(cid)) continue;
          seenRecIds.add(cid);
          recoveredCandidates.push(cand);
        }
      }

      // Prefer synthetic group records if present; otherwise sum matching member records for this rekap+muatan
      const synthCands = recoveredCandidates.filter((c) => isSynthRow(c));
      const activeCands = synthCands.length > 0 ? synthCands : recoveredCandidates;
      const candHasActivity = activeCands.some((c) => hasSetoranPengantaranPaymentActivity(c));

      if (candHasActivity) {
        totalPending = 0;
        totalRetur = 0;
        totalKredit = 0;
        totalTunai = 0;
        totalTransfer = 0;
        totalCek = 0;
        totalAje = 0;
        activeCands.forEach((c) => {
          totalPending += Number(c.pending) || 0;
          totalRetur += Number(c.retur) || 0;
          totalKredit += Number(c.kredit) || 0;
          totalTunai += Number(c.tunai) || 0;
          totalTransfer += Number(c.transfer) || 0;
          totalCek += Number(c.cek) || 0;
          totalAje += Number(c.aje) || 0;
          const normCandDate = normalizeDateISO(c.tglSetor);
          if (normCandDate && normCandDate > latestTglSetor) latestTglSetor = normCandDate;
          if (!firstKas && (c.kas || '').trim()) firstKas = c.kas.trim();
          if (!firstKetPending && (c.ketPending || '').trim()) {
            firstKetPending = c.ketPending.trim();
          }
        });
        anyMemberSaved = true;
        hydratedFromCanonicalOrFallback = true;
      }
    }

    const memberFakturs = Array.from(memberFaktursSet).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    const resolvedFakturCount =
      realMembers.length > 0
        ? realMembers.length
        : Math.max(memberFakturs.length, docInfo.totalFakturInDoc, 1);

    // Prefer Tanda Terima recipient store(s) when available, falling back to member Delivery stores
    const { summary: storeSummary, uniqueStores } = formatRekapStoreSummary(
      docInfo.allStores.length > 0 ? docInfo.allStores : storeCandidates
    );

    const resolvedDivisi =
      cleanStr(first.divisi) || cleanStr(docInfo.divisi) || '-';

    if (anyMemberSaved) {
      displaySavedIds.add(groupDeliveryId);
      displaySavedIds.add(canonicalRekapId);
    }

    const displayRow: DisplaySetoranPengantaranRow = {
      id: first.id,
      deliveryId: groupDeliveryId,
      tglSetor: normalizeDateISO(latestTglSetor || first.tglSetor) || '',
      tglMuat: normalizeDateISO(first.tglMuat) || first.tglMuat,
      pic: first.pic,
      dTeam: first.dTeam,
      rit: first.rit,
      divisi: resolvedDivisi,
      noRekap: resolvedNoRekap,
      noFaktur: docInfo.noTandaTerima,
      noTandaTerima: docInfo.noTandaTerima,
      noTT: docInfo.noTandaTerima,
      ttId: docInfo.ttId,
      rekapId: canonicalRekapId,
      noFakturList: memberFakturs,
      namaToko: storeSummary,
      jumlah: totalJumlah,
      pending: totalPending,
      retur: totalRetur,
      kredit: totalKredit,
      tunai: totalTunai,
      transfer: totalTransfer,
      cek: totalCek,
      aje: totalAje,
      kas: firstKas,
      ketPending: firstKetPending,
      ...(first.cabang ? { cabang: first.cabang } : {}),
      ...(effectiveMembers.some((m) => m.isLintasCabang) || canonicalRec?.isLintasCabang
        ? {
            isLintasCabang: true,
            cabangAsal:
              effectiveMembers.find((m) => m.cabangAsal)?.cabangAsal ||
              canonicalRec?.cabangAsal,
            cabangPenyetor:
              effectiveMembers.find((m) => m.cabangPenyetor)?.cabangPenyetor ||
              canonicalRec?.cabangPenyetor,
          }
        : {}),
      isTTRekapGrouped: true,
      isRekapGroup: true,
      isTTRekapGroup: true,
      fakturCount: resolvedFakturCount,
      memberFakturs,
      memberDeliveryIds,
      memberRows: effectiveMembers,
      allStoresLabel: uniqueStores.join(', '),
    };

    // Keep in-memory memberRows aligned with hydrated canonical totals so subsequent Edit -> Save is 100% consistent
    if (hydratedFromCanonicalOrFallback && effectiveMembers.length > 0) {
      displayRow.memberRows = distributeSetoranPengantaranToMembers(
        displayRow,
        displayRow.tglSetor,
        {
          tglMuat: displayRow.tglMuat,
          pic: displayRow.pic,
          dTeam: displayRow.dTeam,
          rit: displayRow.rit,
        }
      );
    }

    collapsedRekapRows.push(displayRow);
  });

  return {
    displayRows: sortByNoRekapAndNoFaktur([...nonRekapRows, ...collapsedRekapRows]),
    displaySavedIds,
  };
}

/**
 * Build a compact canonical `SetoranRekapRecord` keyed by `rekap_${noRekap}` for a Rekap Gabungan row.
 */
export function buildSetoranRekapRecordFromDisplayRow(
  groupRow: DisplaySetoranPengantaranRow,
  fallbackDate: string,
  muatanFallback: { tglMuat: string; pic: string; dTeam: string; rit: string }
): SetoranRekapRecord {
  const cleanNoTT = (groupRow.noTT || groupRow.noTandaTerima || groupRow.noFaktur || '').trim();
  const cleanNoRekap = cleanStr(groupRow.noRekap) || '-';
  const rekapId =
    makeRekapRecordId(cleanNoRekap, cleanNoTT) ||
    (groupRow.rekapId || '').trim() ||
    groupRow.deliveryId;
  const tglMuat = normalizeDateISO(groupRow.tglMuat || muatanFallback.tglMuat);
  const pic = groupRow.pic || muatanFallback.pic;
  const dTeam = groupRow.dTeam || muatanFallback.dTeam;
  const rit = groupRow.rit || muatanFallback.rit;
  const entryKey = makeRekapMapEntryKey(rekapId, { tglMuat, pic, dTeam, rit });

  return {
    rekapId,
    entryKey,
    noRekap: cleanNoRekap,
    noTandaTerima: cleanNoTT,
    ttId: (groupRow.ttId || '').trim() || `tt-doc::${normInvoiceKey(cleanNoTT)}`,
    tglSetor: normalizeDateISO(groupRow.tglSetor) || normalizeDateISO(fallbackDate) || '',
    tglMuat,
    pic,
    dTeam,
    rit,
    divisi: groupRow.divisi || '-',
    namaToko: groupRow.namaToko || '-',
    jumlah: Math.max(0, Math.round(Number(groupRow.jumlah) || 0)),
    fakturCount:
      groupRow.fakturCount ||
      groupRow.memberRows?.length ||
      groupRow.memberFakturs?.length ||
      1,
    pending: Math.max(0, Math.round(Number(groupRow.pending) || 0)),
    retur: Math.max(0, Math.round(Number(groupRow.retur) || 0)),
    kredit: Math.max(0, Math.round(Number(groupRow.kredit) || 0)),
    tunai: Math.max(0, Math.round(Number(groupRow.tunai) || 0)),
    transfer: Math.max(0, Math.round(Number(groupRow.transfer) || 0)),
    cek: Math.max(0, Math.round(Number(groupRow.cek) || 0)),
    aje: Math.round(Number(groupRow.aje) || 0),
    kas: (groupRow.kas || '').trim(),
    ketPending: (groupRow.ketPending || '').trim(),
    ...(groupRow.cabang ? { cabang: groupRow.cabang } : {}),
    ...(groupRow.isLintasCabang
      ? {
          isLintasCabang: true,
          cabangAsal: groupRow.cabangAsal,
          cabangPenyetor: groupRow.cabangPenyetor,
        }
      : {}),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Exact waterfall distributor for a 1-row Tanda Terima Rekap settlement in Setoran Pengantaran.
 * Guarantees:
 * 1. Exact column conservation: sum(child[field]) === group[field] for every field.
 * 2. Exact zero-saldo guarantee: if group Saldo === 0, EVERY child row has computeSetoranSaldo(child) === 0.
 * 3. Every child retains its real `deliveryId`, `noFaktur`, `jumlah`, and carries ultra-lean consistent Rekap keys
 *    (`isTTRekapGrouped: true`, `isRekapGroup: true`, `rekapId: 'rekap_${noRekap}'`, `ttId`, `noTT`, `noTandaTerima`)
 *    plus `tglSetor` on every member — WITHOUT duplicating `noFakturList` arrays across dozens of members!
 */
export function distributeSetoranPengantaranToMembers(
  groupRow: DisplaySetoranPengantaranRow,
  fallbackDate: string,
  muatanFallback: { tglMuat: string; pic: string; dTeam: string; rit: string }
): SetoranPengantaranItem[] {
  const members = groupRow.memberRows ?? [];
  const cleanNoTT = (groupRow.noTT || groupRow.noTandaTerima || groupRow.noFaktur || '').trim();
  const resolvedNoRekap =
    cleanStr(groupRow.noRekap) || cleanStr(members[0]?.noRekap) || '-';
  const resolvedRekapId =
    makeRekapRecordId(resolvedNoRekap, cleanNoTT) ||
    (groupRow.rekapId || '').trim() ||
    makeRekapPengantaranGroupId({
      noTT: cleanNoTT,
      tglMuat: groupRow.tglMuat || muatanFallback.tglMuat,
      pic: groupRow.pic || muatanFallback.pic,
      dTeam: groupRow.dTeam || muatanFallback.dTeam,
      rit: groupRow.rit || muatanFallback.rit,
    });
  const resolvedTtId =
    (groupRow.ttId || '').trim() || `tt-doc::${normInvoiceKey(cleanNoTT)}`;

  if (members.length === 0) {
    const {
      isTTRekapGroup: _g,
      fakturCount: _fc,
      memberFakturs: _mf,
      memberDeliveryIds: _md,
      memberRows: _mr,
      allStoresLabel: _asl,
      noFakturList: _nfl,
      ...baseRow
    } = groupRow;
    return [
      {
        ...baseRow,
        noRekap: resolvedNoRekap,
        tglSetor: normalizeDateISO(groupRow.tglSetor) || normalizeDateISO(fallbackDate) || '',
        tglMuat: normalizeDateISO(baseRow.tglMuat || muatanFallback.tglMuat),
        isTTRekapGrouped: true,
        isRekapGroup: true,
        rekapId: resolvedRekapId,
        ttId: resolvedTtId,
        noTT: cleanNoTT,
        noTandaTerima: cleanNoTT,
      },
    ];
  }

  const pending = Math.max(0, Math.round(Number(groupRow.pending) || 0));
  const retur = Math.max(0, Math.round(Number(groupRow.retur) || 0));
  const kredit = Math.max(0, Math.round(Number(groupRow.kredit) || 0));
  const tunai = Math.max(0, Math.round(Number(groupRow.tunai) || 0));
  const transfer = Math.max(0, Math.round(Number(groupRow.transfer) || 0));
  const cek = Math.max(0, Math.round(Number(groupRow.cek) || 0));
  const aje = Math.round(Number(groupRow.aje) || 0);
  const cleanKas = (groupRow.kas || '').trim();
  const cleanKetPending = (groupRow.ketPending || '').trim();

  const sortedMembers = sortByNoRekapAndNoFaktur(members);

  const allocs = sortedMembers.map(() => ({
    pending: 0,
    retur: 0,
    kredit: 0,
    tunai: 0,
    transfer: 0,
    cek: 0,
    aje: 0,
  }));

  const caps = sortedMembers.map((m) => Math.max(0, Math.round(Number(m.jumlah) || 0)));
  let lastPositiveIdx = sortedMembers.length - 1;
  for (let i = sortedMembers.length - 1; i >= 0; i -= 1) {
    if (caps[i] > 0) {
      lastPositiveIdx = i;
      break;
    }
  }

  // Handle negative Aje by expanding capacity on the last positive member so saldo balances to exact 0
  if (aje < 0) {
    allocs[lastPositiveIdx].aje = aje;
    caps[lastPositiveIdx] += -aje;
  }

  type PosField = 'tunai' | 'transfer' | 'cek' | 'retur' | 'aje' | 'kredit' | 'pending';
  const fieldOrder: { key: PosField; amount: number }[] = [
    { key: 'tunai', amount: tunai },
    { key: 'transfer', amount: transfer },
    { key: 'cek', amount: cek },
    { key: 'retur', amount: retur },
    ...(aje > 0 ? [{ key: 'aje' as const, amount: aje }] : []),
    { key: 'kredit', amount: kredit },
    { key: 'pending', amount: pending },
  ];

  const remainingCap = [...caps];

  for (const { key, amount } of fieldOrder) {
    let rem = amount;
    if (rem <= 0) continue;

    for (let i = 0; i < sortedMembers.length && rem > 0; i += 1) {
      const take = Math.min(rem, remainingCap[i]);
      if (take > 0) {
        allocs[i][key] += take;
        remainingCap[i] -= take;
        rem -= take;
      }
    }

    // Any over-payment overflow lands on lastPositiveIdx so field sums remain 100% exact
    if (rem > 0) {
      allocs[lastPositiveIdx][key] += rem;
    }
  }

  const fallbackMemberDate =
    normalizeDateISO(sortedMembers.find((m) => m.tglSetor?.trim())?.tglSetor) || '';
  const resolvedGroupDate =
    normalizeDateISO(groupRow.tglSetor) || normalizeDateISO(fallbackDate) || fallbackMemberDate;

  return sortedMembers.map((member, idx) => {
    const a = allocs[idx];
    const { noFakturList: _dropList, ...leanMember } = member;

    return {
      ...leanMember,
      noRekap: cleanStr(member.noRekap) || resolvedNoRekap,
      tglSetor:
        resolvedGroupDate ||
        normalizeDateISO(member.tglSetor) ||
        normalizeDateISO(fallbackDate) ||
        '',
      tglMuat: normalizeDateISO(member.tglMuat || muatanFallback.tglMuat),
      pic: member.pic || muatanFallback.pic,
      dTeam: member.dTeam || muatanFallback.dTeam,
      rit: member.rit || muatanFallback.rit,
      pending: a.pending,
      retur: a.retur,
      kredit: a.kredit,
      tunai: a.tunai,
      transfer: a.transfer,
      cek: a.cek,
      aje: a.aje,
      kas: cleanKas,
      ketPending: a.pending > 0 || pending === 0 ? cleanKetPending : '',
      ...(groupRow.cabang ? { cabang: groupRow.cabang } : member.cabang ? { cabang: member.cabang } : {}),
      ...(groupRow.isLintasCabang
        ? {
            isLintasCabang: true,
            cabangAsal: groupRow.cabangAsal,
            cabangPenyetor: groupRow.cabangPenyetor,
          }
        : {}),
      isTTRekapGrouped: true,
      isRekapGroup: true,
      rekapId: resolvedRekapId,
      ttId: resolvedTtId,
      noTT: cleanNoTT || member.noTT || member.noTandaTerima,
      noTandaTerima: cleanNoTT || member.noTandaTerima,
    };
  });
}

/**
 * Group eligible Credit candidates for Setoran Penagihan (`AddSetoranPenagihanDrawer`):
 * - Combines Credit invoices belonging to the same `Tanda Terima Rekap` into 1 compact candidate
 *   (unless legacy per-invoice Setoran Penagihan payments already exist on that Rekap).
 * - Keeps `Tanda Terima Faktur` (satuan/pecahan) and regular non-TT invoices as individual rows.
 */
export function buildGroupedPenagihanCreditCandidates(
  baseCandidates: readonly CreditInvoiceCandidate[],
  existingPenagihan: readonly SetoranPenagihanItem[],
  tandaTerimaList: readonly TandaTerimaItem[]
): CreditInvoiceCandidate[] {
  const catalog = buildTandaTerimaRekapCatalog(tandaTerimaList);

  // Detect any TT Rekap that already has legacy per-invoice payments in Setoran Penagihan
  const legacyPaidRekapKeys = new Set<string>();
  for (const pg of existingPenagihan) {
    if (pg.isTTRekapGrouped === true) continue;
    if (computePelunasanTotal(pg) <= 0) continue;
    const doc = resolveRekapDocForRow(
      {
        noTandaTerima: pg.noTandaTerima,
        noFaktur: pg.noFaktur,
        noRekap: pg.noRekap,
      },
      catalog
    );
    if (doc && doc.isRekap) {
      legacyPaidRekapKeys.add(doc.groupKey);
    }
  }

  const rekapGroups = new Map<
    string,
    { docInfo: TandaTerimaRekapDocInfo; members: CreditInvoiceCandidate[] }
  >();
  const singleCandidates: CreditInvoiceCandidate[] = [];

  for (const cand of baseCandidates) {
    const docInfo = resolveRekapDocForRow(
      {
        noTandaTerima: cand.noTandaTerima,
        noFaktur: cand.noFaktur,
        noRekap: cand.noRekap,
      },
      catalog
    );

    if (!docInfo || !docInfo.isRekap || legacyPaidRekapKeys.has(docInfo.groupKey)) {
      singleCandidates.push(cand);
      continue;
    }

    const bucket = rekapGroups.get(docInfo.groupKey);
    if (bucket) {
      bucket.members.push(cand);
    } else {
      rekapGroups.set(docInfo.groupKey, { docInfo, members: [cand] });
    }
  }

  const groupedCandidates: CreditInvoiceCandidate[] = [];

  rekapGroups.forEach(({ docInfo, members }) => {
    const sortedMembers = sortByNoRekapAndNoFaktur(members);
    const nominalKredit = sortedMembers.reduce((s, m) => s + (Number(m.nominalKredit) || 0), 0);
    const totalDilunasi = sortedMembers.reduce((s, m) => s + (Number(m.totalDilunasi) || 0), 0);
    const sisaKredit = sortedMembers.reduce((s, m) => s + (Number(m.sisaKredit) || 0), 0);

    const first = sortedMembers[0];
    const { summary: storeSummary } = formatRekapStoreSummary(
      docInfo.allStores.length > 0 ? docInfo.allStores : sortedMembers.map((m) => m.namaToko)
    );
    const latestTglKredit = sortedMembers
      .map((m) => m.tglKredit || '')
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a))[0] || first.tglKredit;

    const earliestTglFaktur = sortedMembers
      .map((m) => m.tglFaktur || '')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))[0] || first.tglFaktur || '';

    const memberFakturs = sortedMembers
      .map((m) => m.noFaktur?.trim())
      .filter((f): f is string => Boolean(f));

    const crossMember = sortedMembers.find((m) => m.isLintasCabang);
    groupedCandidates.push({
      deliveryId: `tt-rekap-pg::${docInfo.groupKey}`,
      divisi: cleanStr(first.divisi) || cleanStr(docInfo.divisi) || '-',
      noRekap: cleanStr(docInfo.noRekap) || cleanStr(first.noRekap) || '-',
      noFaktur: docInfo.noTandaTerima,
      noTandaTerima: docInfo.noTandaTerima,
      tglFaktur: earliestTglFaktur,
      namaToko: storeSummary !== '-' ? storeSummary : docInfo.storeSummary,
      tglKredit: latestTglKredit,
      picPengantaran: first.picPengantaran,
      nominalKredit,
      totalDilunasi,
      sisaKredit,
      cabang: first.cabang,
      ...(crossMember
        ? {
            isLintasCabang: true,
            cabangAsal: crossMember.cabangAsal,
          }
        : {}),
      isTTRekap: true,
      fakturCount: sortedMembers.length,
      memberFakturs,
      memberCredits: sortedMembers,
    });
  });

  return [...groupedCandidates, ...singleCandidates];
}

/**
 * Exact waterfall distributor for a 1-row Tanda Terima Rekap payment in Setoran Penagihan.
 * Creates/updates child SetoranPenagihanItem rows for ALL member credits in the Rekap group
 * so partial installments, subsequent edits, Laporan LK, Kas, and Tutup Buku remain 100% exact.
 */
export function distributeSetoranPenagihanToMembers(params: {
  members: readonly {
    id?: string;
    deliveryId: string;
    divisi: string;
    noRekap: string;
    noFaktur: string;
    tglFaktur?: string;
    namaToko: string;
    kreditAwal: number;
    sisaSebelumSetor: number;
    saldoAwalPeriode?: string;
    tutupBukuAt?: string;
    cabang?: import('../data/masterDataStorage').CabangWilayah;
  }[];
  rekapGroupId: string;
  noTandaTerima: string;
  tglSetor: string;
  pic: string;
  kas: string;
  keterangan: string;
  retur: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  cabang?: import('../data/masterDataStorage').CabangWilayah;
  isLintasCabang?: boolean;
  cabangAsal?: import('../data/masterDataStorage').CabangWilayah;
  cabangPenyetor?: import('../data/masterDataStorage').CabangWilayah;
}): SetoranPenagihanItem[] {
  const sortedMembers = sortByNoRekapAndNoFaktur([...params.members]);
  if (sortedMembers.length === 0) return [];

  const retur = Math.max(0, Math.round(Number(params.retur) || 0));
  const tunai = Math.max(0, Math.round(Number(params.tunai) || 0));
  const transfer = Math.max(0, Math.round(Number(params.transfer) || 0));
  const cek = Math.max(0, Math.round(Number(params.cek) || 0));
  const aje = Math.round(Number(params.aje) || 0);

  const allocs = sortedMembers.map(() => ({
    retur: 0,
    tunai: 0,
    transfer: 0,
    cek: 0,
    aje: 0,
  }));

  const caps = sortedMembers.map((m) => Math.max(0, Math.round(Number(m.sisaSebelumSetor) || 0)));
  let lastPositiveIdx = sortedMembers.length - 1;
  for (let i = sortedMembers.length - 1; i >= 0; i -= 1) {
    if (caps[i] > 0) {
      lastPositiveIdx = i;
      break;
    }
  }

  if (aje < 0) {
    allocs[lastPositiveIdx].aje = aje;
    caps[lastPositiveIdx] += -aje;
  }

  type PgPosField = 'tunai' | 'transfer' | 'cek' | 'retur' | 'aje';
  const fieldOrder: { key: PgPosField; amount: number }[] = [
    { key: 'tunai', amount: tunai },
    { key: 'transfer', amount: transfer },
    { key: 'cek', amount: cek },
    { key: 'retur', amount: retur },
    ...(aje > 0 ? [{ key: 'aje' as const, amount: aje }] : []),
  ];

  const remainingCap = [...caps];

  for (const { key, amount } of fieldOrder) {
    let rem = amount;
    if (rem <= 0) continue;

    for (let i = 0; i < sortedMembers.length && rem > 0; i += 1) {
      const take = Math.min(rem, remainingCap[i]);
      if (take > 0) {
        allocs[i][key] += take;
        remainingCap[i] -= take;
        rem -= take;
      }
    }

    if (rem > 0) {
      allocs[lastPositiveIdx][key] += rem;
    }
  }

  return sortedMembers.map((m, idx) => {
    const a = allocs[idx];
    const jumlahDisetor = a.retur + a.tunai + a.transfer + a.cek + a.aje;
    const sisaTagihan = Math.max(0, Math.round(Number(m.sisaSebelumSetor) || 0));

    return {
      id: m.id || generateId('spg'),
      deliveryId: m.deliveryId,
      divisi: m.divisi,
      tglSetor: params.tglSetor,
      tglFaktur: m.tglFaktur || '',
      pic: params.pic.trim() || '-',
      kas: params.kas.trim(),
      noRekap: m.noRekap,
      noFaktur: m.noFaktur,
      namaToko: m.namaToko,
      kreditAwal: Math.max(0, Math.round(Number(m.kreditAwal) || 0)),
      sisaSebelumSetor: sisaTagihan,
      retur: a.retur,
      tunai: a.tunai,
      transfer: a.transfer,
      cek: a.cek,
      aje: a.aje,
      jumlahDisetor,
      saldoAkhir: sisaTagihan - jumlahDisetor,
      keterangan: params.keterangan.trim(),
      noTandaTerima: params.noTandaTerima.trim(),
      isTTRekapGrouped: true,
      rekapGroupId: params.rekapGroupId,
      ...(params.cabang || m.cabang ? { cabang: params.cabang || m.cabang } : {}),
      ...(params.isLintasCabang
        ? {
            isLintasCabang: true,
            cabangAsal: params.cabangAsal,
            cabangPenyetor: params.cabangPenyetor,
          }
        : {}),
      ...(m.saldoAwalPeriode ? { saldoAwalPeriode: m.saldoAwalPeriode } : {}),
      ...(m.tutupBukuAt ? { tutupBukuAt: m.tutupBukuAt } : {}),
    };
  });
}

/**
 * Build compact display rows for Setoran Penagihan Table:
 * - Groups all rows saved via 1-row Rekap (`isTTRekapGrouped === true`) by `rekapGroupId`
 *   (or fallback `noTandaTerima + tglSetor + pic`) into 1 compact row.
 * - Groups legacy unpaid rows belonging to a `Tanda Terima Rekap` (all member rows have 0 paid)
 *   into 1 compact row.
 * - Protects legacy settled Setoran Penagihan rows (`paid > 0 && !isTTRekapGrouped`) by keeping
 *   them as individual per-invoice rows untouched.
 */
export function buildDisplaySetoranPenagihanRows(
  items: readonly SetoranPenagihanItem[],
  tandaTerimaList: readonly TandaTerimaItem[]
): DisplaySetoranPenagihanRow[] {
  const catalog = buildTandaTerimaRekapCatalog(tandaTerimaList);

  const groupedBuckets = new Map<
    string,
    {
      rekapGroupId: string;
      noTandaTerima: string;
      docInfo: TandaTerimaRekapDocInfo | null;
      rows: SetoranPenagihanItem[];
    }
  >();
  const legacyCandidateBuckets = new Map<
    string,
    {
      docInfo: TandaTerimaRekapDocInfo;
      rows: SetoranPenagihanItem[];
    }
  >();
  const singleRows: DisplaySetoranPenagihanRow[] = [];

  for (const row of items) {
    if (row.isTTRekapGrouped === true) {
      const ttKey = normInvoiceKey(row.noTandaTerima);
      const docInfo = ttKey ? catalog.byNoTT.get(ttKey) ?? null : null;
      const groupId =
        row.rekapGroupId?.trim() ||
        `legacy-grp::${ttKey || normInvoiceKey(row.noFaktur)}::${row.tglSetor}::${row.pic.trim().toLowerCase()}`;
      const bucket = groupedBuckets.get(groupId);
      if (bucket) {
        bucket.rows.push(row);
      } else {
        groupedBuckets.set(groupId, {
          rekapGroupId: groupId,
          noTandaTerima: (row.noTandaTerima || docInfo?.noTandaTerima || row.noFaktur).trim(),
          docInfo,
          rows: [row],
        });
      }
      continue;
    }

    // Legacy row (not explicitly isTTRekapGrouped)
    const docInfo = resolveRekapDocForRow(
      {
        noTandaTerima: row.noTandaTerima,
        noFaktur: row.noFaktur,
        noRekap: row.noRekap,
      },
      catalog
    );

    if (!docInfo || !docInfo.isRekap) {
      singleRows.push(row);
      continue;
    }

    const legacyKey = `${docInfo.groupKey}::${row.tglSetor}::${(row.pic || '').trim().toLowerCase()}`;
    const bucket = legacyCandidateBuckets.get(legacyKey);
    if (bucket) {
      bucket.rows.push(row);
    } else {
      legacyCandidateBuckets.set(legacyKey, { docInfo, rows: [row] });
    }
  }

  // Evaluate legacy buckets: ONLY collapse if ZERO rows in the bucket have prior payment activity
  legacyCandidateBuckets.forEach(({ docInfo, rows: members }, legacyKey) => {
    const hasAnyLegacyPayment = members.some((m) => computePelunasanTotal(m) !== 0);
    if (hasAnyLegacyPayment) {
      members.forEach((m) => singleRows.push(m));
      return;
    }

    groupedBuckets.set(`legacy-unpaid::${legacyKey}`, {
      rekapGroupId: `legacy-unpaid::${legacyKey}`,
      noTandaTerima: docInfo.noTandaTerima,
      docInfo,
      rows: members,
    });
  });

  const compactRows: DisplaySetoranPenagihanRow[] = [];

  groupedBuckets.forEach(({ rekapGroupId, noTandaTerima, docInfo, rows: members }) => {
    const sortedMembers = sortByNoRekapAndNoFaktur(members);
    const first = sortedMembers[0];

    let kreditAwal = 0;
    let sisaSebelumSetor = 0;
    let retur = 0;
    let tunai = 0;
    let transfer = 0;
    let cek = 0;
    let aje = 0;

    const memberFakturs: string[] = [];
    const memberRowIds: string[] = [];
    const storeCandidates: string[] = [];
    let firstKas = '';
    let firstKet = '';

    sortedMembers.forEach((m) => {
      kreditAwal += Number(m.kreditAwal) || 0;
      sisaSebelumSetor += getPenagihanTagihanNominal(m);
      retur += Number(m.retur) || 0;
      tunai += Number(m.tunai) || 0;
      transfer += Number(m.transfer) || 0;
      cek += Number(m.cek) || 0;
      aje += Number(m.aje) || 0;

      if (m.noFaktur?.trim()) memberFakturs.push(m.noFaktur.trim());
      memberRowIds.push(m.id);
      if (m.namaToko?.trim()) storeCandidates.push(m.namaToko.trim());
      if (!firstKas && (m.kas || '').trim()) firstKas = m.kas.trim();
      if (!firstKet && (m.keterangan || '').trim()) firstKet = m.keterangan!.trim();
    });

    const jumlahDisetor = retur + tunai + transfer + cek + aje;
    const { summary: storeSummary, uniqueStores } = formatRekapStoreSummary(
      docInfo && docInfo.allStores.length > 0 ? docInfo.allStores : storeCandidates
    );

    const earliestTglFaktur = sortedMembers
      .map((m) => m.tglFaktur || '')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))[0] || first.tglFaktur || '';

    compactRows.push({
      id: `tt-rekap-pg-row::${rekapGroupId}`,
      deliveryId: `tt-rekap-pg::${rekapGroupId}`,
      divisi: cleanStr(first.divisi) || cleanStr(docInfo?.divisi) || '-',
      tglSetor: first.tglSetor,
      tglFaktur: earliestTglFaktur,
      pic: first.pic,
      kas: firstKas,
      noRekap: cleanStr(docInfo?.noRekap) || cleanStr(first.noRekap) || '-',
      noFaktur: noTandaTerima,
      noTandaTerima,
      namaToko: storeSummary,
      kreditAwal,
      sisaSebelumSetor,
      retur,
      tunai,
      transfer,
      cek,
      aje,
      jumlahDisetor,
      saldoAkhir: sisaSebelumSetor - jumlahDisetor,
      keterangan: firstKet,
      ...(first.cabang ? { cabang: first.cabang } : {}),
      ...(sortedMembers.some((m) => m.isLintasCabang)
        ? {
            isLintasCabang: true,
            cabangAsal: sortedMembers.find((m) => m.cabangAsal)?.cabangAsal,
            cabangPenyetor: sortedMembers.find((m) => m.cabangPenyetor)?.cabangPenyetor,
          }
        : {}),
      isTTRekapGrouped: true,
      rekapGroupId,
      isTTRekapGroup: true,
      fakturCount: sortedMembers.length,
      memberFakturs,
      memberRowIds,
      memberRows: sortedMembers,
      allStoresLabel: uniqueStores.join(', '),
    });
  });

  return [...compactRows, ...singleRows];
}

/**
 * Expand a DisplaySetoranPenagihanRow back into storage-ready SetoranPenagihanItem[] rows on Save.
 */
export function expandDisplaySetoranPenagihanRow(
  displayRow: DisplaySetoranPenagihanRow
): SetoranPenagihanItem[] {
  const retur = Math.max(0, Math.round(Number(displayRow.retur) || 0));
  const tunai = Math.max(0, Math.round(Number(displayRow.tunai) || 0));
  const transfer = Math.max(0, Math.round(Number(displayRow.transfer) || 0));
  const cek = Math.max(0, Math.round(Number(displayRow.cek) || 0));
  const aje = Math.round(Number(displayRow.aje) || 0);

  if (!displayRow.isTTRekapGroup || !displayRow.memberRows || displayRow.memberRows.length === 0) {
    const jumlahTagihan = getPenagihanTagihanNominal(displayRow);
    const jumlahDisetor = retur + tunai + transfer + cek + aje;
    return [
      {
        ...displayRow,
        pic: (displayRow.pic || '').trim() || '-',
        kas: (displayRow.kas || '').trim(),
        keterangan: (displayRow.keterangan || '').trim(),
        retur,
        tunai,
        transfer,
        cek,
        aje,
        jumlahDisetor,
        saldoAkhir: jumlahTagihan - jumlahDisetor,
      },
    ];
  }

  const groupId =
    displayRow.rekapGroupId && !displayRow.rekapGroupId.startsWith('legacy-unpaid::')
      ? displayRow.rekapGroupId
      : generateId('spg-grp');

  const fallbackPgDate =
    displayRow.tglSetor?.trim() ||
    displayRow.memberRows.find((m) => m.tglSetor?.trim())?.tglSetor?.trim() ||
    '';

  return distributeSetoranPenagihanToMembers({
    members: displayRow.memberRows.map((m) => ({
      id: m.id,
      deliveryId: m.deliveryId,
      divisi: m.divisi,
      noRekap: m.noRekap,
      noFaktur: m.noFaktur,
      tglFaktur: m.tglFaktur,
      namaToko: m.namaToko,
      kreditAwal: m.kreditAwal,
      sisaSebelumSetor: getPenagihanTagihanNominal(m),
      saldoAwalPeriode: m.saldoAwalPeriode,
      tutupBukuAt: m.tutupBukuAt,
      cabang: m.cabang,
    })),
    rekapGroupId: groupId,
    noTandaTerima: (displayRow.noTandaTerima || displayRow.noFaktur).trim(),
    tglSetor: fallbackPgDate,
    pic: displayRow.pic,
    kas: displayRow.kas,
    keterangan: displayRow.keterangan || '',
    retur,
    tunai,
    transfer,
    cek,
    aje,
    cabang: displayRow.cabang,
    isLintasCabang: displayRow.isLintasCabang,
    cabangAsal: displayRow.cabangAsal,
    cabangPenyetor: displayRow.cabangPenyetor,
  });
}
