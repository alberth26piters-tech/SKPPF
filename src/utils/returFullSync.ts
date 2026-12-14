import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../data/deliveryStorage';
import {
  loadFakturPendingStatusMap,
  saveFakturPendingStatusMap,
} from '../data/fakturPendingStorage';
import { loadPenjualanFromStorage, savePenjualanToStorage } from '../data/penjualanStorage';
import {
  getCreditInvoiceCandidates,
  loadSetoranPenagihanFromStorage,
  saveSetoranPenagihanToStorage,
} from '../data/setoranPenagihanStorage';
import {
  loadSetoranPengantaranFromStorage,
  saveSetoranPengantaranToStorage,
} from '../data/setoranPengantaranStorage';
import { isKanvasParentDelivery } from '../types/delivery';
import { FakturPendingStatusRecord } from '../types/fakturPending';
import { isPenjualanConfirmedSelesai } from '../types/penjualan';
import { computePelunasanTotal, SetoranPenagihanItem } from '../types/setoranPenagihan';
import { computeSetoranSaldo } from '../types/setoranPengantaran';
import {
  buildResolvedFakturPendingRows,
  syncDeliveryStatusesFromSetoran,
} from './deliveryPendingSync';
import { formatNominal, getTodayISO } from './format';

export type ReturFullSourceType = 'penjualan' | 'faktur_pending' | 'list_kredit' | 'manual';

export interface ReturFullRecord {
  id: string;
  penjualanId?: string;
  tglRetur: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keterangan: string;
  import_batch_id?: string;
  /** Sumber asal faktur saat ditarik ke Retur Full */
  sumberAsal?: ReturFullSourceType;
  /** Sisa saldo aktif faktur tepat sebelum Retur Full disimpan */
  sisaSebelumRetur?: number;
  /** Nilai faktur awal (dari Penjualan / kredit awal / pending awal) */
  nilaiFakturAwal?: number;
  /** Snapshot status Penjualan sebelum diubah menjadi 'Retur Full' (untuk rollback) */
  previousPenjualanStatus?: string;
  /** Snapshot rollback Setoran Pengantaran apabila menutup Faktur Pending */
  settledSetoranDeliveryId?: string;
  previousPendingAmount?: number;
  previousReturAmount?: number;
  previousKetPending?: string;
  /** Snapshot rollback status manual Faktur Pending */
  settledPendingKey?: string;
  createdPendingStatusOverride?: boolean;
  previousPendingStatusRecord?: FakturPendingStatusRecord | null;
  /** Snapshot rollback Setoran Penagihan apabila menutup List Kredit */
  linkedSetoranPenagihanId?: string;
  linkedCreditDeliveryId?: string;
}

export interface ReturFullCandidate {
  /** Unique selector key */
  candidateKey: string;
  sumberAsal: Exclude<ReturFullSourceType, 'manual'>;
  /** Sub-label asal untuk tampilan dropdown & preview */
  sumberBadge: 'Kredit' | 'Pending' | 'Gudang / Penjualan' | 'Delivery';
  penjualanId?: string;
  deliveryId?: string;
  pendingKey?: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  tglFaktur?: string;
  tglReferensi?: string;
  pic?: string;
  /** Nilai faktur / piutang awal sebelum potongan/cicilan */
  nilaiFakturAwal: number;
  /** Sisa saldo aktif yang masih terbuka dan akan ditutup oleh Retur Full */
  sisaSaldo: number;
  /** Detail tambahan jika ada pending + kredit sekaligus */
  pendingNominal?: number;
  kreditNominal?: number;
}

function normKey(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function getReturFullSourceLabel(sumber?: ReturFullSourceType): string {
  switch (sumber) {
    case 'list_kredit':
      return 'List Kredit';
    case 'faktur_pending':
      return 'Faktur Pending';
    case 'penjualan':
      return 'Gudang / Penjualan';
    case 'manual':
      return 'Input Manual';
    default:
      return 'Penjualan';
  }
}

/**
 * Bangun daftar kandidat faktur yang masih memiliki sisa saldo aktif (> 0)
 * dari 3 sumber sekaligus:
 * 1. List Kredit (Setoran Pengantaran kredit > 0 + Saldo Awal Kredit)
 * 2. Faktur Pending (Setoran Pengantaran pending > 0 + Saldo Awal Pending)
 * 3. Gudang / Penjualan / Delivery (yang belum terkirim, masih dalam pengiriman, atau belum lunas)
 *
 * Faktur yang sudah tercatat di Retur Full atau saldonya sudah Rp 0 otomatis dikecualikan.
 */
export function buildReturFullCandidates(
  existingReturFullFakturs: Set<string>
): ReturFullCandidate[] {
  const penjualanList = loadPenjualanFromStorage();
  const deliveryList = loadDeliveryFromStorage();
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = loadSetoranPenagihanFromStorage();
  const resolvedPendingRows = buildResolvedFakturPendingRows({
    deliveries: deliveryList,
    setoranList: setoranPengantaranList,
    penjualanList,
  });
  const creditCandidates = getCreditInvoiceCandidates(setoranPenagihanList);

  const penjualanByFaktur = new Map<string, (typeof penjualanList)[number]>();
  penjualanList.forEach((inv) => {
    const fk = normKey(inv.noFaktur);
    if (fk && fk !== '-' && !penjualanByFaktur.has(fk)) {
      penjualanByFaktur.set(fk, inv);
    }
  });

  // Index deliveries & setoran pengantaran by noFaktur
  const deliveriesByFaktur = new Map<string, typeof deliveryList>();
  deliveryList.forEach((dlv) => {
    if (isKanvasParentDelivery(dlv)) return;
    const fk = normKey(dlv.noFaktur);
    if (!fk || fk === '-') return;
    const list = deliveriesByFaktur.get(fk) ?? [];
    list.push(dlv);
    deliveriesByFaktur.set(fk, list);
  });

  const setoranByFaktur = new Map<string, typeof setoranPengantaranList>();
  const setoranByDeliveryId = new Map<string, (typeof setoranPengantaranList)[number]>();
  setoranPengantaranList.forEach((sp) => {
    if (sp.deliveryId) {
      setoranByDeliveryId.set(sp.deliveryId, sp);
    }
    const fk = normKey(sp.noFaktur);
    if (!fk || fk === '-') return;
    const list = setoranByFaktur.get(fk) ?? [];
    list.push(sp);
    setoranByFaktur.set(fk, list);
  });

  // Active Pending by normalized noFaktur
  const activePendingByFaktur = new Map<string, (typeof resolvedPendingRows)[number]>();
  const anySettledPendingFaktur = new Set<string>();
  resolvedPendingRows.forEach((row) => {
    const fk = normKey(row.noFaktur);
    if (!fk || fk === '-') return;
    if (row.status !== 'Selesai' && row.jumlahPending > 0) {
      const prev = activePendingByFaktur.get(fk);
      if (!prev || row.jumlahPending > prev.jumlahPending) {
        activePendingByFaktur.set(fk, row);
      }
    } else if (row.status === 'Selesai') {
      anySettledPendingFaktur.add(fk);
    }
  });

  // Active Credit by normalized noFaktur (also track zero-balance settled credits)
  const activeCreditByFaktur = new Map<string, (typeof creditCandidates)[number]>();
  const settledCreditFakturs = new Set<string>();
  creditCandidates.forEach((cand) => {
    const fk = normKey(cand.noFaktur);
    if (!fk || fk === '-') return;
    if (cand.sisaKredit > 0) {
      activeCreditByFaktur.set(fk, cand);
    } else {
      settledCreditFakturs.add(fk);
    }
  });

  const coveredFakturs = new Set<string>();
  const candidates: ReturFullCandidate[] = [];

  // 1. Sumber List Kredit (sisaKredit > 0)
  activeCreditByFaktur.forEach((cand, fk) => {
    if (existingReturFullFakturs.has(fk)) return;
    coveredFakturs.add(fk);
    const inv = penjualanByFaktur.get(fk);
    const pendingMatch = activePendingByFaktur.get(fk);
    const pendingAdd = pendingMatch ? pendingMatch.jumlahPending : 0;
    const sisaSaldo = cand.sisaKredit + pendingAdd;
    if (sisaSaldo <= 0) return;

    candidates.push({
      candidateKey: `list_kredit::${cand.deliveryId}::${fk}`,
      sumberAsal: 'list_kredit',
      sumberBadge: 'Kredit',
      penjualanId: inv?.id,
      deliveryId: cand.deliveryId,
      pendingKey: pendingMatch?.key,
      divisi: cand.divisi || inv?.divisi || '-',
      noRekap: cand.noRekap || inv?.noRekap || '-',
      noFaktur: cand.noFaktur,
      namaToko: cand.namaToko || inv?.namaToko || '-',
      area: inv?.area || pendingMatch?.area || '-',
      tglFaktur: cand.tglFaktur || inv?.tglFaktur || '',
      tglReferensi: cand.tglKredit || '',
      pic: cand.picPengantaran || '',
      nilaiFakturAwal: inv ? Number(inv.jumlah) || cand.nominalKredit : cand.nominalKredit,
      sisaSaldo,
      kreditNominal: cand.sisaKredit,
      pendingNominal: pendingAdd > 0 ? pendingAdd : undefined,
    });
  });

  // 2. Sumber Faktur Pending (status !== 'Selesai' && jumlahPending > 0)
  activePendingByFaktur.forEach((row, fk) => {
    if (existingReturFullFakturs.has(fk) || coveredFakturs.has(fk)) return;
    if (row.jumlahPending <= 0) return;
    coveredFakturs.add(fk);
    const inv = penjualanByFaktur.get(fk);

    candidates.push({
      candidateKey: `faktur_pending::${row.key}`,
      sumberAsal: 'faktur_pending',
      sumberBadge: 'Pending',
      penjualanId: inv?.id,
      deliveryId: row.deliveryId,
      pendingKey: row.key,
      divisi: row.divisi || inv?.divisi || '-',
      noRekap: inv?.noRekap || '-',
      noFaktur: row.noFaktur,
      namaToko: row.namaToko || inv?.namaToko || '-',
      area: row.area || inv?.area || '-',
      tglFaktur: row.tglFaktur || inv?.tglFaktur || '',
      tglReferensi: row.tglSetor || '',
      pic: row.pic || '',
      nilaiFakturAwal: inv ? Number(inv.jumlah) || row.jumlahPending : row.jumlahPending,
      sisaSaldo: row.jumlahPending,
      pendingNominal: row.jumlahPending,
    });
  });

  // 3. Sumber Gudang / Penjualan / Delivery (aktif, belum lunas penuh)
  penjualanList.forEach((inv) => {
    const fk = normKey(inv.noFaktur);
    if (!fk || fk === '-') return;
    if (existingReturFullFakturs.has(fk) || coveredFakturs.has(fk)) return;
    if (isPenjualanConfirmedSelesai(inv)) return;
    if ((inv.status || '').trim().toLowerCase() === 'retur full') return;

    const invJumlah = Math.max(0, Number(inv.jumlah) || 0);
    if (invJumlah <= 0) return;

    // Exclude invoices that have already been fully settled via Kredit or Setoran Pengantaran
    if (settledCreditFakturs.has(fk)) return;

    const fakturSetorans = setoranByFaktur.get(fk) ?? [];
    const fakturDeliveries = deliveriesByFaktur.get(fk) ?? [];

    let sisaSaldo = invJumlah;
    let isInDelivery = fakturDeliveries.length > 0;

    if (fakturSetorans.length > 0) {
      // Check latest setoran(s) for this invoice:
      // Compute cash/non-pending/non-kredit settlement already paid (tunai + transfer + cek + aje + retur)
      let totalSettledNonCredit = 0;
      let hasAnyZeroSaldoCompletedSetoran = false;

      fakturSetorans.forEach((sp) => {
        const saldoRow = computeSetoranSaldo(sp);
        const directPaid =
          (Number(sp.retur) || 0) +
          (Number(sp.tunai) || 0) +
          (Number(sp.transfer) || 0) +
          (Number(sp.cek) || 0) +
          (Number(sp.aje) || 0);
        totalSettledNonCredit += directPaid;

        // If this delivery row was completely settled with zero remaining saldo, zero pending, and zero active kredit
        if (saldoRow === 0 && (Number(sp.pending) || 0) === 0 && (Number(sp.kredit) || 0) === 0) {
          hasAnyZeroSaldoCompletedSetoran = true;
        }
      });

      // Check if there is a newer unsettled delivery row in Delivery
      const hasUnsettledDelivery = fakturDeliveries.some((dlv) => {
        const sp = setoranByDeliveryId.get(dlv.id);
        if (!sp) return true;
        return computeSetoranSaldo(sp) > 0;
      });

      if (!hasUnsettledDelivery) {
        if (hasAnyZeroSaldoCompletedSetoran || anySettledPendingFaktur.has(fk)) {
          return;
        }
        sisaSaldo = Math.max(0, invJumlah - totalSettledNonCredit);
      } else {
        sisaSaldo = Math.max(0, invJumlah - totalSettledNonCredit);
      }
    }

    if (sisaSaldo <= 0) return;

    coveredFakturs.add(fk);
    candidates.push({
      candidateKey: `penjualan::${inv.id}`,
      sumberAsal: 'penjualan',
      sumberBadge: isInDelivery ? 'Delivery' : 'Gudang / Penjualan',
      penjualanId: inv.id,
      divisi: inv.divisi || '-',
      noRekap: inv.noRekap || '-',
      noFaktur: inv.noFaktur,
      namaToko: inv.namaToko || '-',
      area: inv.area || '-',
      tglFaktur: inv.tglFaktur || '',
      tglReferensi: inv.tglFaktur || '',
      nilaiFakturAwal: invJumlah,
      sisaSaldo,
    });
  });

  // 4. Delivery-only unsettled rows (edge case: Delivery exists without matching Penjualan row)
  deliveryList.forEach((dlv) => {
    if (isKanvasParentDelivery(dlv)) return;
    const fk = normKey(dlv.noFaktur);
    if (!fk || fk === '-') return;
    if (existingReturFullFakturs.has(fk) || coveredFakturs.has(fk)) return;
    if (settledCreditFakturs.has(fk) || anySettledPendingFaktur.has(fk)) return;

    const sp = setoranByDeliveryId.get(dlv.id);
    const dlvJumlah = Math.max(0, Number(dlv.jumlah) || 0);
    if (dlvJumlah <= 0) return;

    let sisaSaldo = dlvJumlah;
    if (sp) {
      const saldoRow = computeSetoranSaldo(sp);
      if (saldoRow <= 0) return;
      sisaSaldo = saldoRow;
    }

    coveredFakturs.add(fk);
    candidates.push({
      candidateKey: `delivery::${dlv.id}`,
      sumberAsal: 'penjualan',
      sumberBadge: 'Delivery',
      deliveryId: dlv.id,
      divisi: dlv.divisi || '-',
      noRekap: dlv.noRekap || '-',
      noFaktur: dlv.noFaktur,
      namaToko: dlv.namaToko || '-',
      area: dlv.area || '-',
      tglFaktur: dlv.tglFaktur || '',
      tglReferensi: dlv.tglMuat || '',
      pic: dlv.pic || '',
      nilaiFakturAwal: dlvJumlah,
      sisaSaldo,
    });
  });

  // Sort: List Kredit first, then Faktur Pending, then Gudang/Delivery; within each group sort by noFaktur
  const sourceOrder: Record<ReturFullCandidate['sumberAsal'], number> = {
    list_kredit: 0,
    faktur_pending: 1,
    penjualan: 2,
  };

  candidates.sort((a, b) => {
    const cmpSrc = sourceOrder[a.sumberAsal] - sourceOrder[b.sumberAsal];
    if (cmpSrc !== 0) return cmpSrc;
    return a.noFaktur.localeCompare(b.noFaktur, 'id', { numeric: true, sensitivity: 'base' });
  });

  return candidates;
}

export interface ReturFullSyncResult {
  record: ReturFullRecord;
  syncNotes: string[];
}

/**
 * Terapkan efek sinkronisasi otomatis saat Retur Full disimpan:
 * 1. Update status faktur induk di Penjualan menjadi 'Retur Full' (menyimpan snapshot status lama).
 * 2. Jika berasal dari / memiliki saldo di Faktur Pending -> nolkan pending di Setoran Pengantaran
 *    (pindahkan ke kolom retur) dan tandai status Faktur Pending menjadi 'Selesai' (Retur Full).
 * 3. Jika berasal dari / memiliki saldo di List Kredit -> tambahkan entri pelunasan Retur Full
 *    bertanda `returFullId` di Setoran Penagihan sebesar sisa kredit sehingga sisa kredit menjadi Rp 0
 *    tanpa mengubah riwayat cicilan sebelumnya.
 */
export function applyReturFullSideEffects(
  baseRecord: ReturFullRecord,
  candidate?: ReturFullCandidate
): ReturFullSyncResult {
  const normFaktur = normKey(baseRecord.noFaktur);
  const enriched: ReturFullRecord = { ...baseRecord };
  const syncNotes: string[] = [];

  if (!normFaktur || normFaktur === '-') {
    return { record: enriched, syncNotes };
  }

  // 1. Update parent Penjualan status -> 'Retur Full'
  const penjualanList = loadPenjualanFromStorage();
  const invIdx = penjualanList.findIndex(
    (inv) =>
      (enriched.penjualanId && inv.id === enriched.penjualanId) ||
      normKey(inv.noFaktur) === normFaktur
  );

  if (invIdx >= 0) {
    const inv = penjualanList[invIdx];
    enriched.penjualanId = inv.id;
    enriched.previousPenjualanStatus = inv.status ?? '';
    if (!enriched.nilaiFakturAwal) {
      enriched.nilaiFakturAwal = Number(inv.jumlah) || 0;
    }
    const updatedPenjualan = [...penjualanList];
    updatedPenjualan[invIdx] = {
      ...inv,
      status: 'Retur Full',
    };
    savePenjualanToStorage(updatedPenjualan);
    syncNotes.push('Penjualan → Retur Full');
  }

  // 2. Tutup saldo Faktur Pending apabila faktur sedang aktif di Faktur Pending
  const deliveries = loadDeliveryFromStorage();
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const pendingStatusMap = loadFakturPendingStatusMap();
  const resolvedPendingRows = buildResolvedFakturPendingRows({
    deliveries,
    setoranList: setoranPengantaranList,
    penjualanList,
    pendingStatusMap,
  });

  const activePending = resolvedPendingRows.find(
    (row) =>
      normKey(row.noFaktur) === normFaktur &&
      row.status !== 'Selesai' &&
      row.jumlahPending > 0
  );

  if (activePending) {
    if (!enriched.sumberAsal || enriched.sumberAsal === 'manual') {
      enriched.sumberAsal = 'faktur_pending';
    }
    enriched.settledPendingKey = activePending.key;
    enriched.previousPendingAmount = activePending.jumlahPending;

    if (activePending.sumber === 'setoran') {
      const spIdx = setoranPengantaranList.findIndex(
        (sp) =>
          sp.deliveryId === activePending.deliveryId ||
          (normKey(sp.noFaktur) === normFaktur && (Number(sp.pending) || 0) > 0)
      );

      if (spIdx >= 0) {
        const sp = setoranPengantaranList[spIdx];
        const prevPending = Math.max(0, Number(sp.pending) || 0);
        const prevRetur = Math.max(0, Number(sp.retur) || 0);
        const prevKet = sp.ketPending || '';

        enriched.settledSetoranDeliveryId = sp.deliveryId;
        enriched.previousPendingAmount = prevPending;
        enriched.previousReturAmount = prevRetur;
        enriched.previousKetPending = prevKet;

        const nextSetoran = [...setoranPengantaranList];
        nextSetoran[spIdx] = {
          ...sp,
          pending: 0,
          retur: prevRetur + prevPending,
          ketPending: prevKet
            ? `${prevKet} · Ditutup Retur Full (${enriched.tglRetur})`
            : `Ditutup Retur Full (${enriched.tglRetur})`,
        };
        saveSetoranPengantaranToStorage(nextSetoran);

        const { deliveries: syncedDeliveries, changed } = syncDeliveryStatusesFromSetoran(
          nextSetoran,
          deliveries
        );
        if (changed) {
          saveDeliveryToStorage(syncedDeliveries);
        }
      }
    }

    // Update skppf_faktur_pending_status agar status tersinkron di penyimpanan & cloud
    const prevStatusRec = pendingStatusMap[activePending.key] ?? null;
    enriched.createdPendingStatusOverride = true;
    enriched.previousPendingStatusRecord = prevStatusRec;

    const nextPendingStatusMap: Record<string, FakturPendingStatusRecord> = {
      ...pendingStatusMap,
      [activePending.key]: {
        key: activePending.key,
        noFaktur: activePending.noFaktur,
        tglSetor: activePending.tglSetor,
        status: 'Selesai',
        keteranganPending:
          enriched.keterangan ||
          prevStatusRec?.keteranganPending ||
          activePending.keteranganPending ||
          'Retur Full',
        keteranganBarang: prevStatusRec?.keteranganBarang ?? activePending.keteranganBarang ?? '',
        ketJumlahPending: prevStatusRec?.ketJumlahPending ?? activePending.ketJumlahPending ?? '',
        updatedAt: new Date().toISOString(),
      },
    };
    saveFakturPendingStatusMap(nextPendingStatusMap);
    syncNotes.push(
      `Faktur Pending Rp ${formatNominal(activePending.jumlahPending)} → Rp 0 (Selesai / Retur Full)`
    );
  }

  // 3. Tutup saldo List Kredit apabila faktur memiliki sisa kredit aktif > 0
  const penagihanList = loadSetoranPenagihanFromStorage();
  const creditCandidates = getCreditInvoiceCandidates(penagihanList);
  const activeCredit = creditCandidates.find(
    (c) =>
      (candidate?.deliveryId && c.deliveryId === candidate.deliveryId && c.sisaKredit > 0) ||
      (normKey(c.noFaktur) === normFaktur && c.sisaKredit > 0)
  );

  if (activeCredit) {
    if (!enriched.sumberAsal || enriched.sumberAsal === 'manual') {
      enriched.sumberAsal = 'list_kredit';
    }
    const settlementId = `sp_rf_${enriched.id}`;
    const alreadyExists = penagihanList.some(
      (item) => item.id === settlementId || item.returFullId === enriched.id
    );

    if (!alreadyExists) {
      const settlementNominal = activeCredit.sisaKredit;
      const newPenagihan: SetoranPenagihanItem = {
        id: settlementId,
        deliveryId: activeCredit.deliveryId,
        divisi: activeCredit.divisi || enriched.divisi || '-',
        tglSetor: enriched.tglRetur || getTodayISO(),
        tglFaktur: activeCredit.tglFaktur || '',
        pic: 'Retur Full',
        kas: '',
        noRekap: activeCredit.noRekap || enriched.noRekap || '-',
        noFaktur: activeCredit.noFaktur,
        namaToko: activeCredit.namaToko || enriched.namaToko || '-',
        kreditAwal: activeCredit.nominalKredit,
        sisaSebelumSetor: settlementNominal,
        retur: settlementNominal,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        jumlahDisetor: settlementNominal,
        saldoAkhir: 0,
        keterangan: enriched.keterangan
          ? `Lunas (Retur Full) — ${enriched.keterangan}`
          : 'Lunas (Retur Full)',
        noTandaTerima: activeCredit.noTandaTerima,
        returFullId: enriched.id,
      };

      saveSetoranPenagihanToStorage([newPenagihan, ...penagihanList]);
      enriched.linkedSetoranPenagihanId = settlementId;
      enriched.linkedCreditDeliveryId = activeCredit.deliveryId;
      syncNotes.push(
        `List Kredit Sisa Rp ${formatNominal(settlementNominal)} → Rp 0 (Lunas Retur Full)`
      );
    }
  }

  return { record: enriched, syncNotes };
}

/**
 * Rollback otomatis saat Administrator menghapus data Retur Full:
 * - Kembalikan status faktur induk di Penjualan ke status sebelumnya.
 * - Kembalikan saldo Faktur Pending (Setoran Pengantaran & status override) ke nilai semula.
 * - Hapus pelunasan otomatis Retur Full di Setoran Penagihan sehingga sisa saldo List Kredit
 *   kembali persis seperti sebelum Retur Full dicatat.
 */
export function revertReturFullSideEffects(record: ReturFullRecord): string[] {
  const normFaktur = normKey(record.noFaktur);
  const revertNotes: string[] = [];

  if (!normFaktur || normFaktur === '-') {
    return revertNotes;
  }

  // 1. Restore Penjualan status
  const penjualanList = loadPenjualanFromStorage();
  const invIdx = penjualanList.findIndex(
    (inv) =>
      (record.penjualanId && inv.id === record.penjualanId) ||
      normKey(inv.noFaktur) === normFaktur
  );

  if (invIdx >= 0) {
    const inv = penjualanList[invIdx];
    if ((inv.status || '').trim().toLowerCase() === 'retur full') {
      const restoredStatus =
        record.previousPenjualanStatus && record.previousPenjualanStatus.trim()
          ? record.previousPenjualanStatus
          : undefined;
      const nextPenjualan = [...penjualanList];
      nextPenjualan[invIdx] = {
        ...inv,
        status: restoredStatus,
      };
      savePenjualanToStorage(nextPenjualan);
      revertNotes.push(
        `Status Penjualan dipulihkan${restoredStatus ? ` (${restoredStatus})` : ''}`
      );
    }
  }

  // 2. Restore Faktur Pending (Setoran Pengantaran + status override)
  if (
    record.settledSetoranDeliveryId &&
    typeof record.previousPendingAmount === 'number' &&
    record.previousPendingAmount > 0
  ) {
    const setoranList = loadSetoranPengantaranFromStorage();
    const spIdx = setoranList.findIndex(
      (sp) => sp.deliveryId === record.settledSetoranDeliveryId
    );
    if (spIdx >= 0) {
      const sp = setoranList[spIdx];
      const restoredPending = record.previousPendingAmount;
      const restoredRetur =
        typeof record.previousReturAmount === 'number'
          ? record.previousReturAmount
          : Math.max(0, (Number(sp.retur) || 0) - restoredPending);

      const nextSetoran = [...setoranList];
      nextSetoran[spIdx] = {
        ...sp,
        pending: restoredPending,
        retur: restoredRetur,
        ketPending: record.previousKetPending ?? '',
      };
      saveSetoranPengantaranToStorage(nextSetoran);

      const deliveries = loadDeliveryFromStorage();
      const { deliveries: syncedDeliveries, changed } = syncDeliveryStatusesFromSetoran(
        nextSetoran,
        deliveries
      );
      if (changed) {
        saveDeliveryToStorage(syncedDeliveries);
      }
      revertNotes.push(
        `Saldo Faktur Pending dipulihkan (Rp ${formatNominal(restoredPending)})`
      );
    }
  }

  if (record.settledPendingKey && record.createdPendingStatusOverride) {
    const pendingStatusMap = loadFakturPendingStatusMap();
    const nextMap = { ...pendingStatusMap };
    if (record.previousPendingStatusRecord) {
      nextMap[record.settledPendingKey] = record.previousPendingStatusRecord;
    } else {
      delete nextMap[record.settledPendingKey];
    }
    saveFakturPendingStatusMap(nextMap);
    if (!revertNotes.some((n) => n.includes('Faktur Pending'))) {
      revertNotes.push('Status Faktur Pending dipulihkan ke Masih Pending');
    }
  }

  // 3. Restore List Kredit by removing auto-generated Retur Full settlement row
  const penagihanList = loadSetoranPenagihanFromStorage();
  const removedEntries = penagihanList.filter(
    (item) =>
      (record.linkedSetoranPenagihanId && item.id === record.linkedSetoranPenagihanId) ||
      item.returFullId === record.id
  );

  if (removedEntries.length > 0) {
    const removedNominal = removedEntries.reduce(
      (sum, item) => sum + computePelunasanTotal(item),
      0
    );
    const nextPenagihan = penagihanList.filter(
      (item) =>
        !(
          (record.linkedSetoranPenagihanId && item.id === record.linkedSetoranPenagihanId) ||
          item.returFullId === record.id
        )
    );
    saveSetoranPenagihanToStorage(nextPenagihan);
    revertNotes.push(
      `Sisa saldo List Kredit dipulihkan (+Rp ${formatNominal(removedNominal)})`
    );
  }

  return revertNotes;
}
