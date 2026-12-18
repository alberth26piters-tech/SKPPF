import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Filter,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { SearchableCombobox } from '../../components/SearchableCombobox';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { DELIVERY_STORAGE_KEY, loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { loadPenjualanFromStorage, PENJUALAN_STORAGE_KEY } from '../../data/penjualanStorage';
import {
  deleteSetoranPengantaranByMuatanGroup,
  loadSetoranPengantaranFromStorage,
  loadSetoranRekapMapFromStorage,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
} from '../../data/setoranPengantaranStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { recordAuditLog } from '../../services/auditLogService';
import { DeliveryItem } from '../../types/delivery';
import { PenjualanItem } from '../../types/penjualan';
import { SetoranPengantaranItem, SetoranRekapMap } from '../../types/setoranPengantaran';
import { formatCabangShortLabel } from '../../utils/branchAccess';
import { syncDeliveryStatusesFromSetoran } from '../../utils/deliveryPendingSync';
import { exportSetoranMuatanPreviewToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, normalizeDateISO } from '../../utils/format';
import {
  buildSetoranMuatanSummaries,
  createPenjualanDivisiLookup,
  SetoranMuatanStatus,
  SetoranMuatanSummary,
} from '../../utils/setoranMuatan';
import { SetoranDetailPanel } from './SetoranDetailPanel';

interface LeftFilterState {
  startDate: string;
  endDate: string;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  status: '' | SetoranMuatanStatus;
}

const EMPTY_FILTERS: LeftFilterState = {
  startDate: '',
  endDate: '',
  pic: '',
  dTeam: '',
  rit: '',
  divisi: '',
  status: '',
};

interface SetoranPengantaranModuleProps {
  initialSelectedGroupKey?: string | null;
}

export function SetoranPengantaranModule({
  initialSelectedGroupKey,
}: SetoranPengantaranModuleProps = {}) {
  const {
    canDeleteData,
    homebaseCabang,
    allowedOperationalBranches,
    allowedKasList,
    canCrossBranchSetoran,
  } = useAuth();
  const [allowCrossBranch, setAllowCrossBranch] = useState<boolean>(false);
  const canToggleCrossBranch =
    canCrossBranchSetoran && allowedOperationalBranches.length === 1;
  // Live Delivery, Penjualan (for dynamic Kanvas linking) & saved Setoran data
  const [deliveryList, setDeliveryList] = useState<DeliveryItem[]>(() =>
    loadDeliveryFromStorage()
  );
  const [penjualanList, setPenjualanList] = useState(() => loadPenjualanFromStorage());
  const [savedSetoranMap, setSavedSetoranMap] = useState<Map<string, SetoranPengantaranItem>>(
    () => {
      const map = new Map<string, SetoranPengantaranItem>();
      loadSetoranPengantaranFromStorage().forEach((item) => {
        map.set(item.deliveryId, item);
      });
      return map;
    }
  );
  const [savedRekapMap, setSavedRekapMap] = useState<SetoranRekapMap>(() =>
    loadSetoranRekapMapFromStorage()
  );

  const divisiLookup = useMemo(
    () => createPenjualanDivisiLookup(penjualanList),
    [penjualanList]
  );

  // Draft vs Applied filters (initial load displays ALL delivery muatan groups automatically)
  const [draftFilters, setDraftFilters] = useState<LeftFilterState>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<LeftFilterState>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState<boolean>(true);

  // Pagination for left preview table (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Selected muatan group key for Right Panel (Master-Detail)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(
    () => initialSelectedGroupKey ?? null
  );
  const [isRightExpanded, setIsRightExpanded] = useState<boolean>(false);
  const [detailSyncVersion, setDetailSyncVersion] = useState<number>(0);
  const [confirmDeleteMuatan, setConfirmDeleteMuatan] = useState<SetoranMuatanSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedGroupKey) {
      setSelectedGroupKey(initialSelectedGroupKey);
      setIsRightExpanded(false);
    }
  }, [initialSelectedGroupKey]);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3500);
  };

  const refreshBackgroundData = useCallback(() => {
    setDeliveryList(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    const freshMap = new Map<string, SetoranPengantaranItem>();
    loadSetoranPengantaranFromStorage().forEach((item) => {
      freshMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(freshMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
  }, []);

  // Silent background refresh agar update dari PC/cabang lain tidak pernah mereset panel atau form aktif
  useBackgroundSync({
    isLocked: false,
    watchKeys: [
      DELIVERY_STORAGE_KEY,
      PENJUALAN_STORAGE_KEY,
      SETORAN_PENGANTARAN_STORAGE_KEY,
      SETORAN_REKAP_MAP_STORAGE_KEY,
    ],
    onSilentRefresh: refreshBackgroundData,
  });

  // All grouped muatan summaries — recalculated in real time whenever savedSetoranMap, savedRekapMap, or penjualanList changes
  const allMuatanSummaries = useMemo(
    () =>
      buildSetoranMuatanSummaries(
        deliveryList,
        savedSetoranMap,
        divisiLookup,
        penjualanList,
        savedRekapMap
      ),
    [deliveryList, savedSetoranMap, divisiLookup, penjualanList, savedRekapMap]
  );

  // Isolasi cabang (Poso PS vs Morowali MW) + Jembatan Lintas Cabang opsional
  const scopedMuatanSummaries = useMemo(() => {
    if (allowCrossBranch || allowedOperationalBranches.length >= 2) {
      return allMuatanSummaries;
    }
    return allMuatanSummaries.filter((row) => {
      if (allowedOperationalBranches.includes(row.cabang)) return true;
      return row.deliveryIds.some((id) => {
        const sp = savedSetoranMap.get(id);
        if (!sp) return false;
        if (sp.cabangPenyetor && allowedOperationalBranches.includes(sp.cabangPenyetor)) {
          return true;
        }
        return Boolean(sp.kas && allowedKasList.includes(sp.kas));
      });
    });
  }, [
    allMuatanSummaries,
    allowCrossBranch,
    allowedOperationalBranches,
    savedSetoranMap,
    allowedKasList,
  ]);

  // Cascading / Dependent Filter Options mengikuti rentang Tgl Muat & pilihan induk (PIC -> D Team -> Rit -> Divisi)
  const filterOptions = useMemo(() => {
    const normStart = normalizeDateISO(draftFilters.startDate);
    const normEnd = normalizeDateISO(draftFilters.endDate);
    const dateMatched = scopedMuatanSummaries.filter((row) => {
      const rowMuat = normalizeDateISO(row.tglMuat);
      if (normStart && rowMuat < normStart) return false;
      if (normEnd && rowMuat > normEnd) return false;
      return true;
    });

    const picSet = new Set<string>();
    dateMatched.forEach((row) => {
      if (row.pic?.trim()) picSet.add(row.pic.trim());
    });
    const pics = Array.from(picSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activePic =
      draftFilters.pic &&
      pics.some((p) => p.toLowerCase() === draftFilters.pic.trim().toLowerCase())
        ? draftFilters.pic.trim().toLowerCase()
        : '';

    const picMatched = activePic
      ? dateMatched.filter((row) => row.pic.trim().toLowerCase() === activePic)
      : dateMatched;

    const dTeamSet = new Set<string>();
    picMatched.forEach((row) => {
      if (row.dTeam?.trim()) dTeamSet.add(row.dTeam.trim());
    });
    const dTeams = Array.from(dTeamSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activeDTeam =
      draftFilters.dTeam &&
      dTeams.some((d) => d.toLowerCase() === draftFilters.dTeam.trim().toLowerCase())
        ? draftFilters.dTeam.trim().toLowerCase()
        : '';

    const dTeamMatched = activeDTeam
      ? picMatched.filter((row) => row.dTeam.trim().toLowerCase() === activeDTeam)
      : picMatched;

    const ritSet = new Set<string>();
    dTeamMatched.forEach((row) => {
      if (row.rit?.trim()) ritSet.add(row.rit.trim());
    });
    const rits = Array.from(ritSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    const activeRit =
      draftFilters.rit &&
      rits.some((r) => r.toLowerCase() === draftFilters.rit.trim().toLowerCase())
        ? draftFilters.rit.trim().toLowerCase()
        : '';

    const ritMatched = activeRit
      ? dTeamMatched.filter((row) => row.rit.trim().toLowerCase() === activeRit)
      : dTeamMatched;

    const divisiSet = new Set<string>();
    ritMatched.forEach((row) => {
      if (row.divisi?.trim()) divisiSet.add(row.divisi.trim());
    });
    const divisis = Array.from(divisiSet).sort((a, b) => a.localeCompare(b, 'id'));

    return { pics, dTeams, rits, divisis };
  }, [
    scopedMuatanSummaries,
    draftFilters.startDate,
    draftFilters.endDate,
    draftFilters.pic,
    draftFilters.dTeam,
    draftFilters.rit,
  ]);

  // Auto-reset filter anak jika nilai terpilih tidak lagi tersedia pada rentang tanggal / pilihan induk baru
  useEffect(() => {
    setDraftFilters((prev) => {
      let changed = false;
      const next = { ...prev };

      if (
        next.pic &&
        !filterOptions.pics.some((p) => p.toLowerCase() === next.pic.trim().toLowerCase())
      ) {
        next.pic = '';
        changed = true;
      }
      if (
        next.dTeam &&
        !filterOptions.dTeams.some((d) => d.toLowerCase() === next.dTeam.trim().toLowerCase())
      ) {
        next.dTeam = '';
        changed = true;
      }
      if (
        next.rit &&
        !filterOptions.rits.some((r) => r.toLowerCase() === next.rit.trim().toLowerCase())
      ) {
        next.rit = '';
        changed = true;
      }
      if (
        next.divisi &&
        !filterOptions.divisis.some((v) => v.toLowerCase() === next.divisi.trim().toLowerCase())
      ) {
        next.divisi = '';
        changed = true;
      }

      return changed ? next : prev;
    });
  }, [filterOptions]);

  // Filtered muatan list based on appliedFilters
  const filteredMuatan = useMemo(() => {
    const normStart = normalizeDateISO(appliedFilters.startDate);
    const normEnd = normalizeDateISO(appliedFilters.endDate);
    return scopedMuatanSummaries.filter((row) => {
      const rowMuat = normalizeDateISO(row.tglMuat);
      if (normStart && rowMuat < normStart) {
        return false;
      }
      if (normEnd && rowMuat > normEnd) {
        return false;
      }
      if (
        appliedFilters.pic &&
        row.pic.trim().toLowerCase() !== appliedFilters.pic.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        appliedFilters.dTeam &&
        row.dTeam.trim().toLowerCase() !== appliedFilters.dTeam.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        appliedFilters.rit &&
        row.rit.trim().toLowerCase() !== appliedFilters.rit.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        appliedFilters.divisi &&
        row.divisi.trim().toLowerCase() !== appliedFilters.divisi.trim().toLowerCase()
      ) {
        return false;
      }
      if (appliedFilters.status && row.status !== appliedFilters.status) {
        return false;
      }
      return true;
    });
  }, [scopedMuatanSummaries, appliedFilters]);

  const paginatedMuatan = useMemo(
    () => paginateItems(filteredMuatan, currentPage, pageSize),
    [filteredMuatan, currentPage, pageSize]
  );

  // Live totals across filtered muatan rows
  const summaryTotals = useMemo(() => {
    const acc = {
      totalMuatan: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
      selesaiCount: 0,
      selesaiPendingCount: 0,
      belumSelesaiCount: 0,
    };

    filteredMuatan.forEach((r) => {
      acc.totalMuatan += r.totalMuatan;
      acc.pending += r.pending;
      acc.retur += r.retur;
      acc.kredit += r.kredit;
      acc.tunai += r.tunai;
      acc.transfer += r.transfer;
      acc.cek += r.cek;
      acc.aje += r.aje;
      acc.saldo += r.saldo;
      if (r.status === 'Selesai') acc.selesaiCount += 1;
      else if (r.status === 'Selesai (Ada Pending)') acc.selesaiPendingCount += 1;
      else acc.belumSelesaiCount += 1;
    });

    return acc;
  }, [filteredMuatan]);

  // Always derive the active selectedMuatan from live allMuatanSummaries so right-panel badge/totals stay in sync
  const selectedMuatan: SetoranMuatanSummary | null = useMemo(() => {
    if (!selectedGroupKey) return null;
    return allMuatanSummaries.find((m) => m.groupKey === selectedGroupKey) ?? null;
  }, [allMuatanSummaries, selectedGroupKey]);

  const hasActiveFilter = Boolean(
    appliedFilters.startDate ||
      appliedFilters.endDate ||
      appliedFilters.pic ||
      appliedFilters.dTeam ||
      appliedFilters.rit ||
      appliedFilters.divisi ||
      appliedFilters.status
  );

  const handleApplyFilter = (e: FormEvent) => {
    e.preventDefault();
    // Refresh delivery, penjualan (Kanvas) & setoran from localStorage on Search to ensure freshest data
    setDeliveryList(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    const freshMap = new Map<string, SetoranPengantaranItem>();
    loadSetoranPengantaranFromStorage().forEach((item) => {
      freshMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(freshMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setAppliedFilters({ ...draftFilters });
    setCurrentPage(1);
  };

  const handleResetFilter = () => {
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setCurrentPage(1);
  };

  const handleExportPreview = () => {
    if (filteredMuatan.length === 0) return;
    exportSetoranMuatanPreviewToExcel(filteredMuatan, appliedFilters);
    triggerNotice(`${filteredMuatan.length} ringkasan muatan berhasil diexport ke Excel.`);
  };

  const handleSelectMuatan = (muatan: SetoranMuatanSummary) => {
    setSelectedGroupKey(muatan.groupKey);
  };

  const handleDetailSaved = (allSavedRows: SetoranPengantaranItem[], savedCount: number) => {
    const nextMap = new Map<string, SetoranPengantaranItem>();
    allSavedRows.forEach((item) => {
      nextMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(nextMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setDeliveryList(loadDeliveryFromStorage());
    triggerNotice(
      `Setoran ${savedCount} faktur berhasil disimpan — rekap muatan & status Delivery otomatis diperbarui.`
    );
  };

  const handleDetailRowDeleted = (allSavedRows: SetoranPengantaranItem[], message: string) => {
    const nextMap = new Map<string, SetoranPengantaranItem>();
    allSavedRows.forEach((item) => {
      nextMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(nextMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setDeliveryList(loadDeliveryFromStorage());
    triggerNotice(message);
  };

  const handleDetailPenjualanUpdated = (allPenjualan: PenjualanItem[], message: string) => {
    setPenjualanList(allPenjualan);
    triggerNotice(message);
  };

  const handleDetailDeliveryLinked = (
    updatedDeliveries: DeliveryItem[],
    updatedPenjualan: PenjualanItem[],
    message: string
  ) => {
    setDeliveryList(updatedDeliveries);
    setPenjualanList(updatedPenjualan);
    const freshMap = new Map<string, SetoranPengantaranItem>();
    loadSetoranPengantaranFromStorage().forEach((item) => {
      freshMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(freshMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());
    setDetailSyncVersion((v) => v + 1);
    triggerNotice(message);
  };

  const handleConfirmDeleteGroupSetoran = () => {
    if (!canDeleteData || !confirmDeleteMuatan) return;
    const { remaining, removedCount } = deleteSetoranPengantaranByMuatanGroup(
      confirmDeleteMuatan.deliveryIds,
      confirmDeleteMuatan
    );
    const { deliveries: syncedDeliveries } = syncDeliveryStatusesFromSetoran(remaining);
    setDeliveryList(syncedDeliveries);

    const nextMap = new Map<string, SetoranPengantaranItem>();
    remaining.forEach((item) => {
      nextMap.set(item.deliveryId, item);
    });
    setSavedSetoranMap(nextMap);
    setSavedRekapMap(loadSetoranRekapMapFromStorage());

    if (selectedGroupKey === confirmDeleteMuatan.groupKey) {
      setDetailSyncVersion((v) => v + 1);
    }

    if (removedCount > 0) {
      void recordAuditLog({
        modul: 'Setoran Pengantaran',
        aksi: 'HAPUS',
        referensi: `${confirmDeleteMuatan.pic} · ${confirmDeleteMuatan.rit} · ${confirmDeleteMuatan.divisi} (${formatDateDDMMYYYY(confirmDeleteMuatan.tglMuat)})`,
        ringkasanPerubahan: `Seluruh setoran muatan dihapus (${removedCount} faktur; Total Nilai Muatan: ${formatNominal(confirmDeleteMuatan.totalMuatan)})`,
      });
    }

    triggerNotice(
      `Seluruh setoran (${removedCount} faktur) untuk ${confirmDeleteMuatan.pic} (${confirmDeleteMuatan.rit} · ${confirmDeleteMuatan.divisi}) berhasil dihapus.`
    );
    setConfirmDeleteMuatan(null);
  };

  const isDetailOpen = Boolean(selectedMuatan);

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* Page Header */}
      <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Setoran - Setoran Pengantaran
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredMuatan.length} muatan Delivery
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="text-emerald-700 font-medium">
              {summaryTotals.selesaiCount} Selesai
            </span>
            {summaryTotals.selesaiPendingCount > 0 && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span className="text-amber-700 font-medium">
                  {summaryTotals.selesaiPendingCount} Selesai (Ada Pending)
                </span>
              </>
            )}
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span
              className={
                summaryTotals.belumSelesaiCount > 0
                  ? 'text-red-700 font-medium'
                  : 'text-slate-500'
              }
            >
              {summaryTotals.belumSelesaiCount} Belum Selesai
            </span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span
              className={
                summaryTotals.saldo <= 0
                  ? 'text-emerald-700 font-semibold'
                  : 'text-red-700 font-semibold'
              }
            >
              Total Saldo Rp {formatNominal(summaryTotals.saldo)}
            </span>
          </p>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* 2-Panel Master-Detail Workspace */}
      <div className="flex-1 flex min-h-0 relative">
        {/* BAGIAN KIRI: Panel Monitoring & List Preview Muatan Delivery */}
        <section
          aria-label="Panel Monitoring Muatan Delivery"
          className={`flex flex-col min-h-0 min-w-0 bg-white transition-all ${
            isDetailOpen && isRightExpanded
              ? 'hidden'
              : isDetailOpen
                ? 'w-full xl:w-[40%] xl:border-r xl:border-slate-300'
                : 'w-full'
          }`}
        >
          <div className="flex-1 flex flex-col min-h-0 p-3.5 sm:p-4 space-y-2.5 overflow-y-auto">
            {/* Form Filter (Ringkas — Grid 2/3 Kolom agar tabel di bawah tetap lega) */}
            <div className="relative z-20 border border-slate-200 rounded-md bg-slate-50/60 shrink-0">
              <div className="px-3 py-1.5 border-b border-slate-200 bg-slate-100/70 rounded-t-md flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Filter className="w-3.5 h-3.5 text-slate-600" />
                  Filter Muatan Delivery
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  {canToggleCrossBranch && (
                    <label className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50/80 text-[11px] font-semibold text-indigo-900 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allowCrossBranch}
                        onChange={(e) => {
                          setAllowCrossBranch(e.target.checked);
                          setCurrentPage(1);
                        }}
                        className="w-3.5 h-3.5 rounded border-indigo-300 text-indigo-700 focus:ring-indigo-600 cursor-pointer"
                      />
                      <ArrowLeftRight className="w-3 h-3 text-indigo-700" />
                      <span>Tarik Faktur Lintas Cabang (PS / MW)</span>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowFilters((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                  {showFilters ? (
                    <>
                      Sembunyikan
                      <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      Tampilkan Filter
                      <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                  </button>
                </div>
              </div>

              {showFilters && (
                <form onSubmit={handleApplyFilter} className="p-2.5 space-y-2">
                  {/* Baris 1: Tgl Muat + Status */}
                  <div
                    className={`grid gap-2 ${
                      isDetailOpen ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 md:grid-cols-3'
                    }`}
                  >
                    {/* 1. Tgl Muat (Tanggal Awal S/d Tanggal Akhir) */}
                    <div
                      className={`flex flex-col gap-1 ${
                        isDetailOpen ? 'sm:col-span-2' : 'md:col-span-2'
                      }`}
                    >
                      <label
                        htmlFor="sp-filter-start-date"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        Tgl Muat
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          id="sp-filter-start-date"
                          type="date"
                          value={draftFilters.startDate}
                          onChange={(e) =>
                            setDraftFilters((prev) => ({ ...prev, startDate: e.target.value }))
                          }
                          aria-label="Tanggal Awal Tgl Muat"
                          className="flex-1 min-w-[125px] px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                        <span className="text-[11px] font-medium text-slate-500 shrink-0">S/d</span>
                        <input
                          id="sp-filter-end-date"
                          type="date"
                          value={draftFilters.endDate}
                          onChange={(e) =>
                            setDraftFilters((prev) => ({ ...prev, endDate: e.target.value }))
                          }
                          aria-label="Tanggal Akhir Tgl Muat"
                          className="flex-1 min-w-[125px] px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </div>
                    </div>

                    {/* 2. Status */}
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="sp-filter-status"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        Status
                      </label>
                      <select
                        id="sp-filter-status"
                        value={draftFilters.status}
                        onChange={(e) =>
                          setDraftFilters((prev) => ({
                            ...prev,
                            status: e.target.value as '' | SetoranMuatanStatus,
                          }))
                        }
                        className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      >
                        <option value="">Semua Status</option>
                        <option value="Belum Selesai">Belum Selesai</option>
                        <option value="Selesai">Selesai</option>
                        <option value="Selesai (Ada Pending)">Selesai (Ada Pending)</option>
                      </select>
                    </div>
                  </div>

                  {/* Baris 2: PIC, D Team, Rit, Divisi (Grid 2-4 Kolom Ringkas) */}
                  <div
                    className={`grid gap-2 ${
                      isDetailOpen
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                    }`}
                  >
                    {/* 3. PIC */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <label
                        htmlFor="sp-filter-pic"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        PIC
                      </label>
                      <SearchableCombobox
                        id="sp-filter-pic"
                        value={draftFilters.pic}
                        options={filterOptions.pics}
                        onChange={(val) =>
                          setDraftFilters((prev) => ({ ...prev, pic: val }))
                        }
                        allLabel="Semua PIC"
                        ariaLabel="Filter PIC"
                        compact
                        className="w-full"
                        emptyMessage="Tidak ada PIC pada rentang Tgl Muat ini"
                      />
                    </div>

                    {/* 4. D Team */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <label
                        htmlFor="sp-filter-dteam"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        D Team
                      </label>
                      <SearchableCombobox
                        id="sp-filter-dteam"
                        value={draftFilters.dTeam}
                        options={filterOptions.dTeams}
                        onChange={(val) =>
                          setDraftFilters((prev) => ({ ...prev, dTeam: val }))
                        }
                        allLabel="Semua D Team"
                        ariaLabel="Filter D Team"
                        compact
                        className="w-full"
                        emptyMessage="Tidak ada D Team pada filter ini"
                      />
                    </div>

                    {/* 5. Rit */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <label
                        htmlFor="sp-filter-rit"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        Rit
                      </label>
                      <SearchableCombobox
                        id="sp-filter-rit"
                        value={draftFilters.rit}
                        options={filterOptions.rits}
                        onChange={(val) =>
                          setDraftFilters((prev) => ({ ...prev, rit: val }))
                        }
                        allLabel="Semua Rit"
                        ariaLabel="Filter Rit"
                        compact
                        className="w-full"
                        emptyMessage="Tidak ada Rit pada filter ini"
                      />
                    </div>

                    {/* 6. Divisi */}
                    <div className="flex flex-col gap-1 min-w-0">
                      <label
                        htmlFor="sp-filter-divisi"
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        Divisi
                      </label>
                      <SearchableCombobox
                        id="sp-filter-divisi"
                        value={draftFilters.divisi}
                        options={filterOptions.divisis}
                        onChange={(val) =>
                          setDraftFilters((prev) => ({ ...prev, divisi: val }))
                        }
                        allLabel="Semua Divisi"
                        ariaLabel="Filter Divisi"
                        compact
                        className="w-full"
                        emptyMessage="Tidak ada Divisi pada filter ini"
                      />
                    </div>
                  </div>

                  {/* Action Buttons Below Filter: Search + Reset + Export */}
                  <div className="pt-1.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Search
                      </button>

                      {hasActiveFilter && (
                        <button
                          type="button"
                          onClick={handleResetFilter}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                          Reset
                        </button>
                      )}

                      <span className="text-[11px] text-slate-500 hidden sm:inline">
                        Klik nama <strong>PIC</strong> pada tabel untuk membuka panel pelunasan
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handleExportPreview}
                      disabled={filteredMuatan.length === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Tabel List Preview Muatan (16 Kolom) */}
            <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
              <table className="w-full text-xs border-collapse min-w-[1540px]">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="font-semibold">
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      Tgl Muat
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[130px]">
                      PIC
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      D Team
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-20">
                      Rit
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      Divisi
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-300 whitespace-nowrap w-28">
                      Total Muatan
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Pending
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Retur
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Kredit
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Tunai
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Transfer
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Cek
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                      Aje
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-28">
                      Saldo
                    </th>
                    <th
                      className={`px-2.5 py-2.5 text-center whitespace-nowrap w-32 ${
                        canDeleteData ? 'border-r border-slate-200' : ''
                      }`}
                    >
                      Status
                    </th>
                    {canDeleteData && (
                      <th className="px-2.5 py-2.5 text-center whitespace-nowrap w-32">Aksi</th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {filteredMuatan.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canDeleteData ? 16 : 15}
                        className="px-6 py-14 text-center text-slate-500"
                      >
                        <p className="text-sm font-semibold text-slate-700 mb-1">
                          {allMuatanSummaries.length === 0
                            ? 'Belum ada data muatan dari modul Delivery.'
                            : 'Tidak ada muatan yang cocok dengan filter aktif.'}
                        </p>
                        <p className="text-xs text-slate-500 max-w-md mx-auto">
                          {allMuatanSummaries.length === 0
                            ? 'Input atau import jadwal muatan di menu Delivery terlebih dahulu agar muncul otomatis di daftar ini.'
                            : 'Ubah pilihan filter di atas atau klik Reset untuk melihat seluruh daftar muatan.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    paginatedMuatan.map((row, idx) => {
                      const isSelected = selectedGroupKey === row.groupKey;
                      const isSelesai = row.status === 'Selesai';
                      const isSelesaiPending = row.status === 'Selesai (Ada Pending)';

                      return (
                        <tr
                          key={row.groupKey}
                          onClick={() => handleSelectMuatan(row)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/90 hover:bg-blue-100/70'
                              : idx % 2 === 1
                                ? 'bg-slate-50/50 hover:bg-blue-50/40'
                                : 'bg-white hover:bg-blue-50/40'
                          }`}
                        >
                          {/* 1. Tgl Muat */}
                          <td className="px-2.5 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-800">
                            {row.tglMuat ? formatDateDDMMYYYY(row.tglMuat) : '-'}
                          </td>

                          {/* 2. PIC (Link Interaktif) */}
                          <td className="px-2.5 py-2.5 border-r border-slate-200 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectMuatan(row);
                                }}
                                className="text-left font-semibold text-blue-700 hover:text-blue-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded cursor-pointer"
                              >
                                {row.pic}
                              </button>
                              <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                                ({row.invoiceCount})
                              </span>
                              <span
                                className={`inline-block px-1 py-0.2 text-[9px] font-bold uppercase tracking-wide rounded border ${
                                  row.cabang === 'MW'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-sky-50 text-sky-800 border-sky-200'
                                }`}
                                title={`Cabang asal muatan: ${formatCabangShortLabel(row.cabang)}`}
                              >
                                {row.cabang}
                              </span>
                            </div>
                            {(row.hasLintasCabang ||
                              (homebaseCabang !== 'ALL' && row.cabang !== homebaseCabang)) && (
                              <div className="mt-0.5 flex items-center gap-1">
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wide rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  <ArrowLeftRight className="w-2.5 h-2.5" />
                                  {row.hasLintasCabang
                                    ? 'Setoran Lintas Cabang'
                                    : `Lintas Cabang (Asal ${row.cabang})`}
                                </span>
                              </div>
                            )}
                            {row.isKanvas && row.kanvasCode && (
                              <div className="mt-0.5 flex items-center gap-1">
                                <span className="inline-block px-1 py-0.2 text-[9px] font-bold uppercase tracking-wide rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                  Kanvas
                                </span>
                                <span className="text-[11px] font-mono font-medium text-indigo-900">
                                  {row.kanvasCode}
                                </span>
                              </div>
                            )}
                            {(row.fakturMenyusulCount ?? 0) > 0 && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                <span className="inline-block px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide rounded bg-amber-100 text-amber-900 border border-amber-300">
                                  FAKTUR MENYUSUL ({row.fakturMenyusulCount})
                                </span>
                                {row.fakturMenyusulPreview && row.fakturMenyusulPreview.length > 0 && (
                                  <span
                                    className="text-[10px] text-amber-800 truncate max-w-[160px]"
                                    title={row.fakturMenyusulPreview.join(', ')}
                                  >
                                    {row.fakturMenyusulPreview[0]}
                                    {row.fakturMenyusulPreview.length > 1
                                      ? ` +${row.fakturMenyusulPreview.length - 1}`
                                      : ''}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          {/* 3. D Team */}
                          <td className="px-2.5 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.dTeam}
                          </td>

                          {/* 4. Rit */}
                          <td className="px-2.5 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-700">
                            {row.rit}
                          </td>

                          {/* 5. Divisi */}
                          <td className="px-2.5 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800 font-medium">
                            {row.divisi}
                          </td>

                          {/* 6. Total Muatan */}
                          <td className="px-2.5 py-2.5 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(row.totalMuatan)}
                          </td>

                          {/* 7. Pending */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.pending > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.pending)}
                          </td>

                          {/* 8. Retur */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.retur > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.retur)}
                          </td>

                          {/* 9. Kredit */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.kredit > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.kredit)}
                          </td>

                          {/* 10. Tunai */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.tunai > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.tunai)}
                          </td>

                          {/* 11. Transfer */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.transfer > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.transfer)}
                          </td>

                          {/* 12. Cek */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.cek > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.cek)}
                          </td>

                          {/* 13. Aje */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                              row.aje < 0
                                ? 'text-red-700 font-medium'
                                : row.aje > 0
                                  ? 'text-slate-900 font-medium'
                                  : 'text-slate-400'
                            }`}
                          >
                            {formatNominal(row.aje)}
                          </td>

                          {/* 14. Saldo */}
                          <td
                            className={`px-2.5 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                              row.saldo <= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {formatNominal(row.saldo)}
                          </td>

                          {/* 15. Status */}
                          <td
                            className={`px-2.5 py-2.5 text-center whitespace-nowrap ${
                              canDeleteData ? 'border-r border-slate-200' : ''
                            }`}
                          >
                            {row.isAllMerged ? (
                              <span
                                title={`Seluruh pengiriman pada muatan ini digabungkan ke faktur ${row.mergedFakturRefs?.join(', ') || '-'}`}
                                className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border bg-emerald-50 text-emerald-800 border-emerald-200"
                              >
                                Selesai (Gabungan {row.mergedFakturRefs?.[0] || ''})
                              </span>
                            ) : (row.fakturMenyusulCount ?? 0) > 0 ? (
                              <span
                                title="Status tetap Belum Selesai hingga seluruh pengiriman Faktur Menyusul ditautkan ke faktur resmi"
                                className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border bg-amber-100 text-amber-900 border-amber-300"
                              >
                                Belum Selesai
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                  isSelesai
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : isSelesaiPending
                                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                                      : 'bg-red-50 text-red-700 border-red-200'
                                }`}
                              >
                                {row.status}
                              </span>
                            )}
                          </td>

                          {/* 16. Aksi: Hapus Setoran satu kelompok muatan (Administrator only) */}
                          {canDeleteData && (
                            <td className="px-2.5 py-2 text-center whitespace-nowrap">
                              {row.savedSetoranCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteMuatan(row);
                                  }}
                                  title={`Hapus seluruh setoran (${row.savedSetoranCount} faktur) untuk ${row.pic}`}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="w-3 h-3 shrink-0" />
                                  Hapus Setoran
                                </button>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Baris Total di Bawah Tabel List Preview */}
                <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={5} className="px-2.5 py-2.5 text-right border-r border-slate-200">
                      Total ({filteredMuatan.length} Muatan)
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.totalMuatan)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.pending)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.retur)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.kredit)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.tunai)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.transfer)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.cek)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summaryTotals.aje)}
                    </td>
                    <td
                      className={`px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap ${
                        summaryTotals.saldo <= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatNominal(summaryTotals.saldo)}
                    </td>
                    <td colSpan={canDeleteData ? 2 : 1} className="px-2.5 py-2.5" />
                  </tr>
                </tfoot>
              </table>
            </div>

            <TablePagination
              totalItems={filteredMuatan.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
            />
          </div>
        </section>

        {/* BAGIAN KANAN: Panel Pelunasan Faktur (Terbuka Setelah PIC Diklik) */}
        {selectedMuatan && (
          <>
            {/* Backdrop only on < xl screens where panel slides over */}
            <div
              className="xl:hidden fixed inset-0 z-40 bg-slate-900/45"
              onClick={() => {
                setSelectedGroupKey(null);
                setIsRightExpanded(false);
              }}
              aria-hidden="true"
            />

            <aside
              aria-label="Panel Pelunasan Faktur Pengantaran"
              className={`fixed inset-y-0 right-0 z-50 w-full max-w-[95vw] h-full bg-white shadow-2xl border-l border-slate-300 flex flex-col min-h-0 min-w-0 xl:static xl:inset-auto xl:z-auto xl:h-auto xl:min-h-full xl:max-w-none xl:shadow-none xl:border-l-0 ${
                isRightExpanded ? 'xl:w-full' : 'xl:w-[60%]'
              }`}
            >
              <SetoranDetailPanel
                selectedMuatan={selectedMuatan}
                divisiLookup={divisiLookup}
                isExpanded={isRightExpanded}
                syncVersion={detailSyncVersion}
                onToggleExpand={() => setIsRightExpanded((prev) => !prev)}
                onClose={() => {
                  setSelectedGroupKey(null);
                  setIsRightExpanded(false);
                }}
                onSaved={handleDetailSaved}
                onSetoranDeleted={handleDetailRowDeleted}
                onPenjualanUpdated={handleDetailPenjualanUpdated}
                onDeliveryLinked={handleDetailDeliveryLinked}
              />
            </aside>
          </>
        )}
      </div>

      {/* Dialog Konfirmasi Hapus Setoran Satu Kelompok Muatan (Administrator only) */}
      {canDeleteData && confirmDeleteMuatan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-group-setoran-title"
        >
          <div className="bg-white border border-red-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
              <h4
                id="confirm-delete-group-setoran-title"
                className="text-sm font-bold text-red-900"
              >
                Konfirmasi Hapus Setoran Muatan
              </h4>
              <button
                type="button"
                onClick={() => setConfirmDeleteMuatan(null)}
                aria-label="Tutup dialog"
                className="p-1 text-red-700 hover:text-red-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                Hapus seluruh data Setoran Pengantaran untuk kelompok muatan ini?
              </p>
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div>
                  <span className="text-slate-500">Tgl Muat:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {confirmDeleteMuatan.tglMuat
                      ? formatDateDDMMYYYY(confirmDeleteMuatan.tglMuat)
                      : '-'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">PIC / D Team:</span>{' '}
                  <span className="font-semibold text-slate-900">
                    {confirmDeleteMuatan.pic} / {confirmDeleteMuatan.dTeam}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Rit / Divisi:</span>{' '}
                  <span className="font-semibold text-slate-900">
                    {confirmDeleteMuatan.rit} · {confirmDeleteMuatan.divisi}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Record Setoran Tersimpan:</span>{' '}
                  <span className="font-mono font-semibold text-red-700">
                    {confirmDeleteMuatan.savedSetoranCount} faktur
                  </span>
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Data Delivery tetap tersimpan, namun seluruh nominal pelunasan (Pending, Retur,
                Kredit, Tunai, Transfer, Cek, Aje) untuk muatan ini akan dihapus sehingga status
                kembali <strong>Belum Selesai</strong>.
              </p>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteMuatan(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGroupSetoran}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Ya, Hapus Setoran
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
