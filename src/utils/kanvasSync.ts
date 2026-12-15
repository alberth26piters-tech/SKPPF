import { DeliveryItem, isKanvasParentDelivery } from '../types/delivery';
import { PenjualanItem } from '../types/penjualan';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import {
  cabangToPosoMwLabel,
  inferStrictDivisiCabang,
  resolveExactRecordCabang,
} from './branchAccess';

export function normalizeKanvasCode(code?: string | null): string {
  return (code ?? '').trim().toLowerCase();
}

export function normalizeKanvasFaktur(noFaktur?: string | null): string {
  return (noFaktur ?? '').trim().toLowerCase();
}

/**
 * Deterministic virtual deliveryId for a Penjualan invoice linked to a Kanvas parent delivery.
 * Keying on (kanvasParentId + normalized No Faktur) guarantees previously saved Setoran Pengantaran
 * records stay intact across multi-day Penjualan imports.
 */
export function makeKanvasVirtualDeliveryId(
  kanvasParentId: string,
  inv: Pick<PenjualanItem, 'id' | 'noFaktur'>
): string {
  const normFaktur = normalizeKanvasFaktur(inv.noFaktur);
  const token = normFaktur && normFaktur !== '-' ? normFaktur : inv.id;
  return `kanvas::${kanvasParentId}::${token}`;
}

export function makeKanvasGroupKey(kanvasParentId: string): string {
  return `kanvas_group::${kanvasParentId}`;
}

/**
 * Pull all unique invoices from skppf_penjualan matching a Kanvas parent's Kode / No Rekap,
 * sorted chronologically by Tgl Faktur ASC, then No Faktur ASC (numeric).
 */
export function getLinkedPenjualanForKanvas(
  kanvasParent: Pick<DeliveryItem, 'noRekap'>,
  penjualanList: PenjualanItem[]
): PenjualanItem[] {
  const targetCode = normalizeKanvasCode(kanvasParent.noRekap);
  if (!targetCode || targetCode === '-') return [];

  const matched = penjualanList.filter(
    (inv) => normalizeKanvasCode(inv.noRekap) === targetCode
  );

  // Sort strictly by Tgl Faktur ASC, then No Faktur ASC
  const sorted = [...matched].sort((a, b) => {
    const dateA = (a.tglFaktur || '').trim();
    const dateB = (b.tglFaktur || '').trim();
    if (dateA !== dateB) {
      if (!dateA) return 1;
      if (!dateB) return -1;
      return dateA.localeCompare(dateB);
    }
    return (a.noFaktur || '').localeCompare(b.noFaktur || '', 'id', {
      numeric: true,
      sensitivity: 'base',
    });
  });

  // Prevent duplicate invoices within the same Kanvas code by normalized No Faktur
  const seenFakturs = new Set<string>();
  const unique: PenjualanItem[] = [];
  sorted.forEach((inv) => {
    const normFaktur = normalizeKanvasFaktur(inv.noFaktur);
    const dedupKey = normFaktur && normFaktur !== '-' ? normFaktur : inv.id;
    if (seenFakturs.has(dedupKey)) return;
    seenFakturs.add(dedupKey);
    unique.push(inv);
  });

  return unique;
}

/**
 * Convert a Kanvas parent delivery + its linked Penjualan invoice into a DeliveryItem-compatible virtual row.
 */
export function buildVirtualKanvasDeliveryRow(
  parent: DeliveryItem,
  inv: PenjualanItem
): DeliveryItem {
  const resolvedDivisi = (parent.divisi && parent.divisi !== '-' ? parent.divisi : inv.divisi) || '-';
  const strictDivCabang = inferStrictDivisiCabang(resolvedDivisi);
  const resolvedCabang =
    strictDivCabang ??
    resolveExactRecordCabang({
      posoMw: inv.posoMw,
      cabang: parent.cabang,
      linkedPosoMw: parent.posoMw,
      divisi: resolvedDivisi,
    });
  return {
    id: makeKanvasVirtualDeliveryId(parent.id, inv),
    tipePengantaran: 'kanvas',
    is_kanvas: true,
    ...(resolvedCabang ? { cabang: resolvedCabang } : {}),
    posoMw: resolvedCabang
      ? cabangToPosoMwLabel(resolvedCabang)
      : inv.posoMw?.trim() || parent.posoMw?.trim() || '',
    tglMuat: parent.tglMuat,
    rit: parent.rit || 'Kanvas',
    tglFaktur: inv.tglFaktur || parent.tglMuat,
    pic: parent.pic,
    dTeam: parent.dTeam,
    divisi: resolvedDivisi,
    noRekap: parent.noRekap,
    noFaktur: inv.noFaktur,
    namaToko: inv.namaToko,
    area: inv.area || parent.area || '-',
    jumlah: Math.max(0, Number(inv.jumlah) || 0),
    keterangan: parent.keterangan || 'Kanvas',
    penjualanId: inv.id,
  };
}

/**
 * Expand Kanvas parent rows in deliveryList into per-invoice virtual DeliveryItem entries
 * for downstream consumers (Laporan LK, KPI D Team). Regular deliveries pass through untouched.
 */
export function expandDeliveryRowsWithKanvas(
  deliveryList: DeliveryItem[],
  penjualanList: PenjualanItem[]
): DeliveryItem[] {
  const expanded: DeliveryItem[] = [];

  deliveryList.forEach((dlv) => {
    if (!isKanvasParentDelivery(dlv)) {
      expanded.push(dlv);
      return;
    }

    const linkedInvoices = getLinkedPenjualanForKanvas(dlv, penjualanList);
    linkedInvoices.forEach((inv) => {
      expanded.push(buildVirtualKanvasDeliveryRow(dlv, inv));
    });
  });

  return expanded;
}

/**
 * Lookup saved Setoran Pengantaran for a Kanvas virtual invoice, preferring deterministic
 * virtual deliveryId with fallback to normalized (noRekap + noFaktur).
 */
export function findSavedSetoranForKanvasInvoice(
  virtualDeliveryId: string,
  noRekap: string,
  noFaktur: string,
  savedByDeliveryId: Map<string, SetoranPengantaranItem>,
  savedByRekapFaktur?: Map<string, SetoranPengantaranItem>
): SetoranPengantaranItem | undefined {
  const direct = savedByDeliveryId.get(virtualDeliveryId);
  if (direct) return direct;

  if (savedByRekapFaktur) {
    const key = `${normalizeKanvasCode(noRekap)}||${normalizeKanvasFaktur(noFaktur)}`;
    return savedByRekapFaktur.get(key);
  }
  return undefined;
}

export function buildSavedSetoranRekapFakturMap(
  savedItems: Iterable<SetoranPengantaranItem>
): Map<string, SetoranPengantaranItem> {
  const map = new Map<string, SetoranPengantaranItem>();
  for (const item of savedItems) {
    const rekap = normalizeKanvasCode(item.noRekap);
    const faktur = normalizeKanvasFaktur(item.noFaktur);
    if (rekap && rekap !== '-' && faktur && faktur !== '-') {
      map.set(`${rekap}||${faktur}`, item);
    }
  }
  return map;
}

export interface KanvasMatchSummary {
  linkedCount: number;
  matchedCodes: string[];
  totalLinkedPerCode: Record<string, number>;
}

/**
 * Return active Kanvas parent deliveries indexed by normalized Kode / No Rekap Kanvas.
 */
export function getActiveKanvasParents(deliveryList: DeliveryItem[]): DeliveryItem[] {
  return deliveryList.filter(
    (dlv) => isKanvasParentDelivery(dlv) && normalizeKanvasCode(dlv.noRekap) !== ''
  );
}

/**
 * Check which incoming Penjualan items auto-link to active Kanvas deliveries in skppf_delivery.
 */
export function findMatchingKanvasDeliveries(
  incomingPenjualan: PenjualanItem[],
  allPenjualanAfterCommit: PenjualanItem[],
  deliveryList: DeliveryItem[]
): KanvasMatchSummary {
  const kanvasParents = getActiveKanvasParents(deliveryList);
  if (kanvasParents.length === 0 || incomingPenjualan.length === 0) {
    return { linkedCount: 0, matchedCodes: [], totalLinkedPerCode: {} };
  }

  const parentByCode = new Map<string, DeliveryItem>();
  kanvasParents.forEach((p) => {
    parentByCode.set(normalizeKanvasCode(p.noRekap), p);
  });

  const matchedCodeSet = new Set<string>();
  let linkedCount = 0;

  incomingPenjualan.forEach((inv) => {
    const code = normalizeKanvasCode(inv.noRekap);
    const parent = parentByCode.get(code);
    if (parent) {
      linkedCount += 1;
      matchedCodeSet.add(parent.noRekap.trim());
    }
  });

  const matchedCodes = Array.from(matchedCodeSet);
  const totalLinkedPerCode: Record<string, number> = {};
  matchedCodes.forEach((code) => {
    const parent = parentByCode.get(normalizeKanvasCode(code));
    if (parent) {
      totalLinkedPerCode[code] = getLinkedPenjualanForKanvas(
        parent,
        allPenjualanAfterCommit
      ).length;
    }
  });

  return { linkedCount, matchedCodes, totalLinkedPerCode };
}

export interface KanvasPenjualanAppendResult {
  added: PenjualanItem[];
  skippedDuplicates: number;
  allPenjualan: PenjualanItem[];
}

/**
 * Append one or more Kanvas invoices into skppf_penjualan with automatic duplicate prevention
 * per normalized (No Rekap + No Faktur) so Penjualan, Setoran Pengantaran, Laporan LK,
 * List Kredit, and Laporan Setoran Kas stay strictly in sync.
 */
export function appendKanvasInvoicesToPenjualan(
  incoming: PenjualanItem[],
  existingPenjualan: PenjualanItem[],
  saveFn: (items: PenjualanItem[]) => void
): KanvasPenjualanAppendResult {
  const existingKeys = new Set<string>();
  existingPenjualan.forEach((inv) => {
    const rk = normalizeKanvasCode(inv.noRekap);
    const fk = normalizeKanvasFaktur(inv.noFaktur);
    if (rk && rk !== '-' && fk && fk !== '-') {
      existingKeys.add(`${rk}||${fk}`);
    }
  });

  const added: PenjualanItem[] = [];
  let skippedDuplicates = 0;

  incoming.forEach((item) => {
    const rk = normalizeKanvasCode(item.noRekap);
    const fk = normalizeKanvasFaktur(item.noFaktur);
    const pairKey = `${rk}||${fk}`;
    if (rk && rk !== '-' && fk && fk !== '-' && existingKeys.has(pairKey)) {
      skippedDuplicates += 1;
      return;
    }
    if (rk && fk) {
      existingKeys.add(pairKey);
    }
    added.push(item);
  });

  const allPenjualan = added.length > 0 ? [...added, ...existingPenjualan] : existingPenjualan;
  if (added.length > 0) {
    saveFn(allPenjualan);
  }

  return { added, skippedDuplicates, allPenjualan };
}
