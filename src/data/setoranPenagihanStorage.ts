import {
  computePelunasanTotal,
  CreditInvoiceCandidate,
  SETORAN_PENAGIHAN_STORAGE_KEY,
  SetoranPenagihanItem,
} from '../types/setoranPenagihan';
import { loadDeliveryFromStorage } from './deliveryStorage';
import { loadOpeningKreditItems } from './openingBalanceStorage';
import { loadPenjualanFromStorage } from './penjualanStorage';
import { loadSetoranPengantaranFromStorage } from './setoranPengantaranStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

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
 */
export function getCreditInvoiceCandidates(
  existingPenagihan?: SetoranPenagihanItem[]
): CreditInvoiceCandidate[] {
  const setoranPengantaran = loadSetoranPengantaranFromStorage();
  const openingKreditList = loadOpeningKreditItems();
  const penagihanList = existingPenagihan ?? loadSetoranPenagihanFromStorage();
  const deliveryList = loadDeliveryFromStorage();
  const penjualanList = loadPenjualanFromStorage();

  const tglFakturByFaktur = new Map<string, string>();
  penjualanList.forEach((p) => {
    const key = p.noFaktur?.trim().toLowerCase();
    if (key && p.tglFaktur?.trim()) {
      tglFakturByFaktur.set(key, p.tglFaktur.trim());
    }
  });
  deliveryList.forEach((d) => {
    const key = d.noFaktur?.trim().toLowerCase();
    if (key && d.tglFaktur?.trim() && !tglFakturByFaktur.has(key)) {
      tglFakturByFaktur.set(key, d.tglFaktur.trim());
    }
  });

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

  const seenFakturs = new Set<string>();
  const candidates: CreditInvoiceCandidate[] = [];

  setoranPengantaran
    .filter((sp) => (Number(sp.kredit) || 0) > 0)
    .forEach((sp) => {
      const nominalKredit = Number(sp.kredit) || 0;
      const normFaktur = sp.noFaktur.trim().toLowerCase();
      if (normFaktur) seenFakturs.add(normFaktur);

      const totalDilunasi =
        paidByDeliveryId.get(sp.deliveryId) ?? paidByFaktur.get(normFaktur) ?? 0;
      const sisaKredit = Math.max(0, nominalKredit - totalDilunasi);

      candidates.push({
        deliveryId: sp.deliveryId,
        divisi: sp.divisi,
        noRekap: sp.noRekap,
        noFaktur: sp.noFaktur,
        tglFaktur: tglFakturByFaktur.get(normFaktur) || '',
        namaToko: sp.namaToko,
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

    const syntheticDeliveryId = `lka_${rec.id}`;
    const totalDilunasi =
      paidByDeliveryId.get(syntheticDeliveryId) ?? paidByFaktur.get(normFaktur) ?? 0;
    const sisaKredit = Math.max(0, nominalKredit - totalDilunasi);

    candidates.push({
      deliveryId: syntheticDeliveryId,
      divisi: rec.divisi || '-',
      noRekap: rec.noRekap || '-',
      noFaktur: rec.noFaktur,
      tglFaktur: tglFakturByFaktur.get(normFaktur) || rec.tglKredit || '',
      namaToko: rec.namaToko,
      tglKredit: rec.tglKredit || rec.tglSetor,
      picPengantaran: rec.pic || 'Saldo Awal',
      nominalKredit,
      totalDilunasi,
      sisaKredit,
    });
  });

  return candidates;
}
