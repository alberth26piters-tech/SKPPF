import { loadDeliveryFromStorage } from '../data/deliveryStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import { makeFakturPendingKey } from '../types/fakturPending';
import { isFakturMenyusulDelivery, isMergedDelivery } from '../types/delivery';
import { DTeamKpiRow, DTeamKpiSummary, DTeamPendingDetail } from '../types/kpiDTeam';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import { expandDeliveryRowsWithKanvas } from './kanvasSync';
import { createPenjualanDivisiLookup, resolveDeliveryDivisi } from './setoranMuatan';

function parseIsoUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function hasAnySettlementInput(sp: SetoranPengantaranItem): boolean {
  return (
    (Number(sp.pending) || 0) > 0 ||
    (Number(sp.retur) || 0) > 0 ||
    (Number(sp.kredit) || 0) > 0 ||
    (Number(sp.tunai) || 0) > 0 ||
    (Number(sp.transfer) || 0) > 0 ||
    (Number(sp.cek) || 0) > 0 ||
    (Number(sp.aje) || 0) !== 0
  );
}

export interface KpiDTeamFilter {
  startDate: string;
  endDate: string;
  divisi: string;
}

interface DTeamAccumulator {
  dTeam: string;
  ritKeys: Set<string>;
  totalFakturCount: number;
  totalFakturNominal: number;
  suksesCount: number;
  suksesNominal: number;
  pendingCount: number;
  pendingNominal: number;
  returCount: number;
  returNominal: number;
  belumSetorCount: number;
  totalHariSetor: number;
  setorSampleCount: number;
  pendingDetails: DTeamPendingDetail[];
}

export function buildKpiDTeamSummary(filter: KpiDTeamFilter): DTeamKpiSummary {
  const penjualanList = loadPenjualanFromStorage();
  const deliveryList = expandDeliveryRowsWithKanvas(loadDeliveryFromStorage(), penjualanList);
  const setoranList = loadSetoranPengantaranFromStorage();
  const pendingStatusMap = loadFakturPendingStatusMap();

  const divisiLookup = createPenjualanDivisiLookup(penjualanList);
  const savedByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranList.forEach((sp) => {
    savedByDeliveryId.set(sp.deliveryId, sp);
  });

  const accMap = new Map<string, DTeamAccumulator>();
  const globalRitKeys = new Set<string>();
  let globalHariSetorSum = 0;
  let globalHariSetorSamples = 0;

  const targetDivisi = filter.divisi.trim().toLowerCase();

  deliveryList.forEach((dlv) => {
    const tglMuat = (dlv.tglMuat || '').trim();
    if (filter.startDate && (!tglMuat || tglMuat < filter.startDate)) return;
    if (filter.endDate && (!tglMuat || tglMuat > filter.endDate)) return;

    const divisi = resolveDeliveryDivisi(dlv, divisiLookup);
    if (targetDivisi && divisi.trim().toLowerCase() !== targetDivisi) return;

    const dTeamDisplay = (dlv.dTeam || '').trim() || 'Tanpa D Team';
    const dTeamKey = dTeamDisplay.toLowerCase();

    let acc = accMap.get(dTeamKey);
    if (!acc) {
      acc = {
        dTeam: dTeamDisplay,
        ritKeys: new Set<string>(),
        totalFakturCount: 0,
        totalFakturNominal: 0,
        suksesCount: 0,
        suksesNominal: 0,
        pendingCount: 0,
        pendingNominal: 0,
        returCount: 0,
        returNominal: 0,
        belumSetorCount: 0,
        totalHariSetor: 0,
        setorSampleCount: 0,
        pendingDetails: [],
      };
      accMap.set(dTeamKey, acc);
    }

    const ritNorm = (dlv.rit || '').trim().toLowerCase() || '-';
    const ritKey = `${tglMuat}::${ritNorm}`;
    acc.ritKeys.add(ritKey);
    globalRitKeys.add(`${dTeamKey}::${ritKey}`);

    // Baris pendukung hasil penggabungan (N Kirim -> 1 Faktur, nominal Rp 0) tetap tercatat Rit-nya
    // tanpa menggandakan jumlah faktur atau menambah belumSetorCount
    if (isMergedDelivery(dlv)) {
      return;
    }

    const jumlahFaktur = Number(dlv.jumlah) || 0;
    acc.totalFakturCount += 1;
    acc.totalFakturNominal += jumlahFaktur;

    if (isFakturMenyusulDelivery(dlv)) {
      acc.belumSetorCount += 1;
      return;
    }

    const saved = savedByDeliveryId.get(dlv.id);
    if (!saved || !hasAnySettlementInput(saved)) {
      acc.belumSetorCount += 1;
      return;
    }

    // 1. Pengantaran Sukses: Tunai + Transfer + Cek + Kredit > 0
    const suksesNominal =
      (Number(saved.tunai) || 0) +
      (Number(saved.transfer) || 0) +
      (Number(saved.cek) || 0) +
      (Number(saved.kredit) || 0);
    if (suksesNominal > 0) {
      acc.suksesCount += 1;
      acc.suksesNominal += suksesNominal;
    }

    // 2. Pending (Kendala / Gagal Antar): Pending > 0
    const pendingNominal = Number(saved.pending) || 0;
    if (pendingNominal > 0) {
      acc.pendingCount += 1;
      acc.pendingNominal += pendingNominal;

      const pendingKey = makeFakturPendingKey(dlv.noFaktur, saved.tglSetor);
      const savedStatus = pendingStatusMap[pendingKey];
      const ketPending =
        savedStatus?.keteranganPending?.trim() || saved.ketPending?.trim() || '';

      acc.pendingDetails.push({
        deliveryId: dlv.id,
        tglMuat,
        tglSetor: saved.tglSetor || '',
        rit: dlv.rit || '-',
        pic: dlv.pic || '-',
        divisi,
        noRekap: dlv.noRekap || '-',
        noFaktur: dlv.noFaktur,
        namaToko: dlv.namaToko,
        jumlahFaktur,
        nominalPending: pendingNominal,
        ketPending,
      });
    }

    // 3. Retur (Info Netral — NOT counted as D Team failure)
    const returNominal = Number(saved.retur) || 0;
    if (returNominal > 0) {
      acc.returCount += 1;
      acc.returNominal += returNominal;
    }

    // 4. Waktu Setor (Tgl Setor - Tgl Muat)
    const muatMs = parseIsoUtcMs(tglMuat);
    const setorMs = parseIsoUtcMs(saved.tglSetor || '');
    if (muatMs !== null && setorMs !== null) {
      const diffDays = Math.max(0, Math.round((setorMs - muatMs) / 86_400_000));
      acc.totalHariSetor += diffDays;
      acc.setorSampleCount += 1;
      globalHariSetorSum += diffDays;
      globalHariSetorSamples += 1;
    }
  });

  const rows: DTeamKpiRow[] = Array.from(accMap.values()).map((acc) => {
    const denomNota = acc.suksesCount + acc.pendingCount;
    const denomNominal = acc.suksesNominal + acc.pendingNominal;

    const persenSuksesNota = denomNota > 0 ? (acc.suksesCount / denomNota) * 100 : null;
    const persenSuksesNominal =
      denomNominal > 0 ? (acc.suksesNominal / denomNominal) * 100 : null;
    const avgHariSetor =
      acc.setorSampleCount > 0 ? acc.totalHariSetor / acc.setorSampleCount : null;

    // Sort pending details newest Tgl Muat first
    acc.pendingDetails.sort((a, b) => b.tglMuat.localeCompare(a.tglMuat));

    return {
      dTeam: acc.dTeam,
      totalRit: acc.ritKeys.size,
      totalFakturCount: acc.totalFakturCount,
      totalFakturNominal: acc.totalFakturNominal,
      suksesCount: acc.suksesCount,
      suksesNominal: acc.suksesNominal,
      pendingCount: acc.pendingCount,
      pendingNominal: acc.pendingNominal,
      returCount: acc.returCount,
      returNominal: acc.returNominal,
      belumSetorCount: acc.belumSetorCount,
      persenSuksesNota,
      persenSuksesNominal,
      avgHariSetor,
      setorSampleCount: acc.setorSampleCount,
      pendingDetails: acc.pendingDetails,
    };
  });

  // Ranking: highest % Sukses Nota first, evaluated teams before unevaluated, tie-break by suksesCount & nominal
  rows.sort((a, b) => {
    const aEval = a.persenSuksesNota !== null ? 1 : 0;
    const bEval = b.persenSuksesNota !== null ? 1 : 0;
    if (bEval !== aEval) return bEval - aEval;

    if (a.persenSuksesNota !== null && b.persenSuksesNota !== null) {
      if (Math.abs(b.persenSuksesNota - a.persenSuksesNota) > 0.001) {
        return b.persenSuksesNota - a.persenSuksesNota;
      }
    }

    if (b.suksesCount !== a.suksesCount) return b.suksesCount - a.suksesCount;
    return b.totalFakturNominal - a.totalFakturNominal;
  });

  const totals = rows.reduce(
    (sum, r) => {
      sum.totalFakturCount += r.totalFakturCount;
      sum.totalFakturNominal += r.totalFakturNominal;
      sum.totalSuksesCount += r.suksesCount;
      sum.totalSuksesNominal += r.suksesNominal;
      sum.totalPendingCount += r.pendingCount;
      sum.totalPendingNominal += r.pendingNominal;
      sum.totalReturCount += r.returCount;
      sum.totalReturNominal += r.returNominal;
      sum.totalBelumSetorCount += r.belumSetorCount;
      return sum;
    },
    {
      totalFakturCount: 0,
      totalFakturNominal: 0,
      totalSuksesCount: 0,
      totalSuksesNominal: 0,
      totalPendingCount: 0,
      totalPendingNominal: 0,
      totalReturCount: 0,
      totalReturNominal: 0,
      totalBelumSetorCount: 0,
    }
  );

  const globalDenomNota = totals.totalSuksesCount + totals.totalPendingCount;
  const globalDenomNominal = totals.totalSuksesNominal + totals.totalPendingNominal;

  return {
    rows,
    totalDTeam: rows.length,
    totalRit: globalRitKeys.size,
    ...totals,
    overallPersenSuksesNota:
      globalDenomNota > 0 ? (totals.totalSuksesCount / globalDenomNota) * 100 : null,
    overallPersenSuksesNominal:
      globalDenomNominal > 0 ? (totals.totalSuksesNominal / globalDenomNominal) * 100 : null,
    overallAvgHariSetor:
      globalHariSetorSamples > 0 ? globalHariSetorSum / globalHariSetorSamples : null,
  };
}
