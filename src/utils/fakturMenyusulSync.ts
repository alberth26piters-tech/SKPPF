import { saveDeliveryToStorage } from '../data/deliveryStorage';
import { savePenjualanToStorage } from '../data/penjualanStorage';
import {
  loadSetoranPengantaranFromStorage,
  saveSetoranPengantaranToStorage,
} from '../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../data/tandaTerimaStorage';
import {
  DeliveryItem,
  isDeliveryConfirmedSelesai,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isLinkedFromFakturMenyusul,
  isMergedDelivery,
} from '../types/delivery';
import { isPenjualanConfirmedSelesai, PenjualanItem } from '../types/penjualan';
import { isTandaTerimaConfirmedSelesai } from '../types/tandaTerima';
import { normInvoiceKey } from './partialInvoice';

/**
 * Normalize store name for flexible matching between Surat Jalan / Delivery and Penjualan:
 * - lowercases
 * - strips common prefixes (Toko, TK, UD, CV, PT, TB, Warung, Kios, PD)
 * - removes punctuation and collapses whitespace
 */
export function normalizeStoreNameForMatch(name: string | undefined): string {
  const raw = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';

  const stripped = raw
    .replace(/^(toko|tk|ud|cv|pt|tb|pd|warung|wrg|kios)\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return stripped || raw;
}

export function isFlexibleStoreMatch(storeA: string | undefined, storeB: string | undefined): boolean {
  const a = normalizeStoreNameForMatch(storeA);
  const b = normalizeStoreNameForMatch(storeB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  const tokensA = a.split(' ').filter((t) => t.length >= 2);
  const tokensB = b.split(' ').filter((t) => t.length >= 2);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const setB = new Set(tokensB);
  const overlap = tokensA.filter((t) => setB.has(t)).length;
  const minLen = Math.min(tokensA.length, tokensB.length);
  return minLen > 0 && overlap / minLen >= 0.6;
}

export function isDivisiMatch(divisiA: string | undefined, divisiB: string | undefined): boolean {
  const a = (divisiA ?? '').trim().toLowerCase();
  const b = (divisiB ?? '').trim().toLowerCase();
  if (!a || !b || a === '-' || b === '-') return false;
  return a === b;
}

/** Extract clean SJ label from a Faktur Menyusul delivery row */
export function getDeliverySjLabel(dlv: Pick<DeliveryItem, 'noSuratJalanAwal' | 'keterangan'>): string {
  const explicit = (dlv.noSuratJalanAwal ?? '').trim();
  if (explicit) return explicit;
  const ket = (dlv.keterangan ?? '').trim();
  const match = /(?:ex\s*)?sj\s*[:#-]?\s*([a-z0-9/_-]+)/i.exec(ket);
  if (match?.[1]) return match[1].trim();
  return '';
}

/** Combine SJ number and Jumlah / Ket. Barang Dikirim into a clean audit token, e.g. 'SJ-088 (50 Dos)' */
export function formatDeliverySjWithBarang(
  dlv: Pick<DeliveryItem, 'noSuratJalanAwal' | 'ketBarangDikirim' | 'keterangan'>
): string {
  const sj = getDeliverySjLabel(dlv);
  const barang = (dlv.ketBarangDikirim ?? '').trim();
  if (sj && barang) return `${sj} (${barang})`;
  if (sj) return sj;
  if (barang) return barang;
  return '';
}

/** Build audit-trail keterangan preserving original SJ without duplicating existing 'Ex SJ:' */
export function buildAuditSjKeterangan(
  sjList: string[],
  existingKeterangan?: string,
  prefixLabel?: string
): string {
  const cleanSjs = Array.from(
    new Set(sjList.map((s) => s.trim()).filter((s) => s && s !== '-'))
  );
  const parts: string[] = [];

  if (prefixLabel && prefixLabel.trim()) {
    parts.push(prefixLabel.trim());
  }

  if (cleanSjs.length > 0) {
    parts.push(`Ex SJ: ${cleanSjs.join(', ')}`);
  }

  const rawKet = (existingKeterangan ?? '').trim();
  if (
    rawKet &&
    rawKet.toLowerCase() !== 'faktur menyusul' &&
    !rawKet.toLowerCase().startsWith('sj:') &&
    !rawKet.toLowerCase().includes('ex sj:')
  ) {
    parts.push(rawKet);
  }

  return parts.join(' · ') || 'Ex Kirim Dulu';
}

/** Generate unique temporary No Faktur for Faktur Menyusul */
export function generateFakturMenyusulCode(indexOffset = 0): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${String(now.getFullYear()).slice(-2)}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const suffix = String(indexOffset + 1).padStart(2, '0');
  return `MENYUSUL-${stamp}-${suffix}`;
}

/**
 * Return official Penjualan invoices that have NOT yet been loaded into active Delivery rows
 * (ignores active Faktur Menyusul placeholders, Kanvas parent rows, and Merged supporting rows).
 */
export function getAvailableInvoicesForLinking(
  penjualanList: PenjualanItem[],
  deliveryList: DeliveryItem[],
  options?: { excludeDeliveryIds?: string[] }
): PenjualanItem[] {
  const excludedIds = new Set(options?.excludeDeliveryIds ?? []);
  const loadedPenjualanIds = new Set<string>();
  const loadedFakturKeys = new Set<string>();
  const lockedPenjualanIds = new Set<string>();
  const lockedFakturKeys = new Set<string>();

  deliveryList.forEach((dlv) => {
    // Any linked Faktur Menyusul already confirmed "Selesai" locks its parent invoice number
    if (isLinkedFromFakturMenyusul(dlv) && isDeliveryConfirmedSelesai(dlv)) {
      if (dlv.penjualanId) lockedPenjualanIds.add(dlv.penjualanId);
      const fk = normInvoiceKey(dlv.noFaktur);
      if (fk && fk !== '-') lockedFakturKeys.add(fk);
      if (dlv.merged_into_faktur) {
        dlv.merged_into_faktur
          .split(',')
          .map((part) => normInvoiceKey(part))
          .filter((part) => part && part !== '-')
          .forEach((part) => lockedFakturKeys.add(part));
      }
    }

    if (excludedIds.has(dlv.id)) return;
    if (isKanvasParentDelivery(dlv)) return;
    if (isFakturMenyusulDelivery(dlv)) return;
    if (isMergedDelivery(dlv)) return;

    if (dlv.penjualanId) {
      loadedPenjualanIds.add(dlv.penjualanId);
    }
    const fKey = normInvoiceKey(dlv.noFaktur);
    if (fKey && fKey !== '-') {
      loadedFakturKeys.add(fKey);
    }
  });

  // Any Tanda Terima confirmed "Selesai" also locks its parent invoice number
  loadTandaTerimaFromStorage().forEach((tt) => {
    if (!isTandaTerimaConfirmedSelesai(tt)) return;
    if (tt.penjualanId) lockedPenjualanIds.add(tt.penjualanId);
    const fk = normInvoiceKey(tt.noFaktur);
    if (fk && fk !== '-') lockedFakturKeys.add(fk);
  });

  return penjualanList.filter((inv) => {
    if (isPenjualanConfirmedSelesai(inv)) return false;
    if (lockedPenjualanIds.has(inv.id)) return false;
    if (loadedPenjualanIds.has(inv.id)) return false;
    const fKey = normInvoiceKey(inv.noFaktur);
    if (fKey && (loadedFakturKeys.has(fKey) || lockedFakturKeys.has(fKey))) return false;
    return true;
  });
}

export interface RankedInvoiceForLinking {
  invoice: PenjualanItem;
  matchStore: boolean;
  matchDivisi: boolean;
  isExactStoreDivisiMatch: boolean;
  score: number;
}

/**
 * Rank available official invoices for a given Faktur Menyusul delivery:
 * 1) Cocok Toko & Divisi (top priority)
 * 2) Cocok Toko
 * 3) Cocok Divisi
 * 4) Newest Tgl Faktur
 */
export function rankInvoicesForFakturMenyusul(
  targetDelivery: DeliveryItem,
  availableInvoices: PenjualanItem[]
): RankedInvoiceForLinking[] {
  const ranked: RankedInvoiceForLinking[] = availableInvoices.map((invoice) => {
    const matchStore = isFlexibleStoreMatch(targetDelivery.namaToko, invoice.namaToko);
    const matchDivisi = isDivisiMatch(targetDelivery.divisi, invoice.divisi);
    const isExactStoreDivisiMatch = matchStore && matchDivisi;
    let score = 0;
    if (isExactStoreDivisiMatch) score += 100;
    else if (matchStore) score += 50;
    else if (matchDivisi) score += 20;

    // Slight boost if invoice date is on or after delivery load date
    if (
      targetDelivery.tglMuat &&
      invoice.tglFaktur &&
      invoice.tglFaktur >= targetDelivery.tglMuat
    ) {
      score += 5;
    }

    return {
      invoice,
      matchStore,
      matchDivisi,
      isExactStoreDivisiMatch,
      score,
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.invoice.tglFaktur || '').localeCompare(a.invoice.tglFaktur || '');
  });

  return ranked;
}

/**
 * Find OTHER active Faktur Menyusul deliveries for the same Nama Toko & Divisi
 * so users can merge N Kirim -> 1 Faktur in one click.
 */
export function findRelatedFakturMenyusulDeliveries(
  targetDelivery: DeliveryItem,
  deliveryList: DeliveryItem[]
): DeliveryItem[] {
  return deliveryList
    .filter((dlv) => {
      if (dlv.id === targetDelivery.id) return false;
      if (!isFakturMenyusulDelivery(dlv)) return false;
      if (!isFlexibleStoreMatch(targetDelivery.namaToko, dlv.namaToko)) return false;

      // Match divisi if both have divisi populated
      const targetDiv = (targetDelivery.divisi ?? '').trim();
      const candDiv = (dlv.divisi ?? '').trim();
      if (targetDiv && targetDiv !== '-' && candDiv && candDiv !== '-') {
        return isDivisiMatch(targetDiv, candDiv);
      }
      return true;
    })
    .sort((a, b) => (a.tglMuat || '').localeCompare(b.tglMuat || ''));
}

export interface AutoLinkFakturMenyusulMatch {
  delivery: DeliveryItem;
  invoice: PenjualanItem;
}

/**
 * Automatically detect unambiguous 1-to-1 matches between newly added/imported Penjualan invoices
 * and active 'Faktur Menyusul' rows in skppf_delivery:
 * - Same Divisi + flexible Nama Toko match
 * - tglFaktur >= tglMuat (when both dates are populated)
 * - Unambiguous 1-to-1 (only 1 active Faktur Menyusul for that store+divisi AND only 1 incoming invoice for that store+divisi)
 */
export function findAutoLinkableFakturMenyusulMatches(
  newInvoices: PenjualanItem[],
  allDeliveries: DeliveryItem[]
): AutoLinkFakturMenyusulMatch[] {
  const activeMenyusul = allDeliveries.filter((d) => isFakturMenyusulDelivery(d));
  if (activeMenyusul.length === 0 || newInvoices.length === 0) return [];

  const matches: AutoLinkFakturMenyusulMatch[] = [];
  const usedDeliveryIds = new Set<string>();
  const usedInvoiceIds = new Set<string>();

  newInvoices.forEach((inv) => {
    if (usedInvoiceIds.has(inv.id)) return;

    // Candidate active Faktur Menyusul rows matching this invoice
    const candidateDeliveries = activeMenyusul.filter((dlv) => {
      if (usedDeliveryIds.has(dlv.id)) return false;
      if (!isFlexibleStoreMatch(dlv.namaToko, inv.namaToko)) return false;
      if (!isDivisiMatch(dlv.divisi, inv.divisi)) return false;
      if (dlv.tglMuat && inv.tglFaktur && inv.tglFaktur < dlv.tglMuat) return false;
      return true;
    });

    // Must be unambiguous 1 active Faktur Menyusul for this store+divisi
    if (candidateDeliveries.length !== 1) return;
    const matchedDelivery = candidateDeliveries[0];

    // Also verify there isn't another incoming invoice competing for the exact same delivery
    const competingInvoices = newInvoices.filter((otherInv) => {
      if (!isFlexibleStoreMatch(matchedDelivery.namaToko, otherInv.namaToko)) return false;
      if (!isDivisiMatch(matchedDelivery.divisi, otherInv.divisi)) return false;
      if (
        matchedDelivery.tglMuat &&
        otherInv.tglFaktur &&
        otherInv.tglFaktur < matchedDelivery.tglMuat
      ) {
        return false;
      }
      return true;
    });

    if (competingInvoices.length !== 1) return;

    usedDeliveryIds.add(matchedDelivery.id);
    usedInvoiceIds.add(inv.id);
    matches.push({ delivery: matchedDelivery, invoice: inv });
  });

  return matches;
}

export interface LinkFakturMenyusulParams {
  /** One or more Faktur Menyusul deliveries to link (supports N Kirim -> 1 Faktur) */
  selectedDeliveries: DeliveryItem[];
  /** One or more official Penjualan invoices to link (supports 1 Kirim -> N Faktur) */
  selectedInvoices: PenjualanItem[];
  /** Current full list from skppf_delivery */
  allDeliveries: DeliveryItem[];
  /** Current full list from skppf_penjualan */
  allPenjualan: PenjualanItem[];
  /** Optional newly keyed official invoice to insert into skppf_penjualan (without duplicating) */
  manualNewInvoice?: Omit<PenjualanItem, 'id'>;
}

export interface LinkFakturMenyusulResult {
  updatedDeliveries: DeliveryItem[];
  updatedPenjualan: PenjualanItem[];
  linkedInvoices: PenjualanItem[];
  primaryDeliveryIds: string[];
  mergedDeliveryIds: string[];
  summaryMessage: string;
}

/**
 * Core atomic linker for 'Kirim Dulu (Faktur Menyusul)':
 * - 1 Kirim -> 1 Faktur: updates the delivery row in-place with official No Rekap, No Faktur, Tgl Faktur, Jumlah, Ex SJ
 * - N Kirim -> 1 Faktur: picks 1 primary row (latest tglMuat) for 100% nominal; marks N-1 supporting rows
 *   with jumlah = 0, is_merged_delivery = true, merged_into_faktur = FJ-XXX (preserves historical trips, zero double saldo!)
 * - 1 Kirim -> N Faktur: replaces the initial MENYUSUL row with N official delivery rows inheriting exact tglMuat, PIC, D Team, Rit, Ex SJ
 * - N Kirim -> M Faktur: expands primary delivery into M official rows; marks N-1 supporting deliveries as merged with jumlah = 0
 * - Never duplicates rows in skppf_penjualan or Laporan LK.
 */
export function linkFakturMenyusulToInvoices(
  params: LinkFakturMenyusulParams
): LinkFakturMenyusulResult {
  const { selectedDeliveries, allDeliveries, allPenjualan, manualNewInvoice } = params;
  let updatedPenjualan = [...allPenjualan];
  const invoicesToLink: PenjualanItem[] = [...params.selectedInvoices];

  // 1. If manual official invoice is provided, reuse existing or insert once into skppf_penjualan (no duplication)
  if (manualNewInvoice) {
    const targetFakturKey = normInvoiceKey(manualNewInvoice.noFaktur);
    const existing = updatedPenjualan.find(
      (p) => normInvoiceKey(p.noFaktur) === targetFakturKey
    );
    if (existing) {
      if (!invoicesToLink.some((i) => i.id === existing.id)) {
        invoicesToLink.push(existing);
      }
    } else {
      const created: PenjualanItem = {
        ...manualNewInvoice,
        id: `penj-fm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      };
      updatedPenjualan = [created, ...updatedPenjualan];
      savePenjualanToStorage(updatedPenjualan);
      invoicesToLink.push(created);
    }
  }

  if (selectedDeliveries.length === 0 || invoicesToLink.length === 0) {
    return {
      updatedDeliveries: allDeliveries,
      updatedPenjualan,
      linkedInvoices: invoicesToLink,
      primaryDeliveryIds: [],
      mergedDeliveryIds: [],
      summaryMessage: 'Tidak ada data yang ditautkan.',
    };
  }

  // 2. Determine Primary Delivery (latest tglMuat; tie-break by order in selectedDeliveries)
  const sortedSelectedDeliveries = [...selectedDeliveries].sort((a, b) =>
    (b.tglMuat || '').localeCompare(a.tglMuat || '')
  );
  const primaryDelivery = sortedSelectedDeliveries[0];
  const supportingDeliveries = sortedSelectedDeliveries.slice(1);
  const supportingIdSet = new Set(supportingDeliveries.map((d) => d.id));

  // Collect all original SJ numbers (+ Jumlah / Ket. Barang Dikirim) for audit trail on the primary row
  const allSjAuditTokens = selectedDeliveries
    .map((d) => formatDeliverySjWithBarang(d))
    .filter(Boolean);
  const allRawSjs = selectedDeliveries
    .map((d) => getDeliverySjLabel(d))
    .filter(Boolean);
  const allKetBarang = selectedDeliveries
    .map((d) => (d.ketBarangDikirim ?? '').trim())
    .filter(Boolean);
  const linkedFakturLabel = invoicesToLink.map((i) => i.noFaktur).join(', ');

  const primaryDeliveryIds: string[] = [];
  const mergedDeliveryIds: string[] = [];
  const obsoleteSetoranDeliveryIds = new Set<string>();

  const nextDeliveries: DeliveryItem[] = [];

  allDeliveries.forEach((dlv) => {
    // Primary delivery: becomes 1 (or M) official delivery row(s) carrying 100% invoice value
    if (dlv.id === primaryDelivery.id) {
      invoicesToLink.forEach((inv, idx) => {
        const rowId =
          idx === 0
            ? dlv.id
            : `dlv-split-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        primaryDeliveryIds.push(rowId);

        const auditKet = buildAuditSjKeterangan(
          allSjAuditTokens,
          dlv.keterangan,
          supportingDeliveries.length > 0
            ? `Gabungan ${selectedDeliveries.length} Kirim`
            : undefined
        );

        nextDeliveries.push({
          ...dlv,
          id: rowId,
          tipePengantaran: 'reguler',
          is_faktur_menyusul: false,
          isFakturMenyusul: true,
          was_faktur_menyusul: true,
          original_menyusul_no_faktur: dlv.original_menyusul_no_faktur || dlv.noFaktur,
          original_nama_toko_menyusul: dlv.original_nama_toko_menyusul || dlv.namaToko,
          original_area_menyusul: dlv.original_area_menyusul || dlv.area,
          original_divisi_menyusul: dlv.original_divisi_menyusul || dlv.divisi,
          original_jumlah_menyusul:
            dlv.original_jumlah_menyusul !== undefined ? dlv.original_jumlah_menyusul : dlv.jumlah,
          is_merged_delivery: false,
          merged_into_faktur: undefined,
          merged_into_delivery_id: undefined,
          noSuratJalanAwal: allRawSjs.join(', ') || dlv.noSuratJalanAwal,
          ketBarangDikirim: allKetBarang.join(', ') || dlv.ketBarangDikirim,
          posoMw: inv.posoMw?.trim() || dlv.posoMw || 'Poso',
          divisi: inv.divisi?.trim() || dlv.divisi || '',
          tglFaktur: inv.tglFaktur || dlv.tglMuat,
          noRekap: inv.noRekap || '-',
          noFaktur: inv.noFaktur,
          namaToko: inv.namaToko || dlv.namaToko,
          area: inv.area || dlv.area || '-',
          jumlah: Number(inv.jumlah) || 0,
          penjualanId: inv.id,
          keterangan: auditKet,
        });
      });

      // If primary had an old zero/draft setoran saved against temporary MENYUSUL code, clear it so kasir settles clean official value
      obsoleteSetoranDeliveryIds.add(dlv.id);
      return;
    }

    // Supporting deliveries (N-1 rows in N Kirim -> 1 Faktur): keep trip history, zero nominal, mark merged
    if (supportingIdSet.has(dlv.id)) {
      mergedDeliveryIds.push(dlv.id);
      obsoleteSetoranDeliveryIds.add(dlv.id);

      const ownSj = getDeliverySjLabel(dlv);
      const ownAuditToken = formatDeliverySjWithBarang(dlv);
      const firstInv = invoicesToLink[0];
      const auditKet = buildAuditSjKeterangan(
        ownAuditToken ? [ownAuditToken] : [],
        dlv.keterangan,
        `Gabungan ${linkedFakturLabel}`
      );

      nextDeliveries.push({
        ...dlv,
        tipePengantaran: 'reguler',
        is_faktur_menyusul: false,
        isFakturMenyusul: true,
        was_faktur_menyusul: true,
        original_menyusul_no_faktur: dlv.original_menyusul_no_faktur || dlv.noFaktur,
        original_nama_toko_menyusul: dlv.original_nama_toko_menyusul || dlv.namaToko,
        original_area_menyusul: dlv.original_area_menyusul || dlv.area,
        original_divisi_menyusul: dlv.original_divisi_menyusul || dlv.divisi,
        original_jumlah_menyusul:
          dlv.original_jumlah_menyusul !== undefined ? dlv.original_jumlah_menyusul : dlv.jumlah,
        is_merged_delivery: true,
        merged_into_faktur: linkedFakturLabel,
        merged_into_delivery_id: primaryDelivery.id,
        noSuratJalanAwal: ownSj || dlv.noSuratJalanAwal,
        ketBarangDikirim: dlv.ketBarangDikirim,
        posoMw: firstInv.posoMw?.trim() || dlv.posoMw || 'Poso',
        divisi: firstInv.divisi?.trim() || dlv.divisi || '',
        tglFaktur: firstInv.tglFaktur || dlv.tglMuat,
        noRekap: firstInv.noRekap || '-',
        noFaktur: linkedFakturLabel,
        namaToko: firstInv.namaToko || dlv.namaToko,
        area: firstInv.area || dlv.area || '-',
        jumlah: 0,
        penjualanId: firstInv.id,
        keterangan: auditKet,
      });
      return;
    }

    nextDeliveries.push(dlv);
  });

  saveDeliveryToStorage(nextDeliveries);

  // Clean any obsolete draft setoran records tied to old MENYUSUL / newly merged rows
  if (obsoleteSetoranDeliveryIds.size > 0) {
    const existingSetoran = loadSetoranPengantaranFromStorage();
    const cleanedSetoran = existingSetoran.filter(
      (sp) => !obsoleteSetoranDeliveryIds.has(sp.deliveryId)
    );
    if (cleanedSetoran.length !== existingSetoran.length) {
      saveSetoranPengantaranToStorage(cleanedSetoran);
    }
  }

  let summaryMessage = '';
  if (selectedDeliveries.length > 1 && invoicesToLink.length === 1) {
    summaryMessage = `${selectedDeliveries.length} pengiriman berhasil digabungkan ke faktur ${linkedFakturLabel} (1 baris utama 100% nilai, ${supportingDeliveries.length} baris pendukung otomatis Rp 0).`;
  } else if (selectedDeliveries.length === 1 && invoicesToLink.length > 1) {
    summaryMessage = `1 pengiriman berhasil dipecah & ditautkan ke ${invoicesToLink.length} faktur resmi (${linkedFakturLabel}).`;
  } else if (selectedDeliveries.length > 1 && invoicesToLink.length > 1) {
    summaryMessage = `${selectedDeliveries.length} pengiriman berhasil ditautkan ke ${invoicesToLink.length} faktur resmi (${linkedFakturLabel}).`;
  } else {
    summaryMessage = `Pengiriman berhasil ditautkan ke faktur resmi ${linkedFakturLabel}.`;
  }

  return {
    updatedDeliveries: nextDeliveries,
    updatedPenjualan,
    linkedInvoices: invoicesToLink,
    primaryDeliveryIds,
    mergedDeliveryIds,
    summaryMessage,
  };
}

/**
 * Defensively reset optional delivery-status references on an old Penjualan invoice
 * (e.g., if legacy/desktop records stored `deliveryId`, `statusPengiriman`, or `statusDelivery`)
 * and optionally attach the reference to a new invoice.
 */
function syncPenjualanDeliveryRefs(
  penjualanList: PenjualanItem[],
  oldFakturKey: string,
  oldPenjualanId: string | undefined,
  newInvoice?: PenjualanItem,
  deliveryId?: string
): { updated: PenjualanItem[]; changed: boolean } {
  let changed = false;
  const newFakturKey = newInvoice ? normInvoiceKey(newInvoice.noFaktur) : '';

  const updated = penjualanList.map((inv) => {
    const raw = inv as unknown as Record<string, unknown>;
    const invFakturKey = normInvoiceKey(inv.noFaktur);

    const isOldMatch =
      (oldPenjualanId && inv.id === oldPenjualanId) ||
      (oldFakturKey !== '' && invFakturKey === oldFakturKey);
    const isNewMatch =
      Boolean(newInvoice) &&
      (inv.id === newInvoice?.id || (newFakturKey !== '' && invFakturKey === newFakturKey));

    if (isOldMatch && !isNewMatch) {
      const hasLegacyStatusFields =
        'deliveryId' in raw || 'statusPengiriman' in raw || 'statusDelivery' in raw;
      if (hasLegacyStatusFields) {
        changed = true;
        const copy = { ...raw };
        delete copy.deliveryId;
        delete copy.statusPengiriman;
        delete copy.statusDelivery;
        return copy as unknown as PenjualanItem;
      }
    }

    if (isNewMatch && deliveryId) {
      const hasLegacyStatusFields =
        'deliveryId' in raw || 'statusPengiriman' in raw || 'statusDelivery' in raw;
      if (hasLegacyStatusFields) {
        changed = true;
        return {
          ...raw,
          deliveryId,
          statusPengiriman: 'Dalam Pengantaran',
        } as unknown as PenjualanItem;
      }
    }

    return inv;
  });

  return { updated, changed };
}

function buildRestoredMenyusulKeterangan(dlv: DeliveryItem): string {
  const sj = getDeliverySjLabel(dlv);
  if (sj) return `SJ: ${sj}`;
  return 'Faktur Menyusul';
}

export interface RelinkFakturMenyusulParams {
  targetDelivery: DeliveryItem;
  newInvoice?: PenjualanItem;
  manualNewInvoice?: Omit<PenjualanItem, 'id'>;
  allDeliveries: DeliveryItem[];
  allPenjualan: PenjualanItem[];
}

export interface RelinkFakturMenyusulResult {
  updatedDeliveries: DeliveryItem[];
  updatedPenjualan: PenjualanItem[];
  oldNoFaktur: string;
  newNoFaktur: string;
  oldNamaToko: string;
  newNamaToko: string;
  oldJumlah: number;
  newJumlah: number;
  updatedMergedCount: number;
  summaryMessage: string;
  auditSummary: string;
}

/**
 * Change the linked official invoice on a previously-linked "Faktur Menyusul" Delivery row:
 * - Updates the primary Delivery row (and any merged supporting rows tied to it) with new invoice data
 * - Resets any legacy delivery status reference on the old Penjualan invoice and attaches to the new one
 * - Syncs or clears stale Setoran Pengantaran rows tied to the Delivery ID
 */
export function relinkFakturMenyusulDelivery(
  params: RelinkFakturMenyusulParams
): RelinkFakturMenyusulResult {
  const { targetDelivery, allDeliveries, allPenjualan, manualNewInvoice } = params;
  let updatedPenjualan = [...allPenjualan];
  let resolvedNewInvoice: PenjualanItem | undefined = params.newInvoice;

  if (!resolvedNewInvoice && manualNewInvoice) {
    const targetKey = normInvoiceKey(manualNewInvoice.noFaktur);
    const existing = updatedPenjualan.find((p) => normInvoiceKey(p.noFaktur) === targetKey);
    if (existing) {
      resolvedNewInvoice = existing;
    } else {
      const created: PenjualanItem = {
        ...manualNewInvoice,
        id: `penj-fm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      };
      updatedPenjualan = [created, ...updatedPenjualan];
      savePenjualanToStorage(updatedPenjualan);
      resolvedNewInvoice = created;
    }
  }

  if (!resolvedNewInvoice) {
    throw new Error('Faktur resmi baru wajib dipilih terlebih dahulu.');
  }

  const oldNoFaktur = targetDelivery.noFaktur;
  const oldNamaToko = targetDelivery.namaToko;
  const oldJumlah = Number(targetDelivery.jumlah) || 0;
  const oldFakturKey = normInvoiceKey(oldNoFaktur);
  const oldPenjualanId = targetDelivery.penjualanId;

  const newNoFaktur = resolvedNewInvoice.noFaktur;
  const newNamaToko = resolvedNewInvoice.namaToko || targetDelivery.namaToko;
  const newJumlah = Number(resolvedNewInvoice.jumlah) || 0;

  // Find supporting merged deliveries linked to this primary row (if any)
  const linkedSupportingIds = new Set<string>(
    allDeliveries
      .filter((d) => isMergedDelivery(d) && d.merged_into_delivery_id === targetDelivery.id)
      .map((d) => d.id)
  );
  const totalCombinedTrips = 1 + linkedSupportingIds.size;

  let updatedMergedCount = 0;
  const nextDeliveries = allDeliveries.map((dlv) => {
    if (dlv.id === targetDelivery.id) {
      const sjToken = formatDeliverySjWithBarang(dlv);
      const auditKet = buildAuditSjKeterangan(
        sjToken ? [sjToken] : [],
        undefined,
        linkedSupportingIds.size > 0 ? `Gabungan ${totalCombinedTrips} Kirim` : undefined
      );

      return {
        ...dlv,
        tipePengantaran: 'reguler' as const,
        is_faktur_menyusul: false,
        isFakturMenyusul: true,
        was_faktur_menyusul: true,
        is_merged_delivery: false,
        merged_into_faktur: undefined,
        merged_into_delivery_id: undefined,
        posoMw: resolvedNewInvoice.posoMw?.trim() || dlv.posoMw || 'Poso',
        divisi: resolvedNewInvoice.divisi?.trim() || dlv.divisi || '',
        tglFaktur: resolvedNewInvoice.tglFaktur || dlv.tglMuat,
        noRekap: resolvedNewInvoice.noRekap || '-',
        noFaktur: newNoFaktur,
        namaToko: newNamaToko,
        area: resolvedNewInvoice.area || dlv.area || '-',
        jumlah: newJumlah,
        penjualanId: resolvedNewInvoice.id,
        keterangan: auditKet,
      };
    }

    if (linkedSupportingIds.has(dlv.id)) {
      updatedMergedCount += 1;
      const ownAuditToken = formatDeliverySjWithBarang(dlv);
      const auditKet = buildAuditSjKeterangan(
        ownAuditToken ? [ownAuditToken] : [],
        undefined,
        `Gabungan ${newNoFaktur}`
      );
      return {
        ...dlv,
        isFakturMenyusul: true,
        was_faktur_menyusul: true,
        is_merged_delivery: true,
        merged_into_faktur: newNoFaktur,
        merged_into_delivery_id: targetDelivery.id,
        posoMw: resolvedNewInvoice.posoMw?.trim() || dlv.posoMw || 'Poso',
        divisi: resolvedNewInvoice.divisi?.trim() || dlv.divisi || '',
        tglFaktur: resolvedNewInvoice.tglFaktur || dlv.tglMuat,
        noRekap: resolvedNewInvoice.noRekap || '-',
        noFaktur: newNoFaktur,
        namaToko: newNamaToko,
        area: resolvedNewInvoice.area || dlv.area || '-',
        jumlah: 0,
        penjualanId: resolvedNewInvoice.id,
        keterangan: auditKet,
      };
    }

    return dlv;
  });

  saveDeliveryToStorage(nextDeliveries);

  // Sync optional legacy status references in skppf_penjualan (Old -> reset, New -> linked)
  const penSync = syncPenjualanDeliveryRefs(
    updatedPenjualan,
    oldFakturKey,
    oldPenjualanId,
    resolvedNewInvoice,
    targetDelivery.id
  );
  if (penSync.changed) {
    updatedPenjualan = penSync.updated;
    savePenjualanToStorage(updatedPenjualan);
  }

  // Sync Setoran Pengantaran row for targetDelivery.id so no stale invoice number/nominal remains
  const existingSetoran = loadSetoranPengantaranFromStorage();
  let setoranChanged = false;
  const nextSetoran = existingSetoran.flatMap((sp) => {
    if (sp.deliveryId !== targetDelivery.id) return [sp];
    setoranChanged = true;
    const hasActivity =
      (Number(sp.pending) || 0) !== 0 ||
      (Number(sp.retur) || 0) !== 0 ||
      (Number(sp.kredit) || 0) !== 0 ||
      (Number(sp.tunai) || 0) !== 0 ||
      (Number(sp.transfer) || 0) !== 0 ||
      (Number(sp.cek) || 0) !== 0 ||
      (Number(sp.aje) || 0) !== 0;

    if (!hasActivity) {
      // Remove empty draft setoran so Setoran Pengantaran rebuilds fresh row for the new invoice
      return [];
    }

    return [
      {
        ...sp,
        divisi: resolvedNewInvoice.divisi?.trim() || sp.divisi,
        noRekap: resolvedNewInvoice.noRekap || '-',
        noFaktur: newNoFaktur,
        namaToko: newNamaToko,
        jumlah: newJumlah,
      },
    ];
  });

  if (setoranChanged) {
    saveSetoranPengantaranToStorage(nextSetoran);
  }

  const auditSummary = `Ubah tautan faktur menyusul: ${oldNoFaktur} → ${newNoFaktur}`;
  const summaryMessage =
    updatedMergedCount > 0
      ? `Tautan faktur diubah: ${oldNoFaktur} → ${newNoFaktur} (${updatedMergedCount} baris gabungan ikut diperbarui).`
      : `Tautan faktur berhasil diubah: ${oldNoFaktur} → ${newNoFaktur}.`;

  return {
    updatedDeliveries: nextDeliveries,
    updatedPenjualan,
    oldNoFaktur,
    newNoFaktur,
    oldNamaToko,
    newNamaToko,
    oldJumlah,
    newJumlah,
    updatedMergedCount,
    summaryMessage,
    auditSummary,
  };
}

export interface UnlinkFakturMenyusulParams {
  targetDelivery: DeliveryItem;
  allDeliveries: DeliveryItem[];
  allPenjualan: PenjualanItem[];
}

export interface UnlinkFakturMenyusulResult {
  updatedDeliveries: DeliveryItem[];
  updatedPenjualan: PenjualanItem[];
  oldNoFaktur: string;
  oldNamaToko: string;
  restoredNoFaktur: string;
  unlinkedCount: number;
  summaryMessage: string;
  auditSummary: string;
}

/**
 * Unlink a previously-linked "Faktur Menyusul" Delivery row and return it back to
 * active "Faktur Menyusul" status, releasing the old Penjualan invoice cleanly.
 */
export function unlinkFakturMenyusulDelivery(
  params: UnlinkFakturMenyusulParams
): UnlinkFakturMenyusulResult {
  const { targetDelivery, allDeliveries, allPenjualan } = params;
  const oldNoFaktur = targetDelivery.noFaktur;
  const oldNamaToko = targetDelivery.namaToko;
  const oldFakturKey = normInvoiceKey(oldNoFaktur);
  const oldPenjualanId = targetDelivery.penjualanId;

  const isTargetMerged = isMergedDelivery(targetDelivery);
  const idsToUnlink = new Set<string>([targetDelivery.id]);

  // If unlinking a primary delivery that had merged supporting rows, also restore those supporting rows
  if (!isTargetMerged) {
    allDeliveries.forEach((d) => {
      if (isMergedDelivery(d) && d.merged_into_delivery_id === targetDelivery.id) {
        idsToUnlink.add(d.id);
      }
    });
  }

  let restoredPrimaryCode = '';
  let offset = 0;

  const nextDeliveries = allDeliveries.map((dlv) => {
    if (!idsToUnlink.has(dlv.id)) return dlv;

    const restoredCode =
      (dlv.original_menyusul_no_faktur ?? '').trim() || generateFakturMenyusulCode(offset);
    offset += 1;
    if (dlv.id === targetDelivery.id) {
      restoredPrimaryCode = restoredCode;
    }

    return {
      ...dlv,
      tipePengantaran: 'faktur_menyusul' as const,
      is_faktur_menyusul: true,
      isFakturMenyusul: true,
      was_faktur_menyusul: true,
      is_merged_delivery: false,
      merged_into_faktur: undefined,
      merged_into_delivery_id: undefined,
      noRekap: 'MENYUSUL',
      noFaktur: restoredCode,
      tglFaktur: dlv.tglMuat,
      namaToko: (dlv.original_nama_toko_menyusul ?? '').trim() || dlv.namaToko,
      area: (dlv.original_area_menyusul ?? '').trim() || dlv.area || '-',
      divisi: (dlv.original_divisi_menyusul ?? '').trim() || dlv.divisi || '',
      jumlah: dlv.original_jumlah_menyusul !== undefined ? dlv.original_jumlah_menyusul : 0,
      penjualanId: undefined,
      keterangan: buildRestoredMenyusulKeterangan(dlv),
    };
  });

  saveDeliveryToStorage(nextDeliveries);

  // Release any optional delivery status fields on the old Penjualan invoice
  let updatedPenjualan = allPenjualan;
  if (!isTargetMerged) {
    const penSync = syncPenjualanDeliveryRefs(allPenjualan, oldFakturKey, oldPenjualanId);
    if (penSync.changed) {
      updatedPenjualan = penSync.updated;
      savePenjualanToStorage(updatedPenjualan);
    }
  }

  // Remove any Setoran Pengantaran rows tied to the unlinked delivery ID(s)
  const existingSetoran = loadSetoranPengantaranFromStorage();
  const cleanedSetoran = existingSetoran.filter((sp) => !idsToUnlink.has(sp.deliveryId));
  if (cleanedSetoran.length !== existingSetoran.length) {
    saveSetoranPengantaranToStorage(cleanedSetoran);
  }

  const unlinkedCount = idsToUnlink.size;
  const auditSummary = `Ubah tautan faktur menyusul: ${oldNoFaktur} → Dilepas (Faktur Menyusul ${restoredPrimaryCode})`;
  const summaryMessage =
    unlinkedCount > 1
      ? `Tautan faktur ${oldNoFaktur} dilepas. ${unlinkedCount} pengiriman dikembalikan ke status Faktur Menyusul.`
      : `Tautan faktur ${oldNoFaktur} berhasil dilepas dan dikembalikan ke status Faktur Menyusul.`;

  return {
    updatedDeliveries: nextDeliveries,
    updatedPenjualan,
    oldNoFaktur,
    oldNamaToko,
    restoredNoFaktur: restoredPrimaryCode,
    unlinkedCount,
    summaryMessage,
    auditSummary,
  };
}

