import {
  computePelunasanTotal,
  CreditInvoiceCandidate,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import { DeliveryItem } from '../types/delivery';
import { TandaTerimaItem } from '../types/tandaTerima';
import { loadDeliveryFromStorage } from './deliveryStorage';
import { loadOpeningKreditItems } from './openingBalanceStorage';
import { loadPenjualanFromStorage } from './penjualanStorage';
import { loadSetoranPengantaranFromStorage } from './setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from './tandaTerimaStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';
import { RETUR_FULL_STORAGE_KEY } from '../utils/laporanLK';
import { buildGroupedPenagihanCreditCandidates } from '../utils/tandaTerimaRekapSetoran';

function loadReturFullFakturSet(): Set<string> {
  const set = new Set<string>();
  try {
    const raw = localStorage.getItem(RETUR_FULL_STORAGE_KEY);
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
    const raw = localStorage.getItem(SETORAN_PENAGIHAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSetoranPenagihanToStorage(items: SetoranPenagihanItem[]): void {
  try {
    localStorage.setItem(SETORAN_PENAGIHAN_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(SETORAN_PENAGIHAN_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

/**
 * Compute real-time remaining credit (Sisa Kredit) for invoices where Kredit > 0
 * in skppf_setoran_pengantaran plus opening-balance credits in skppf_list_kredit_awal.
 * Also resolves Tanda Terima recipient store name (Nama Toko tujuan) & No Tanda Terima.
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
  penjualanList.forEach((p) => {
    const key = p.noFaktur?.trim().toLowerCase();
    if (key && p.tglFaktur?.trim()) {
      tglFakturByFaktur.set(key, p.tglFaktur.trim());
    }
  });
  deliveryList.forEach((d) => {
    deliveryById.set(d.id, d);
    const key = d.noFaktur?.trim().toLowerCase();
    if (key && d.tglFaktur?.trim() && !tglFakturByFaktur.has(key)) {
      tglFakturByFaktur.set(key, d.tglFaktur.trim());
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
    normFaktur: string
  ): TandaTerimaItem | undefined => {
    if (dlv?.tandaTerimaId) {
      const byId = ttById.get(dlv.tandaTerimaId);
      if (byId) return byId;
    }
    const dlvNoTT = (dlv?.noTandaTerima || '').trim().toLowerCase();
    if (dlvNoTT && normFaktur) {
      const byPair = ttByNoAndFaktur.get(`${dlvNoTT}::${normFaktur}`);
      if (byPair) return byPair;
    }
    return normFaktur ? latestTTByFaktur.get(normFaktur) : undefined;
  };

  // Aggregate total pelunasan already saved per deliveryId and fallback noFaktur
  const paidByDeliveryId = new Map<string, number>();
  const paidByFaktur = new Map<string, number>();

  penagihanList.forEach((p) => {
    const paid = computePelunasanTotal(p);
    if (p.deliveryId) {
      paidByDeliveryId.set(p.deliveryId, (paidByDeliveryId.get(p.deliveryId) ?? 0) + paid);
    }
    const normFaktur = p.noFaktur.trim().toLowerCase();
    if (normFaktur) {
      paidByFaktur.set(normFaktur, (paidByFaktur.get(normFaktur) ?? 0) + paid);
    }
  });

  const returFullFakturSet = loadReturFullFakturSet();
  const seenFakturs = new Set<string>();
  const candidates: CreditInvoiceCandidate[] = [];

  setoranPengantaran
    .filter((sp) => (Number(sp.kredit) || 0) > 0)
    .forEach((sp) => {
      const nominalKredit = Number(sp.kredit) || 0;
      const normFaktur = sp.noFaktur.trim().toLowerCase();
      if (normFaktur) seenFakturs.add(normFaktur);

      const dlv = sp.deliveryId ? deliveryById.get(sp.deliveryId) : undefined;
      const linkedTT = resolveLinkedTT(dlv, normFaktur);
      const resolvedNamaToko =
        (linkedTT?.namaToko || '').trim() ||
        (dlv?.namaToko || '').trim() ||
        sp.namaToko;
      const resolvedNoTT =
        (sp.noTandaTerima || '').trim() ||
        (dlv?.noTandaTerima || '').trim() ||
        (linkedTT?.noTandaTerima || '').trim() ||
        undefined;

      const rawPaid =
        paidByDeliveryId.get(sp.deliveryId) ?? paidByFaktur.get(normFaktur) ?? 0;
      const isClosedByReturFull = Boolean(normFaktur && returFullFakturSet.has(normFaktur));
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
      });
    });

  openingKreditList.forEach((rec) => {
    const nominalKredit = Number(rec.jumlah) || 0;
    if (nominalKredit <= 0) return;

    const normFaktur = rec.noFaktur.trim().toLowerCase();
    if (!normFaktur || seenFakturs.has(normFaktur)) return;
    seenFakturs.add(normFaktur);

    const linkedTT = latestTTByFaktur.get(normFaktur);
    const resolvedNamaToko = (linkedTT?.namaToko || '').trim() || rec.namaToko;
    const resolvedNoTT = (linkedTT?.noTandaTerima || '').trim() || undefined;

    const syntheticDeliveryId = `lka_${rec.id}`;
    const rawPaid =
      paidByDeliveryId.get(syntheticDeliveryId) ?? paidByFaktur.get(normFaktur) ?? 0;
    const isClosedByReturFull = returFullFakturSet.has(normFaktur);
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
