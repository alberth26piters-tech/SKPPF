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
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import { detectTandaTerimaJenis, TandaTerimaItem } from '../types/tandaTerima';
import { generateId } from './format';
import { normInvoiceKey } from './partialInvoice';
import { sortByNoRekapAndNoFaktur } from './sortSetoran';

export interface TandaTerimaRekapDocInfo {
  groupKey: string;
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

    const info: TandaTerimaRekapDocInfo = {
      groupKey,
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
    noTandaTerima?: string;
    tandaTerimaId?: string;
    noFaktur?: string;
    noRekap?: string;
  },
  catalog: TandaTerimaRekapCatalog,
  peerFakturCountByNoTT?: ReadonlyMap<string, number>
): TandaTerimaRekapDocInfo | null {
  if (row.tandaTerimaId) {
    const byId = catalog.byTTId.get(row.tandaTerimaId);
    if (byId) return byId.isRekap ? byId : null;
  }

  const ttKey = normInvoiceKey(row.noTandaTerima);
  if (ttKey && ttKey !== '-') {
    const byNo = catalog.byNoTT.get(ttKey);
    if (byNo) return byNo.isRekap ? byNo : null;
    // Fallback if TT record was archived/deleted but row carries noTandaTerima + (noRekap or >1 sibling fakturs)
    const rk = cleanStr(row.noRekap);
    const peerCount = peerFakturCountByNoTT?.get(ttKey) ?? 0;
    if (rk || peerCount > 1) {
      return {
        groupKey: ttKey,
        noTandaTerima: (row.noTandaTerima || '').trim(),
        isRekap: true,
        divisi: '-',
        noRekap: rk || '-',
        storeSummary: '-',
        allStores: [],
        memberFakturs: row.noFaktur ? [row.noFaktur.trim()] : [],
        totalFakturInDoc: Math.max(1, peerCount),
      };
    }
    return null;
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
 * Build the display rows for Setoran Pengantaran Detail Panel:
 * - Groups member rows belonging to a `Tanda Terima Rekap` into 1 compact row per `noTandaTerima`
 *   when:
 *     (a) none of its members have prior per-invoice payment activity (new or legacy unpaid muatan), OR
 *     (b) its saved settlements were committed via 1-row Rekap mode (`isTTRekapGrouped === true`).
 * - Protects legacy Setoran Pengantaran rows that already have per-invoice settlements
 *   (`hasPaymentActivity && !isTTRekapGrouped`) by keeping them expanded per-invoice untouched.
 * - Keeps `Tanda Terima Faktur` (satuan/pecahan), regular non-TT invoices, Faktur Menyusul,
 *   and Merged rows as individual per-invoice rows.
 */
export function buildDisplaySetoranPengantaranRows(params: {
  rawRows: readonly SetoranPengantaranItem[];
  deliveryMetaById: Record<string, DeliveryItem>;
  savedRowIds: ReadonlySet<string>;
  tandaTerimaList: readonly TandaTerimaItem[];
}): {
  displayRows: DisplaySetoranPengantaranRow[];
  displaySavedIds: Set<string>;
} {
  const { rawRows, deliveryMetaById, savedRowIds, tandaTerimaList } = params;
  const catalog = buildTandaTerimaRekapCatalog(tandaTerimaList);

  // Pre-count unique fakturs per explicit noTandaTerima in rawRows as archived-TT fallback
  const peerFaktursByNoTT = new Map<string, Set<string>>();
  for (const row of rawRows) {
    const meta = deliveryMetaById[row.deliveryId];
    const ttKey = normInvoiceKey(meta?.noTandaTerima || row.noTandaTerima);
    if (!ttKey || ttKey === '-') continue;
    const set = peerFaktursByNoTT.get(ttKey) ?? new Set<string>();
    const fk = normInvoiceKey(row.noFaktur) || row.deliveryId;
    set.add(fk);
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
        noTandaTerima: meta?.noTandaTerima || row.noTandaTerima,
        tandaTerimaId: meta?.tandaTerimaId,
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
    const bucketKey = [
      docInfo.groupKey,
      (row.tglMuat || '').trim(),
      (row.pic || '').trim().toLowerCase(),
      (row.dTeam || '').trim().toLowerCase(),
      (row.rit || '').trim().toLowerCase(),
    ].join('::');

    const bucket = rekapBuckets.get(bucketKey);
    if (bucket) {
      bucket.rows.push(row);
    } else {
      rekapBuckets.set(bucketKey, { bucketKey, docInfo, rows: [row] });
    }
  }

  const collapsedRekapRows: DisplaySetoranPengantaranRow[] = [];

  rekapBuckets.forEach(({ bucketKey, docInfo, rows: members }) => {
    // Requirement #2: Protect legacy Setoran Pengantaran rows that already have per-invoice settlements
    const hasLegacyPerInvoiceSettlement = members.some(
      (m) => hasSetoranPengantaranPaymentActivity(m) && m.isTTRekapGrouped !== true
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

    const memberFakturs: string[] = [];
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

      if (m.tglSetor && m.tglSetor > latestTglSetor) latestTglSetor = m.tglSetor;
      if (!firstKas && (m.kas || '').trim()) firstKas = m.kas.trim();
      if (!firstKetPending && (m.ketPending || '').trim()) {
        firstKetPending = m.ketPending.trim();
      }
      if (savedRowIds.has(m.deliveryId)) anyMemberSaved = true;

      if (m.noFaktur?.trim()) memberFakturs.push(m.noFaktur.trim());
      memberDeliveryIds.push(m.deliveryId);
      if (m.namaToko?.trim()) storeCandidates.push(m.namaToko.trim());
    });

    // Prefer Tanda Terima recipient store(s) when available, falling back to member Delivery stores
    const { summary: storeSummary, uniqueStores } = formatRekapStoreSummary(
      docInfo.allStores.length > 0 ? docInfo.allStores : storeCandidates
    );

    const first = sortedMembers[0];
    const resolvedNoRekap =
      cleanStr(docInfo.noRekap) || cleanStr(first.noRekap) || '-';
    const resolvedDivisi =
      cleanStr(first.divisi) || cleanStr(docInfo.divisi) || '-';

    if (anyMemberSaved) {
      displaySavedIds.add(groupDeliveryId);
    }

    collapsedRekapRows.push({
      id: first.id,
      deliveryId: groupDeliveryId,
      tglSetor: latestTglSetor || first.tglSetor || '',
      tglMuat: first.tglMuat,
      pic: first.pic,
      dTeam: first.dTeam,
      rit: first.rit,
      divisi: resolvedDivisi,
      noRekap: resolvedNoRekap,
      noFaktur: docInfo.noTandaTerima,
      noTandaTerima: docInfo.noTandaTerima,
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
      ...(sortedMembers.some((m) => m.isLintasCabang)
        ? {
            isLintasCabang: true,
            cabangAsal: sortedMembers.find((m) => m.cabangAsal)?.cabangAsal,
            cabangPenyetor: sortedMembers.find((m) => m.cabangPenyetor)?.cabangPenyetor,
          }
        : {}),
      isTTRekapGrouped: true,
      isTTRekapGroup: true,
      fakturCount: sortedMembers.length,
      memberFakturs,
      memberDeliveryIds,
      memberRows: sortedMembers,
      allStoresLabel: uniqueStores.join(', '),
    });
  });

  return {
    displayRows: sortByNoRekapAndNoFaktur([...nonRekapRows, ...collapsedRekapRows]),
    displaySavedIds,
  };
}

/**
 * Exact waterfall distributor for a 1-row Tanda Terima Rekap settlement in Setoran Pengantaran.
 * Guarantees:
 * 1. Exact column conservation: sum(child[field]) === group[field] for every field.
 * 2. Exact zero-saldo guarantee: if group Saldo === 0, EVERY child row has computeSetoranSaldo(child) === 0.
 * 3. Every child retains its real `deliveryId`, `noFaktur`, `jumlah`, and carries `isTTRekapGrouped: true`
 *    + `noTandaTerima` so Delivery, Penjualan, Laporan LK, Kas, and Tutup Buku stay 100% synced.
 */
export function distributeSetoranPengantaranToMembers(
  groupRow: DisplaySetoranPengantaranRow,
  fallbackDate: string,
  muatanFallback: { tglMuat: string; pic: string; dTeam: string; rit: string }
): SetoranPengantaranItem[] {
  const members = groupRow.memberRows ?? [];
  if (members.length === 0) {
    return [groupRow];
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
  const cleanNoTT = (groupRow.noTandaTerima || groupRow.noFaktur || '').trim();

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
    sortedMembers.find((m) => m.tglSetor?.trim())?.tglSetor?.trim() || '';
  const resolvedGroupDate =
    groupRow.tglSetor?.trim() || fallbackDate?.trim() || fallbackMemberDate;

  return sortedMembers.map((member, idx) => {
    const a = allocs[idx];

    return {
      ...member,
      tglSetor: resolvedGroupDate || member.tglSetor?.trim() || fallbackDate?.trim() || '',
      tglMuat: member.tglMuat || muatanFallback.tglMuat,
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
