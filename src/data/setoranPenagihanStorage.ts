import {
  computePelunasanTotal,
  CreditInvoiceCandidate,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';

export { SETORAN_PENAGIHAN_STORAGE_KEY };
import { DeliveryItem } from '../types/delivery';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import { TandaTerimaItem } from '../types/tandaTerima';
import { loadDeliveryFromStorage } from './deliveryStorage';
import { CabangWilayah } from './masterDataStorage';
import { loadOpeningKreditItems } from './openingBalanceStorage';
import { loadPenjualanFromStorage } from './penjualanStorage';
import { loadSetoranPengantaranFromStorage } from './setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from './tandaTerimaStorage';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';
import { resolveRecordCabang } from '../utils/branchAccess';
import { RETUR_FULL_STORAGE_KEY } from '../utils/laporanLK';
import { buildGroupedPenagihanCreditCandidates } from '../utils/tandaTerimaRekapSetoran';

function loadReturFullFakturSet(): Set<string> {
  const set = new Set<string>();
  try {
    const raw = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (!raw) return set;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return set;
    parsed.forEach((entry: unknown) => {
      if (typeof entry === 'string') {
        const k = entry.trim().toLowerCase();
        if (k) set.add(k);
        return;
      }
      if (!entry || typeof entry !== 'object') return;
      const fk = String((entry as Record<string, unknown>).noFaktur ?? '')
        .trim()
        .toLowerCase();
      if (fk && fk !== '-') set.add(fk);
    });
  } catch {
    // Ignore read error
  }
  return set;
}

export function loadSetoranPenagihanFromStorage(): SetoranPenagihanItem[] {
  try {
    const raw = appStorageGetRaw(SETORAN_PENAGIHAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSetoranPenagihanToStorage(items: SetoranPenagihanItem[]): void {
  try {
    appStorageSetRaw(SETORAN_PENAGIHAN_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(SETORAN_PENAGIHAN_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}



export interface CrossBranchPaymentEntry {
  deliveryId: string;
  amount: number;
}

export interface CrossBranchCreditPaymentIndex {
  paidByDeliveryId: Map<string, number>;
  paidByFaktur: Map<string, number>;
  crossBranchPenagihanByFaktur: Map<string, CrossBranchPaymentEntry[]>;
  crossBranchPengantaranByFaktur: Map<string, CrossBranchPaymentEntry[]>;
  returFullSettledDeliveryIds: Set<string>;
  returFullSettledFakturs: Set<string>;
}

function computeDirectPengantaranSettled(row: SetoranPengantaranItem): number {
  return (
    (Number(row.retur) || 0) +
    (Number(row.tunai) || 0) +
    (Number(row.transfer) || 0) +
    (Number(row.cek) || 0) +
    (Number(row.aje) || 0)
  );
}

/**
 * Membangun indeks pelunasan kredit termasuk pelunasan lintas cabang (PS <-> MW)
 * baik dari Setoran Penagihan maupun pelunasan langsung (Tunai/TF/Cek/Retur/Aje)
 * pada Setoran Pengantaran atas Tanda Terima pecahan lintas cabang.
 */
export function buildCrossBranchCreditPaymentIndex(params: {
  setoranPengantaran: readonly SetoranPengantaranItem[];
  penagihanList: readonly SetoranPenagihanItem[];
  deliveryById?: ReadonlyMap<string, DeliveryItem>;
  ttById?: ReadonlyMap<string, TandaTerimaItem>;
  ttByNoAndFaktur?: ReadonlyMap<string, TandaTerimaItem>;
}): CrossBranchCreditPaymentIndex {
  const { setoranPengantaran, penagihanList, deliveryById, ttById, ttByNoAndFaktur } = params;

  const paidByDeliveryId = new Map<string, number>();
  const paidByFaktur = new Map<string, number>();
  const crossBranchPenagihanByFaktur = new Map<string, CrossBranchPaymentEntry[]>();
  const crossBranchPengantaranByFaktur = new Map<string, CrossBranchPaymentEntry[]>();
  const returFullSettledDeliveryIds = new Set<string>();
  const returFullSettledFakturs = new Set<string>();

  const crossBranchDeliveryIdSet = new Set<string>();

  const isRowCrossBranch = (sp: SetoranPengantaranItem): boolean => {
    if (sp.isLintasCabang) return true;
    const dlv = sp.deliveryId ? deliveryById?.get(sp.deliveryId) : undefined;
    if (dlv?.isLintasCabang) return true;
    if (dlv?.tandaTerimaId && ttById?.get(dlv.tandaTerimaId)?.isLintasCabang) return true;
    const normTT = (sp.noTandaTerima || dlv?.noTandaTerima || '').trim().toLowerCase();
    const normF = (sp.noFaktur || '').trim().toLowerCase();
    if (normTT && normF && ttByNoAndFaktur?.get(`${normTT}::${normF}`)?.isLintasCabang) {
      return true;
    }
    return false;
  };

  setoranPengantaran.forEach((sp) => {
    const isCross = isRowCrossBranch(sp);
    if (!isCross) return;
    if (sp.deliveryId) crossBranchDeliveryIdSet.add(sp.deliveryId);

    const directSettled = computeDirectPengantaranSettled(sp);
    const normFaktur = (sp.noFaktur || '').trim().toLowerCase();
    if (directSettled > 0 && normFaktur && normFaktur !== '-') {
      const list = crossBranchPengantaranByFaktur.get(normFaktur) ?? [];
      list.push({ deliveryId: sp.deliveryId, amount: directSettled });
      crossBranchPengantaranByFaktur.set(normFaktur, list);
    }
  });

  penagihanList.forEach((p) => {
    const paid = computePelunasanTotal(p);
    if (p.deliveryId) {
      paidByDeliveryId.set(p.deliveryId, (paidByDeliveryId.get(p.deliveryId) ?? 0) + paid);
    }
    const normFaktur = (p.noFaktur || '').trim().toLowerCase();
    if (normFaktur && normFaktur !== '-') {
      paidByFaktur.set(normFaktur, (paidByFaktur.get(normFaktur) ?? 0) + paid);
    }
    if (p.returFullId) {
      if (p.deliveryId) returFullSettledDeliveryIds.add(p.deliveryId);
      if (normFaktur && normFaktur !== '-') returFullSettledFakturs.add(normFaktur);
    }

    const isCrossPayment = Boolean(
      p.isLintasCabang ||
        (p.deliveryId && crossBranchDeliveryIdSet.has(p.deliveryId)) ||
        (p.deliveryId && deliveryById?.get(p.deliveryId)?.isLintasCabang)
    );
    if (isCrossPayment && paid > 0 && normFaktur && normFaktur !== '-') {
      const list = crossBranchPenagihanByFaktur.get(normFaktur) ?? [];
      list.push({ deliveryId: p.deliveryId, amount: paid });
      crossBranchPenagihanByFaktur.set(normFaktur, list);
    }
  });

  return {
    paidByDeliveryId,
    paidByFaktur,
    crossBranchPenagihanByFaktur,
    crossBranchPengantaranByFaktur,
    returFullSettledDeliveryIds,
    returFullSettledFakturs,
  };
}

/**
 * Menghitung total pelunasan efektif untuk satu baris kredit secara real-time:
 * - Pelunasan langsung pada `deliveryId` baris kredit tersebut selalu dihitung penuh.
 * - Jika baris ini adalah faktur kredit asal (bukan pecahan lintas cabang), pelunasan lintas cabang
 *   dari cabang lain (via Setoran Penagihan maupun Tunai/TF/Cek/Retur/Aje Setoran Pengantaran
 *   pada Tanda Terima pecahan dengan `noFaktur` yang sama) otomatis memotong saldo faktur asal.
 * - Mencegah double-counting dan menjamin sisa kredit tidak pernah negatif (`Math.max(0, ...)`).
 */
export function computeEffectiveCreditPaid(params: {
  deliveryId: string;
  normFaktur: string;
  creditRowCountForFaktur: number;
  isRowCrossBranchSplit: boolean;
  index: CrossBranchCreditPaymentIndex;
}): number {
  const { deliveryId, normFaktur, creditRowCountForFaktur, isRowCrossBranchSplit, index } = params;
  const hasDirectDeliveryPayment = index.paidByDeliveryId.has(deliveryId);
  const usedFakturFallback = !hasDirectDeliveryPayment && creditRowCountForFaktur <= 1;

  const directPaid = hasDirectDeliveryPayment
    ? (index.paidByDeliveryId.get(deliveryId) ?? 0)
    : usedFakturFallback && normFaktur
      ? (index.paidByFaktur.get(normFaktur) ?? 0)
      : 0;

  if (isRowCrossBranchSplit || !normFaktur) {
    return directPaid;
  }

  let crossBranchReduction = 0;

  // Jika tidak memakai fallback paidByFaktur (yang sudah mencakup semua penagihan untuk noFaktur ini),
  // tambahkan pelunasan Setoran Penagihan lintas cabang dari deliveryId lain dengan noFaktur sama.
  if (!usedFakturFallback) {
    const crossPenagihan = index.crossBranchPenagihanByFaktur.get(normFaktur);
    if (crossPenagihan) {
      for (const entry of crossPenagihan) {
        if (entry.deliveryId !== deliveryId) {
          crossBranchReduction += entry.amount;
        }
      }
    }
  }

  // Pelunasan langsung (Tunai/TF/Cek/Retur/Aje) pada Setoran Pengantaran lintas cabang
  // dari deliveryId lain dengan noFaktur yang sama selalu ikut memotong piutang faktur asal.
  const crossPengantaran = index.crossBranchPengantaranByFaktur.get(normFaktur);
  if (crossPengantaran) {
    for (const entry of crossPengantaran) {
      if (entry.deliveryId !== deliveryId) {
        crossBranchReduction += entry.amount;
      }
    }
  }

  return directPaid + crossBranchReduction;
}

/**
 * Compute real-time remaining credit (Sisa Kredit) for invoices where Kredit > 0
 * in skppf_setoran_pengantaran plus opening-balance credits in skppf_list_kredit_awal.
 * Also resolves Tanda Terima recipient store name (Nama Toko tujuan), No Tanda Terima,
 * operational branch for cross-branch split TTs, and real-time cross-branch balance sync.
 */
export function getCreditInvoiceCandidates(
  existingPenagihan?: SetoranPenagihanItem[]
): CreditInvoiceCandidate[] {
  const setoranPengantaran = loadSetoranPengantaranFromStorage();
  const openingKreditList = loadOpeningKreditItems();
  const penagihanList = existingPenagihan ?? loadSetoranPenagihanFromStorage();
  const deliveryList = loadDeliveryFromStorage();
  const penjualanList = loadPenjualanFromStorage();
  const tandaTerimaList = loadTandaTerimaFromStorage();

  const deliveryById = new Map<string, DeliveryItem>();
  const tglFakturByFaktur = new Map<string, string>();
  const posoMwByFaktur = new Map<string, string>();
  penjualanList.forEach((p) => {
    const key = p.noFaktur?.trim().toLowerCase();
    if (key && p.tglFaktur?.trim()) {
      tglFakturByFaktur.set(key, p.tglFaktur.trim());
    }
    if (key && p.posoMw?.trim()) {
      posoMwByFaktur.set(key, p.posoMw.trim());
    }
  });
  deliveryList.forEach((d) => {
    deliveryById.set(d.id, d);
    const key = d.noFaktur?.trim().toLowerCase();
    if (key && d.tglFaktur?.trim() && !tglFakturByFaktur.has(key)) {
      tglFakturByFaktur.set(key, d.tglFaktur.trim());
    }
    if (key && d.posoMw?.trim() && !posoMwByFaktur.has(key)) {
      posoMwByFaktur.set(key, d.posoMw.trim());
    }
  });

  // Lookup Tanda Terima by id, (noTT + noFaktur), and latest per noFaktur
  const ttById = new Map<string, TandaTerimaItem>();
  const ttByNoAndFaktur = new Map<string, TandaTerimaItem>();
  const latestTTByFaktur = new Map<string, TandaTerimaItem>();

  tandaTerimaList.forEach((tt) => {
    ttById.set(tt.id, tt);
    const normTT = (tt.noTandaTerima || '').trim().toLowerCase();
    const normFaktur = (tt.noFaktur || '').trim().toLowerCase();
    if (normTT && normFaktur) {
      ttByNoAndFaktur.set(`${normTT}::${normFaktur}`, tt);
    }
    if (normFaktur) {
      const prev = latestTTByFaktur.get(normFaktur);
      if (!prev || (tt.tglTandaTerima || '') >= (prev.tglTandaTerima || '')) {
        latestTTByFaktur.set(normFaktur, tt);
      }
    }
  });

  const resolveLinkedTT = (
    dlv: DeliveryItem | undefined,
    noTandaTerima: string | undefined,
    normFaktur: string
  ): TandaTerimaItem | undefined => {
    if (dlv?.tandaTerimaId) {
      const byId = ttById.get(dlv.tandaTerimaId);
      if (byId) return byId;
    }
    const dlvNoTT = (noTandaTerima || dlv?.noTandaTerima || '').trim().toLowerCase();
    if (dlvNoTT && normFaktur) {
      const byPair = ttByNoAndFaktur.get(`${dlvNoTT}::${normFaktur}`);
      if (byPair) return byPair;
    }
    return normFaktur ? latestTTByFaktur.get(normFaktur) : undefined;
  };

  const paymentIndex = buildCrossBranchCreditPaymentIndex({
    setoranPengantaran,
    penagihanList,
    deliveryById,
    ttById,
    ttByNoAndFaktur,
  });

  const returFullFakturSet = loadReturFullFakturSet();
  const activeSetoranCredits = setoranPengantaran.filter((sp) => (Number(sp.kredit) || 0) > 0);

  // Track non-cross-branch fakturs in SetoranPengantaran so Opening Kredit for the original branch is preserved when only a cross-branch split TT exists
  const nonCrossSetoranFakturs = new Set<string>();
  const creditRowCountByFaktur = new Map<string, number>();

  const enrichedSetoranCredits = activeSetoranCredits.map((sp) => {
    const normFaktur = sp.noFaktur.trim().toLowerCase();
    const dlv = sp.deliveryId ? deliveryById.get(sp.deliveryId) : undefined;
    const linkedTT = resolveLinkedTT(dlv, sp.noTandaTerima, normFaktur);
    const isCrossSplit = Boolean(
      dlv?.isLintasCabang ||
        linkedTT?.isLintasCabang ||
        (sp.isLintasCabang && Boolean(sp.noTandaTerima || dlv?.noTandaTerima))
    );
    const isLintas = Boolean(sp.isLintasCabang || dlv?.isLintasCabang || linkedTT?.isLintasCabang);
    const originBranch: CabangWilayah | undefined =
      dlv?.cabangAsal || linkedTT?.cabangAsal || sp.cabangAsal;

    if (normFaktur) {
      creditRowCountByFaktur.set(normFaktur, (creditRowCountByFaktur.get(normFaktur) ?? 0) + 1);
      if (!isCrossSplit) {
        nonCrossSetoranFakturs.add(normFaktur);
      }
    }

    // Cabang operasional: untuk TT pecahan lintas cabang, pakai cabang pembuat TT/Delivery (misal 'PS'),
    // sehingga tampil langsung di List Kredit & Setoran Penagihan Admin Poso.
    const resolvedCabang: CabangWilayah =
      isCrossSplit && (linkedTT?.cabang || dlv?.cabang || sp.cabang)
        ? (linkedTT?.cabang || dlv?.cabang || sp.cabang)!
        : resolveRecordCabang({
            cabang: sp.cabang || sp.cabangAsal || linkedTT?.cabang,
            posoMw: dlv?.posoMw || posoMwByFaktur.get(normFaktur),
            divisi: sp.divisi,
            kas: sp.kas,
          });

    return { sp, normFaktur, dlv, linkedTT, isCrossSplit, isLintas, originBranch, resolvedCabang };
  });

  const eligibleOpeningCredits = openingKreditList.filter((rec) => {
    if ((Number(rec.jumlah) || 0) <= 0) return false;
    const normFaktur = rec.noFaktur.trim().toLowerCase();
    if (!normFaktur || nonCrossSetoranFakturs.has(normFaktur)) return false;
    creditRowCountByFaktur.set(normFaktur, (creditRowCountByFaktur.get(normFaktur) ?? 0) + 1);
    return true;
  });

  const candidates: CreditInvoiceCandidate[] = [];

  enrichedSetoranCredits.forEach(
    ({ sp, normFaktur, dlv, linkedTT, isCrossSplit, isLintas, originBranch, resolvedCabang }) => {
      const nominalKredit = Number(sp.kredit) || 0;
      const resolvedNamaToko =
        (linkedTT?.namaToko || '').trim() ||
        (dlv?.namaToko || '').trim() ||
        sp.namaToko;
      const resolvedNoTT =
        (sp.noTandaTerima || '').trim() ||
        (dlv?.noTandaTerima || '').trim() ||
        (linkedTT?.noTandaTerima || '').trim() ||
        undefined;

      const rawPaid = computeEffectiveCreditPaid({
        deliveryId: sp.deliveryId,
        normFaktur,
        creditRowCountForFaktur: normFaktur ? (creditRowCountByFaktur.get(normFaktur) ?? 1) : 1,
        isRowCrossBranchSplit: isCrossSplit,
        index: paymentIndex,
      });
      const isClosedByReturFull = Boolean(
        paymentIndex.returFullSettledDeliveryIds.has(sp.deliveryId) ||
          (normFaktur &&
            (paymentIndex.returFullSettledFakturs.has(normFaktur) ||
              returFullFakturSet.has(normFaktur)))
      );
      const totalDilunasi = isClosedByReturFull ? Math.max(nominalKredit, rawPaid) : rawPaid;
      const sisaKredit = isClosedByReturFull ? 0 : Math.max(0, nominalKredit - totalDilunasi);

      candidates.push({
        deliveryId: sp.deliveryId,
        divisi: sp.divisi,
        noRekap: sp.noRekap,
        noFaktur: sp.noFaktur,
        noTandaTerima: resolvedNoTT,
        tglFaktur: tglFakturByFaktur.get(normFaktur) || '',
        namaToko: resolvedNamaToko,
        tglKredit: sp.tglSetor,
        picPengantaran: sp.pic,
        nominalKredit,
        totalDilunasi,
        sisaKredit,
        cabang: resolvedCabang,
        ...(isLintas
          ? {
              isLintasCabang: true,
              cabangAsal: originBranch || (resolvedCabang === 'PS' ? 'MW' : 'PS'),
            }
          : {}),
      });
    }
  );

  const seenOpeningFakturs = new Set<string>();
  eligibleOpeningCredits.forEach((rec) => {
    const nominalKredit = Number(rec.jumlah) || 0;
    const normFaktur = rec.noFaktur.trim().toLowerCase();
    if (!normFaktur || seenOpeningFakturs.has(normFaktur)) return;
    seenOpeningFakturs.add(normFaktur);

    const linkedTT = latestTTByFaktur.get(normFaktur);
    const isLinkedTTCross = Boolean(linkedTT?.isLintasCabang);
    const resolvedNamaToko = (!isLinkedTTCross && (linkedTT?.namaToko || '').trim()) || rec.namaToko;
    const resolvedNoTT = (!isLinkedTTCross && (linkedTT?.noTandaTerima || '').trim()) || undefined;
    const resolvedCabang = resolveRecordCabang({
      cabang: isLinkedTTCross ? linkedTT?.cabangAsal : linkedTT?.cabang,
      posoMw: posoMwByFaktur.get(normFaktur),
      divisi: rec.divisi,
    });

    const syntheticDeliveryId = `lka_${rec.id}`;
    const rawPaid = computeEffectiveCreditPaid({
      deliveryId: syntheticDeliveryId,
      normFaktur,
      creditRowCountForFaktur: creditRowCountByFaktur.get(normFaktur) ?? 1,
      isRowCrossBranchSplit: false,
      index: paymentIndex,
    });
    const isClosedByReturFull =
      paymentIndex.returFullSettledDeliveryIds.has(syntheticDeliveryId) ||
      paymentIndex.returFullSettledFakturs.has(normFaktur) ||
      returFullFakturSet.has(normFaktur);
    const totalDilunasi = isClosedByReturFull ? Math.max(nominalKredit, rawPaid) : rawPaid;
    const sisaKredit = isClosedByReturFull ? 0 : Math.max(0, nominalKredit - totalDilunasi);

    candidates.push({
      deliveryId: syntheticDeliveryId,
      divisi: rec.divisi || '-',
      noRekap: rec.noRekap || '-',
      noFaktur: rec.noFaktur,
      noTandaTerima: resolvedNoTT,
      tglFaktur: tglFakturByFaktur.get(normFaktur) || rec.tglKredit || '',
      namaToko: resolvedNamaToko,
      tglKredit: rec.tglKredit || rec.tglSetor,
      picPengantaran: rec.pic || 'Saldo Awal',
      nominalKredit,
      totalDilunasi,
      sisaKredit,
      cabang: resolvedCabang,
    });
  });

  return candidates;
}

/**
 * Grouped Credit candidates for Setoran Penagihan UI (`AddSetoranPenagihanDrawer`):
 * Collapses `Tanda Terima Rekap` (new & legacy) into 1 compact candidate row per `noTandaTerima`
 * while preserving legacy per-invoice settled Penagihan groups and `Tanda Terima Faktur` satuan.
 */
export function getGroupedCreditCandidatesForPenagihan(
  existingPenagihan?: SetoranPenagihanItem[]
): CreditInvoiceCandidate[] {
  const penagihanList = existingPenagihan ?? loadSetoranPenagihanFromStorage();
  const baseCandidates = getCreditInvoiceCandidates(penagihanList);
  const tandaTerimaList = loadTandaTerimaFromStorage();
  return buildGroupedPenagihanCreditCandidates(baseCandidates, penagihanList, tandaTerimaList);
}
