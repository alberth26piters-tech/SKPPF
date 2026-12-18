import { CabangWilayah } from '../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import {
  loadSetoranRekapMapFromStorage,
  makeRekapMuatanPart,
  makeRekapRecordId,
} from '../data/setoranPengantaranStorage';
import {
  DeliveryItem,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isMergedDelivery,
} from '../types/delivery';
import { PenjualanItem } from '../types/penjualan';
import { SetoranPengantaranItem, SetoranRekapMap } from '../types/setoranPengantaran';
import { inferStrictDivisiCabang, resolveRecordCabang } from './branchAccess';
import { formatDeliverySjWithBarang } from './fakturMenyusulSync';
import { normalizeDateISO } from './format';
import {
  buildSavedSetoranRekapFakturMap,
  findSavedSetoranForKanvasInvoice,
  getLinkedPenjualanForKanvas,
  makeKanvasGroupKey,
  makeKanvasVirtualDeliveryId,
} from './kanvasSync';
import { buildSavedSetoranLookupIndex } from './tandaTerimaRekapSetoran';

export type SetoranMuatanStatus = 'Selesai' | 'Selesai (Ada Pending)' | 'Belum Selesai';

export function isMuatanStatusSelesai(status: SetoranMuatanStatus): boolean {
  return status === 'Selesai' || status === 'Selesai (Ada Pending)';
}

export interface SetoranMuatanSummary {
  groupKey: string;
  isKanvas?: boolean;
  kanvasCode?: string;
  kanvasParentId?: string;
  nilaiMuatanAwal?: number;
  posoMw?: string;
  /** Cabang asal muatan ('PS' = Poso, 'MW' = Morowali) */
  cabang: CabangWilayah;
  /** True apabila muatan memiliki baris setoran lintas cabang */
  hasLintasCabang?: boolean;
  tglMuat: string;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  invoiceCount: number;
  savedSetoranCount: number;
  /** Jumlah baris pengiriman Kirim Dulu (Faktur Menyusul) yang belum ditautkan */
  fakturMenyusulCount?: number;
  /** Ringkasan singkat Nama Toko (+ SJ) untuk baris Faktur Menyusul pada muatan ini */
  fakturMenyusulPreview?: string[];
  /** Jumlah baris pengiriman pendukung hasil penggabungan N Kirim -> 1 Faktur (nilai Rp 0) */
  mergedCount?: number;
  /** Referensi No Faktur resmi hasil penggabungan */
  mergedFakturRefs?: string[];
  /** True apabila seluruh baris pada muatan ini berstatus Gabungan (Rp 0) dan siap ditutup otomatis */
  isAllMerged?: boolean;
  deliveryIds: string[];
  latestTglSetor: string;
  totalMuatan: number;
  pending: number;
  retur: number;
  kredit: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  saldo: number;
  status: SetoranMuatanStatus;
}

export interface PenjualanDivisiLookup {
  byId: Map<string, string>;
  byFaktur: Map<string, string>;
}

export function createPenjualanDivisiLookup(
  penjualanList: PenjualanItem[]
): PenjualanDivisiLookup {
  const byId = new Map<string, string>();
  const byFaktur = new Map<string, string>();

  penjualanList.forEach((inv) => {
    const div = (inv.divisi || '').trim();
    if (!div) return;
    byId.set(inv.id, div);
    const fk = (inv.noFaktur || '').trim().toLowerCase();
    if (fk) {
      byFaktur.set(fk, div);
    }
  });

  return { byId, byFaktur };
}

export function resolveDeliveryDivisi(
  dlv: DeliveryItem,
  lookup: PenjualanDivisiLookup
): string {
  if (dlv.divisi && dlv.divisi.trim()) return dlv.divisi.trim();
  if (dlv.penjualanId && lookup.byId.has(dlv.penjualanId)) {
    return lookup.byId.get(dlv.penjualanId)!;
  }
  const fk = (dlv.noFaktur || '').trim().toLowerCase();
  if (fk && lookup.byFaktur.has(fk)) {
    return lookup.byFaktur.get(fk)!;
  }
  return '-';
}

export function makeMuatanGroupKey(
  tglMuat: string,
  pic: string,
  dTeam: string,
  rit: string,
  divisi: string
): string {
  return [
    normalizeDateISO(tglMuat) || (tglMuat || '').trim(),
    (pic || '').trim().toLowerCase(),
    (dTeam || '').trim().toLowerCase(),
    (rit || '').trim().toLowerCase(),
    (divisi || '').trim().toLowerCase(),
  ].join('::');
}

export function buildSetoranMuatanSummaries(
  deliveryList: DeliveryItem[],
  savedSetoranMap: Map<string, SetoranPengantaranItem>,
  divisiLookup: PenjualanDivisiLookup,
  penjualanListArg?: PenjualanItem[],
  rekapMapArg?: SetoranRekapMap
): SetoranMuatanSummary[] {
  const groups = new Map<string, SetoranMuatanSummary>();
  const allSavedList = Array.from(savedSetoranMap.values());
  const savedIndex = buildSavedSetoranLookupIndex(allSavedList);
  const effectiveRekapMap = rekapMapArg ?? loadSetoranRekapMapFromStorage();
  const matchedSavedDeliveryIds = new Set<string>();
  const matchedRekapKeys = new Set<string>();
  const hasKanvas = deliveryList.some((d) => isKanvasParentDelivery(d));
  const penjualanList = penjualanListArg ?? loadPenjualanFromStorage();
  const savedByRekapFaktur = hasKanvas
    ? buildSavedSetoranRekapFakturMap(allSavedList)
    : undefined;

  const penjualanPosoById = new Map<string, string>();
  const penjualanPosoByFaktur = new Map<string, string>();
  penjualanList.forEach((inv) => {
    const pm = (inv.posoMw || '').trim();
    if (!pm) return;
    penjualanPosoById.set(inv.id, pm);
    const fk = (inv.noFaktur || '').trim().toLowerCase();
    if (fk) penjualanPosoByFaktur.set(fk, pm);
  });

  const resolveDlvCabang = (
    dlv: DeliveryItem,
    divisi: string,
    saved?: SetoranPengantaranItem
  ): CabangWilayah => {
    if (isKanvasParentDelivery(dlv)) {
      const strictDiv = inferStrictDivisiCabang(divisi);
      if (strictDiv) return strictDiv;
      if (dlv.cabang) return dlv.cabang;
      return resolveRecordCabang({
        posoMw: dlv.posoMw,
        divisi,
        kas: saved?.kas,
      });
    }
    if (dlv.isLintasCabang && dlv.cabang) return dlv.cabang;
    const fk = (dlv.noFaktur || '').trim().toLowerCase();
    const linkedPenjualanPoso =
      (dlv.penjualanId ? penjualanPosoById.get(dlv.penjualanId) : '') ||
      (fk ? penjualanPosoByFaktur.get(fk) : '') ||
      '';
    if (linkedPenjualanPoso) {
      return resolveRecordCabang({
        posoMw: linkedPenjualanPoso,
        divisi,
      });
    }
    if (dlv.cabang) return dlv.cabang;
    return resolveRecordCabang({
      cabang: saved?.cabangAsal || saved?.cabang,
      posoMw: (dlv.posoMw || '').trim(),
      divisi,
      kas: saved?.kas,
    });
  };

  deliveryList.forEach((dlv) => {
    const tglMuat = normalizeDateISO(dlv.tglMuat) || (dlv.tglMuat || '').trim();
    const pic = (dlv.pic || '').trim() || '-';
    const dTeam = (dlv.dTeam || '').trim() || '-';
    const rit = (dlv.rit || '').trim() || '-';
    const divisi = resolveDeliveryDivisi(dlv, divisiLookup);

    if (isKanvasParentDelivery(dlv)) {
      const kanvasCode = (dlv.noRekap || '').trim() || '-';
      const linkedInvoices = getLinkedPenjualanForKanvas(dlv, penjualanList);
      const groupKey = makeKanvasGroupKey(dlv.id);
      const nilaiMuatanAwal = Math.max(0, Number(dlv.jumlah) || 0);
      const kanvasCabang = resolveDlvCabang(dlv, divisi);

      const entry: SetoranMuatanSummary = {
        groupKey,
        isKanvas: true,
        kanvasCode,
        kanvasParentId: dlv.id,
        nilaiMuatanAwal,
        posoMw: dlv.posoMw?.trim() || (kanvasCabang === 'PS' ? 'Poso' : 'MW'),
        cabang: kanvasCabang,
        hasLintasCabang: false,
        tglMuat,
        pic,
        dTeam,
        rit: rit || 'Kanvas',
        divisi,
        invoiceCount: linkedInvoices.length,
        savedSetoranCount: 0,
        deliveryIds: [dlv.id],
        latestTglSetor: '',
        totalMuatan: 0,
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        saldo: 0,
        status: 'Belum Selesai',
      };

      if (linkedInvoices.length > 0) {
        linkedInvoices.forEach((inv) => {
          const virtualId = makeKanvasVirtualDeliveryId(dlv.id, inv);
          entry.deliveryIds.push(virtualId);
          entry.totalMuatan += Math.max(0, Number(inv.jumlah) || 0);

          const saved = findSavedSetoranForKanvasInvoice(
            virtualId,
            kanvasCode,
            inv.noFaktur,
            savedSetoranMap,
            savedByRekapFaktur
          );
          if (saved) {
            if (saved.isLintasCabang) entry.hasLintasCabang = true;
            entry.savedSetoranCount += 1;
            entry.pending += Number(saved.pending) || 0;
            entry.retur += Number(saved.retur) || 0;
            entry.kredit += Number(saved.kredit) || 0;
            entry.tunai += Number(saved.tunai) || 0;
            entry.transfer += Number(saved.transfer) || 0;
            entry.cek += Number(saved.cek) || 0;
            entry.aje += Number(saved.aje) || 0;
            const savedTglSetor = normalizeDateISO(saved.tglSetor);
            if (savedTglSetor && savedTglSetor > entry.latestTglSetor) {
              entry.latestTglSetor = savedTglSetor;
            }
          }
        });
      } else {
        entry.totalMuatan = nilaiMuatanAwal;
      }

      groups.set(groupKey, entry);
      return;
    }

    const candidateSaved = savedIndex.findForDelivery(dlv);
    const saved =
      candidateSaved && !matchedSavedDeliveryIds.has(candidateSaved.deliveryId)
        ? candidateSaved
        : undefined;
    if (saved) {
      matchedSavedDeliveryIds.add(saved.deliveryId);
      const hasActivity =
        (Number(saved.pending) || 0) !== 0 ||
        (Number(saved.retur) || 0) !== 0 ||
        (Number(saved.kredit) || 0) !== 0 ||
        (Number(saved.tunai) || 0) !== 0 ||
        (Number(saved.transfer) || 0) !== 0 ||
        (Number(saved.cek) || 0) !== 0 ||
        (Number(saved.aje) || 0) !== 0;
      if (hasActivity) {
        const muatanPart = makeRekapMuatanPart({ tglMuat, pic, dTeam, rit });
        if (saved.rekapId?.trim()) {
          matchedRekapKeys.add(saved.rekapId.trim().toLowerCase());
          matchedRekapKeys.add(`${saved.rekapId.trim().toLowerCase()}::${muatanPart}`);
        }
        const canonId = makeRekapRecordId(
          dlv.noRekap || saved.noRekap,
          dlv.noTandaTerima || saved.noTT || saved.noTandaTerima
        );
        if (canonId) {
          matchedRekapKeys.add(`${canonId.toLowerCase()}::${muatanPart}`);
        }
      }
    }
    const dlvCabang = resolveDlvCabang(dlv, divisi, saved);
    const key = makeMuatanGroupKey(tglMuat, pic, dTeam, rit, divisi);
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        groupKey: key,
        isKanvas: false,
        cabang: dlvCabang,
        posoMw: dlv.posoMw?.trim() || (dlvCabang === 'PS' ? 'Poso' : 'MW'),
        hasLintasCabang: false,
        tglMuat,
        pic,
        dTeam,
        rit,
        divisi,
        invoiceCount: 0,
        savedSetoranCount: 0,
        fakturMenyusulCount: 0,
        fakturMenyusulPreview: [],
        mergedCount: 0,
        mergedFakturRefs: [],
        isAllMerged: false,
        deliveryIds: [],
        latestTglSetor: '',
        totalMuatan: 0,
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        saldo: 0,
        status: 'Belum Selesai',
      };
      groups.set(key, entry);
    }

    const jumlah = Number(dlv.jumlah) || 0;

    if (dlv.isLintasCabang) {
      entry.hasLintasCabang = true;
    }

    entry.invoiceCount += 1;
    entry.deliveryIds.push(dlv.id);
    entry.totalMuatan += jumlah;

    if (isFakturMenyusulDelivery(dlv)) {
      entry.fakturMenyusulCount = (entry.fakturMenyusulCount ?? 0) + 1;
      const sjWithBarang = formatDeliverySjWithBarang(dlv);
      const previewLabel = sjWithBarang
        ? `${dlv.namaToko} (SJ: ${sjWithBarang})`
        : dlv.namaToko;
      if (!entry.fakturMenyusulPreview) entry.fakturMenyusulPreview = [];
      if (previewLabel && !entry.fakturMenyusulPreview.includes(previewLabel)) {
        entry.fakturMenyusulPreview.push(previewLabel);
      }
    }

    if (isMergedDelivery(dlv)) {
      entry.mergedCount = (entry.mergedCount ?? 0) + 1;
      const ref = (dlv.merged_into_faktur || dlv.noFaktur || '').trim();
      if (!entry.mergedFakturRefs) entry.mergedFakturRefs = [];
      if (ref && !entry.mergedFakturRefs.includes(ref)) {
        entry.mergedFakturRefs.push(ref);
      }
    }

    if (saved) {
      if (saved.isLintasCabang) entry.hasLintasCabang = true;
      entry.savedSetoranCount += 1;
      entry.pending += Number(saved.pending) || 0;
      entry.retur += Number(saved.retur) || 0;
      entry.kredit += Number(saved.kredit) || 0;
      entry.tunai += Number(saved.tunai) || 0;
      entry.transfer += Number(saved.transfer) || 0;
      entry.cek += Number(saved.cek) || 0;
      entry.aje += Number(saved.aje) || 0;
      const savedTglSetor = normalizeDateISO(saved.tglSetor);
      if (savedTglSetor && savedTglSetor > entry.latestTglSetor) {
        entry.latestTglSetor = savedTglSetor;
      }
    }
  });

  // Fallback 1: Hydrate any canonical `rekap_${noRekap}` saved record whose member rows weren't matched individually
  Object.values(effectiveRekapMap).forEach((rec) => {
    const recTotal =
      (Number(rec.pending) || 0) +
      (Number(rec.retur) || 0) +
      (Number(rec.kredit) || 0) +
      (Number(rec.tunai) || 0) +
      (Number(rec.transfer) || 0) +
      (Number(rec.cek) || 0) +
      Math.abs(Number(rec.aje) || 0);
    if (recTotal === 0) return;

    const muatanPart = makeRekapMuatanPart(rec);
    const canonId = (
      rec.rekapId || makeRekapRecordId(rec.noRekap, rec.noTandaTerima)
    ).toLowerCase();
    const scopedKey = `${canonId}::${muatanPart}`;
    if (matchedRekapKeys.has(scopedKey)) return;

    const key = makeMuatanGroupKey(
      rec.tglMuat || '',
      rec.pic || '-',
      rec.dTeam || '-',
      rec.rit || '-',
      rec.divisi || '-'
    );
    const entry = groups.get(key);
    if (!entry) return;

    matchedRekapKeys.add(scopedKey);
    if (rec.isLintasCabang) entry.hasLintasCabang = true;
    entry.savedSetoranCount += Math.max(1, Number(rec.fakturCount) || 1);
    entry.pending += Number(rec.pending) || 0;
    entry.retur += Number(rec.retur) || 0;
    entry.kredit += Number(rec.kredit) || 0;
    entry.tunai += Number(rec.tunai) || 0;
    entry.transfer += Number(rec.transfer) || 0;
    entry.cek += Number(rec.cek) || 0;
    entry.aje += Number(rec.aje) || 0;
    const recTglSetor = normalizeDateISO(rec.tglSetor);
    if (recTglSetor && recTglSetor > entry.latestTglSetor) {
      entry.latestTglSetor = recTglSetor;
    }
  });

  // Fallback 2: Any legacy standalone `tt-rekap-sp::...` / `rekap_...` saved doc whose members weren't matched
  allSavedList.forEach((sp) => {
    const isSynth =
      sp.deliveryId?.startsWith('tt-rekap-sp::') || sp.deliveryId?.startsWith('rekap_');
    if (!isSynth) return;
    if (matchedSavedDeliveryIds.has(sp.deliveryId)) return;
    const muatanPart = makeRekapMuatanPart(sp);
    const rkKey = (sp.rekapId || sp.deliveryId).trim().toLowerCase();
    const canonId = makeRekapRecordId(sp.noRekap, sp.noTT || sp.noTandaTerima).toLowerCase();
    if (
      matchedRekapKeys.has(rkKey) ||
      matchedRekapKeys.has(`${rkKey}::${muatanPart}`) ||
      (canonId && matchedRekapKeys.has(`${canonId}::${muatanPart}`))
    ) {
      return;
    }
    const key = makeMuatanGroupKey(
      sp.tglMuat || '',
      sp.pic || '-',
      sp.dTeam || '-',
      sp.rit || '-',
      sp.divisi || '-'
    );
    const entry = groups.get(key);
    if (!entry) return;
    matchedSavedDeliveryIds.add(sp.deliveryId);
    matchedRekapKeys.add(rkKey);
    if (canonId) matchedRekapKeys.add(`${canonId}::${muatanPart}`);
    if (sp.isLintasCabang) entry.hasLintasCabang = true;
    entry.savedSetoranCount += 1;
    entry.pending += Number(sp.pending) || 0;
    entry.retur += Number(sp.retur) || 0;
    entry.kredit += Number(sp.kredit) || 0;
    entry.tunai += Number(sp.tunai) || 0;
    entry.transfer += Number(sp.transfer) || 0;
    entry.cek += Number(sp.cek) || 0;
    entry.aje += Number(sp.aje) || 0;
    const spTglSetor = normalizeDateISO(sp.tglSetor);
    if (spTglSetor && spTglSetor > entry.latestTglSetor) {
      entry.latestTglSetor = spTglSetor;
    }
  });

  const result = Array.from(groups.values()).map((g) => {
    const totalSettled =
      g.pending + g.retur + g.kredit + g.tunai + g.transfer + g.cek + g.aje;
    const saldo = g.totalMuatan - totalSettled;
    const hasUnlinkedMenyusul = (g.fakturMenyusulCount ?? 0) > 0;
    const isAllMerged =
      !hasUnlinkedMenyusul &&
      g.invoiceCount > 0 &&
      (g.mergedCount ?? 0) === g.invoiceCount;

    // Wajib tetap 'Belum Selesai' selama masih ada baris Faktur Menyusul yang belum ditautkan!
    const status: SetoranMuatanStatus = hasUnlinkedMenyusul
      ? 'Belum Selesai'
      : g.isKanvas && g.invoiceCount === 0
        ? 'Belum Selesai'
        : saldo <= 0
          ? g.pending > 0
            ? 'Selesai (Ada Pending)'
            : 'Selesai'
          : 'Belum Selesai';
    return {
      ...g,
      isAllMerged,
      saldo,
      status,
    };
  });

  result.sort((a, b) => {
    // Newest Tgl Muat first
    const cmpDate = b.tglMuat.localeCompare(a.tglMuat);
    if (cmpDate !== 0) return cmpDate;
    const cmpPic = a.pic.localeCompare(b.pic, 'id');
    if (cmpPic !== 0) return cmpPic;
    const cmpRit = a.rit.localeCompare(b.rit, 'id', { numeric: true });
    if (cmpRit !== 0) return cmpRit;
    return a.divisi.localeCompare(b.divisi, 'id');
  });

  return result;
}
