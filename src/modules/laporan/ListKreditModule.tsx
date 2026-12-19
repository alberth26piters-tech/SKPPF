import { useCallback, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Download,
  FileSpreadsheet,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { executeVerifiedModuleImport } from '../../data/importHistoryStorage';
import { CabangWilayah, loadMasterDivisi } from '../../data/masterDataStorage';
import {
  deleteOpeningKreditItem,
  loadOpeningKreditItems,
  OpeningKreditItem,
} from '../../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  buildCrossBranchCreditPaymentIndex,
  computeEffectiveCreditPaid,
  loadSetoranPenagihanFromStorage,
} from '../../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { appStorageGetRaw } from '../../services/appStorage';
import { recordAuditLog } from '../../services/auditLogService';
import { DeliveryItem } from '../../types/delivery';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { SetoranPenagihanItem } from '../../types/setoranPenagihan';
import { SetoranPengantaranItem } from '../../types/setoranPengantaran';
import { TandaTerimaItem } from '../../types/tandaTerima';
import { isBranchInAllowedList, resolveRecordCabang } from '../../utils/branchAccess';
import { exportListKreditToExcel } from '../../utils/excelListKredit';
import {
  downloadListKreditTemplate,
  makeOpeningFakturKey,
} from '../../utils/excelOpeningBalance';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { LIST_KREDIT_AWAL_STORAGE_KEY, RETUR_FULL_STORAGE_KEY } from '../../utils/laporanLK';
import { ImportListKreditModal } from './ImportListKreditModal';

interface ListKreditDisplayRow extends SetoranPengantaranItem {
  isLunasReturFull?: boolean;
  originalKredit?: number;
  returFullDate?: string;
  resolvedCabang?: CabangWilayah;
}

type ListKreditStatusFilter = 'aktif' | 'retur_full' | 'semua';

function loadReturFullDateByFaktur(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return map;
    parsed.forEach((entry: unknown) => {
      if (typeof entry === 'string') {
        const k = entry.trim().toLowerCase();
        if (k) map.set(k, '');
        return;
      }
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const k = String(r.noFaktur ?? '').trim().toLowerCase();
      if (k && k !== '-') {
        map.set(k, String(r.tglRetur ?? '').trim());
      }
    });
  } catch {
    // Ignore storage read error
  }
  return map;
}

function computeRemainingCreditRows(
  setoranList: SetoranPengantaranItem[],
  openingKreditList: OpeningKreditItem[],
  penagihanList: SetoranPenagihanItem[],
  returFullMap: Map<string, string>,
  deliveryList: DeliveryItem[],
  tandaTerimaList: TandaTerimaItem[],
  posoMwLookup: Map<string, string>
): ListKreditDisplayRow[] {
  const deliveryById = new Map<string, DeliveryItem>();
  deliveryList.forEach((d) => deliveryById.set(d.id, d));

  const ttById = new Map<string, TandaTerimaItem>();
  const ttByNoAndFaktur = new Map<string, TandaTerimaItem>();
  const latestTTByFaktur = new Map<string, TandaTerimaItem>();
  tandaTerimaList.forEach((tt) => {
    ttById.set(tt.id, tt);
    const normTT = (tt.noTandaTerima || '').trim().toLowerCase();
    const normF = (tt.noFaktur || '').trim().toLowerCase();
    if (normTT && normF) ttByNoAndFaktur.set(`${normTT}::${normF}`, tt);
    if (normF) {
      const prev = latestTTByFaktur.get(normF);
      if (!prev || (tt.tglTandaTerima || '') >= (prev.tglTandaTerima || '')) {
        latestTTByFaktur.set(normF, tt);
      }
    }
  });

  const resolveLinkedTT = (
    dlv: DeliveryItem | undefined,
    noTT: string | undefined,
    normFaktur: string
  ): TandaTerimaItem | undefined => {
    if (dlv?.tandaTerimaId) {
      const byId = ttById.get(dlv.tandaTerimaId);
      if (byId) return byId;
    }
    const cleanTT = (noTT || dlv?.noTandaTerima || '').trim().toLowerCase();
    if (cleanTT && normFaktur) {
      const byPair = ttByNoAndFaktur.get(`${cleanTT}::${normFaktur}`);
      if (byPair) return byPair;
    }
    return normFaktur ? latestTTByFaktur.get(normFaktur) : undefined;
  };

  const paymentIndex = buildCrossBranchCreditPaymentIndex({
    setoranPengantaran: setoranList,
    penagihanList,
    deliveryById,
    ttById,
    ttByNoAndFaktur,
  });

  const activeSetoranCredits = setoranList.filter((row) => (Number(row.kredit) || 0) > 0);
  const nonCrossSetoranFakturs = new Set<string>();
  const creditRowCountByFaktur = new Map<string, number>();

  const enrichedSetoran = activeSetoranCredits.map((row) => {
    const normFaktur = (row.noFaktur || '').trim().toLowerCase();
    const dlv = row.deliveryId ? deliveryById.get(row.deliveryId) : undefined;
    const linkedTT = resolveLinkedTT(dlv, row.noTandaTerima, normFaktur);
    const isCrossSplit = Boolean(
      dlv?.isLintasCabang ||
        linkedTT?.isLintasCabang ||
        (row.isLintasCabang && Boolean(row.noTandaTerima || dlv?.noTandaTerima))
    );
    const isLintas = Boolean(row.isLintasCabang || dlv?.isLintasCabang || linkedTT?.isLintasCabang);
    const originBranch: CabangWilayah | undefined =
      dlv?.cabangAsal || linkedTT?.cabangAsal || row.cabangAsal;

    if (normFaktur) {
      creditRowCountByFaktur.set(normFaktur, (creditRowCountByFaktur.get(normFaktur) ?? 0) + 1);
      if (!isCrossSplit) nonCrossSetoranFakturs.add(normFaktur);
    }

    const resolvedCabang: CabangWilayah =
      isCrossSplit && (linkedTT?.cabang || dlv?.cabang || row.cabang)
        ? (linkedTT?.cabang || dlv?.cabang || row.cabang)!
        : resolveRecordCabang({
            cabang: row.cabang || row.cabangAsal || linkedTT?.cabang,
            posoMw: dlv?.posoMw || posoMwLookup.get(normFaktur),
            divisi: row.divisi,
            kas: row.kas,
          });

    return { row, normFaktur, dlv, linkedTT, isCrossSplit, isLintas, originBranch, resolvedCabang };
  });

  const eligibleOpening = openingKreditList.filter((rec) => {
    if ((Number(rec.jumlah) || 0) <= 0) return false;
    const normFaktur = (rec.noFaktur || '').trim().toLowerCase();
    if (!normFaktur || nonCrossSetoranFakturs.has(normFaktur)) return false;
    creditRowCountByFaktur.set(normFaktur, (creditRowCountByFaktur.get(normFaktur) ?? 0) + 1);
    return true;
  });

  const rows: ListKreditDisplayRow[] = [];

  enrichedSetoran.forEach(
    ({ row, normFaktur, dlv, linkedTT, isCrossSplit, isLintas, originBranch, resolvedCabang }) => {
      const nominalKredit = Number(row.kredit) || 0;
      const isReturFull =
        paymentIndex.returFullSettledDeliveryIds.has(row.deliveryId) ||
        (normFaktur
          ? paymentIndex.returFullSettledFakturs.has(normFaktur) || returFullMap.has(normFaktur)
          : false);

      const totalDilunasi = computeEffectiveCreditPaid({
        deliveryId: row.deliveryId,
        normFaktur,
        creditRowCountForFaktur: normFaktur ? (creditRowCountByFaktur.get(normFaktur) ?? 1) : 1,
        isRowCrossBranchSplit: isCrossSplit,
        index: paymentIndex,
      });
      const sisaKredit = isReturFull ? 0 : Math.max(0, nominalKredit - totalDilunasi);

      if (sisaKredit > 0 || isReturFull) {
        const resolvedNamaToko =
          (linkedTT?.namaToko || '').trim() || (dlv?.namaToko || '').trim() || row.namaToko;
        rows.push({
          ...row,
          namaToko: resolvedNamaToko,
          noTandaTerima: row.noTandaTerima || dlv?.noTandaTerima || linkedTT?.noTandaTerima,
          cabang: resolvedCabang,
          resolvedCabang,
          ...(isLintas
            ? {
                isLintasCabang: true,
                cabangAsal: originBranch || (resolvedCabang === 'PS' ? 'MW' : 'PS'),
              }
            : {}),
          kredit: sisaKredit,
          isLunasReturFull: isReturFull,
          originalKredit: nominalKredit,
          returFullDate: normFaktur ? returFullMap.get(normFaktur) || undefined : undefined,
          ketPending: isReturFull ? row.ketPending || 'Lunas (Retur Full)' : row.ketPending,
        });
      }
    }
  );

  const seenOpeningFakturs = new Set<string>();
  eligibleOpening.forEach((rec) => {
    const nominalKredit = Number(rec.jumlah) || 0;
    const normFaktur = (rec.noFaktur || '').trim().toLowerCase();
    if (!normFaktur || seenOpeningFakturs.has(normFaktur)) return;
    seenOpeningFakturs.add(normFaktur);

    const linkedTT = latestTTByFaktur.get(normFaktur);
    const isLinkedTTCross = Boolean(linkedTT?.isLintasCabang);
    const resolvedCabang = resolveRecordCabang({
      cabang: isLinkedTTCross ? linkedTT?.cabangAsal : linkedTT?.cabang,
      posoMw: posoMwLookup.get(normFaktur),
      divisi: rec.divisi,
    });

    const syntheticDeliveryId = `lka_${rec.id}`;
    const isReturFull =
      paymentIndex.returFullSettledDeliveryIds.has(syntheticDeliveryId) ||
      paymentIndex.returFullSettledFakturs.has(normFaktur) ||
      returFullMap.has(normFaktur);

    const totalDilunasi = computeEffectiveCreditPaid({
      deliveryId: syntheticDeliveryId,
      normFaktur,
      creditRowCountForFaktur: creditRowCountByFaktur.get(normFaktur) ?? 1,
      isRowCrossBranchSplit: false,
      index: paymentIndex,
    });
    const sisaKredit = isReturFull ? 0 : Math.max(0, nominalKredit - totalDilunasi);

    if (sisaKredit > 0 || isReturFull) {
      rows.push({
        id: syntheticDeliveryId,
        deliveryId: syntheticDeliveryId,
        kas: '',
        tglSetor: rec.tglKredit || rec.tglSetor,
        tglMuat: rec.tglKredit || rec.tglSetor,
        pic: rec.pic || 'Saldo Awal',
        dTeam: 'Saldo Awal',
        rit: '-',
        divisi: rec.divisi || '-',
        noRekap: rec.noRekap || '-',
        noFaktur: rec.noFaktur,
        namaToko: rec.namaToko,
        jumlah: nominalKredit,
        pending: 0,
        ketPending: isReturFull
          ? rec.keterangan || 'Lunas (Retur Full)'
          : rec.keterangan,
        retur: 0,
        kredit: sisaKredit,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        cabang: resolvedCabang,
        resolvedCabang,
        isLunasReturFull: isReturFull,
        originalKredit: nominalKredit,
        returFullDate: returFullMap.get(normFaktur) || undefined,
      });
    }
  });

  return rows;
}

export function ListKreditModule() {
  const {
    canEditOperational,
    canDeleteData,
    allowedOperationalBranches,
    canCrossBranchSetoran,
    homebaseCabang,
  } = useAuth();
  const canToggleCrossBranch =
    canCrossBranchSetoran && allowedOperationalBranches.length === 1;
  const otherBranchLabel =
    (homebaseCabang === 'MW' || allowedOperationalBranches[0] === 'MW')
      ? 'Poso (PS)'
      : 'Morowali (MW)';

  const [setoranList, setSetoranList] = useState<SetoranPengantaranItem[]>(() =>
    loadSetoranPengantaranFromStorage()
  );
  const [openingKreditList, setOpeningKreditList] = useState<OpeningKreditItem[]>(() =>
    loadOpeningKreditItems()
  );
  const [penagihanList, setPenagihanList] = useState<SetoranPenagihanItem[]>(() =>
    loadSetoranPenagihanFromStorage()
  );
  const [penjualanList, setPenjualanList] = useState(() => loadPenjualanFromStorage());
  const [deliveryList, setDeliveryList] = useState(() => loadDeliveryFromStorage());
  const [tandaTerimaList, setTandaTerimaList] = useState<TandaTerimaItem[]>(() =>
    loadTandaTerimaFromStorage()
  );
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [showCrossBranchCredits, setShowCrossBranchCredits] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3600);
  };

  // 4 Filter fields in exact vertical order
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [selectedPic, setSelectedPic] = useState<string>('');
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [noFakturQuery, setNoFakturQuery] = useState<string>('');

  const [returFullMap, setReturFullMap] = useState<Map<string, string>>(() =>
    loadReturFullDateByFaktur()
  );
  const [statusFilter, setStatusFilter] = useState<ListKreditStatusFilter>('aktif');

  const handleCloudSync = useCallback(() => {
    setSetoranList(loadSetoranPengantaranFromStorage());
    setOpeningKreditList(loadOpeningKreditItems());
    setPenagihanList(loadSetoranPenagihanFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setDeliveryList(loadDeliveryFromStorage());
    setTandaTerimaList(loadTandaTerimaFromStorage());
    setMasterDivisi(loadMasterDivisi());
    setReturFullMap(loadReturFullDateByFaktur());
  }, []);

  useBackgroundSync({
    isLocked: isImportModalOpen,
    onSilentRefresh: handleCloudSync,
  });

  // Report table state — strictly hidden until user clicks Search
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [reportRows, setReportRows] = useState<ListKreditDisplayRow[]>([]);
  const [appliedMeta, setAppliedMeta] = useState({
    startDate: '',
    endDate: '',
    pic: '',
    divisi: '',
    noFaktur: '',
  });

  const buildPosoMwLookup = useCallback(
    (
      deliveries: ReturnType<typeof loadDeliveryFromStorage>,
      penjualan: ReturnType<typeof loadPenjualanFromStorage>
    ) => {
      const map = new Map<string, string>();
      penjualan.forEach((p) => {
        const key = (p.noFaktur || '').trim().toLowerCase();
        if (key && p.posoMw) map.set(key, p.posoMw);
      });
      deliveries.forEach((d) => {
        const key = (d.noFaktur || '').trim().toLowerCase();
        if (key && d.posoMw) map.set(key, d.posoMw);
      });
      return map;
    },
    []
  );

  const posoMwLookup = useMemo(
    () => buildPosoMwLookup(deliveryList, penjualanList),
    [deliveryList, penjualanList, buildPosoMwLookup]
  );

  const isRowInAllowedBranch = useCallback(
    (
      row: ListKreditDisplayRow,
      lookup: Map<string, string>,
      includeCrossBranchOverride?: boolean
    ) => {
      const includeCross = includeCrossBranchOverride ?? showCrossBranchCredits;
      if (allowedOperationalBranches.length >= 2) return true;
      if (includeCross && canCrossBranchSetoran) return true;
      const cabang =
        row.resolvedCabang ||
        resolveRecordCabang({
          cabang: row.cabang,
          posoMw: lookup.get((row.noFaktur || '').trim().toLowerCase()),
          divisi: row.divisi,
          kas: row.kas,
        });
      return isBranchInAllowedList(cabang, allowedOperationalBranches);
    },
    [allowedOperationalBranches, showCrossBranchCredits, canCrossBranchSetoran]
  );

  const allCreditRows = useMemo(
    () =>
      computeRemainingCreditRows(
        setoranList,
        openingKreditList,
        penagihanList,
        returFullMap,
        deliveryList,
        tandaTerimaList,
        posoMwLookup
      ).filter((row) => isRowInAllowedBranch(row, posoMwLookup)),
    [
      setoranList,
      openingKreditList,
      penagihanList,
      returFullMap,
      deliveryList,
      tandaTerimaList,
      isRowInAllowedBranch,
      posoMwLookup,
    ]
  );

  const liveOutstandingCredits = useMemo(
    () => allCreditRows.filter((r) => !r.isLunasReturFull && r.kredit > 0),
    [allCreditRows]
  );

  const returFullCreditCount = useMemo(
    () => allCreditRows.filter((r) => r.isLunasReturFull).length,
    [allCreditRows]
  );

  const existingSetoranKreditFakturSet = useMemo(() => {
    const set = new Set<string>();
    setoranList.forEach((row) => {
      if ((Number(row.kredit) || 0) > 0) {
        const k = makeOpeningFakturKey(row.noFaktur);
        if (k) set.add(k);
      }
    });
    return set;
  }, [setoranList]);

  // Available PIC options from scoped credits
  const picOptions = useMemo(() => {
    const set = new Set<string>();
    allCreditRows.forEach((row) => {
      if (row.pic?.trim()) {
        set.add(row.pic.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [allCreditRows]);

  // Count total outstanding credit invoices available in storage for subtle subtitle context
  const totalAvailableCreditCount = liveOutstandingCredits.length;

  const totalKredit = useMemo(
    () => reportRows.reduce((sum, row) => sum + (Number(row.kredit) || 0), 0),
    [reportRows]
  );

  const hasAnyFilterValue = Boolean(
    startDate ||
      endDate ||
      selectedPic ||
      selectedDivisi ||
      noFakturQuery.trim() ||
      statusFilter !== 'aktif'
  );

  const runSearchWithData = (
    latestSetoran: SetoranPengantaranItem[],
    latestOpening: OpeningKreditItem[],
    latestPenagihan: SetoranPenagihanItem[],
    latestReturFullMap: Map<string, string> = returFullMap,
    overrideStatus?: ListKreditStatusFilter,
    lookupOverride?: Map<string, string>,
    deliveriesOverride?: DeliveryItem[],
    tandaTerimaOverride?: TandaTerimaItem[],
    includeCrossOverride?: boolean
  ) => {
    const activeStatus = overrideStatus ?? statusFilter;
    const activeLookup = lookupOverride ?? posoMwLookup;
    const activeDeliveries = deliveriesOverride ?? deliveryList;
    const activeTT = tandaTerimaOverride ?? tandaTerimaList;
    const allCredits = computeRemainingCreditRows(
      latestSetoran,
      latestOpening,
      latestPenagihan,
      latestReturFullMap,
      activeDeliveries,
      activeTT,
      activeLookup
    ).filter((row) => isRowInAllowedBranch(row, activeLookup, includeCrossOverride));
    const fakturQ = noFakturQuery.trim().toLowerCase();

    const filtered = allCredits.filter((row) => {
      // Status filter (when user explicitly searches a specific No Faktur on 'aktif', also reveal matching Lunas Retur Full)
      if (activeStatus === 'aktif' && row.isLunasReturFull && !fakturQ) return false;
      if (activeStatus === 'retur_full' && !row.isLunasReturFull) return false;

      // Filter 1: Tgl Kredit (mapped from Tgl Setor)
      if (startDate && row.tglSetor < startDate) return false;
      if (endDate && row.tglSetor > endDate) return false;

      // Filter 2: PIC
      if (selectedPic && row.pic.trim() !== selectedPic) return false;

      // Filter 3: Divisi
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return false;
      }

      // Filter 4: No Faktur (optional partial match)
      if (fakturQ && !row.noFaktur.toLowerCase().includes(fakturQ)) {
        return false;
      }

      return true;
    });

    setReportRows(filtered);
    setAppliedMeta({
      startDate,
      endDate,
      pic: selectedPic,
      divisi: selectedDivisi,
      noFaktur: noFakturQuery.trim(),
    });
    setHasSearched(true);
  };

  const handleSearch = () => {
    const latestSetoran = loadSetoranPengantaranFromStorage();
    const latestOpening = loadOpeningKreditItems();
    const latestPenagihan = loadSetoranPenagihanFromStorage();
    const latestReturFull = loadReturFullDateByFaktur();
    const latestPenjualan = loadPenjualanFromStorage();
    const latestDelivery = loadDeliveryFromStorage();
    const latestTT = loadTandaTerimaFromStorage();
    setSetoranList(latestSetoran);
    setOpeningKreditList(latestOpening);
    setPenagihanList(latestPenagihan);
    setReturFullMap(latestReturFull);
    setPenjualanList(latestPenjualan);
    setDeliveryList(latestDelivery);
    setTandaTerimaList(latestTT);
    runSearchWithData(
      latestSetoran,
      latestOpening,
      latestPenagihan,
      latestReturFull,
      undefined,
      buildPosoMwLookup(latestDelivery, latestPenjualan),
      latestDelivery,
      latestTT
    );
  };

  const handleImportOpeningKredit = async (
    imported: OpeningKreditItem[],
    mode: 'append' | 'replace',
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount?: number,
    onProgress?: (msg: string) => void
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (!canEditOperational) return { ok: false, errorMessage: 'Akses edit tidak diizinkan.' };
    const safeMode: 'append' | 'replace' = canDeleteData ? mode : 'append';
    const latestSetoran = loadSetoranPengantaranFromStorage();
    const latestPenagihan = loadSetoranPenagihanFromStorage();
    const latestOpening = loadOpeningKreditItems();

    const res = await executeVerifiedModuleImport<OpeningKreditItem>({
      modul: 'List Kredit',
      fileName,
      importedItems: imported,
      mode: safeMode,
      currentTargetItems: latestOpening,
      storageKey: LIST_KREDIT_AWAL_STORAGE_KEY,
      targetStorageKey: LIST_KREDIT_AWAL_STORAGE_KEY,
      prepend: false,
      onProgress,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorMessage:
          res.errorMessage || 'Gagal menyimpan & memverifikasi import List Kredit ke Firebase.',
      };
    }

    const nextOpening = res.updatedTargetItems;
    const totalKreditImported = res.taggedItems.reduce(
      (s, r) => s + (Number(r.jumlah) || 0),
      0
    );
    if (res.taggedItems.length > 0 || safeMode === 'replace') {
      void recordAuditLog({
        modul: 'Kredit',
        aksi: 'IMPORT',
        referensi: `${res.batchId} · ${fileName}`,
        ringkasanPerubahan: `Import ${res.taggedItems.length} Faktur Kredit Saldo Awal (Mode: ${safeMode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(totalKreditImported)})`,
      });
    }
    setSetoranList(latestSetoran);
    setOpeningKreditList(nextOpening);
    setPenagihanList(latestPenagihan);
    if (addedDivisiCount && addedDivisiCount > 0) {
      setMasterDivisi(loadMasterDivisi());
    }
    runSearchWithData(latestSetoran, nextOpening, latestPenagihan);

    const notes: string[] = [];
    if (res.verifiedFromServer) {
      notes.push(`terverifikasi ${res.verifiedCount}/${res.expectedCount} di server`);
    }
    if (skippedDuplicates > 0) notes.push(`${skippedDuplicates} duplikat dilewati`);
    if (addedDivisiCount && addedDivisiCount > 0) {
      notes.push(`${addedDivisiCount} divisi baru ditambahkan`);
    }
    const suffix = notes.length > 0 ? ` (${notes.join(' · ')})` : '';
    triggerNotice(
      `Berhasil mengimport ${res.taggedItems.length} faktur List Kredit Saldo Awal (${res.batchId})${suffix}.`
    );
    return { ok: true };
  };

  const handleDeleteOpeningKredit = (row: SetoranPengantaranItem) => {
    if (!canDeleteData || !row.deliveryId.startsWith('lka_')) return;
    const rawId = row.deliveryId.slice('lka_'.length);
    const updatedOpening = deleteOpeningKreditItem(rawId);
    setOpeningKreditList(updatedOpening);
    void recordAuditLog({
      modul: 'Kredit',
      aksi: 'HAPUS',
      referensi: `${row.noFaktur} (${row.namaToko})`,
      ringkasanPerubahan: `Faktur kredit saldo awal dihapus (Divisi: ${row.divisi}; Sisa Kredit: ${formatNominal(row.kredit)})`,
    });
    runSearchWithData(setoranList, updatedOpening, penagihanList);
    triggerNotice(`Data Saldo Awal kredit ${row.noFaktur} berhasil dihapus.`);
  };

  const handleResetFilters = () => {
    setStartDate('');
    setEndDate('');
    setSelectedPic('');
    setSelectedDivisi('');
    setNoFakturQuery('');
    setStatusFilter('aktif');
  };

  const handleExportExcel = () => {
    if (!hasSearched || reportRows.length === 0) return;
    exportListKreditToExcel(reportRows, appliedMeta);
  };

  const handlePrint = () => {
    if (!hasSearched || reportRows.length === 0) return;
    window.print();
  };

  const companyName = useMemo(() => {
    try {
      const saved = appStorageGetRaw(COMPANY_NAME_STORAGE_KEY);
      return saved && saved.trim() ? saved.trim() : DEFAULT_COMPANY_NAME;
    } catch {
      return DEFAULT_COMPANY_NAME;
    }
  }, []);

  const canExportOrPrint = hasSearched && reportRows.length > 0;

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman + Tombol Export Excel & Print */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">List Kredit</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {hasSearched ? (
              <>
                {reportRows.length} faktur kredit ditemukan
                <span aria-hidden="true" className="mx-1.5">·</span>
                Total Kredit Rp {formatNominal(totalKredit)}
              </>
            ) : (
              <>
                Sumber: Setoran Pengantaran &amp; Saldo Awal ({totalAvailableCreditCount} faktur kredit tercatat) · Klik Search untuk menampilkan laporan
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-4 h-4 shrink-0" />
              {notice}
            </span>
          )}

          {canEditOperational && (
            <>
              <button
                type="button"
                onClick={downloadListKreditTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                Template Excel
              </button>

              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!canExportOrPrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel (.xlsx)
          </button>

          <button
            type="button"
            onClick={handlePrint}
            disabled={!canExportOrPrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Print-only Header */}
      <div className="hidden print:block px-2 pb-4 border-b border-slate-300 mb-4">
        <div className="text-base font-bold text-slate-900">{companyName}</div>
        <div className="text-sm font-semibold text-slate-800 mt-0.5">
          Laporan List Kredit — SKPPF
        </div>
        <div className="text-xs text-slate-600 mt-1 tabular-nums">
          Periode Tgl Kredit:{' '}
          {appliedMeta.startDate || appliedMeta.endDate
            ? `${appliedMeta.startDate ? formatDateDDMMYYYY(appliedMeta.startDate) : 'Awal'} s/d ${appliedMeta.endDate ? formatDateDDMMYYYY(appliedMeta.endDate) : 'Akhir'}`
            : 'Semua Periode'}{' '}
          · PIC: {appliedMeta.pic || 'Semua PIC'} · Divisi: {appliedMeta.divisi || 'Semua Divisi'}
          {appliedMeta.noFaktur ? ` · No Faktur: ${appliedMeta.noFaktur}` : ''}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-4 print:p-0 print:overflow-visible">
        {/* 3. Form Filter Pencarian (4 baris berurutan + tombol Search) */}
        <div className="border border-slate-200 rounded-md bg-slate-50/50 p-4 shrink-0 no-print">
          <div className="max-w-2xl space-y-2.5">
            {/* 1. Tgl Kredit (Tanggal Awal S/d Tanggal Akhir) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lk-tgl-awal"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Tgl Kredit
              </label>
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <input
                  id="lk-tgl-awal"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  aria-label="Tanggal Awal Kredit"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>
                <input
                  id="lk-tgl-akhir"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  aria-label="Tanggal Akhir Kredit"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* 2. PIC */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lk-pic"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                PIC
              </label>
              <div className="sm:col-span-9">
                <select
                  id="lk-pic"
                  value={selectedPic}
                  onChange={(e) => setSelectedPic(e.target.value)}
                  className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua PIC</option>
                  {picOptions.map((pic) => (
                    <option key={pic} value={pic}>
                      {pic}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 3. Divisi (dari Master Data Setup) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lk-divisi"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Divisi
              </label>
              <div className="sm:col-span-9">
                <select
                  id="lk-divisi"
                  value={selectedDivisi}
                  onChange={(e) => setSelectedDivisi(e.target.value)}
                  className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua Divisi</option>
                  {masterDivisi.map((div) => (
                    <option key={div} value={div}>
                      {div}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 4. No Faktur (opsional) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lk-no-faktur"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                No Faktur
              </label>
              <div className="sm:col-span-9">
                <div className="relative w-full sm:w-72">
                  <input
                    id="lk-no-faktur"
                    type="text"
                    value={noFakturQuery}
                    onChange={(e) => setNoFakturQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSearch();
                      }
                    }}
                    placeholder="Cari nomor faktur (opsional)..."
                    className="w-full pl-3 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  {noFakturQuery && (
                    <button
                      type="button"
                      onClick={() => setNoFakturQuery('')}
                      aria-label="Hapus pencarian No Faktur"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* 5. Status Kredit */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lk-status"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Status
              </label>
              <div className="sm:col-span-9">
                <select
                  id="lk-status"
                  value={statusFilter}
                  onChange={(e) => {
                    const nextStatus = e.target.value as ListKreditStatusFilter;
                    setStatusFilter(nextStatus);
                    if (hasSearched) {
                      runSearchWithData(
                        setoranList,
                        openingKreditList,
                        penagihanList,
                        returFullMap,
                        nextStatus
                      );
                    }
                  }}
                  className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="aktif">
                    Aktif / Belum Lunas ({totalAvailableCreditCount})
                  </option>
                  <option value="retur_full">
                    Lunas (Retur Full) ({returFullCreditCount})
                  </option>
                  <option value="semua">
                    Semua ({totalAvailableCreditCount + returFullCreditCount})
                  </option>
                </select>
              </div>
            </div>

            {/* 6. Jembatan Lintas Cabang (khusus user dengan izin lintas cabang) */}
            {canToggleCrossBranch && (
              <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3 pt-1">
                <div className="sm:col-span-3 text-xs font-semibold text-slate-800">
                  Lintas Cabang
                </div>
                <div className="sm:col-span-9">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-violet-200 bg-violet-50/70 text-xs font-semibold text-violet-950 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showCrossBranchCredits}
                      onChange={(e) => {
                        const nextVal = e.target.checked;
                        setShowCrossBranchCredits(nextVal);
                        if (hasSearched) {
                          runSearchWithData(
                            setoranList,
                            openingKreditList,
                            penagihanList,
                            returFullMap,
                            undefined,
                            undefined,
                            undefined,
                            undefined,
                            nextVal
                          );
                        }
                      }}
                      className="w-4 h-4 rounded border-slate-400 text-violet-700 focus:ring-violet-600 cursor-pointer"
                    />
                    <ArrowLeftRight className="w-3.5 h-3.5 text-violet-700 shrink-0" />
                    Tampilkan Faktur Kredit Lintas Cabang ({otherBranchLabel})
                  </label>
                </div>
              </div>
            )}

            {/* Baris Tombol Search */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-3 pt-1.5">
              <div className="sm:col-span-3" />
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSearch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  Search
                </button>

                <button
                  type="button"
                  onClick={handleResetFilters}
                  disabled={!hasAnyFilterValue}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Filter
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 4. Tabel Laporan List Kredit (6 Kolom — tidak tampil sebelum Search diklik) */}
        {!hasSearched ? (
          <div className="flex-1 min-h-[200px] border border-dashed border-slate-300 rounded-md bg-slate-50/60 flex items-center justify-center p-8 text-center no-print">
            <div className="max-w-md">
              <p className="text-sm font-semibold text-slate-800 mb-1">
                Laporan List Kredit Belum Ditampilkan
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Atur filter <strong>Tgl Kredit</strong>, <strong>PIC</strong>, <strong>Divisi</strong>, atau <strong>No Faktur</strong> di atas (atau biarkan kosong untuk semua data kredit), lalu klik tombol <strong>Search</strong>.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white print:border-slate-400 print:overflow-visible">
            <table className="w-full text-sm border-collapse min-w-[820px] print:min-w-0">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-xs font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                    No Rekap
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                    No Faktur
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Nama Toko
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                    Jumlah
                  </th>
                  <th className="px-3 py-2.5 text-left whitespace-nowrap w-56">
                    Keterangan
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 text-[13px]">
                {reportRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-500">
                      <p className="text-sm font-medium text-slate-700 mb-1">
                        Tidak ada data kredit yang sesuai dengan kriteria pencarian.
                      </p>
                      <p className="text-xs text-slate-500">
                        Laporan ini hanya menampilkan faktur dari <strong>Setoran Pengantaran</strong> yang kolom <strong>Kredit</strong>-nya bernilai lebih dari 0.
                      </p>
                    </td>
                  </tr>
                ) : (
                  reportRows.map((row, idx) => (
                    <tr
                      key={row.deliveryId}
                      className={
                        idx % 2 === 1
                          ? 'bg-slate-50/50 hover:bg-blue-50/35'
                          : 'bg-white hover:bg-blue-50/35'
                      }
                    >
                      {/* 1. Divisi */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {row.divisi}
                      </td>

                      {/* 2. No Rekap */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {row.noRekap}
                      </td>

                      {/* 3. No Faktur */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-medium text-slate-900">
                            {row.noFaktur}
                          </span>
                          {row.isLintasCabang && (
                            <span className="inline-flex items-center gap-1 rounded bg-violet-50 border border-violet-200 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 whitespace-nowrap">
                              <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                              Lintas Cabang (Faktur {row.cabangAsal || (row.cabang === 'PS' ? 'MW' : 'PS')})
                            </span>
                          )}
                          {!row.isLintasCabang &&
                            showCrossBranchCredits &&
                            allowedOperationalBranches.length === 1 &&
                            row.resolvedCabang &&
                            !allowedOperationalBranches.includes(row.resolvedCabang) && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 whitespace-nowrap">
                                Cabang {row.resolvedCabang}
                              </span>
                            )}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                          Tgl Kredit: {formatDateDDMMYYYY(row.tglSetor)} · {row.pic}
                          {row.noTandaTerima ? ` · ${row.noTandaTerima}` : ''}
                        </div>
                      </td>

                      {/* 4. Nama Toko */}
                      <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                        {row.namaToko}
                      </td>

                      {/* 5. Jumlah (sisa kredit — Rp 0 apabila Lunas Retur Full) */}
                      <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        <div>{formatNominal(row.kredit)}</div>
                        {row.isLunasReturFull && row.originalKredit && row.originalKredit > 0 && (
                          <div className="text-[10px] font-normal text-slate-400">
                            Awal: {formatNominal(row.originalKredit)}
                          </div>
                        )}
                      </td>

                      {/* 6. Keterangan */}
                      <td className="px-3 py-2 text-slate-700">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-col items-start gap-0.5">
                            {row.isLunasReturFull && (
                              <span className="inline-flex items-center rounded bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-semibold text-rose-800 whitespace-nowrap">
                                Lunas (Retur Full)
                                {row.returFullDate
                                  ? ` · ${formatDateDDMMYYYY(row.returFullDate)}`
                                  : ''}
                              </span>
                            )}
                            <span>{row.ketPending || '-'}</span>
                          </div>
                          {canDeleteData && row.deliveryId.startsWith('lka_') && (
                            <button
                              type="button"
                              onClick={() => handleDeleteOpeningKredit(row)}
                              aria-label={`Hapus Saldo Awal kredit ${row.noFaktur}`}
                              title="Hapus Saldo Awal Kredit"
                              className="inline-flex items-center justify-center p-1 text-red-600 hover:text-red-800 hover:bg-red-50 rounded transition-colors cursor-pointer shrink-0 no-print"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* Baris Total Kredit di bagian bawah tabel */}
              <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
                <tr className="text-xs sm:text-sm">
                  <td colSpan={4} className="px-3 py-2.5 text-right border-r border-slate-200">
                    Total Kredit ({reportRows.length} Faktur)
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totalKredit)}
                  </td>
                  <td className="px-3 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {canEditOperational && isImportModalOpen && (
        <ImportListKreditModal
          existingItems={openingKreditList}
          existingSetoranFakturSet={existingSetoranKreditFakturSet}
          onClose={() => setIsImportModalOpen(false)}
          onImport={handleImportOpeningKredit}
        />
      )}
    </div>
  );
}
