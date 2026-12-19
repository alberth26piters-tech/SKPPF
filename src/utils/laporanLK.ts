import { loadDeliveryFromStorage } from '../data/deliveryStorage';
import { appStorageGetRaw } from '../services/appStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { loadSetoranPenagihanFromStorage } from '../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../data/tandaTerimaStorage';
import {
  DeliveryItem,
  isFakturMenyusulDelivery,
  isMergedDelivery,
} from '../types/delivery';
import { FakturPendingStatusRecord, makeFakturPendingKey } from '../types/fakturPending';
import { PenjualanItem } from '../types/penjualan';
import { computePelunasanTotal, SetoranPenagihanItem } from '../types/setoranPenagihan';
import { computeSetoranSaldo, SetoranPengantaranItem } from '../types/setoranPengantaran';
import { TandaTerimaItem } from '../types/tandaTerima';
import { expandDeliveryRowsWithKanvas } from './kanvasSync';
import {
  buildInvoiceAllocationMap,
  formatGroupedNoFaktur,
  normInvoiceKey,
} from './partialInvoice';

import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
} from '../types/storageKeys';

export {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
  RETUR_FULL_STORAGE_KEY,
};

export type LaporanLKStatus =
  | 'Retur Full'
  | 'Lunas By Setoran Penagihan'
  | 'Lunas By Setoran Pengantaran'
  | 'Pending'
  | 'Kredit'
  | 'Dalam Pengantaran (Delivery)'
  | 'Gudang';

export const LAPORAN_LK_STATUS_OPTIONS: LaporanLKStatus[] = [
  'Gudang',
  'Dalam Pengantaran (Delivery)',
  'Pending',
  'Kredit',
  'Lunas By Setoran Pengantaran',
  'Lunas By Setoran Penagihan',
  'Retur Full',
];

export interface LaporanLKRow {
  id: string;
  posoMw: string;
  divisi: string;
  tglFaktur: string;
  tglTandaTerima: string;
  noTandaTerima: string;
  noRekap: string;
  noFaktur: string;
  /** Individual invoice numbers covered by this row (for accurate No Faktur search & tooltip) */
  memberFakturs: string[];
  namaToko: string;
  area: string;
  jumlah: number;
  status: LaporanLKStatus;
  /** True when this row represents the un-receipted remaining balance of a partially split invoice */
  isPartialRemainder?: boolean;
  /** Internal sort anchor: earliest invoice number in this row */
  sortFirstFaktur: string;
}

interface RawOpeningInvoiceRecord {
  id: string;
  posoMw: string;
  divisi: string;
  tglFaktur: string;
  tglTandaTerima: string;
  noTandaTerima: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  tglSetor: string;
  rawStatus: string;
}

function loadOpeningRecords(storageKey: string, idPrefix: string): RawOpeningInvoiceRecord[] {
  try {
    const raw = appStorageGetRaw(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const result: RawOpeningInvoiceRecord[] = [];
    parsed.forEach((entry: unknown, idx: number) => {
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const noFaktur = String(r.noFaktur ?? '').trim();
      if (!noFaktur || noFaktur === '-') return;

      const jumlahRaw =
        r.jumlah ?? r.jumlahPending ?? r.jumlahKredit ?? r.sisaKredit ?? r.nominal ?? 0;

      result.push({
        id: String(r.id ?? `${idPrefix}_${idx}`),
        posoMw: String(r.posoMw ?? r.wilayah ?? '').trim() || '-',
        divisi: String(r.divisi ?? '').trim() || '-',
        tglFaktur: String(r.tglFaktur ?? r.tglKredit ?? r.tglSetor ?? '').trim(),
        tglTandaTerima: String(r.tglTandaTerima ?? '').trim(),
        noTandaTerima: String(r.noTandaTerima ?? '').trim(),
        noRekap: String(r.noRekap ?? '').trim() || '-',
        noFaktur,
        namaToko: String(r.namaToko ?? '').trim() || '-',
        area: String(r.area ?? '').trim() || '-',
        jumlah: Math.max(0, Number(jumlahRaw) || 0),
        tglSetor: String(r.tglSetor ?? r.tglKredit ?? r.tglFaktur ?? '').trim(),
        rawStatus: String(r.status ?? '').trim(),
      });
    });

    return result;
  } catch {
    return [];
  }
}

function loadReturFullFakturSet(): { byFaktur: Set<string>; byPenjualanId: Set<string> } {
  const byFaktur = new Set<string>();
  const byPenjualanId = new Set<string>();

  try {
    const raw = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (!raw) return { byFaktur, byPenjualanId };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { byFaktur, byPenjualanId };

    parsed.forEach((entry: unknown) => {
      if (typeof entry === 'string') {
        const key = normInvoiceKey(entry);
        if (key) byFaktur.add(key);
      } else if (entry && typeof entry === 'object') {
        const record = entry as Record<string, unknown>;
        if (typeof record.noFaktur === 'string') {
          const key = normInvoiceKey(record.noFaktur);
          if (key) byFaktur.add(key);
        }
        if (typeof record.penjualanId === 'string' && record.penjualanId.trim()) {
          byPenjualanId.add(record.penjualanId.trim());
        }
      }
    });
  } catch {
    // Ignore invalid JSON gracefully
  }

  return { byFaktur, byPenjualanId };
}

interface StatusEvalContext {
  isReturFull: boolean;
  matchedDeliveries: DeliveryItem[];
  spByDeliveryId: Map<string, SetoranPengantaranItem>;
  penagihanByDeliveryId: Map<string, SetoranPenagihanItem[]>;
  pendingStatusMap: Record<string, FakturPendingStatusRecord>;
  fallbackSetoran?: SetoranPengantaranItem[];
  fallbackPenagihan?: SetoranPenagihanItem[];
}

function evaluateUnitStatus(ctx: StatusEvalContext): LaporanLKStatus {
  // Collect Setoran Pengantaran rows scoped to these deliveries
  const spMap = new Map<string, SetoranPengantaranItem>();
  ctx.matchedDeliveries.forEach((d) => {
    const sp = ctx.spByDeliveryId.get(d.id);
    if (sp) spMap.set(sp.deliveryId, sp);
  });
  (ctx.fallbackSetoran ?? []).forEach((sp) => spMap.set(sp.deliveryId, sp));
  const matchedSetoran = Array.from(spMap.values());

  // Collect Setoran Penagihan rows scoped to these setoran records
  const pgMap = new Map<string, SetoranPenagihanItem>();
  matchedSetoran.forEach((sp) => {
    (ctx.penagihanByDeliveryId.get(sp.deliveryId) ?? []).forEach((pg) => pgMap.set(pg.id, pg));
  });
  (ctx.fallbackPenagihan ?? []).forEach((pg) => pgMap.set(pg.id, pg));
  const matchedPenagihan = Array.from(pgMap.values());

  const totalKredit = matchedSetoran.reduce((sum, sp) => sum + (Number(sp.kredit) || 0), 0);
  const totalPelunasanPenagihan = matchedPenagihan.reduce(
    (sum, pg) => sum + computePelunasanTotal(pg),
    0
  );
  const hasPenagihan = matchedPenagihan.length > 0;
  const sisaKredit = totalKredit - totalPelunasanPenagihan;

  // 1. Retur Full
  if (ctx.isReturFull) {
    return 'Retur Full';
  }

  // 2. Lunas By Setoran Penagihan
  if (
    hasPenagihan &&
    ((totalKredit > 0 && sisaKredit <= 0) ||
      (totalKredit === 0 && matchedPenagihan.every((pg) => (Number(pg.saldoAkhir) || 0) <= 0)))
  ) {
    return 'Lunas By Setoran Penagihan';
  }

  // 3. Lunas By Setoran Pengantaran
  const isLunasByPengantaran = matchedSetoran.some((sp) => {
    const saldo = computeSetoranSaldo(sp);
    const pending = Number(sp.pending) || 0;
    const kredit = Number(sp.kredit) || 0;
    return saldo === 0 && pending === 0 && kredit === 0;
  });
  if (isLunasByPengantaran) {
    return 'Lunas By Setoran Pengantaran';
  }

  // 4. Pending (Pending > 0 and Faktur Pending status is still 'Masih Pending')
  const isStillPending = matchedSetoran.some((sp) => {
    if ((Number(sp.pending) || 0) <= 0) return false;
    const pendingKey = makeFakturPendingKey(sp.noFaktur, sp.tglSetor);
    const followUpStatus = ctx.pendingStatusMap[pendingKey]?.status ?? 'Masih Pending';
    return followUpStatus === 'Masih Pending';
  });
  if (isStillPending) {
    return 'Pending';
  }

  // 5. Kredit (Kredit > 0 and Sisa Kredit > 0)
  if (totalKredit > 0 && sisaKredit > 0) {
    return 'Kredit';
  }

  // 6. Dalam Pengantaran (Delivery) — sudah masuk Delivery namun belum lunas/kredit/pending
  if (ctx.matchedDeliveries.length > 0 || matchedSetoran.length > 0) {
    return 'Dalam Pengantaran (Delivery)';
  }

  // 7. Gudang — belum masuk Delivery (termasuk yang sudah dibuatkan Tanda Terima)
  return 'Gudang';
}

function aggregatePackageStatus(memberStatuses: LaporanLKStatus[]): LaporanLKStatus {
  if (memberStatuses.length === 0) return 'Gudang';
  if (memberStatuses.every((s) => s === 'Retur Full')) return 'Retur Full';
  if (memberStatuses.some((s) => s === 'Pending')) return 'Pending';
  if (memberStatuses.some((s) => s === 'Kredit')) return 'Kredit';

  const isSettled = (s: LaporanLKStatus) =>
    s === 'Lunas By Setoran Penagihan' ||
    s === 'Lunas By Setoran Pengantaran' ||
    s === 'Retur Full';

  if (memberStatuses.every(isSettled)) {
    if (memberStatuses.some((s) => s === 'Lunas By Setoran Penagihan')) {
      return 'Lunas By Setoran Penagihan';
    }
    return 'Lunas By Setoran Pengantaran';
  }

  if (
    memberStatuses.some(
      (s) =>
        s === 'Dalam Pengantaran (Delivery)' ||
        s === 'Lunas By Setoran Pengantaran' ||
        s === 'Lunas By Setoran Penagihan'
    )
  ) {
    return 'Dalam Pengantaran (Delivery)';
  }

  return 'Gudang';
}

/**
 * Build Laporan LK rows across ALL SKPPF invoice sources:
 * 1) Grouped Tanda Terima packages per (No Rekap + No Tanda Terima) — works both WITH and WITHOUT matching Penjualan records
 * 2) Un-receipted & partial remainder rows from skppf_penjualan (Sisa Nominal > 0)
 * 3) Opening-balance pending invoices from skppf_faktur_pending_awal (not already covered above)
 * 4) Opening-balance credit invoices from skppf_list_kredit_awal (not already covered above)
 */
export function buildLaporanLKRows(): LaporanLKRow[] {
  const penjualanList = loadPenjualanFromStorage();
  const returFull = loadReturFullFakturSet();
  const tandaTerimaList = loadTandaTerimaFromStorage();
  const deliveryList = expandDeliveryRowsWithKanvas(loadDeliveryFromStorage(), penjualanList).filter(
    (dlv) => !isFakturMenyusulDelivery(dlv) && !isMergedDelivery(dlv)
  );
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = loadSetoranPenagihanFromStorage();
  const pendingStatusMap = loadFakturPendingStatusMap();
  const fakturPendingAwalList = loadOpeningRecords(FAKTUR_PENDING_AWAL_STORAGE_KEY, 'fpa');
  const listKreditAwalList = loadOpeningRecords(LIST_KREDIT_AWAL_STORAGE_KEY, 'lka');

  const allocationMap = buildInvoiceAllocationMap(penjualanList, tandaTerimaList);

  // Lookup maps for Penjualan
  const penjualanById = new Map<string, PenjualanItem>();
  const penjualanByFaktur = new Map<string, PenjualanItem>();
  penjualanList.forEach((inv) => {
    penjualanById.set(inv.id, inv);
    const fKey = normInvoiceKey(inv.noFaktur);
    if (fKey && fKey !== '-' && !penjualanByFaktur.has(fKey)) {
      penjualanByFaktur.set(fKey, inv);
    }
  });

  // Index Setoran Pengantaran & Setoran Penagihan by deliveryId and by noFaktur
  const spByDeliveryId = new Map<string, SetoranPengantaranItem>();
  const spByFaktur = new Map<string, SetoranPengantaranItem[]>();
  setoranPengantaranList.forEach((sp) => {
    if (sp.deliveryId) {
      spByDeliveryId.set(sp.deliveryId, sp);
    }
    const fKey = normInvoiceKey(sp.noFaktur);
    if (fKey && fKey !== '-') {
      const list = spByFaktur.get(fKey) ?? [];
      list.push(sp);
      spByFaktur.set(fKey, list);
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
    const fKey = normInvoiceKey(pg.noFaktur);
    if (fKey && fKey !== '-') {
      const list = penagihanByFaktur.get(fKey) ?? [];
      list.push(pg);
      penagihanByFaktur.set(fKey, list);
    }
  });

  // Track which Delivery IDs have been claimed by Tanda Terima packages so remainder rows don't double-count them
  const claimedDeliveryIds = new Set<string>();
  // Track normalized noFaktur already represented by Tanda Terima or Penjualan
  const coveredFakturKeys = new Set<string>();
  const rows: LaporanLKRow[] = [];

  // =========================================================================
  // PART 1: Grouped Tanda Terima Package Rows by (No Rekap + No Tanda Terima)
  // Includes BOTH Penjualan-linked AND standalone (without Penjualan) records!
  // =========================================================================
  const ttPackages = new Map<string, TandaTerimaItem[]>();
  tandaTerimaList.forEach((tt) => {
    const noTT = tt.noTandaTerima.trim();
    const noRekap = tt.noRekap.trim() || '-';
    const hasValidTT = Boolean(noTT && noTT !== '-');

    // If a record somehow lacks No Tanda Terima, still keep it if it's standalone (not in Penjualan)
    if (!hasValidTT) {
      const fKey = normInvoiceKey(tt.noFaktur);
      const hasPenjualan =
        (tt.penjualanId ? penjualanById.has(tt.penjualanId) : false) ||
        (fKey ? penjualanByFaktur.has(fKey) : false);
      if (hasPenjualan) return;
      const soloKey = `solo::${tt.id}`;
      ttPackages.set(soloKey, [tt]);
      return;
    }

    const pkgKey = `${normInvoiceKey(noRekap)}::${normInvoiceKey(noTT)}`;
    const list = ttPackages.get(pkgKey) ?? [];
    list.push(tt);
    ttPackages.set(pkgKey, list);
  });

  ttPackages.forEach((groupItems, pkgKey) => {
    const sortedMembers = [...groupItems].sort((a, b) =>
      a.noFaktur.localeCompare(b.noFaktur, 'id', { numeric: true })
    );

    const linkedPenjualans = sortedMembers.map((tt) => {
      return (
        (tt.penjualanId ? penjualanById.get(tt.penjualanId) : undefined) ??
        penjualanByFaktur.get(normInvoiceKey(tt.noFaktur))
      );
    });

    const firstNoTT = sortedMembers[0].noTandaTerima.trim();
    const firstNoRekap =
      sortedMembers[0].noRekap.trim() || linkedPenjualans[0]?.noRekap?.trim() || '-';
    const memberFakturs = Array.from(
      new Set(sortedMembers.map((tt) => tt.noFaktur.trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    memberFakturs.forEach((f) => {
      const key = normInvoiceKey(f);
      if (key && key !== '-') coveredFakturKeys.add(key);
    });

    // Sum strictly Jumlah Manual of each member inside this Tanda Terima package
    const totalManual = sortedMembers.reduce(
      (sum, tt) => sum + Math.max(0, Number(tt.jumlahManual) || 0),
      0
    );

    const deliveredAreas: string[] = [];

    // Match deliveries & evaluate status per member
    const memberStatuses: LaporanLKStatus[] = sortedMembers.map((tt, idx) => {
      const inv = linkedPenjualans[idx];
      const fKey = normInvoiceKey(tt.noFaktur);
      const ttManual = Math.max(0, Number(tt.jumlahManual) || 0);

      // 1) Explicit link via tandaTerimaId or noTandaTerima
      let matchedDeliveries = deliveryList.filter((dlv) => {
        if (dlv.tandaTerimaId && dlv.tandaTerimaId === tt.id) return true;
        if (
          firstNoTT &&
          firstNoTT !== '-' &&
          dlv.noTandaTerima &&
          normInvoiceKey(dlv.noTandaTerima) === normInvoiceKey(firstNoTT) &&
          normInvoiceKey(dlv.noFaktur) === fKey
        ) {
          return true;
        }
        return false;
      });

      // 2) Legacy fallback (Delivery created without noTandaTerima field):
      // match unclaimed delivery with same noFaktur and matching jumlahManual
      if (matchedDeliveries.length === 0 && fKey && fKey !== '-') {
        const legacyMatch = deliveryList.find(
          (dlv) =>
            !claimedDeliveryIds.has(dlv.id) &&
            !dlv.noTandaTerima &&
            !dlv.tandaTerimaId &&
            normInvoiceKey(dlv.noFaktur) === fKey &&
            Math.round(Number(dlv.jumlah) || 0) === Math.round(ttManual)
        );
        if (legacyMatch) {
          matchedDeliveries = [legacyMatch];
        }
      }

      matchedDeliveries.forEach((d) => {
        claimedDeliveryIds.add(d.id);
        if (d.area && d.area.trim() && d.area.trim() !== '-') {
          deliveredAreas.push(d.area.trim());
        }
      });

      const isReturFull =
        (inv ? returFull.byPenjualanId.has(inv.id) : false) ||
        (fKey ? returFull.byFaktur.has(fKey) : false);

      return evaluateUnitStatus({
        isReturFull,
        matchedDeliveries,
        spByDeliveryId,
        penagihanByDeliveryId,
        pendingStatusMap,
      });
    });

    const uniquePosoMw = Array.from(
      new Set(
        sortedMembers
          .map((tt, idx) => {
            const rawTtPoso = String((tt as unknown as Record<string, unknown>).posoMw ?? '').trim();
            const fromPenjualan = linkedPenjualans[idx]?.posoMw?.trim() || '';
            const val = (rawTtPoso && rawTtPoso !== '-' ? rawTtPoso : '') || fromPenjualan;
            return val;
          })
          .filter((w) => w && w !== '-')
      )
    );
    const uniqueDivisi = Array.from(
      new Set(
        sortedMembers
          .map((tt, idx) => {
            const d = tt.divisi?.trim();
            return (d && d !== '-' ? d : '') || linkedPenjualans[idx]?.divisi?.trim() || '';
          })
          .filter((d) => d && d !== '-')
      )
    );
    const uniqueStores = Array.from(
      new Set(
        sortedMembers
          .map((tt, idx) => {
            const s = tt.namaToko?.trim();
            return (s && s !== '-' ? s : '') || linkedPenjualans[idx]?.namaToko?.trim() || '';
          })
          .filter((s) => s && s !== '-')
      )
    );
    const uniqueAreas = Array.from(
      new Set(
        [
          ...sortedMembers.map((tt, idx) => {
            const a = tt.area?.trim();
            return (a && a !== '-' ? a : '') || linkedPenjualans[idx]?.area?.trim() || '';
          }),
          ...deliveredAreas,
        ].filter((a) => a && a !== '-')
      )
    );

    const fakturDates = sortedMembers
      .map((tt, idx) => tt.tglFaktur?.trim() || linkedPenjualans[idx]?.tglFaktur?.trim() || '')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    const ttDates = sortedMembers
      .map((tt) => tt.tglTandaTerima?.trim() || '')
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a));

    rows.push({
      id: `pkg:${pkgKey}`,
      posoMw: uniquePosoMw.join(', ') || '-',
      divisi: uniqueDivisi.join(', ') || '-',
      tglFaktur: fakturDates[0] || '',
      tglTandaTerima: ttDates[0] || '',
      noTandaTerima: firstNoTT && firstNoTT !== '-' ? firstNoTT : '',
      noRekap: firstNoRekap,
      noFaktur: formatGroupedNoFaktur(memberFakturs),
      memberFakturs,
      namaToko: uniqueStores.join(', ') || '-',
      area: uniqueAreas.join(', ') || '-',
      jumlah: totalManual,
      status: aggregatePackageStatus(memberStatuses),
      isPartialRemainder: false,
      sortFirstFaktur: memberFakturs[0] || '',
    });
  });

  // =========================================================================
  // PART 2: Un-receipted & Partial Remainder Rows from Penjualan (Sisa > 0)
  // =========================================================================
  penjualanList.forEach((inv) => {
    const fKey = normInvoiceKey(inv.noFaktur);
    if (fKey && fKey !== '-') coveredFakturKeys.add(fKey);

    const alloc = allocationMap.get(inv.id);
    const allocatedManual = alloc?.allocatedManual ?? 0;
    const sisaNominal = alloc ? alloc.sisaNominal : Math.max(0, Number(inv.jumlah) || 0);

    // Fully covered by Tanda Terima packages -> already represented in Part 1
    if (sisaNominal <= 0) return;

    const isPartialRemainder = allocatedManual > 0;

    // Only match deliveries NOT already claimed by any Tanda Terima package
    const unclaimedDeliveries = deliveryList.filter((dlv) => {
      if (claimedDeliveryIds.has(dlv.id)) return false;
      if (dlv.noTandaTerima || dlv.tandaTerimaId) return false;
      if (dlv.penjualanId && dlv.penjualanId === inv.id) return true;
      return fKey !== '' && normInvoiceKey(dlv.noFaktur) === fKey;
    });
    unclaimedDeliveries.forEach((d) => claimedDeliveryIds.add(d.id));

    const isReturFull =
      returFull.byPenjualanId.has(inv.id) || (fKey ? returFull.byFaktur.has(fKey) : false);

    const status = evaluateUnitStatus({
      isReturFull,
      matchedDeliveries: unclaimedDeliveries,
      spByDeliveryId,
      penagihanByDeliveryId,
      pendingStatusMap,
    });

    rows.push({
      id: `rem:${inv.id}`,
      posoMw: inv.posoMw?.trim() || '-',
      divisi: inv.divisi || '-',
      tglFaktur: inv.tglFaktur,
      tglTandaTerima: '',
      noTandaTerima: '',
      noRekap: inv.noRekap || '-',
      noFaktur: inv.noFaktur,
      memberFakturs: [inv.noFaktur],
      namaToko: inv.namaToko,
      area: inv.area || '-',
      jumlah: sisaNominal,
      status,
      isPartialRemainder,
      sortFirstFaktur: inv.noFaktur.trim(),
    });
  });

  // =========================================================================
  // PART 2A: Standalone Delivery Rows (muatan berjalan tanpa data Penjualan / TT)
  // =========================================================================
  const standaloneDeliveryGroups = new Map<string, DeliveryItem[]>();
  deliveryList.forEach((dlv) => {
    if (claimedDeliveryIds.has(dlv.id)) return;
    const fKey = normInvoiceKey(dlv.noFaktur);
    if (!fKey || fKey === '-' || coveredFakturKeys.has(fKey)) return;

    const list = standaloneDeliveryGroups.get(fKey) ?? [];
    list.push(dlv);
    standaloneDeliveryGroups.set(fKey, list);
  });

  standaloneDeliveryGroups.forEach((dlvGroup, fKey) => {
    dlvGroup.forEach((d) => claimedDeliveryIds.add(d.id));
    coveredFakturKeys.add(fKey);

    // Sort newest tglMuat first so latest metadata takes precedence
    const sortedDlvs = [...dlvGroup].sort((a, b) =>
      (b.tglMuat || '').localeCompare(a.tglMuat || '')
    );
    const primary = sortedDlvs[0];
    const isReturFull = returFull.byFaktur.has(fKey);

    const status = evaluateUnitStatus({
      isReturFull,
      matchedDeliveries: dlvGroup,
      spByDeliveryId,
      penagihanByDeliveryId,
      pendingStatusMap,
    });

    const linkedDlvPoso =
      penjualanByFaktur.get(fKey)?.posoMw?.trim() ||
      String((primary as unknown as Record<string, unknown>).posoMw ?? '').trim() ||
      '-';

    rows.push({
      id: `dlv:${primary.id}`,
      posoMw: linkedDlvPoso,
      divisi: primary.divisi?.trim() || '-',
      tglFaktur: primary.tglFaktur?.trim() || primary.tglMuat || '',
      tglTandaTerima: '',
      noTandaTerima: primary.noTandaTerima?.trim() || '',
      noRekap: primary.noRekap?.trim() || '-',
      noFaktur: primary.noFaktur.trim(),
      memberFakturs: [primary.noFaktur.trim()],
      namaToko: primary.namaToko?.trim() || '-',
      area: primary.area?.trim() || '-',
      jumlah: Math.max(0, Number(primary.jumlah) || 0),
      status,
      isPartialRemainder: false,
      sortFirstFaktur: primary.noFaktur.trim(),
    });
  });

  // =========================================================================
  // PART 2B: Opening-Balance Faktur Pending Awal (skppf_faktur_pending_awal)
  // =========================================================================
  fakturPendingAwalList.forEach((rec) => {
    const fKey = normInvoiceKey(rec.noFaktur);
    if (!fKey || coveredFakturKeys.has(fKey)) return;
    coveredFakturKeys.add(fKey);

    const unclaimedDeliveries = deliveryList.filter(
      (dlv) => !claimedDeliveryIds.has(dlv.id) && normInvoiceKey(dlv.noFaktur) === fKey
    );
    const fallbackSetoran = spByFaktur.get(fKey) ?? [];
    const fallbackPenagihan = penagihanByFaktur.get(fKey) ?? [];
    const isReturFull = returFull.byFaktur.has(fKey);

    let status: LaporanLKStatus = 'Pending';
    if (isReturFull) {
      status = 'Retur Full';
    } else if (
      unclaimedDeliveries.length > 0 ||
      fallbackSetoran.length > 0 ||
      fallbackPenagihan.length > 0
    ) {
      status = evaluateUnitStatus({
        isReturFull,
        matchedDeliveries: unclaimedDeliveries,
        spByDeliveryId,
        penagihanByDeliveryId,
        pendingStatusMap,
        fallbackSetoran,
        fallbackPenagihan,
      });
    } else {
      const pendingKey = makeFakturPendingKey(rec.noFaktur, rec.tglSetor);
      const followUpStatus = pendingStatusMap[pendingKey]?.status ?? rec.rawStatus;
      if (followUpStatus && followUpStatus !== 'Masih Pending') {
        status = 'Gudang';
      }
    }

    rows.push({
      id: `fpa:${rec.id}`,
      posoMw: penjualanByFaktur.get(fKey)?.posoMw?.trim() || rec.posoMw || '-',
      divisi: rec.divisi,
      tglFaktur: rec.tglFaktur,
      tglTandaTerima: rec.tglTandaTerima,
      noTandaTerima: rec.noTandaTerima,
      noRekap: rec.noRekap,
      noFaktur: rec.noFaktur,
      memberFakturs: [rec.noFaktur],
      namaToko: rec.namaToko,
      area: rec.area,
      jumlah: rec.jumlah,
      status,
      isPartialRemainder: false,
      sortFirstFaktur: rec.noFaktur.trim(),
    });
  });

  // =========================================================================
  // PART 2C: Opening-Balance List Kredit Awal (skppf_list_kredit_awal)
  // =========================================================================
  listKreditAwalList.forEach((rec) => {
    const fKey = normInvoiceKey(rec.noFaktur);
    if (!fKey || coveredFakturKeys.has(fKey)) return;
    coveredFakturKeys.add(fKey);

    const isReturFull = returFull.byFaktur.has(fKey);
    const matchedPenagihan = penagihanByFaktur.get(fKey) ?? [];
    const totalPelunasan = matchedPenagihan.reduce(
      (sum, pg) => sum + computePelunasanTotal(pg),
      0
    );

    let status: LaporanLKStatus = 'Kredit';
    if (isReturFull) {
      status = 'Retur Full';
    } else if (
      matchedPenagihan.length > 0 &&
      (totalPelunasan >= rec.jumlah ||
        matchedPenagihan.every((pg) => (Number(pg.saldoAkhir) || 0) <= 0))
    ) {
      status = 'Lunas By Setoran Penagihan';
    }

    rows.push({
      id: `lka:${rec.id}`,
      posoMw: penjualanByFaktur.get(fKey)?.posoMw?.trim() || rec.posoMw || '-',
      divisi: rec.divisi,
      tglFaktur: rec.tglFaktur,
      tglTandaTerima: rec.tglTandaTerima,
      noTandaTerima: rec.noTandaTerima,
      noRekap: rec.noRekap,
      noFaktur: rec.noFaktur,
      memberFakturs: [rec.noFaktur],
      namaToko: rec.namaToko,
      area: rec.area,
      jumlah: rec.jumlah,
      status,
      isPartialRemainder: false,
      sortFirstFaktur: rec.noFaktur.trim(),
    });
  });

  // =========================================================================
  // PART 3: Multi-level Default Sort:
  // 1) Divisi ASC (A -> Z)
  // 2) Tgl Faktur / Tgl Rekap ASC (kronologis terlama ke terbaru)
  // 3) No Rekap ASC (numerik), lalu No Faktur ASC, lalu Paket TT sebelum Sisa
  // =========================================================================
  rows.sort((a, b) => {
    const divA = (a.divisi || '').trim();
    const divB = (b.divisi || '').trim();
    const isDashA = !divA || divA === '-';
    const isDashB = !divB || divB === '-';
    if (isDashA !== isDashB) return isDashA ? 1 : -1;
    const cmpDivisi = divA.localeCompare(divB, 'id', { sensitivity: 'base' });
    if (cmpDivisi !== 0) return cmpDivisi;

    const dateA = (a.tglFaktur || a.tglTandaTerima || '').trim();
    const dateB = (b.tglFaktur || b.tglTandaTerima || '').trim();
    if (dateA !== dateB) {
      if (!dateA) return 1;
      if (!dateB) return -1;
      return dateA.localeCompare(dateB);
    }

    const cmpRekap = a.noRekap.localeCompare(b.noRekap, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
    if (cmpRekap !== 0) return cmpRekap;

    const cmpFaktur = a.sortFirstFaktur.localeCompare(b.sortFirstFaktur, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
    if (cmpFaktur !== 0) return cmpFaktur;

    const aHasTT = a.noTandaTerima ? 0 : 1;
    const bHasTT = b.noTandaTerima ? 0 : 1;
    if (aHasTT !== bHasTT) return aHasTT - bHasTT;

    return a.noTandaTerima.localeCompare(b.noTandaTerima, 'id', {
      numeric: true,
      sensitivity: 'base',
    });
  });

  return rows;
}
