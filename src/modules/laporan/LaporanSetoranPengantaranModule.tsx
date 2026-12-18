import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Lock,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { SearchableCombobox } from '../../components/SearchableCombobox';
import { SignedNumberInput } from '../../components/SignedNumberInput';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  CabangWilayah,
  DivisiDefaultKasMap,
  loadDivisiDefaultKasMap,
  loadMasterKas,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  deleteSetoranRekapRecords,
  flushSetoranPengantaranToCloud,
  loadSetoranPengantaranFromStorage,
  loadSetoranRekapMapFromStorage,
  makeRekapMuatanPart,
  makeRekapRecordId,
  saveSetoranPengantaranToStorageVerified,
  upsertSetoranRekapRecordsVerified,
} from '../../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { diffAndLogRecordList } from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import { DeliveryItem, isFakturMenyusulDelivery, isKanvasParentDelivery, isMergedDelivery } from '../../types/delivery';
import { PenjualanItem } from '../../types/penjualan';
import {
  computeSetoranSaldo,
  SetoranNumericField,
  SetoranPengantaranItem,
  SetoranRekapMap,
  SetoranRekapRecord,
} from '../../types/setoranPengantaran';
import { TandaTerimaItem } from '../../types/tandaTerima';
import {
  filterAllowedKasOptions,
  isExactBranchMatch,
  normalizeCabangWilayah,
  resolveActiveSettlementWilayah,
  resolveExactRecordCabang,
  resolveRecordCabang,
} from '../../utils/branchAccess';
import { exportLaporanSetoranPengantaranToExcel } from '../../utils/excelExports';
import { syncDeliveryStatusesFromSetoran } from '../../utils/deliveryPendingSync';
import {
  formatDateDDMMYYYY,
  formatNominal,
  generateId,
  getTodayISO,
  normalizeDateISO,
} from '../../utils/format';
import { normInvoiceKey } from '../../utils/partialInvoice';
import { sortByNoRekapAndNoFaktur } from '../../utils/sortSetoran';
import {
  buildDisplaySetoranPengantaranRows,
  buildSetoranRekapRecordFromDisplayRow,
  buildTandaTerimaRekapCatalog,
  DisplaySetoranPengantaranRow,
  distributeSetoranPengantaranToMembers,
  makeRekapPengantaranBucketKey,
  resolveRekapDocForRow,
} from '../../utils/tandaTerimaRekapSetoran';

const NUMERIC_COLUMNS: { key: SetoranNumericField; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'retur', label: 'Retur' },
  { key: 'kredit', label: 'Kredit' },
  { key: 'tunai', label: 'Tunai' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'cek', label: 'Cek' },
  { key: 'aje', label: 'Aje' },
];

const LAP_SETORAN_PENGANTARAN_AUDIT_FIELDS: AuditFieldDef<SetoranPengantaranItem>[] = [
  { key: 'tglSetor', label: 'Tgl Setor', type: 'date' },
  { key: 'pending', label: 'Pending', type: 'currency' },
  { key: 'retur', label: 'Retur', type: 'currency' },
  { key: 'kredit', label: 'Kredit', type: 'currency' },
  { key: 'tunai', label: 'Tunai', type: 'currency' },
  { key: 'transfer', label: 'Transfer', type: 'currency' },
  { key: 'cek', label: 'Cek', type: 'currency' },
  { key: 'aje', label: 'Aje', type: 'currency' },
  { key: 'kas', label: 'Kas', type: 'text' },
  { key: 'ketPending', label: 'Ket Pending', type: 'text' },
];

const normalizeIsoDate = normalizeDateISO;

function hasAnyPengantaranSettlement(
  row: Pick<
    SetoranPengantaranItem,
    'tunai' | 'transfer' | 'cek' | 'pending' | 'retur' | 'kredit' | 'aje'
  >
): boolean {
  return (
    (Number(row.tunai) || 0) > 0 ||
    (Number(row.transfer) || 0) > 0 ||
    (Number(row.cek) || 0) > 0 ||
    (Number(row.pending) || 0) > 0 ||
    (Number(row.retur) || 0) > 0 ||
    (Number(row.kredit) || 0) > 0 ||
    (Number(row.aje) || 0) !== 0
  );
}

function makeMuatanSiblingKey(row: Pick<SetoranPengantaranItem, 'tglMuat' | 'pic' | 'dTeam' | 'rit' | 'divisi'>): string {
  return [
    normalizeIsoDate(row.tglMuat),
    (row.pic || '').trim().toLowerCase(),
    (row.dTeam || '').trim().toLowerCase(),
    (row.rit || '').trim().toLowerCase(),
    (row.divisi || '').trim().toLowerCase(),
  ].join('::');
}

function buildPengantaranLookupContext(
  items: readonly SetoranPengantaranItem[],
  deliveries: readonly DeliveryItem[],
  penjualanList: readonly PenjualanItem[],
  tandaTerimaList: readonly TandaTerimaItem[]
) {
  const deliveryById = new Map<string, DeliveryItem>();
  const deliveryByFaktur = new Map<string, DeliveryItem>();
  const deliveryByNoTT = new Map<string, DeliveryItem>();
  deliveries.forEach((d) => {
    deliveryById.set(d.id, d);
    const fk = (d.noFaktur || '').trim().toLowerCase();
    if (fk && fk !== '-' && !deliveryByFaktur.has(fk)) {
      deliveryByFaktur.set(fk, d);
    }
    const ttKey = (d.noTandaTerima || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && !deliveryByNoTT.has(ttKey)) {
      deliveryByNoTT.set(ttKey, d);
    }
  });

  const penjualanPosoById = new Map<string, string>();
  const penjualanPosoByFaktur = new Map<string, string>();
  penjualanList.forEach((p) => {
    const pm = (p.posoMw || '').trim();
    if (!pm) return;
    penjualanPosoById.set(p.id, pm);
    const fk = (p.noFaktur || '').trim().toLowerCase();
    if (fk && fk !== '-') {
      penjualanPosoByFaktur.set(fk, pm);
    }
  });

  const ttBranchByNoTT = new Map<string, CabangWilayah>();
  tandaTerimaList.forEach((tt) => {
    const ttKey = (tt.noTandaTerima || '').trim().toLowerCase();
    if (!ttKey || ttKey === '-' || ttBranchByNoTT.has(ttKey)) return;
    const fk = (tt.noFaktur || '').trim().toLowerCase();
    const linkedPoso = fk ? penjualanPosoByFaktur.get(fk) : undefined;
    const branch = resolveExactRecordCabang({
      posoMw: linkedPoso,
      cabang: linkedPoso ? undefined : tt.cabang,
      divisi: tt.divisi,
    });
    if (branch) {
      ttBranchByNoTT.set(ttKey, branch);
    }
  });

  const resolveDirectBranch = (item: SetoranPengantaranItem): CabangWilayah | null => {
    if (item.isLintasCabang) {
      const penyetor = normalizeCabangWilayah(item.cabangPenyetor);
      if (penyetor) return penyetor;
      return resolveExactRecordCabang({
        cabang: item.cabang,
        kas: item.kas,
        divisi: item.divisi,
      });
    }

    const fk = (item.noFaktur || '').trim().toLowerCase();
    const ttKey = (item.noTT || item.noTandaTerima || '').trim().toLowerCase();
    let linkedDlv =
      (item.deliveryId ? deliveryById.get(item.deliveryId) : undefined) ??
      (fk && fk !== '-' ? deliveryByFaktur.get(fk) : undefined);

    if (!linkedDlv && Array.isArray(item.noFakturList)) {
      for (const mf of item.noFakturList) {
        const mfk = (mf || '').trim().toLowerCase();
        if (mfk && deliveryByFaktur.has(mfk)) {
          linkedDlv = deliveryByFaktur.get(mfk);
          break;
        }
      }
    }
    if (!linkedDlv && ttKey && ttKey !== '-') {
      linkedDlv = deliveryByNoTT.get(ttKey);
    }

    let linkedPenjualanPoso =
      (linkedDlv?.penjualanId ? penjualanPosoById.get(linkedDlv.penjualanId) : undefined) ??
      (fk && fk !== '-' ? penjualanPosoByFaktur.get(fk) : undefined);

    if (!linkedPenjualanPoso && Array.isArray(item.noFakturList)) {
      for (const mf of item.noFakturList) {
        const mfk = (mf || '').trim().toLowerCase();
        if (mfk && penjualanPosoByFaktur.has(mfk)) {
          linkedPenjualanPoso = penjualanPosoByFaktur.get(mfk);
          break;
        }
      }
    }

    const direct = resolveExactRecordCabang({
      posoMw: linkedPenjualanPoso || linkedDlv?.posoMw,
      cabang: linkedPenjualanPoso ? undefined : linkedDlv?.cabang || item.cabang,
      kas: item.kas,
      divisi: item.divisi,
    });
    if (direct) return direct;

    if (ttKey && ttKey !== '-' && ttBranchByNoTT.has(ttKey)) {
      return ttBranchByNoTT.get(ttKey)!;
    }
    return null;
  };

  const siblingDateByRekapId = new Map<string, string>();
  const siblingDateByTT = new Map<string, string>();
  const siblingDateByRekap = new Map<string, string>();
  const siblingDateByMuatan = new Map<string, string>();

  const siblingBranchByRekapId = new Map<string, CabangWilayah>();
  const siblingBranchByTT = new Map<string, CabangWilayah>();
  const siblingBranchByRekap = new Map<string, CabangWilayah>();
  const siblingBranchByMuatan = new Map<string, CabangWilayah>();

  items.forEach((item) => {
    const dateKey = normalizeIsoDate(item.tglSetor);
    const rkIdKey = (
      item.rekapId ||
      (item.deliveryId?.startsWith('tt-rekap-sp::') ? item.deliveryId : '')
    )
      .trim()
      .toLowerCase();
    const ttKey = (item.noTT || item.noTandaTerima || '').trim().toLowerCase();
    const rekapKey = (item.noRekap || '').trim().toLowerCase();
    const muatanKey = makeMuatanSiblingKey(item);

    if (dateKey) {
      if (rkIdKey && (!siblingDateByRekapId.has(rkIdKey) || dateKey > siblingDateByRekapId.get(rkIdKey)!)) {
        siblingDateByRekapId.set(rkIdKey, dateKey);
      }
      if (ttKey && ttKey !== '-' && (!siblingDateByTT.has(ttKey) || dateKey > siblingDateByTT.get(ttKey)!)) {
        siblingDateByTT.set(ttKey, dateKey);
      }
      if (rekapKey && rekapKey !== '-' && (!siblingDateByRekap.has(rekapKey) || dateKey > siblingDateByRekap.get(rekapKey)!)) {
        siblingDateByRekap.set(rekapKey, dateKey);
      }
      if (muatanKey && (!siblingDateByMuatan.has(muatanKey) || dateKey > siblingDateByMuatan.get(muatanKey)!)) {
        siblingDateByMuatan.set(muatanKey, dateKey);
      }
    }

    const directBranch = resolveDirectBranch(item);
    if (directBranch) {
      if (rkIdKey && !siblingBranchByRekapId.has(rkIdKey)) {
        siblingBranchByRekapId.set(rkIdKey, directBranch);
      }
      if (ttKey && ttKey !== '-' && !siblingBranchByTT.has(ttKey)) {
        siblingBranchByTT.set(ttKey, directBranch);
      }
      if (rekapKey && rekapKey !== '-' && !siblingBranchByRekap.has(rekapKey)) {
        siblingBranchByRekap.set(rekapKey, directBranch);
      }
      if (muatanKey && !siblingBranchByMuatan.has(muatanKey)) {
        siblingBranchByMuatan.set(muatanKey, directBranch);
      }
    }
  });

  const getEffectiveTglSetor = (item: SetoranPengantaranItem): string => {
    const own = normalizeIsoDate(item.tglSetor);
    if (own) return own;
    const rkIdKey = (
      item.rekapId ||
      (item.deliveryId?.startsWith('tt-rekap-sp::') ? item.deliveryId : '')
    )
      .trim()
      .toLowerCase();
    if (rkIdKey && siblingDateByRekapId.has(rkIdKey)) {
      return siblingDateByRekapId.get(rkIdKey)!;
    }
    const ttKey = (item.noTT || item.noTandaTerima || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && siblingDateByTT.has(ttKey)) {
      return siblingDateByTT.get(ttKey)!;
    }
    const rekapKey = (item.noRekap || '').trim().toLowerCase();
    if (rekapKey && rekapKey !== '-' && siblingDateByRekap.has(rekapKey)) {
      return siblingDateByRekap.get(rekapKey)!;
    }
    const muatanKey = makeMuatanSiblingKey(item);
    return siblingDateByMuatan.get(muatanKey) || '';
  };

  const getEffectiveBranch = (item: SetoranPengantaranItem): CabangWilayah | null => {
    const direct = resolveDirectBranch(item);
    if (direct) return direct;
    const rkIdKey = (
      item.rekapId ||
      (item.deliveryId?.startsWith('tt-rekap-sp::') ? item.deliveryId : '')
    )
      .trim()
      .toLowerCase();
    if (rkIdKey && siblingBranchByRekapId.has(rkIdKey)) {
      return siblingBranchByRekapId.get(rkIdKey)!;
    }
    const ttKey = (item.noTT || item.noTandaTerima || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && siblingBranchByTT.has(ttKey)) {
      return siblingBranchByTT.get(ttKey)!;
    }
    const rekapKey = (item.noRekap || '').trim().toLowerCase();
    if (rekapKey && rekapKey !== '-' && siblingBranchByRekap.has(rekapKey)) {
      return siblingBranchByRekap.get(rekapKey)!;
    }
    const muatanKey = makeMuatanSiblingKey(item);
    return siblingBranchByMuatan.get(muatanKey) ?? null;
  };

  return {
    getEffectiveTglSetor,
    getEffectiveBranch,
  };
}

/**
 * Build complete display rows for Laporan Setoran Pengantaran:
 * - Includes ALL settled rows (Tunai, Transfer, Cek, Pending, Retur, Kredit, Aje).
 * - For grouped Tanda Terima Rekap rows (`isTTRekapGrouped` / `isRekapGroup` / `rekapId`),
 *   keeps ALL sibling invoices of the Rekap group together (including 0-slice waterfall siblings
 *   and any sibling Deliveries from the same muatan) so Jumlah, Saldo, and Faktur Count are 100% intact.
 * - Keeps legacy per-invoice settled rows strictly filtered by `hasAnyPengantaranSettlement`.
 */
function buildSettledPengantaranDisplayRows(params: {
  allSaved: readonly SetoranPengantaranItem[];
  deliveries: readonly DeliveryItem[];
  tandaTerimaList: readonly TandaTerimaItem[];
  rekapMap: SetoranRekapMap;
  ctx: ReturnType<typeof buildPengantaranLookupContext>;
}): DisplaySetoranPengantaranRow[] {
  const { allSaved, deliveries, tandaTerimaList, rekapMap, ctx } = params;
  const catalog = buildTandaTerimaRekapCatalog(tandaTerimaList);

  const deliveryMetaById: Record<string, DeliveryItem> = {};
  const peerFaktursByNoTT = new Map<string, Set<string>>();

  const registerPeer = (noTT: string | undefined, noFaktur: string | undefined, fallbackId: string, list?: string[]) => {
    const ttKey = normInvoiceKey(noTT);
    if (!ttKey || ttKey === '-') return;
    const set = peerFaktursByNoTT.get(ttKey) ?? new Set<string>();
    const fk = normInvoiceKey(noFaktur) || fallbackId;
    set.add(fk);
    if (Array.isArray(list)) {
      list.forEach((f) => {
        const nf = normInvoiceKey(f);
        if (nf) set.add(nf);
      });
    }
    peerFaktursByNoTT.set(ttKey, set);
  };

  deliveries.forEach((d) => {
    deliveryMetaById[d.id] = d;
    if (!isKanvasParentDelivery(d) && !isFakturMenyusulDelivery(d) && !isMergedDelivery(d)) {
      registerPeer(d.noTandaTerima, d.noFaktur, d.id);
    }
  });
  allSaved.forEach((r) => {
    const meta = deliveryMetaById[r.deliveryId];
    registerPeer(meta?.noTandaTerima || r.noTT || r.noTandaTerima, r.noFaktur, r.deliveryId, r.noFakturList);
  });

  const peerFakturCountByNoTT = new Map<string, number>();
  peerFaktursByNoTT.forEach((set, k) => peerFakturCountByNoTT.set(k, set.size));

  // Pass 1: Identify every grouped Rekap bucket that has ANY settlement activity
  interface ActiveGroupedBucketMeta {
    noTT: string;
    ttId: string;
    rekapId: string;
    tglSetor: string;
    sampleRow: SetoranPengantaranItem;
  }
  const activeGroupedBuckets = new Map<string, ActiveGroupedBucketMeta>();
  const rowBucketKeyMap = new Map<SetoranPengantaranItem, { bucketKey: string; noTT: string; ttId: string }>();

  for (const row of allSaved) {
    const meta = deliveryMetaById[row.deliveryId];
    if (isKanvasParentDelivery(meta) || isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) {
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
    if (!docInfo || !docInfo.isRekap) continue;

    const bucketKey = makeRekapPengantaranBucketKey({
      noTT: docInfo.noTandaTerima,
      tglMuat: row.tglMuat,
      pic: row.pic,
      dTeam: row.dTeam,
      rit: row.rit,
    });
    rowBucketKeyMap.set(row, { bucketKey, noTT: docInfo.noTandaTerima, ttId: docInfo.ttId });

    const isGroupedStyle =
      row.isTTRekapGrouped === true ||
      row.isRekapGroup === true ||
      Boolean(row.rekapId?.trim()) ||
      row.deliveryId.startsWith('tt-rekap-sp::') ||
      row.deliveryId.startsWith('rekap_');

    if (isGroupedStyle && hasAnyPengantaranSettlement(row)) {
      const effSetor = ctx.getEffectiveTglSetor(row);
      const canonicalRekapId =
        makeRekapRecordId(row.noRekap || docInfo.noRekap, docInfo.noTandaTerima) ||
        row.rekapId?.trim() ||
        `tt-rekap-sp::${bucketKey}`;
      const existing = activeGroupedBuckets.get(bucketKey);
      if (!existing) {
        activeGroupedBuckets.set(bucketKey, {
          noTT: docInfo.noTandaTerima,
          ttId: docInfo.ttId,
          rekapId: canonicalRekapId,
          tglSetor: effSetor,
          sampleRow: row,
        });
      } else if (effSetor && (!existing.tglSetor || effSetor > existing.tglSetor)) {
        existing.tglSetor = effSetor;
      }
    }
  }

  // Pass 1B: Activate any canonical `rekap_${noRekap}` saved record from `skppf_setoran_rekap_map`
  // so Rekap Gabungan rows (PL261203375, PL261203379, PL261203380) ALWAYS appear by noRekap + tglSetor
  const activeRekapByNoRekapMuatan = new Map<string, ActiveGroupedBucketMeta>();
  const canonicalFallbackRecords: SetoranRekapRecord[] = [];
  Object.values(rekapMap).forEach((rec) => {
    if (!hasAnyPengantaranSettlement(rec)) return;
    const effSetor = normalizeIsoDate(rec.tglSetor);
    const noTT = (rec.noTandaTerima || rec.noRekap || '').trim();
    if (!noTT) return;
    const bucketKey = makeRekapPengantaranBucketKey({
      noTT,
      tglMuat: rec.tglMuat,
      pic: rec.pic,
      dTeam: rec.dTeam,
      rit: rec.rit,
    });
    const canonicalRekapId =
      rec.rekapId || makeRekapRecordId(rec.noRekap, rec.noTandaTerima) || `tt-rekap-sp::${bucketKey}`;
    const sampleSynthRow: SetoranPengantaranItem = {
      id: canonicalRekapId,
      deliveryId: canonicalRekapId,
      tglSetor: effSetor || rec.tglSetor,
      tglMuat: rec.tglMuat,
      pic: rec.pic,
      dTeam: rec.dTeam,
      rit: rec.rit,
      divisi: rec.divisi,
      noRekap: rec.noRekap,
      noFaktur: noTT,
      noTandaTerima: noTT,
      noTT,
      ttId: rec.ttId || `tt-doc::${normInvoiceKey(noTT)}`,
      rekapId: canonicalRekapId,
      namaToko: rec.namaToko,
      jumlah: rec.jumlah,
      pending: rec.pending,
      retur: rec.retur,
      kredit: rec.kredit,
      tunai: rec.tunai,
      transfer: rec.transfer,
      cek: rec.cek,
      aje: rec.aje,
      kas: rec.kas,
      ketPending: rec.ketPending,
      ...(rec.cabang ? { cabang: rec.cabang } : {}),
      ...(rec.isLintasCabang
        ? {
            isLintasCabang: true,
            cabangAsal: rec.cabangAsal,
            cabangPenyetor: rec.cabangPenyetor,
          }
        : {}),
      isTTRekapGrouped: true,
      isRekapGroup: true,
    };

    const metaEntry: ActiveGroupedBucketMeta = {
      noTT,
      ttId: sampleSynthRow.ttId!,
      rekapId: canonicalRekapId,
      tglSetor: effSetor,
      sampleRow: sampleSynthRow,
    };

    if (!activeGroupedBuckets.has(bucketKey)) {
      activeGroupedBuckets.set(bucketKey, metaEntry);
    } else if (effSetor) {
      const existing = activeGroupedBuckets.get(bucketKey)!;
      if (!existing.tglSetor || effSetor > existing.tglSetor) {
        existing.tglSetor = effSetor;
      }
    }

    const normRk = normInvoiceKey(rec.noRekap);
    if (normRk && normRk !== '-') {
      activeRekapByNoRekapMuatan.set(`${normRk}::${makeRekapMuatanPart(rec)}`, metaEntry);
    }
    canonicalFallbackRecords.push(rec);
  });

  // Pass 2: Collect all settled rows + ALL sibling rows belonging to active grouped Rekap buckets
  const collectedRows: SetoranPengantaranItem[] = [];
  const seenDeliveryIds = new Set<string>();
  const coveredBucketKeys = new Set<string>();
  const coveredNoRekapMuatan = new Set<string>();

  for (const row of allSaved) {
    const bucketInfo = rowBucketKeyMap.get(row);
    const rkMuatanKey = `${normInvoiceKey(row.noRekap)}::${makeRekapMuatanPart(row)}`;
    const activeMeta =
      (bucketInfo ? activeGroupedBuckets.get(bucketInfo.bucketKey) : undefined) ??
      (normInvoiceKey(row.noRekap) && normInvoiceKey(row.noRekap) !== '-'
        ? activeRekapByNoRekapMuatan.get(rkMuatanKey)
        : undefined);

    if (activeMeta) {
      const effSetor =
        normalizeIsoDate(row.tglSetor) || activeMeta.tglSetor || ctx.getEffectiveTglSetor(row);
      collectedRows.push({
        ...row,
        tglSetor: effSetor || row.tglSetor,
        noTandaTerima: row.noTandaTerima || activeMeta.noTT,
        noTT: row.noTT || activeMeta.noTT,
        ttId: row.ttId || activeMeta.ttId,
        rekapId: activeMeta.rekapId || row.rekapId,
        isTTRekapGrouped: true,
        isRekapGroup: true,
      });
      seenDeliveryIds.add(row.deliveryId);
      if (bucketInfo) coveredBucketKeys.add(bucketInfo.bucketKey);
      if (normInvoiceKey(row.noRekap) && normInvoiceKey(row.noRekap) !== '-') {
        coveredNoRekapMuatan.add(rkMuatanKey);
      }
      continue;
    }

    if (!hasAnyPengantaranSettlement(row)) continue;
    const effSetor = ctx.getEffectiveTglSetor(row);
    collectedRows.push(
      effSetor && effSetor !== row.tglSetor ? { ...row, tglSetor: effSetor } : row
    );
    seenDeliveryIds.add(row.deliveryId);
  }

  // Pass 3: If an active grouped Rekap bucket has sibling Delivery rows not yet in skppf_setoran_pengantaran
  // (e.g. legacy partial/synthetic save or rekapMap-hydrated save), include them as 0-paid siblings so
  // Jumlah, Saldo, and fakturCount stay 100% intact (then hydrated from rekapMap without double-counting!)
  if (activeGroupedBuckets.size > 0 || activeRekapByNoRekapMuatan.size > 0) {
    deliveries.forEach((dlv) => {
      if (seenDeliveryIds.has(dlv.id)) return;
      if (isKanvasParentDelivery(dlv) || isFakturMenyusulDelivery(dlv) || isMergedDelivery(dlv)) {
        return;
      }
      const docInfo = resolveRekapDocForRow(
        {
          deliveryId: dlv.id,
          noTandaTerima: dlv.noTandaTerima,
          tandaTerimaId: dlv.tandaTerimaId,
          noFaktur: dlv.noFaktur,
          noRekap: dlv.noRekap,
        },
        catalog,
        peerFakturCountByNoTT
      );
      const rkMuatanKey = `${normInvoiceKey(dlv.noRekap)}::${makeRekapMuatanPart(dlv)}`;
      let activeMeta: ActiveGroupedBucketMeta | undefined;
      let resolvedBucketKey = '';

      if (docInfo && docInfo.isRekap) {
        resolvedBucketKey = makeRekapPengantaranBucketKey({
          noTT: docInfo.noTandaTerima,
          tglMuat: dlv.tglMuat,
          pic: dlv.pic,
          dTeam: dlv.dTeam,
          rit: dlv.rit,
        });
        activeMeta = activeGroupedBuckets.get(resolvedBucketKey);
      }
      if (!activeMeta && normInvoiceKey(dlv.noRekap) && normInvoiceKey(dlv.noRekap) !== '-') {
        activeMeta = activeRekapByNoRekapMuatan.get(rkMuatanKey);
      }
      if (!activeMeta) return;

      seenDeliveryIds.add(dlv.id);
      if (resolvedBucketKey) coveredBucketKeys.add(resolvedBucketKey);
      if (normInvoiceKey(dlv.noRekap) && normInvoiceKey(dlv.noRekap) !== '-') {
        coveredNoRekapMuatan.add(rkMuatanKey);
      }
      collectedRows.push({
        id: generateId('sp'),
        deliveryId: dlv.id,
        tglSetor: activeMeta.tglSetor,
        tglMuat: dlv.tglMuat,
        pic: dlv.pic,
        dTeam: dlv.dTeam,
        rit: dlv.rit,
        divisi: dlv.divisi || activeMeta.sampleRow.divisi || '-',
        noRekap: dlv.noRekap,
        noFaktur: dlv.noFaktur,
        noTandaTerima: activeMeta.noTT,
        noTT: activeMeta.noTT,
        ttId: activeMeta.ttId,
        rekapId: activeMeta.rekapId,
        namaToko: dlv.namaToko,
        jumlah: Number(dlv.jumlah) || 0,
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        kas: activeMeta.sampleRow.kas || '',
        ketPending: '',
        ...(dlv.cabang || activeMeta.sampleRow.cabang
          ? { cabang: dlv.cabang || activeMeta.sampleRow.cabang }
          : {}),
        ...(activeMeta.sampleRow.isLintasCabang
          ? {
              isLintasCabang: true,
              cabangAsal: activeMeta.sampleRow.cabangAsal,
              cabangPenyetor: activeMeta.sampleRow.cabangPenyetor,
            }
          : {}),
        isTTRekapGrouped: true,
        isRekapGroup: true,
      });
    });
  }

  // Pass 4: If a settled canonical `rekap_${noRekap}` record has neither saved member rows nor active Delivery rows
  // (e.g. archived delivery), still include its canonical 1-row representation so historical Laporan never drops it
  canonicalFallbackRecords.forEach((rec) => {
    const noTT = (rec.noTandaTerima || rec.noRekap || '').trim();
    const bucketKey = makeRekapPengantaranBucketKey({
      noTT,
      tglMuat: rec.tglMuat,
      pic: rec.pic,
      dTeam: rec.dTeam,
      rit: rec.rit,
    });
    const rkMuatanKey = `${normInvoiceKey(rec.noRekap)}::${makeRekapMuatanPart(rec)}`;
    if (coveredBucketKeys.has(bucketKey) || coveredNoRekapMuatan.has(rkMuatanKey)) {
      return;
    }
    const metaEntry =
      activeGroupedBuckets.get(bucketKey) ?? activeRekapByNoRekapMuatan.get(rkMuatanKey);
    if (!metaEntry) return;
    coveredBucketKeys.add(bucketKey);
    coveredNoRekapMuatan.add(rkMuatanKey);
    collectedRows.push(metaEntry.sampleRow);
  });

  const { displayRows } = buildDisplaySetoranPengantaranRows({
    rawRows: collectedRows,
    deliveryMetaById,
    savedRowIds: new Set(collectedRows.map((r) => r.deliveryId)),
    tandaTerimaList,
    allSavedSetoran: allSaved,
    rekapMap,
  });

  return displayRows.filter((row) => hasAnyPengantaranSettlement(row));
}

export function LaporanSetoranPengantaranModule() {
  const {
    canEditOperational,
    canDeleteData,
    homebaseCabang,
    allowedOperationalBranches,
    allowedKasList,
  } = useAuth();
  const [allStoredItems, setAllStoredItems] = useState<SetoranPengantaranItem[]>(() =>
    loadSetoranPengantaranFromStorage()
  );
  const [savedRekapMap, setSavedRekapMap] = useState<SetoranRekapMap>(() =>
    loadSetoranRekapMapFromStorage()
  );
  const [deliveryList, setDeliveryList] = useState<DeliveryItem[]>(() => loadDeliveryFromStorage());
  const [penjualanList, setPenjualanList] = useState<PenjualanItem[]>(() =>
    loadPenjualanFromStorage()
  );
  const [tandaTerimaList, setTandaTerimaList] = useState<TandaTerimaItem[]>(() =>
    loadTandaTerimaFromStorage()
  );
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );

  // 6 Filter fields in exact vertical order
  const [tglSetorStart, setTglSetorStart] = useState<string>('');
  const [tglSetorEnd, setTglSetorEnd] = useState<string>('');
  const [tglMuatStart, setTglMuatStart] = useState<string>('');
  const [tglMuatEnd, setTglMuatEnd] = useState<string>('');
  const [selectedPic, setSelectedPic] = useState<string>('');
  const [selectedDTeam, setSelectedDTeam] = useState<string>('');
  const [selectedRit, setSelectedRit] = useState<string>('');
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');

  // Table state — strictly hidden until user clicks Search
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [rows, setRows] = useState<DisplaySetoranPengantaranRow[]>([]);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draftRows, setDraftRows] = useState<DisplaySetoranPengantaranRow[]>([]);
  const [deletedDeliveryIds, setDeletedDeliveryIds] = useState<string[]>([]);
  const [deletedRekapTargets, setDeletedRekapTargets] = useState<
    Array<{
      rekapId?: string;
      noRekap?: string;
      tglMuat?: string;
      pic?: string;
      dTeam?: string;
      rit?: string;
    }>
  >([]);
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());

  const handleSilentRefresh = useCallback(() => {
    setAllStoredItems(loadSetoranPengantaranFromStorage());
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setDeliveryList(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setTandaTerimaList(loadTandaTerimaFromStorage());
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
  }, []);

  const { hasBackgroundUpdate, clearBackgroundUpdate } = useBackgroundSync({
    isLocked: isEditing,
    onSilentRefresh: handleSilentRefresh,
  });

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Snapshot of applied filter metadata for Excel Export header
  const [appliedMeta, setAppliedMeta] = useState({
    tglSetorStart: '',
    tglSetorEnd: '',
    tglMuatStart: '',
    tglMuatEnd: '',
    pic: '',
    dTeam: '',
    rit: '',
    divisi: '',
  });

  const [notice, setNotice] = useState<string | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const allowedKasSet = useMemo(
    () => new Set(allowedKasList.map((k) => k.trim().toLowerCase()).filter(Boolean)),
    [allowedKasList]
  );

  const reportContext = useMemo(
    () => buildPengantaranLookupContext(allStoredItems, deliveryList, penjualanList, tandaTerimaList),
    [allStoredItems, deliveryList, penjualanList, tandaTerimaList]
  );

  const isSetoranInAllowedScope = useCallback(
    (
      item: DisplaySetoranPengantaranRow,
      ctx: ReturnType<typeof buildPengantaranLookupContext> = reportContext
    ) => {
      if (allowedOperationalBranches.length >= 2) return true;
      const kasLower = (item.kas || '').trim().toLowerCase();
      if (kasLower && allowedKasSet.size > 0 && allowedKasSet.has(kasLower)) {
        return true;
      }
      if (
        item.cabangPenyetor &&
        isExactBranchMatch(normalizeCabangWilayah(item.cabangPenyetor), allowedOperationalBranches)
      ) {
        return true;
      }
      const resolvedBranch = ctx.getEffectiveBranch(item);
      if (isExactBranchMatch(resolvedBranch, allowedOperationalBranches)) {
        return true;
      }
      if (item.memberRows && item.memberRows.length > 0) {
        return item.memberRows.some((m) =>
          isExactBranchMatch(ctx.getEffectiveBranch(m), allowedOperationalBranches)
        );
      }
      return false;
    },
    [allowedOperationalBranches, allowedKasSet, reportContext]
  );

  const scopedStoredItems = useMemo(() => {
    const allDisplay = buildSettledPengantaranDisplayRows({
      allSaved: allStoredItems,
      deliveries: deliveryList,
      tandaTerimaList,
      rekapMap: savedRekapMap,
      ctx: reportContext,
    });
    return allDisplay.filter((item) => isSetoranInAllowedScope(item, reportContext));
  }, [allStoredItems, deliveryList, tandaTerimaList, savedRekapMap, isSetoranInAllowedScope, reportContext]);

  // Cascading / Dependent Filter Options mengikuti rentang Tgl Setor / Tgl Muat & pilihan induk
  const { picOptions, dTeamOptions, ritOptions, divisiOptions } = useMemo(() => {
    const normSetorStart = normalizeIsoDate(tglSetorStart);
    const normSetorEnd = normalizeIsoDate(tglSetorEnd);
    const normMuatStart = normalizeIsoDate(tglMuatStart);
    const normMuatEnd = normalizeIsoDate(tglMuatEnd);
    const dateMatched = scopedStoredItems.filter((item) => {
      const effSetor = reportContext.getEffectiveTglSetor(item);
      const effMuat = normalizeIsoDate(item.tglMuat);
      if (normSetorStart && (!effSetor || effSetor < normSetorStart)) return false;
      if (normSetorEnd && (!effSetor || effSetor > normSetorEnd)) return false;
      if (normMuatStart && (!effMuat || effMuat < normMuatStart)) return false;
      if (normMuatEnd && (!effMuat || effMuat > normMuatEnd)) return false;
      return true;
    });

    const picSet = new Set<string>();
    dateMatched.forEach((item) => {
      if (item.pic?.trim()) picSet.add(item.pic.trim());
    });
    const pics = Array.from(picSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activePic =
      selectedPic && pics.some((p) => p.toLowerCase() === selectedPic.trim().toLowerCase())
        ? selectedPic.trim().toLowerCase()
        : '';

    const picMatched = activePic
      ? dateMatched.filter((item) => item.pic.trim().toLowerCase() === activePic)
      : dateMatched;

    const dTeamSet = new Set<string>();
    picMatched.forEach((item) => {
      if (item.dTeam?.trim()) dTeamSet.add(item.dTeam.trim());
    });
    const dTeams = Array.from(dTeamSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activeDTeam =
      selectedDTeam && dTeams.some((d) => d.toLowerCase() === selectedDTeam.trim().toLowerCase())
        ? selectedDTeam.trim().toLowerCase()
        : '';

    const dTeamMatched = activeDTeam
      ? picMatched.filter((item) => item.dTeam.trim().toLowerCase() === activeDTeam)
      : picMatched;

    const ritSet = new Set<string>();
    dTeamMatched.forEach((item) => {
      if (item.rit?.trim()) ritSet.add(item.rit.trim());
    });
    const rits = Array.from(ritSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    const activeRit =
      selectedRit && rits.some((r) => r.toLowerCase() === selectedRit.trim().toLowerCase())
        ? selectedRit.trim().toLowerCase()
        : '';

    const ritMatched = activeRit
      ? dTeamMatched.filter((item) => item.rit.trim().toLowerCase() === activeRit)
      : dTeamMatched;

    const divisiSet = new Set<string>();
    ritMatched.forEach((item) => {
      if (item.divisi?.trim()) divisiSet.add(item.divisi.trim());
    });
    const divisis = Array.from(divisiSet).sort((a, b) => a.localeCompare(b, 'id'));

    return {
      picOptions: pics,
      dTeamOptions: dTeams,
      ritOptions: rits,
      divisiOptions: divisis,
    };
  }, [
    scopedStoredItems,
    reportContext,
    tglSetorStart,
    tglSetorEnd,
    tglMuatStart,
    tglMuatEnd,
    selectedPic,
    selectedDTeam,
    selectedRit,
  ]);

  // Auto-reset filter anak jika nilainya tidak lagi tersedia pada periode / induk baru
  useEffect(() => {
    if (
      selectedPic &&
      !picOptions.some((p) => p.toLowerCase() === selectedPic.trim().toLowerCase())
    ) {
      setSelectedPic('');
    }
  }, [picOptions, selectedPic]);

  useEffect(() => {
    if (
      selectedDTeam &&
      !dTeamOptions.some((d) => d.toLowerCase() === selectedDTeam.trim().toLowerCase())
    ) {
      setSelectedDTeam('');
    }
  }, [dTeamOptions, selectedDTeam]);

  useEffect(() => {
    if (
      selectedRit &&
      !ritOptions.some((r) => r.toLowerCase() === selectedRit.trim().toLowerCase())
    ) {
      setSelectedRit('');
    }
  }, [ritOptions, selectedRit]);

  useEffect(() => {
    if (
      selectedDivisi &&
      !divisiOptions.some((v) => v.toLowerCase() === selectedDivisi.trim().toLowerCase())
    ) {
      setSelectedDivisi('');
    }
  }, [divisiOptions, selectedDivisi]);

  const hasAnyFilterValue = Boolean(
    tglSetorStart ||
      tglSetorEnd ||
      tglMuatStart ||
      tglMuatEnd ||
      selectedPic ||
      selectedDTeam ||
      selectedRit ||
      selectedDivisi
  );

  const handleResetFilters = () => {
    setTglSetorStart('');
    setTglSetorEnd('');
    setTglMuatStart('');
    setTglMuatEnd('');
    setSelectedPic('');
    setSelectedDTeam('');
    setSelectedRit('');
    setSelectedDivisi('');
  };

  const handleSearch = () => {
    const latestData = loadSetoranPengantaranFromStorage();
    const latestRekapMap = loadSetoranRekapMapFromStorage();
    const latestDeliveries = loadDeliveryFromStorage();
    const latestPenjualan = loadPenjualanFromStorage();
    const latestTandaTerima = loadTandaTerimaFromStorage();
    setAllStoredItems(latestData);
    setSavedRekapMap(latestRekapMap);
    setDeliveryList(latestDeliveries);
    setPenjualanList(latestPenjualan);
    setTandaTerimaList(latestTandaTerima);

    const freshCtx = buildPengantaranLookupContext(
      latestData,
      latestDeliveries,
      latestPenjualan,
      latestTandaTerima
    );

    // Group Tanda Terima Rekap secara utuh (seluruh faktur anggota ikut tergabung tanpa terpotong),
    // lalu filter berdasarkan cabang, Tgl Setor, Tgl Muat, PIC, D Team, Rit, dan Divisi
    const allSettledDisplayRows = buildSettledPengantaranDisplayRows({
      allSaved: latestData,
      deliveries: latestDeliveries,
      tandaTerimaList: latestTandaTerima,
      rekapMap: latestRekapMap,
      ctx: freshCtx,
    });

    const normSetorStart = normalizeIsoDate(tglSetorStart);
    const normSetorEnd = normalizeIsoDate(tglSetorEnd);
    const normMuatStart = normalizeIsoDate(tglMuatStart);
    const normMuatEnd = normalizeIsoDate(tglMuatEnd);

    const displayRows: DisplaySetoranPengantaranRow[] = [];
    allSettledDisplayRows.forEach((row) => {
      if (!isSetoranInAllowedScope(row, freshCtx)) return;

      const effSetor = freshCtx.getEffectiveTglSetor(row);
      const effMuat = normalizeIsoDate(row.tglMuat);

      if (normSetorStart && (!effSetor || effSetor < normSetorStart)) return;
      if (normSetorEnd && (!effSetor || effSetor > normSetorEnd)) return;
      if (normMuatStart && (!effMuat || effMuat < normMuatStart)) return;
      if (normMuatEnd && (!effMuat || effMuat > normMuatEnd)) return;
      if (selectedPic && row.pic.trim().toLowerCase() !== selectedPic.trim().toLowerCase()) {
        return;
      }
      if (selectedDTeam && row.dTeam.trim().toLowerCase() !== selectedDTeam.trim().toLowerCase()) {
        return;
      }
      if (selectedRit && row.rit.trim().toLowerCase() !== selectedRit.trim().toLowerCase()) {
        return;
      }
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return;
      }

      displayRows.push(
        effSetor && effSetor !== row.tglSetor ? { ...row, tglSetor: effSetor } : row
      );
    });

    setIsEditing(false);
    setSaveErrorMsg(null);
    setDraftRows([]);
    setDeletedDeliveryIds([]);
    setDeletedRekapTargets([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setRows(sortByNoRekapAndNoFaktur(displayRows));
    setAppliedMeta({
      tglSetorStart,
      tglSetorEnd,
      tglMuatStart,
      tglMuatEnd,
      pic: selectedPic,
      dTeam: selectedDTeam,
      rit: selectedRit,
      divisi: selectedDivisi,
    });
    setCurrentPage(1);
    setHasSearched(true);
  };

  const activeRows = useMemo(
    () => sortByNoRekapAndNoFaktur(isEditing ? draftRows : rows),
    [isEditing, draftRows, rows]
  );

  const paginatedRows = useMemo(
    () => paginateItems(activeRows, currentPage, pageSize),
    [activeRows, currentPage, pageSize]
  );

  const totals = useMemo(() => {
    const acc = {
      jumlah: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
    };

    activeRows.forEach((row) => {
      acc.jumlah += Number(row.jumlah) || 0;
      acc.pending += Number(row.pending) || 0;
      acc.retur += Number(row.retur) || 0;
      acc.kredit += Number(row.kredit) || 0;
      acc.tunai += Number(row.tunai) || 0;
      acc.transfer += Number(row.transfer) || 0;
      acc.cek += Number(row.cek) || 0;
      acc.aje += Number(row.aje) || 0;
      acc.saldo += computeSetoranSaldo(row);
    });

    return acc;
  }, [activeRows]);

  const totalFakturCount = useMemo(
    () =>
      activeRows.reduce(
        (sum, row) => sum + (row.isTTRekapGroup ? row.fakturCount ?? row.memberFakturs?.length ?? 1 : 1),
        0
      ),
    [activeRows]
  );

  const handleStartEdit = () => {
    if (!canEditOperational || !hasSearched || rows.length === 0) return;
    setSaveErrorMsg(null);
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    setDraftRows(rows.map((r) => ({ ...r })));
    setDeletedDeliveryIds([]);
    setDeletedRekapTargets([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setSaveErrorMsg(null);
    setDraftRows([]);
    setDeletedDeliveryIds([]);
    setDeletedRekapTargets([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    if (!canEditOperational) return;
    setSaveErrorMsg(null);
    const sanitizedDisplayRows: DisplaySetoranPengantaranRow[] = draftRows.map((row) => ({
      ...row,
      tglSetor: normalizeIsoDate(row.tglSetor) || getTodayISO(),
      tglMuat: normalizeIsoDate(row.tglMuat),
      pending: Math.max(0, Math.round(Number(row.pending) || 0)),
      retur: Math.max(0, Math.round(Number(row.retur) || 0)),
      kredit: Math.max(0, Math.round(Number(row.kredit) || 0)),
      tunai: Math.max(0, Math.round(Number(row.tunai) || 0)),
      transfer: Math.max(0, Math.round(Number(row.transfer) || 0)),
      cek: Math.max(0, Math.round(Number(row.cek) || 0)),
      aje: Math.round(Number(row.aje) || 0),
      kas: String(row.kas ?? '').trim(),
      ketPending: String(row.ketPending ?? '').trim(),
    }));

    // Merge updates & explicit deletions cleanly without disturbing records outside active filter.
    // For 1-row Tanda Terima Rekap groups, distribute exact values back into all member delivery rows.
    const deletedSet = new Set(canDeleteData ? deletedDeliveryIds : []);
    const updatedByDeliveryId = new Map<string, SetoranPengantaranItem>();
    const replacedRekapIds = new Set<string>();
    const rekapRecordsToUpsert: SetoranRekapRecord[] = [];
    const syncedDisplayRows: DisplaySetoranPengantaranRow[] = sanitizedDisplayRows.map((item) => {
      if (item.isTTRekapGroup && item.memberRows && item.memberRows.length > 0) {
        const distributed = distributeSetoranPengantaranToMembers(
          item,
          item.tglSetor || getTodayISO(),
          {
            tglMuat: item.tglMuat,
            pic: item.pic,
            dTeam: item.dTeam,
            rit: item.rit,
          }
        );
        const firstChild = distributed[0];
        const canonicalRekapId =
          makeRekapRecordId(item.noRekap, item.noTT || item.noTandaTerima || item.noFaktur) ||
          firstChild?.rekapId ||
          item.rekapId ||
          item.deliveryId;
        if (canonicalRekapId) replacedRekapIds.add(canonicalRekapId.toLowerCase());
        if (firstChild?.rekapId) replacedRekapIds.add(firstChild.rekapId.toLowerCase());
        if (item.rekapId) replacedRekapIds.add(item.rekapId.toLowerCase());
        if (item.deliveryId.startsWith('tt-rekap-sp::') || item.deliveryId.startsWith('rekap_')) {
          replacedRekapIds.add(item.deliveryId.toLowerCase());
        }
        distributed.forEach((child) => {
          updatedByDeliveryId.set(child.deliveryId, child);
        });
        const syncedRow: DisplaySetoranPengantaranRow = {
          ...item,
          isTTRekapGrouped: true,
          isRekapGroup: true,
          rekapId: canonicalRekapId,
          ttId: firstChild?.ttId || item.ttId,
          noTT: firstChild?.noTT || item.noTT || item.noTandaTerima,
          noTandaTerima: firstChild?.noTandaTerima || item.noTandaTerima || item.noTT,
          memberRows: distributed,
        };
        rekapRecordsToUpsert.push(
          buildSetoranRekapRecordFromDisplayRow(syncedRow, item.tglSetor || getTodayISO(), {
            tglMuat: item.tglMuat,
            pic: item.pic,
            dTeam: item.dTeam,
            rit: item.rit,
          })
        );
        return syncedRow;
      }
      const {
        isTTRekapGroup: _g,
        fakturCount: _fc,
        memberFakturs: _mf,
        memberDeliveryIds: _md,
        memberRows: _mr,
        allStoresLabel: _as,
        ...plainItem
      } = item;
      updatedByDeliveryId.set(plainItem.deliveryId, plainItem);
      return item;
    });

    const latestStored = loadSetoranPengantaranFromStorage();
    const merged: SetoranPengantaranItem[] = [];
    latestStored.forEach((existing) => {
      if (
        deletedSet.has(existing.deliveryId) ||
        (existing.rekapId && deletedSet.has(existing.rekapId))
      ) {
        return;
      }
      // Clean up any stale standalone synthetic Rekap doc once member rows are updated
      if (
        (existing.deliveryId.startsWith('tt-rekap-sp::') ||
          existing.deliveryId.startsWith('rekap_')) &&
        (replacedRekapIds.has(existing.deliveryId.toLowerCase()) ||
          (existing.rekapId && replacedRekapIds.has(existing.rekapId.toLowerCase())))
      ) {
        return;
      }
      const replacement = updatedByDeliveryId.get(existing.deliveryId);
      if (replacement) {
        merged.push(replacement);
        updatedByDeliveryId.delete(existing.deliveryId);
      } else {
        merged.push(existing);
      }
    });
    // Append any remaining items if not matched
    updatedByDeliveryId.forEach((item) => merged.push(item));

    const saveRes = saveSetoranPengantaranToStorageVerified(merged);
    if (!saveRes.ok) {
      setSaveErrorMsg(
        saveRes.errorMessage ||
          'Gagal menyimpan perubahan Laporan Setoran Pengantaran. Data belum tersimpan — silakan klik Save ulang.'
      );
      return;
    }
    if (rekapRecordsToUpsert.length > 0) {
      const rekapRes = upsertSetoranRekapRecordsVerified(rekapRecordsToUpsert);
      if (!rekapRes.ok) {
        setSaveErrorMsg(
          rekapRes.errorMessage ||
            'Gagal menyimpan perubahan Rekap Gabungan Laporan Setoran Pengantaran. Silakan klik Save ulang.'
        );
        return;
      }
    }
    if (canDeleteData && deletedRekapTargets.length > 0) {
      deletedRekapTargets.forEach((t) => {
        deleteSetoranRekapRecords({
          rekapIds: t.rekapId ? [t.rekapId] : [],
          noRekaps: t.noRekap ? [t.noRekap] : [],
          muatan: {
            tglMuat: t.tglMuat,
            pic: t.pic,
            dTeam: t.dTeam,
            rit: t.rit,
          },
        });
      });
    }
    void flushSetoranPengantaranToCloud().then((cloudRes) => {
      if (!cloudRes.ok && cloudRes.errorMessage) {
        setSaveErrorMsg(
          `Perubahan tersimpan di perangkat lokal, namun sinkronisasi cloud gagal: ${cloudRes.errorMessage}`
        );
      }
    });
    syncDeliveryStatusesFromSetoran(merged);
    diffAndLogRecordList({
      modul: 'Setoran Pengantaran',
      beforeItems: rows,
      afterItems: syncedDisplayRows,
      getId: (r) => r.deliveryId,
      getReferensi: (r) =>
        r.isTTRekapGroup
          ? `${r.noTandaTerima || r.noFaktur} (${r.fakturCount ?? r.memberFakturs?.length ?? 1} Faktur Rekap · ${r.namaToko})`
          : `${r.noFaktur} (${r.namaToko})`,
      fields: LAP_SETORAN_PENGANTARAN_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Setoran pengantaran dihapus via Laporan (Tgl Setor: ${formatDateDDMMYYYY(r.tglSetor)}; PIC: ${r.pic})`,
    });
    setAllStoredItems(merged);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setRows(syncedDisplayRows);
    setDraftRows([]);
    setDeletedDeliveryIds([]);
    setDeletedRekapTargets([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(false);

    const deletedMsg =
      deletedSet.size > 0 ? ` (${deletedSet.size} faktur dihapus)` : '';
    triggerNotice(
      `Perubahan Laporan Setoran Pengantaran berhasil disimpan ke penyimpanan${deletedMsg}.`
    );
  };

  const handleNumericChange = (
    deliveryId: string,
    field: SetoranNumericField,
    rawValue: string
  ) => {
    const parsed = Math.round(Number(rawValue) || 0);
    const num = field === 'aje' ? parsed : Math.max(0, parsed);

    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        if (!prev.has(deliveryId)) return prev;
        const next = new Set(prev);
        next.delete(deliveryId);
        return next;
      });
    }

    const isExceptionField =
      field === 'pending' ||
      field === 'retur' ||
      field === 'kredit' ||
      field === 'transfer' ||
      field === 'cek';
    const isSmartRow = smartTunaiIds.has(deliveryId);

    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.deliveryId !== deliveryId) return row;
        const nextRow: DisplaySetoranPengantaranRow = { ...row, [field]: num };

        if (isExceptionField) {
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
          const oldSaldo = computeSetoranSaldo(row);

          if (isSmartRow) {
            const otherSum =
              (Number(nextRow.pending) || 0) +
              (Number(nextRow.retur) || 0) +
              (Number(nextRow.kredit) || 0) +
              (Number(nextRow.transfer) || 0) +
              (Number(nextRow.cek) || 0) +
              (Number(nextRow.aje) || 0);
            nextRow.tunai = Math.max(0, (Number(row.jumlah) || 0) - otherSum);
          } else if (oldSaldo === 0 && oldTunai > 0 && num > oldVal) {
            nextRow.tunai = Math.max(0, oldTunai - (num - oldVal));
          }
        }

        nextRow.kas = resolveAutoKasValue({
          divisi: nextRow.divisi,
          tunai: Number(nextRow.tunai) || 0,
          transfer: Number(nextRow.transfer) || 0,
          cek: Number(nextRow.cek) || 0,
          currentKas: nextRow.kas,
          isManualKas: manualKasIds.has(deliveryId),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: resolveActiveSettlementWilayah(
            homebaseCabang,
            resolveRecordCabang({
              cabang: nextRow.cabang,
              divisi: nextRow.divisi,
              kas: nextRow.kas,
            }),
            undefined,
            allowedKasList
          ),
          allowedKas: allowedKasList,
        });

        return nextRow;
      })
    );
  };

  const handleAutoFillSaldo = (deliveryId: string, targetField: 'tunai' | 'kredit') => {
    if (!isEditing) return;
    if (targetField === 'tunai') {
      setSmartTunaiIds((prev) => {
        const next = new Set(prev);
        next.add(deliveryId);
        return next;
      });
    }
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.deliveryId !== deliveryId) return row;
        const currentSaldo = computeSetoranSaldo(row);
        const nextVal = Math.max(0, (Number(row[targetField]) || 0) + currentSaldo);
        const nextRow: DisplaySetoranPengantaranRow = { ...row, [targetField]: nextVal };
        nextRow.kas = resolveAutoKasValue({
          divisi: nextRow.divisi,
          tunai: Number(nextRow.tunai) || 0,
          transfer: Number(nextRow.transfer) || 0,
          cek: Number(nextRow.cek) || 0,
          currentKas: nextRow.kas,
          isManualKas: manualKasIds.has(deliveryId),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: resolveActiveSettlementWilayah(
            homebaseCabang,
            resolveRecordCabang({
              cabang: nextRow.cabang,
              divisi: nextRow.divisi,
              kas: nextRow.kas,
            }),
            undefined,
            allowedKasList
          ),
          allowedKas: allowedKasList,
        });
        return nextRow;
      })
    );
  };

  const handleBulkSetAllTunai = () => {
    if (!isEditing || draftRows.length === 0) return;
    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = draftRows.map((row) => {
      const currentSaldo = computeSetoranSaldo(row);
      if (currentSaldo > 0) {
        filledCount += 1;
        nextSmart.add(row.deliveryId);
        const nextTunai = Math.max(0, (Number(row.tunai) || 0) + currentSaldo);
        return {
          ...row,
          tunai: nextTunai,
          kas: resolveAutoKasValue({
            divisi: row.divisi,
            tunai: nextTunai,
            transfer: Number(row.transfer) || 0,
            cek: Number(row.cek) || 0,
            currentKas: row.kas,
            isManualKas: manualKasIds.has(row.deliveryId),
            defaultKasMap: divisiDefaultKasMap,
            fallbackKas: bulkKasValue,
            wilayah: resolveActiveSettlementWilayah(
              homebaseCabang,
              resolveRecordCabang({
                cabang: row.cabang,
                divisi: row.divisi,
                kas: row.kas,
              }),
              undefined,
              allowedKasList
            ),
            allowedKas: allowedKasList,
          }),
        };
      }
      if ((Number(row.tunai) || 0) > 0 && currentSaldo === 0) {
        nextSmart.add(row.deliveryId);
      }
      return row;
    });

    setSmartTunaiIds(nextSmart);
    setDraftRows(updated);
    triggerNotice(
      filledCount > 0
        ? `${filledCount} faktur otomatis diisi lunas Tunai (Saldo = 0). Edit kolom pengecualian jika ada Transfer/Kredit/Pending/Retur.`
        : 'Seluruh faktur pada hasil pencarian ini sudah tidak memiliki sisa Saldo.'
    );
  };

  const handleBulkResetZero = () => {
    if (!isEditing || draftRows.length === 0) return;
    setSmartTunaiIds(new Set());
    setDraftRows((prev) =>
      prev.map((row) => ({
        ...row,
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        kas: manualKasIds.has(row.deliveryId) ? row.kas : '',
      }))
    );
    triggerNotice(`Seluruh nominal pelunasan (${draftRows.length} faktur) direset ke 0.`);
  };

  const handleTextFieldChange = (
    deliveryId: string,
    field: 'kas' | 'ketPending',
    value: string
  ) => {
    if (field === 'kas') {
      setManualKasIds((prev) => {
        const next = new Set(prev);
        if (value.trim()) next.add(deliveryId);
        else next.delete(deliveryId);
        return next;
      });
    }
    setDraftRows((prev) =>
      prev.map((row) => (row.deliveryId === deliveryId ? { ...row, [field]: value } : row))
    );
  };

  // Determine if all draft rows currently share the exact same Kas value
  const bulkKasValue = useMemo(() => {
    if (!isEditing || draftRows.length === 0) return '';
    const firstKas = (draftRows[0].kas || '').trim();
    if (!firstKas) return '';
    const allSame = draftRows.every((row) => (row.kas || '').trim() === firstKas);
    return allSame ? firstKas : '';
  }, [isEditing, draftRows]);

  const handleBulkSetKas = (selectedKas: string) => {
    if (!isEditing || !selectedKas) return;
    setManualKasIds((prev) => {
      const next = new Set(prev);
      draftRows.forEach((row) => next.add(row.deliveryId));
      return next;
    });
    setDraftRows((prev) => prev.map((row) => ({ ...row, kas: selectedKas })));
    triggerNotice(`Kas untuk seluruh ${draftRows.length} faktur diisi menjadi "${selectedKas}".`);
  };

  const handleDeleteDraftRow = (deliveryId: string) => {
    if (!canDeleteData) return;
    const target = draftRows.find((row) => row.deliveryId === deliveryId);
    const idSet = new Set<string>([deliveryId]);
    if (target?.rekapId) idSet.add(target.rekapId);
    const canonicalRekapId = target
      ? makeRekapRecordId(
          target.noRekap,
          target.noTT || target.noTandaTerima || target.noFaktur
        )
      : '';
    if (canonicalRekapId) idSet.add(canonicalRekapId);
    if (target?.isTTRekapGroup && target.memberDeliveryIds && target.memberDeliveryIds.length > 0) {
      target.memberDeliveryIds.forEach((id) => idSet.add(id));
    }
    const idsToDelete = Array.from(idSet);

    if (target?.isTTRekapGroup) {
      setDeletedRekapTargets((prev) => [
        ...prev,
        {
          rekapId: canonicalRekapId || target.rekapId,
          noRekap: target.noRekap,
          tglMuat: target.tglMuat,
          pic: target.pic,
          dTeam: target.dTeam,
          rit: target.rit,
        },
      ]);
    }

    setDraftRows((prev) => prev.filter((row) => row.deliveryId !== deliveryId));
    setDeletedDeliveryIds((prev) => {
      const next = [...prev];
      idsToDelete.forEach((id) => {
        if (!next.includes(id)) next.push(id);
      });
      return next;
    });
    setSmartTunaiIds((prev) => {
      if (!prev.has(deliveryId)) return prev;
      const next = new Set(prev);
      next.delete(deliveryId);
      return next;
    });
  };

  const handleExportExcel = () => {
    if (!hasSearched || activeRows.length === 0) return;
    exportLaporanSetoranPengantaranToExcel(activeRows, appliedMeta);
    triggerNotice(`${activeRows.length} data Laporan Setoran Pengantaran berhasil diexport ke Excel.`);
  };

  const canExport = hasSearched && activeRows.length > 0;
  const showDeleteCol = isEditing && canDeleteData;

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman + Tombol Export di kanan atas */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Laporan Setoran Pengantaran
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {hasSearched ? (
              <>
                {totalFakturCount > activeRows.length
                  ? `${activeRows.length} baris (${totalFakturCount} faktur) ditemukan`
                  : `${activeRows.length} faktur ditemukan`}
                <span aria-hidden="true" className="mx-1.5">·</span>
                Jumlah Rp {formatNominal(totals.jumlah)}
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span
                  className={
                    totals.saldo === 0
                      ? 'text-emerald-700 font-medium'
                      : 'text-red-700 font-medium'
                  }
                >
                  Saldo Rp {formatNominal(totals.saldo)}
                </span>
              </>
            ) : (
              <>
                Sumber: Setoran Pengantaran ({scopedStoredItems.length} transaksi tersimpan) · Atur filter lalu klik Search
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5">
        {saveErrorMsg && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-md border border-red-300 bg-red-50 text-red-900 flex flex-wrap items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-start gap-2 text-xs leading-relaxed font-medium">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <span>{saveErrorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSaveErrorMsg(null)}
              aria-label="Tutup pesan error"
              className="inline-flex items-center justify-center w-6 h-6 rounded text-red-700 hover:bg-red-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* 2. Form Filter Pencarian (6 baris berurutan ke bawah) */}
        <div className="relative z-20 border border-slate-200 rounded-md bg-slate-50/50 p-4 shrink-0">
          <div className="max-w-2xl space-y-2">
            {/* 1. Tgl Setor (rentang Tanggal Awal S/d Tanggal Akhir) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-tgl-setor-start"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Tgl Setor
              </label>
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <input
                  id="lsp-tgl-setor-start"
                  type="date"
                  value={tglSetorStart}
                  onChange={(e) => setTglSetorStart(e.target.value)}
                  aria-label="Tanggal Awal Setor"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>
                <input
                  id="lsp-tgl-setor-end"
                  type="date"
                  value={tglSetorEnd}
                  onChange={(e) => setTglSetorEnd(e.target.value)}
                  aria-label="Tanggal Akhir Setor"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* 2. Tgl Muat (rentang Tanggal Awal S/d Tanggal Akhir) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-tgl-muat-start"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Tgl Muat
              </label>
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <input
                  id="lsp-tgl-muat-start"
                  type="date"
                  value={tglMuatStart}
                  onChange={(e) => setTglMuatStart(e.target.value)}
                  aria-label="Tanggal Awal Muat"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>
                <input
                  id="lsp-tgl-muat-end"
                  type="date"
                  value={tglMuatEnd}
                  onChange={(e) => setTglMuatEnd(e.target.value)}
                  aria-label="Tanggal Akhir Muat"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* 3. PIC */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-pic"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                PIC
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsp-pic"
                  value={selectedPic}
                  options={picOptions}
                  onChange={setSelectedPic}
                  allLabel="Semua PIC"
                  ariaLabel="Filter PIC"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada PIC pada rentang tanggal ini"
                />
              </div>
            </div>

            {/* 4. D Team */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-dteam"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                D Team
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsp-dteam"
                  value={selectedDTeam}
                  options={dTeamOptions}
                  onChange={setSelectedDTeam}
                  allLabel="Semua D Team"
                  ariaLabel="Filter D Team"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada D Team pada filter ini"
                />
              </div>
            </div>

            {/* 5. Rit */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-rit"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Rit
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsp-rit"
                  value={selectedRit}
                  options={ritOptions}
                  onChange={setSelectedRit}
                  allLabel="Semua Rit"
                  ariaLabel="Filter Rit"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada Rit pada filter ini"
                />
              </div>
            </div>

            {/* 6. Divisi */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsp-divisi"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Divisi
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsp-divisi"
                  value={selectedDivisi}
                  options={divisiOptions}
                  onChange={setSelectedDivisi}
                  allLabel="Semua Divisi"
                  ariaLabel="Filter Divisi"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada Divisi pada filter ini"
                />
              </div>
            </div>
          </div>
        </div>

        {/* 3. Baris Tombol Aksi (Search di kiri, Edit | Save di kanan) */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSearch}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              Search
            </button>

            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasAnyFilterValue}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filter
            </button>

            {hasSearched && (
              <span className="text-xs text-slate-500">
                {isEditing ? (
                  <span className="text-amber-800 font-medium">
                    {canDeleteData
                      ? 'Mode Edit aktif — koreksi nominal, Kas, Ket Pending, atau hapus baris, lalu klik Save.'
                      : 'Mode Edit aktif — koreksi nominal, Kas, atau Ket Pending, lalu klik Save.'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    Tabel terkunci (read-only)
                  </span>
                )}
              </span>
            )}
          </div>

          {canEditOperational && (
            <div className="flex flex-wrap items-center gap-2">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={handleBulkSetAllTunai}
                    disabled={draftRows.length === 0}
                    title="Isi otomatis sisa Saldo ke kolom Tunai untuk seluruh faktur hasil pencarian"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Set Semua Tunai
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkResetZero}
                    disabled={draftRows.length === 0}
                    title="Kembalikan seluruh nominal pelunasan ke 0"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset 0
                  </button>
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-blue-50/75 border border-blue-200 rounded-md">
                    <label
                      htmlFor="lsp-bulk-kas"
                      className="text-xs font-semibold text-blue-900 whitespace-nowrap"
                    >
                      Set Semua Kas
                    </label>
                    <select
                      id="lsp-bulk-kas"
                      value={bulkKasValue}
                      onChange={(e) => handleBulkSetKas(e.target.value)}
                      aria-label="Set Semua Kas untuk seluruh faktur hasil pencarian"
                      className="px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 cursor-pointer"
                    >
                      <option value="">-- Pilih Kas --</option>
                      {filterAllowedKasOptions(masterKas, allowedKasList, bulkKasValue).map(
                        (kasOpt) => (
                          <option key={kasOpt} value={kasOpt}>
                            {kasOpt}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  disabled={!hasSearched || rows.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>

        <BackgroundSyncBanner
          visible={isEditing && hasBackgroundUpdate}
          onReload={() => {
            handleSilentRefresh();
            clearBackgroundUpdate();
          }}
          onDismiss={clearBackgroundUpdate}
        />

        {/* 4. Tabel Laporan Setoran Pengantaran (15 Kolom — tidak tampil sebelum Search diklik) */}
        {!hasSearched ? (
          <div className="flex-1 min-h-[180px] border border-dashed border-slate-300 rounded-md bg-slate-50/60 flex items-center justify-center p-8 text-center">
            <div className="max-w-md">
              <p className="text-sm font-semibold text-slate-800 mb-1">
                Laporan Setoran Pengantaran Belum Ditampilkan
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Atur filter <strong>Tgl Setor</strong>, <strong>Tgl Muat</strong>, <strong>PIC</strong>, <strong>D Team</strong>, <strong>Rit</strong>, dan <strong>Divisi</strong> di atas (atau kosongkan untuk menampilkan semua data), lalu klik tombol <strong>Search</strong>.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
              <table className="w-full text-xs border-collapse min-w-[1680px]">
                <thead className="sticky top-0 z-10 border-b border-slate-300">
                  <tr className="font-semibold">
                    <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-24">
                      Divisi
                    </th>
                    <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                      No Rekap
                    </th>
                    <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-44">
                      No Faktur / No TT
                    </th>
                    <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[160px]">
                      Nama Toko
                    </th>
                    <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-300 whitespace-nowrap w-28">
                      Jumlah
                    </th>
                    {NUMERIC_COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28"
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                      Saldo
                    </th>
                    <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                      Kas
                    </th>
                    {/* Kolom 15: Ket Pending (Header Kuning) */}
                    <th className="px-2.5 py-2.5 text-left bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-48">
                      Ket Pending
                    </th>
                    {showDeleteCol && (
                      <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 whitespace-nowrap w-14">
                        Hapus
                      </th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {activeRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={showDeleteCol ? 16 : 15}
                        className="px-6 py-12 text-center text-slate-500"
                      >
                        <p className="text-sm font-medium text-slate-700 mb-1">
                          Tidak ada data Setoran Pengantaran yang cocok dengan filter tersebut.
                        </p>
                        <p className="text-xs text-slate-500">
                          Pastikan transaksi sudah disimpan melalui menu <strong>Setoran Pengantaran</strong> atau ubah kriteria filter di atas.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    paginatedRows.map((row, idx) => {
                      const saldo = computeSetoranSaldo(row);

                      return (
                        <tr
                          key={row.deliveryId}
                          className={`${
                            isEditing
                              ? 'bg-amber-50/15'
                              : idx % 2 === 1
                                ? 'bg-slate-50/50 hover:bg-blue-50/35'
                                : 'bg-white hover:bg-blue-50/35'
                          } transition-colors`}
                        >
                          {/* 1. Divisi */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.divisi}
                          </td>

                          {/* 2. No Rekap */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {row.noRekap}
                          </td>

                          {/* 3. No Faktur / No TT */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono tabular-nums font-medium text-slate-900">
                                {row.isTTRekapGroup
                                  ? row.noTandaTerima || row.noFaktur
                                  : row.noFaktur}
                              </span>
                              {row.isTTRekapGroup && (
                                <span
                                  title={
                                    row.memberFakturs && row.memberFakturs.length > 0
                                      ? `Rincian faktur: ${row.memberFakturs.join(', ')}`
                                      : undefined
                                  }
                                  className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded"
                                >
                                  {row.fakturCount ?? row.memberFakturs?.length ?? 1} Faktur Rekap
                                </span>
                              )}
                              {row.isLintasCabang && (
                                <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300 rounded">
                                  Setoran Lintas Cabang
                                  {row.cabangAsal && row.cabangPenyetor
                                    ? ` (${row.cabangAsal}→${row.cabangPenyetor})`
                                    : ''}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-400">
                              Setor {formatDateDDMMYYYY(row.tglSetor)} · {row.pic}
                            </div>
                          </td>

                          {/* 4. Nama Toko */}
                          <td
                            title={
                              row.isTTRekapGroup && row.allStoresLabel
                                ? row.allStoresLabel
                                : undefined
                            }
                            className="px-2.5 py-2 border-r border-slate-200 font-medium text-slate-900"
                          >
                            {row.namaToko}
                          </td>

                          {/* 5. Jumlah */}
                          <td className="px-2.5 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(row.jumlah)}
                          </td>

                          {/* 6-12. Pending, Retur, Kredit, Tunai, Transfer, Cek, Aje */}
                          {NUMERIC_COLUMNS.map((col) => {
                            const canAutoFill = col.key === 'tunai' || col.key === 'kredit';
                            const val = Number(row[col.key]) || 0;

                            return (
                              <td
                                key={col.key}
                                onDoubleClick={
                                  canAutoFill && isEditing
                                    ? () =>
                                        handleAutoFillSaldo(
                                          row.deliveryId,
                                          col.key as 'tunai' | 'kredit'
                                        )
                                    : undefined
                                }
                                title={
                                  canAutoFill && isEditing
                                    ? 'Double-click untuk otomatis mengisi sisa Saldo'
                                    : undefined
                                }
                                className="px-1.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums"
                              >
                                {isEditing ? (
                                  col.key === 'aje' ? (
                                    <SignedNumberInput
                                      value={val}
                                      onChange={(nextNum) =>
                                        handleNumericChange(
                                          row.deliveryId,
                                          'aje',
                                          String(nextNum)
                                        )
                                      }
                                      ariaLabel={`${col.label} untuk ${row.noFaktur}`}
                                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                                    />
                                  ) : (
                                    <input
                                      type="number"
                                      min={0}
                                      value={val}
                                      onChange={(e) =>
                                        handleNumericChange(row.deliveryId, col.key, e.target.value)
                                      }
                                      onDoubleClick={
                                        canAutoFill
                                          ? (e) => {
                                              e.stopPropagation();
                                              handleAutoFillSaldo(
                                                row.deliveryId,
                                                col.key as 'tunai' | 'kredit'
                                              );
                                            }
                                          : undefined
                                      }
                                      aria-label={`${col.label} untuk ${row.noFaktur}`}
                                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                                    />
                                  )
                                ) : (
                                  <span
                                    className={`px-1 ${
                                      val < 0
                                        ? 'text-red-700 font-medium'
                                        : val > 0
                                          ? 'text-slate-900 font-medium'
                                          : 'text-slate-400'
                                    }`}
                                  >
                                    {formatNominal(val)}
                                  </span>
                                )}
                              </td>
                            );
                          })}

                          {/* 13. Saldo */}
                          <td
                            className={`px-2.5 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                              saldo === 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {formatNominal(saldo)}
                          </td>

                          {/* 14. Kas */}
                          <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap">
                            {isEditing ? (
                              <select
                                value={row.kas}
                                onChange={(e) =>
                                  handleTextFieldChange(row.deliveryId, 'kas', e.target.value)
                                }
                                aria-label={`Kas untuk ${row.noFaktur}`}
                                className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                              >
                                <option value="">-- Kas --</option>
                                {filterAllowedKasOptions(masterKas, allowedKasList, row.kas).map(
                                  (kasOpt) => (
                                    <option key={kasOpt} value={kasOpt}>
                                      {kasOpt}
                                    </option>
                                  )
                                )}
                              </select>
                            ) : (
                              <span className="text-slate-800">{row.kas || '-'}</span>
                            )}
                          </td>

                          {/* 15. Ket Pending (Header Kuning) */}
                          <td
                            className={`px-2 py-1.5 ${
                              isEditing ? 'bg-amber-50/50' : ''
                            }${showDeleteCol ? ' border-r border-slate-200' : ''}`}
                          >
                            {isEditing ? (
                              <input
                                type="text"
                                value={row.ketPending}
                                onChange={(e) =>
                                  handleTextFieldChange(
                                    row.deliveryId,
                                    'ketPending',
                                    e.target.value
                                  )
                                }
                                placeholder="Keterangan pending..."
                                aria-label={`Ket Pending untuk ${row.noFaktur}`}
                                className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-amber-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                            ) : (
                              <span className="text-slate-700">{row.ketPending || '-'}</span>
                            )}
                          </td>

                          {/* Hapus (Mode Edit - khusus Administrator) */}
                          {showDeleteCol && (
                            <td className="px-2 py-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteDraftRow(row.deliveryId)}
                                aria-label={`Hapus setoran faktur ${row.noFaktur}`}
                                title="Hapus baris"
                                className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Baris Total Akumulasi Seluruh Hasil Filter */}
                <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={4} className="px-2.5 py-2.5 text-right border-r border-slate-200">
                      {totalFakturCount > activeRows.length
                        ? `Total (${activeRows.length} Baris · ${totalFakturCount} Faktur)`
                        : `Total (${activeRows.length} Faktur)`}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.jumlah)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.pending)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.retur)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.kredit)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.tunai)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.transfer)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.cek)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.aje)}
                    </td>
                    <td
                      className={`px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap ${
                        totals.saldo === 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatNominal(totals.saldo)}
                    </td>
                    <td colSpan={showDeleteCol ? 3 : 2} className="px-2.5 py-2.5" />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Kontrol Pagination (default 10 data) */}
            <TablePagination
              totalItems={activeRows.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
