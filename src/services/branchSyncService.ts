import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../data/deliveryStorage';
import { CabangWilayah } from '../data/masterDataStorage';
import {
  loadOpeningKreditItems,
  loadOpeningPendingItems,
  saveOpeningKreditItems,
  saveOpeningPendingItems,
} from '../data/openingBalanceStorage';
import { loadPenjualanFromStorage, savePenjualanToStorage } from '../data/penjualanStorage';
import {
  loadSetoranPengantaranFromStorage,
  saveSetoranPengantaranToStorage,
} from '../data/setoranPengantaranStorage';
import {
  loadTandaTerimaFromStorage,
  saveTandaTerimaToStorage,
} from '../data/tandaTerimaStorage';
import { isKanvasParentDelivery } from '../types/delivery';
import { PenjualanItem } from '../types/penjualan';
import {
  cabangToPosoMwLabel,
  inferCabangFromDivisi,
  inferStrictDivisiCabang,
  normalizeCabangWilayah,
  resolveExactRecordCabang,
} from '../utils/branchAccess';
import { getLinkedPenjualanForKanvas, normalizeKanvasCode } from '../utils/kanvasSync';

function normKey(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  return !clean || clean === '-' ? '' : clean;
}

export interface PenjualanCabangChangeItem {
  id: string;
  noFaktur: string;
  noRekap?: string;
  divisi?: string;
  newCabang: CabangWilayah;
}

export interface CascadeCabangResult {
  updatedTandaTerima: number;
  updatedDelivery: number;
  updatedKanvas: number;
  updatedSetoran: number;
  updatedPending: number;
  updatedKredit: number;
}

/**
 * Cascade branch (`PS` <-> `MW`) changes edited on Penjualan invoices directly to all
 * downstream linked documents:
 * - Tanda Terima (`skppf_tanda_terima`)
 * - Delivery & Kanvas (`skppf_delivery`)
 * - Setoran Pengantaran (`skppf_setoran_pengantaran`)
 * - Opening Faktur Pending (`skppf_opening_pending`) & Opening List Kredit (`skppf_opening_kredit`)
 *
 * Preserves explicit cross-branch split TTs (`isLintasCabang === true`) by keeping the
 * creator's operational `cabang` intact while refreshing `cabangAsal`.
 * Every modified collection is persisted immediately so Firebase Firestore syncs in real time.
 */
export function cascadeUpdateCabangFromPenjualan(
  changes: PenjualanCabangChangeItem[],
  latestPenjualan?: PenjualanItem[]
): CascadeCabangResult {
  const result: CascadeCabangResult = {
    updatedTandaTerima: 0,
    updatedDelivery: 0,
    updatedKanvas: 0,
    updatedSetoran: 0,
    updatedPending: 0,
    updatedKredit: 0,
  };

  if (changes.length === 0) return result;

  const cabangByPenjualanId = new Map<string, CabangWilayah>();
  const cabangByFaktur = new Map<string, CabangWilayah>();
  const touchedRekapCodes = new Set<string>();

  changes.forEach((ch) => {
    if (ch.id) cabangByPenjualanId.set(ch.id, ch.newCabang);
    const fk = normKey(ch.noFaktur);
    if (fk) cabangByFaktur.set(fk, ch.newCabang);
    const rk = normalizeKanvasCode(ch.noRekap);
    if (rk && rk !== '-') touchedRekapCodes.add(rk);
  });

  // 1. Cascade to Tanda Terima
  const ttList = loadTandaTerimaFromStorage();
  const affectedTtIdToCabang = new Map<string, CabangWilayah>();
  const affectedNoTtToCabang = new Map<string, CabangWilayah>();
  let ttDirty = false;

  const nextTT = ttList.map((tt) => {
    const matchedCabang =
      (tt.penjualanId ? cabangByPenjualanId.get(tt.penjualanId) : undefined) ??
      cabangByFaktur.get(normKey(tt.noFaktur));
    if (!matchedCabang) return tt;

    if (tt.isLintasCabang) {
      if (tt.cabangAsal !== matchedCabang) {
        ttDirty = true;
        result.updatedTandaTerima += 1;
        return { ...tt, cabangAsal: matchedCabang };
      }
      return tt;
    }

    affectedTtIdToCabang.set(tt.id, matchedCabang);
    const noTtKey = normKey(tt.noTandaTerima);
    if (noTtKey) affectedNoTtToCabang.set(noTtKey, matchedCabang);

    if (tt.cabang === matchedCabang) return tt;
    ttDirty = true;
    result.updatedTandaTerima += 1;
    return {
      ...tt,
      cabang: matchedCabang,
    };
  });

  if (ttDirty) {
    saveTandaTerimaToStorage(nextTT);
  }

  // 2. Cascade to Delivery (regular, TT-linked, & Kanvas parents)
  const allPenjualan = latestPenjualan ?? loadPenjualanFromStorage();
  const dlvList = loadDeliveryFromStorage();
  const affectedDeliveryIdToCabang = new Map<string, CabangWilayah>();
  let dlvDirty = false;

  const nextDeliveries = dlvList.map((dlv) => {
    if (isKanvasParentDelivery(dlv)) {
      const kCode = normalizeKanvasCode(dlv.noRekap);
      if (!kCode || !touchedRekapCodes.has(kCode)) return dlv;
      const linked = getLinkedPenjualanForKanvas(dlv, allPenjualan);
      if (linked.length === 0) return dlv;
      const strictDiv = inferStrictDivisiCabang(dlv.divisi);
      const branchSet = new Set<CabangWilayah>();
      linked.forEach((inv) => {
        const c = resolveExactRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
        if (c) branchSet.add(c);
      });
      const resolvedKanvasCabang =
        strictDiv ?? (branchSet.size === 1 ? Array.from(branchSet)[0] : null);
      if (!resolvedKanvasCabang) return dlv;
      const nextPoso = cabangToPosoMwLabel(resolvedKanvasCabang);
      if (dlv.cabang === resolvedKanvasCabang && dlv.posoMw === nextPoso) return dlv;
      dlvDirty = true;
      result.updatedKanvas += 1;
      affectedDeliveryIdToCabang.set(dlv.id, resolvedKanvasCabang);
      return {
        ...dlv,
        cabang: resolvedKanvasCabang,
        posoMw: nextPoso,
      };
    }

    const matchedCabang =
      (dlv.penjualanId ? cabangByPenjualanId.get(dlv.penjualanId) : undefined) ??
      (dlv.tandaTerimaId ? affectedTtIdToCabang.get(dlv.tandaTerimaId) : undefined) ??
      cabangByFaktur.get(normKey(dlv.noFaktur)) ??
      affectedNoTtToCabang.get(normKey(dlv.noTandaTerima));

    if (!matchedCabang) return dlv;

    if (dlv.isLintasCabang) {
      if (dlv.cabangAsal !== matchedCabang) {
        dlvDirty = true;
        result.updatedDelivery += 1;
        return { ...dlv, cabangAsal: matchedCabang };
      }
      return dlv;
    }

    affectedDeliveryIdToCabang.set(dlv.id, matchedCabang);
    const nextPoso = cabangToPosoMwLabel(matchedCabang);
    if (dlv.cabang === matchedCabang && dlv.posoMw === nextPoso) return dlv;
    dlvDirty = true;
    result.updatedDelivery += 1;
    return {
      ...dlv,
      cabang: matchedCabang,
      posoMw: nextPoso,
    };
  });

  if (dlvDirty) {
    saveDeliveryToStorage(nextDeliveries);
  }

  // 3. Cascade to Setoran Pengantaran (non-cross-branch rows only)
  const setoranList = loadSetoranPengantaranFromStorage();
  let setoranDirty = false;
  const nextSetoran = setoranList.map((row) => {
    const matchedCabang =
      affectedDeliveryIdToCabang.get(row.deliveryId) ??
      cabangByFaktur.get(normKey(row.noFaktur));
    if (!matchedCabang) return row;

    if (row.isLintasCabang) {
      if (row.cabangAsal !== matchedCabang) {
        setoranDirty = true;
        result.updatedSetoran += 1;
        return { ...row, cabangAsal: matchedCabang };
      }
      return row;
    }

    if (row.cabang === matchedCabang) return row;
    setoranDirty = true;
    result.updatedSetoran += 1;
    return { ...row, cabang: matchedCabang };
  });

  if (setoranDirty) {
    saveSetoranPengantaranToStorage(nextSetoran);
  }

  // 4. Cascade to Opening Faktur Pending
  const pendingList = loadOpeningPendingItems();
  let pendingDirty = false;
  const nextPending = pendingList.map((row) => {
    const matchedCabang = cabangByFaktur.get(normKey(row.noFaktur));
    if (!matchedCabang) return row;
    const nextPoso = cabangToPosoMwLabel(matchedCabang);
    if (normalizeCabangWilayah(row.posoMw) === matchedCabang && row.posoMw === nextPoso) {
      return row;
    }
    pendingDirty = true;
    result.updatedPending += 1;
    return { ...row, posoMw: nextPoso };
  });

  if (pendingDirty) {
    saveOpeningPendingItems(nextPending);
  }

  // 5. Cascade to Opening List Kredit
  const kreditList = loadOpeningKreditItems();
  let kreditDirty = false;
  const nextKredit = kreditList.map((row) => {
    const matchedCabang = cabangByFaktur.get(normKey(row.noFaktur));
    if (!matchedCabang) return row;
    const nextPoso = cabangToPosoMwLabel(matchedCabang);
    if (normalizeCabangWilayah(row.posoMw) === matchedCabang && row.posoMw === nextPoso) {
      return row;
    }
    kreditDirty = true;
    result.updatedKredit += 1;
    return { ...row, posoMw: nextPoso };
  });

  if (kreditDirty) {
    saveOpeningKreditItems(nextKredit);
  }

  return result;
}

export interface LegacyBranchSyncResult {
  penjualanFixed: number;
  kanvasFixed: number;
  tandaTerimaFixed: number;
  deliveryFixed: number;
  setoranFixed: number;
  pendingFixed: number;
  kreditFixed: number;
  totalFixed: number;
}

/**
 * One-click Administrator utility to scan and synchronize branch tags (`PS` / `MW`)
 * across all stored Penjualan, Kanvas, Tanda Terima, Delivery, Setoran, Pending, and Kredit data:
 * 1. Fixes Kanvas loads & Penjualan invoices with MW divisions (e.g. `M3 MW`, `M1 MW`, `NESTLE MW`,
 *    `UNIFAM`) to `cabang = "MW"` / `posoMw = "MW"`, and PS divisions (`M1 PS`, `ABC PS`, etc.) to `PS`.
 * 2. Aligns Tanda Terima (e.g. `PL261202562`) and Delivery documents to match the latest `cabang`
 *    of their linked Penjualan invoice (e.g. `SI261210149` — `CITRA PLASTIK`), while preserving
 *    explicit cross-branch split TTs (`isLintasCabang === true`).
 */
export function syncAllLegacyDocumentBranches(): LegacyBranchSyncResult {
  const res: LegacyBranchSyncResult = {
    penjualanFixed: 0,
    kanvasFixed: 0,
    tandaTerimaFixed: 0,
    deliveryFixed: 0,
    setoranFixed: 0,
    pendingFixed: 0,
    kreditFixed: 0,
    totalFixed: 0,
  };

  // Step 1: Scan & normalize Penjualan records first
  const penjualanList = loadPenjualanFromStorage();
  const deliveriesInitial = loadDeliveryFromStorage();

  // Map Kanvas parent codes whose division strictly indicates MW or PS (e.g., M3 MW -> MW)
  const kanvasStrictCabangByCode = new Map<string, CabangWilayah>();
  deliveriesInitial.forEach((dlv) => {
    if (!isKanvasParentDelivery(dlv)) return;
    const code = normalizeKanvasCode(dlv.noRekap);
    if (!code || code === '-') return;
    const fromDiv = inferCabangFromDivisi(dlv.divisi);
    if (fromDiv) {
      kanvasStrictCabangByCode.set(code, fromDiv);
    }
  });

  let penjualanDirty = false;
  const nextPenjualan = penjualanList.map((inv) => {
    const strictDivCabang = inferStrictDivisiCabang(inv.divisi);
    const currentCabang = normalizeCabangWilayah(inv.posoMw);
    const inferredDivCabang = inferCabangFromDivisi(inv.divisi);
    const kanvasParentCabang = kanvasStrictCabangByCode.get(normalizeKanvasCode(inv.noRekap)) ?? null;

    // Priority:
    // 1. Explicit branch token in division name (e.g. M3 MW -> MW, M1 PS -> PS) always wins over mistaken 'Poso' default
    // 2. Kanvas parent with explicit MW/PS division (e.g. 49000517 M3 MW)
    // 3. Existing explicit posoMw on Penjualan (e.g. SI261210149 edited to MW)
    // 4. Default division inference (e.g. UNIFAM -> MW when posoMw blank)
    const targetCabang =
      strictDivCabang ?? kanvasParentCabang ?? currentCabang ?? inferredDivCabang;

    if (!targetCabang) return inv;
    const targetPoso = cabangToPosoMwLabel(targetCabang);
    if (inv.posoMw === targetPoso) return inv;

    penjualanDirty = true;
    res.penjualanFixed += 1;
    return {
      ...inv,
      posoMw: targetPoso,
    };
  });

  if (penjualanDirty) {
    savePenjualanToStorage(nextPenjualan);
  }

  // Build authoritative Penjualan branch lookup maps
  const pjCabangById = new Map<string, CabangWilayah>();
  const pjCabangByFaktur = new Map<string, CabangWilayah>();
  nextPenjualan.forEach((inv) => {
    const c = resolveExactRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
    if (!c) return;
    if (inv.id) pjCabangById.set(inv.id, c);
    const fk = normKey(inv.noFaktur);
    if (fk) pjCabangByFaktur.set(fk, c);
  });

  // Step 2: Sync Tanda Terima following linked Penjualan latest cabang
  const ttList = loadTandaTerimaFromStorage();
  const ttCabangById = new Map<string, CabangWilayah>();
  const ttCabangByNoTT = new Map<string, CabangWilayah>();
  let ttDirty = false;

  const nextTT = ttList.map((tt) => {
    const parentCabang =
      (tt.penjualanId ? pjCabangById.get(tt.penjualanId) : undefined) ??
      pjCabangByFaktur.get(normKey(tt.noFaktur)) ??
      null;

    if (tt.isLintasCabang) {
      const effectiveCreatorCabang = tt.cabang ?? 'PS';
      ttCabangById.set(tt.id, effectiveCreatorCabang);
      if (parentCabang && tt.cabangAsal !== parentCabang) {
        ttDirty = true;
        res.tandaTerimaFixed += 1;
        return { ...tt, cabangAsal: parentCabang };
      }
      return tt;
    }

    const strictDivCabang = inferStrictDivisiCabang(tt.divisi);
    const targetCabang =
      parentCabang ??
      strictDivCabang ??
      normalizeCabangWilayah(tt.cabang) ??
      inferCabangFromDivisi(tt.divisi);

    if (!targetCabang) return tt;
    ttCabangById.set(tt.id, targetCabang);
    const noTtKey = normKey(tt.noTandaTerima);
    if (noTtKey) ttCabangByNoTT.set(noTtKey, targetCabang);

    if (tt.cabang === targetCabang) return tt;
    ttDirty = true;
    res.tandaTerimaFixed += 1;
    return {
      ...tt,
      cabang: targetCabang,
    };
  });

  if (ttDirty) {
    saveTandaTerimaToStorage(nextTT);
  }

  // Step 3: Sync Delivery (both Kanvas parents & regular/TT deliveries)
  const dlvCabangById = new Map<string, CabangWilayah>();
  let dlvDirty = false;

  const nextDeliveries = deliveriesInitial.map((dlv) => {
    if (isKanvasParentDelivery(dlv)) {
      const strictDivCabang = inferStrictDivisiCabang(dlv.divisi);
      const inferredDivCabang = inferCabangFromDivisi(dlv.divisi);
      const linked = getLinkedPenjualanForKanvas(dlv, nextPenjualan);
      const linkedBranches = new Set<CabangWilayah>();
      linked.forEach((inv) => {
        const c = resolveExactRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
        if (c) linkedBranches.add(c);
      });
      const singleLinkedBranch =
        linkedBranches.size === 1 ? Array.from(linkedBranches)[0] : null;

      const targetCabang =
        strictDivCabang ??
        singleLinkedBranch ??
        inferredDivCabang ??
        normalizeCabangWilayah(dlv.cabang) ??
        normalizeCabangWilayah(dlv.posoMw);

      if (!targetCabang) return dlv;
      dlvCabangById.set(dlv.id, targetCabang);
      const targetPoso = cabangToPosoMwLabel(targetCabang);
      if (dlv.cabang === targetCabang && dlv.posoMw === targetPoso) return dlv;
      dlvDirty = true;
      res.kanvasFixed += 1;
      return {
        ...dlv,
        cabang: targetCabang,
        posoMw: targetPoso,
      };
    }

    const parentCabang =
      (dlv.penjualanId ? pjCabangById.get(dlv.penjualanId) : undefined) ??
      pjCabangByFaktur.get(normKey(dlv.noFaktur)) ??
      null;

    if (dlv.isLintasCabang) {
      const effectiveCabang = dlv.cabang ?? 'PS';
      dlvCabangById.set(dlv.id, effectiveCabang);
      if (parentCabang && dlv.cabangAsal !== parentCabang) {
        dlvDirty = true;
        res.deliveryFixed += 1;
        return { ...dlv, cabangAsal: parentCabang };
      }
      return dlv;
    }

    const fromTT =
      (dlv.tandaTerimaId ? ttCabangById.get(dlv.tandaTerimaId) : undefined) ??
      ttCabangByNoTT.get(normKey(dlv.noTandaTerima)) ??
      null;
    const strictDivCabang = inferStrictDivisiCabang(dlv.divisi);

    const targetCabang =
      parentCabang ??
      fromTT ??
      strictDivCabang ??
      normalizeCabangWilayah(dlv.cabang) ??
      normalizeCabangWilayah(dlv.posoMw) ??
      inferCabangFromDivisi(dlv.divisi);

    if (!targetCabang) return dlv;
    dlvCabangById.set(dlv.id, targetCabang);
    const targetPoso = cabangToPosoMwLabel(targetCabang);
    if (dlv.cabang === targetCabang && dlv.posoMw === targetPoso) return dlv;
    dlvDirty = true;
    res.deliveryFixed += 1;
    return {
      ...dlv,
      cabang: targetCabang,
      posoMw: targetPoso,
    };
  });

  if (dlvDirty) {
    saveDeliveryToStorage(nextDeliveries);
  }

  // Step 4: Sync Setoran Pengantaran
  const setoranList = loadSetoranPengantaranFromStorage();
  let setoranDirty = false;
  const nextSetoran = setoranList.map((row) => {
    const targetCabang =
      dlvCabangById.get(row.deliveryId) ??
      pjCabangByFaktur.get(normKey(row.noFaktur)) ??
      inferStrictDivisiCabang(row.divisi);
    if (!targetCabang) return row;

    if (row.isLintasCabang) {
      if (row.cabangAsal !== targetCabang) {
        setoranDirty = true;
        res.setoranFixed += 1;
        return { ...row, cabangAsal: targetCabang };
      }
      return row;
    }

    if (row.cabang === targetCabang) return row;
    setoranDirty = true;
    res.setoranFixed += 1;
    return { ...row, cabang: targetCabang };
  });

  if (setoranDirty) {
    saveSetoranPengantaranToStorage(nextSetoran);
  }

  // Step 5: Sync Opening Pending & Opening Kredit
  const pendingList = loadOpeningPendingItems();
  let pendingDirty = false;
  const nextPending = pendingList.map((row) => {
    const targetCabang =
      pjCabangByFaktur.get(normKey(row.noFaktur)) ??
      inferStrictDivisiCabang(row.divisi) ??
      normalizeCabangWilayah(row.posoMw) ??
      inferCabangFromDivisi(row.divisi);
    if (!targetCabang) return row;
    const targetPoso = cabangToPosoMwLabel(targetCabang);
    if (row.posoMw === targetPoso) return row;
    pendingDirty = true;
    res.pendingFixed += 1;
    return { ...row, posoMw: targetPoso };
  });
  if (pendingDirty) {
    saveOpeningPendingItems(nextPending);
  }

  const kreditList = loadOpeningKreditItems();
  let kreditDirty = false;
  const nextKredit = kreditList.map((row) => {
    const targetCabang =
      pjCabangByFaktur.get(normKey(row.noFaktur)) ??
      inferStrictDivisiCabang(row.divisi) ??
      normalizeCabangWilayah(row.posoMw) ??
      inferCabangFromDivisi(row.divisi);
    if (!targetCabang) return row;
    const targetPoso = cabangToPosoMwLabel(targetCabang);
    if (row.posoMw === targetPoso) return row;
    kreditDirty = true;
    res.kreditFixed += 1;
    return { ...row, posoMw: targetPoso };
  });
  if (kreditDirty) {
    saveOpeningKreditItems(nextKredit);
  }

  res.totalFixed =
    res.penjualanFixed +
    res.kanvasFixed +
    res.tandaTerimaFixed +
    res.deliveryFixed +
    res.setoranFixed +
    res.pendingFixed +
    res.kreditFixed;

  return res;
}
