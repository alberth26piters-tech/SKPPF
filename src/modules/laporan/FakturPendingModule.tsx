import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  loadFakturPendingStatusMap,
  upsertFakturPendingStatus,
} from '../../data/fakturPendingStorage';
import { executeVerifiedModuleImport } from '../../data/importHistoryStorage';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import {
  deleteOpeningPendingItem,
  loadOpeningPendingItems,
  OpeningPendingItem,
  updateOpeningPendingItem,
} from '../../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { appStorageGetRaw } from '../../services/appStorage';
import { buildFieldDiffSummary, recordAuditLog } from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  FakturPendingManualStatus,
  FakturPendingRow,
  FakturPendingStatus,
  FakturPendingStatusRecord,
} from '../../types/fakturPending';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { isExactBranchMatch, resolveExactRecordCabang } from '../../utils/branchAccess';
import {
  buildResolvedFakturPendingRows,
  loadReturFullLookup,
} from '../../utils/deliveryPendingSync';
import { exportFakturPendingToExcel } from '../../utils/excelFakturPending';
import {
  downloadFakturPendingTemplate,
  makeOpeningFakturKey,
} from '../../utils/excelOpeningBalance';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { FAKTUR_PENDING_AWAL_STORAGE_KEY } from '../../utils/laporanLK';
import { ImportFakturPendingModal } from './ImportFakturPendingModal';

type StatusTab = FakturPendingStatus | 'Semua';

interface RowEditDraft {
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  status: FakturPendingManualStatus;
}

const PENDING_ROW_AUDIT_FIELDS: AuditFieldDef<RowEditDraft>[] = [
  { key: 'status', label: 'Status', type: 'text' },
  { key: 'keteranganPending', label: 'Keterangan Pending', type: 'text' },
  { key: 'keteranganBarang', label: 'Keterangan Barang', type: 'text' },
  { key: 'ketJumlahPending', label: 'Ket Jumlah Pending', type: 'text' },
];

interface FakturPendingModuleProps {
  initialSearchQuery?: string;
}

function formatReloadTeamLabel(dTeam: string, rit?: string): string {
  const cleanTeam = (dTeam || '').trim();
  const cleanRit = (rit || '').trim();
  if (cleanTeam && cleanTeam !== '-' && cleanRit) {
    if (cleanTeam.toLowerCase().includes(cleanRit.toLowerCase())) return cleanTeam;
    return `${cleanTeam} (${cleanRit})`;
  }
  return cleanTeam || '-';
}

function getEffectiveTglFaktur(row: FakturPendingRow): string {
  return (row.tglFaktur || '').trim() || (row.tglSetor || '').trim();
}

function formatPeriodeLabel(startDate: string, endDate: string): string {
  if (startDate && endDate) {
    return `${formatDateDDMMYYYY(startDate)} s/d ${formatDateDDMMYYYY(endDate)}`;
  }
  if (startDate) {
    return `Mulai ${formatDateDDMMYYYY(startDate)}`;
  }
  if (endDate) {
    return `Sampai ${formatDateDDMMYYYY(endDate)}`;
  }
  return 'Semua Periode';
}

export function FakturPendingModule({ initialSearchQuery }: FakturPendingModuleProps) {
  const { canEditOperational, canDeleteData, allowedOperationalBranches } = useAuth();
  const [deliveryList, setDeliveryList] = useState(() => loadDeliveryFromStorage());
  const [penjualanList, setPenjualanList] = useState(() => loadPenjualanFromStorage());
  const [setoranList, setSetoranList] = useState(() => loadSetoranPengantaranFromStorage());
  const [openingPendingList, setOpeningPendingList] = useState<OpeningPendingItem[]>(() =>
    loadOpeningPendingItems()
  );
  const [returFull, setReturFull] = useState(() => loadReturFullLookup());
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [statusMap, setStatusMap] = useState<Record<string, FakturPendingStatusRecord>>(() =>
    loadFakturPendingStatusMap()
  );
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // Per-row inline Edit / Save state
  const [editingDrafts, setEditingDrafts] = useState<Record<string, RowEditDraft>>({});
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusTab>('Masih Pending');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>(() => initialSearchQuery ?? '');

  useEffect(() => {
    if (initialSearchQuery && initialSearchQuery.trim()) {
      setSearchQuery(initialSearchQuery.trim());
      setStatusFilter('Masih Pending');
      setSelectedDivisi('');
      setStartDate('');
      setEndDate('');
    }
  }, [initialSearchQuery]);

  // Keep local state synchronized silently unless inline row edits or import modal are open
  const handleCloudSync = useCallback(() => {
    setDeliveryList(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setSetoranList(loadSetoranPengantaranFromStorage());
    setOpeningPendingList(loadOpeningPendingItems());
    setReturFull(loadReturFullLookup());
    setMasterDivisi(loadMasterDivisi());
    setStatusMap(loadFakturPendingStatusMap());
  }, []);

  const hasActiveInlineEdits = Object.keys(editingDrafts).length > 0;
  const { hasBackgroundUpdate, clearBackgroundUpdate } = useBackgroundSync({
    isLocked: isImportModalOpen || hasActiveInlineEdits,
    onSilentRefresh: handleCloudSync,
  });

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const posoMwByFaktur = useMemo(() => {
    const map = new Map<string, string>();
    penjualanList.forEach((p) => {
      const key = (p.noFaktur || '').trim().toLowerCase();
      if (key && p.posoMw?.trim()) map.set(key, p.posoMw.trim());
    });
    deliveryList.forEach((d) => {
      const key = (d.noFaktur || '').trim().toLowerCase();
      if (key && d.posoMw?.trim() && !map.has(key)) map.set(key, d.posoMw.trim());
    });
    openingPendingList.forEach((op) => {
      const key = (op.noFaktur || '').trim().toLowerCase();
      if (key && op.posoMw?.trim() && !map.has(key)) map.set(key, op.posoMw.trim());
    });
    return map;
  }, [penjualanList, deliveryList, openingPendingList]);

  // Build resolved Pending rows with automatic Delivery re-load & Setoran settlement detection
  const allPendingRows = useMemo<FakturPendingRow[]>(() => {
    const resolved = buildResolvedFakturPendingRows({
      deliveries: deliveryList,
      setoranList,
      penjualanList,
      openingPendingList,
      pendingStatusMap: statusMap,
      returFull,
    });
    if (allowedOperationalBranches.length >= 2) return resolved;
    return resolved.filter((row) => {
      const cabang = resolveExactRecordCabang({
        posoMw: posoMwByFaktur.get((row.noFaktur || '').trim().toLowerCase()),
        divisi: row.divisi,
      });
      return isExactBranchMatch(cabang, allowedOperationalBranches);
    });
  }, [
    deliveryList,
    setoranList,
    penjualanList,
    openingPendingList,
    statusMap,
    returFull,
    allowedOperationalBranches,
    posoMwByFaktur,
  ]);

  const existingSetoranPendingFakturSet = useMemo(() => {
    const set = new Set<string>();
    setoranList.forEach((row) => {
      if ((Number(row.pending) || 0) > 0) {
        const key = makeOpeningFakturKey(row.noFaktur);
        if (key) set.add(key);
      }
    });
    return set;
  }, [setoranList]);

  const hasPeriodFilter = Boolean(startDate || endDate);

  // Counts per 4 status tabs (respecting active Divisi + Periode filter)
  const countsByStatus = useMemo(() => {
    let masihPending = 0;
    let dalamPengantaran = 0;
    let selesai = 0;

    allPendingRows.forEach((row) => {
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return;
      }

      if (startDate || endDate) {
        const effDate = getEffectiveTglFaktur(row);
        if (!effDate) return;
        if (startDate && effDate < startDate) return;
        if (endDate && effDate > endDate) return;
      }

      if (row.status === 'Selesai') {
        selesai += 1;
      } else if (row.status === 'Dalam Pengantaran') {
        dalamPengantaran += 1;
      } else {
        masihPending += 1;
      }
    });

    return {
      masihPending,
      dalamPengantaran,
      selesai,
      semua: masihPending + dalamPengantaran + selesai,
    };
  }, [allPendingRows, selectedDivisi, startDate, endDate]);

  // Filtered rows for display
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return allPendingRows.filter((row) => {
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return false;
      }

      if (startDate || endDate) {
        const effDate = getEffectiveTglFaktur(row);
        if (!effDate) return false;
        if (startDate && effDate < startDate) return false;
        if (endDate && effDate > endDate) return false;
      }

      if (statusFilter !== 'Semua' && row.status !== statusFilter) {
        return false;
      }

      if (q) {
        const reloadText = row.reloadInfo
          ? `${row.reloadInfo.pic} ${row.reloadInfo.dTeam} ${row.reloadInfo.rit || ''}`.toLowerCase()
          : '';
        const effDate = getEffectiveTglFaktur(row);
        const formattedTglFaktur = effDate ? formatDateDDMMYYYY(effDate).toLowerCase() : '';
        const matches =
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          row.area.toLowerCase().includes(q) ||
          row.divisi.toLowerCase().includes(q) ||
          row.pic.toLowerCase().includes(q) ||
          row.status.toLowerCase().includes(q) ||
          row.keteranganPending.toLowerCase().includes(q) ||
          row.keteranganBarang.toLowerCase().includes(q) ||
          formattedTglFaktur.includes(q) ||
          reloadText.includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [allPendingRows, selectedDivisi, startDate, endDate, statusFilter, searchQuery]);

  const totalPendingNominal = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.jumlahPending, 0),
    [filteredRows]
  );

  const handleStartRowEdit = (row: FakturPendingRow) => {
    if (!canEditOperational || row.status === 'Selesai') return;
    setEditingDrafts((prev) => ({
      ...prev,
      [row.key]: {
        keteranganPending: row.keteranganPending,
        keteranganBarang: row.keteranganBarang,
        ketJumlahPending: row.ketJumlahPending,
        status: statusMap[row.key]?.status === 'Selesai' ? 'Selesai' : 'Masih Pending',
      },
    }));
  };

  const handleCancelRowEdit = (key: string) => {
    setEditingDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleDraftFieldChange = <K extends keyof RowEditDraft>(
    key: string,
    field: K,
    value: RowEditDraft[K]
  ) => {
    setEditingDrafts((prev) => {
      const current = prev[key];
      if (!current) return prev;
      return {
        ...prev,
        [key]: {
          ...current,
          [field]: value,
        },
      };
    });
  };

  const handleSaveRow = (row: FakturPendingRow) => {
    if (!canEditOperational) return;
    const draft = editingDrafts[row.key];
    if (!draft) return;

    const record: FakturPendingStatusRecord = {
      key: row.key,
      noFaktur: row.noFaktur,
      tglSetor: row.tglSetor,
      status: draft.status,
      keteranganPending: draft.keteranganPending.trim(),
      keteranganBarang: draft.keteranganBarang.trim(),
      ketJumlahPending: draft.ketJumlahPending.trim(),
    };

    const beforeDraft: RowEditDraft = {
      keteranganPending: row.keteranganPending,
      keteranganBarang: row.keteranganBarang,
      ketJumlahPending: row.ketJumlahPending,
      status: statusMap[row.key]?.status === 'Selesai' ? 'Selesai' : 'Masih Pending',
    };
    const afterDraft: RowEditDraft = {
      keteranganPending: record.keteranganPending,
      keteranganBarang: record.keteranganBarang,
      ketJumlahPending: record.ketJumlahPending,
      status: record.status,
    };
    const diffSummary = buildFieldDiffSummary(beforeDraft, afterDraft, PENDING_ROW_AUDIT_FIELDS);

    const nextMap = upsertFakturPendingStatus(record);
    setStatusMap(nextMap);

    if (row.deliveryId.startsWith('awal_')) {
      const openingId = row.deliveryId.slice('awal_'.length);
      const updatedOpening = updateOpeningPendingItem(openingId, {
        keteranganPending: record.keteranganPending,
        keteranganBarang: record.keteranganBarang,
        ketJumlahPending: record.ketJumlahPending,
        status: record.status,
      });
      setOpeningPendingList(updatedOpening);
    }

    if (diffSummary) {
      void recordAuditLog({
        modul: 'Pending',
        aksi: 'EDIT',
        referensi: `${row.noFaktur} (${row.namaToko})`,
        ringkasanPerubahan: diffSummary,
      });
    }

    handleCancelRowEdit(row.key);
    const effectiveStatusLabel =
      record.status === 'Selesai'
        ? 'Selesai'
        : row.status === 'Dalam Pengantaran'
          ? 'Dalam Pengantaran'
          : 'Masih Pending';
    triggerNotice(`Faktur ${row.noFaktur} tersimpan (Status: ${effectiveStatusLabel}).`);
  };

  const handleDeleteOpeningRow = (row: FakturPendingRow) => {
    if (!canDeleteData || !row.deliveryId.startsWith('awal_')) return;
    const openingId = row.deliveryId.slice('awal_'.length);
    const updatedOpening = deleteOpeningPendingItem(openingId);
    setOpeningPendingList(updatedOpening);
    void recordAuditLog({
      modul: 'Pending',
      aksi: 'HAPUS',
      referensi: `${row.noFaktur} (${row.namaToko})`,
      ringkasanPerubahan: `Faktur pending saldo awal dihapus (Divisi: ${row.divisi}; Jumlah Pending: ${formatNominal(row.jumlahPending)})`,
    });
    handleCancelRowEdit(row.key);
    triggerNotice(`Data Saldo Awal pending ${row.noFaktur} berhasil dihapus.`);
  };

  const handleImportOpeningPending = async (
    imported: OpeningPendingItem[],
    mode: 'append' | 'replace',
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount?: number,
    onProgress?: (msg: string) => void
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (!canEditOperational) return { ok: false, errorMessage: 'Akses edit tidak diizinkan.' };
    const safeMode: 'append' | 'replace' = canDeleteData ? mode : 'append';
    const latestOpening = loadOpeningPendingItems();

    const res = await executeVerifiedModuleImport<OpeningPendingItem>({
      modul: 'Faktur Pending',
      fileName,
      importedItems: imported,
      mode: safeMode,
      currentTargetItems: latestOpening,
      storageKey: FAKTUR_PENDING_AWAL_STORAGE_KEY,
      targetStorageKey: FAKTUR_PENDING_AWAL_STORAGE_KEY,
      prepend: false,
      onProgress,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorMessage:
          res.errorMessage ||
          'Gagal menyimpan & memverifikasi import Faktur Pending ke Firebase.',
      };
    }

    setOpeningPendingList(res.updatedTargetItems);
    const totalPendingImported = res.taggedItems.reduce(
      (s, r) => s + (Number(r.jumlah) || 0),
      0
    );
    if (res.taggedItems.length > 0 || safeMode === 'replace') {
      void recordAuditLog({
        modul: 'Pending',
        aksi: 'IMPORT',
        referensi: `${res.batchId} · ${fileName}`,
        ringkasanPerubahan: `Import ${res.taggedItems.length} Faktur Pending Saldo Awal (Mode: ${safeMode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(totalPendingImported)})`,
      });
    }
    if (addedDivisiCount && addedDivisiCount > 0) {
      setMasterDivisi(loadMasterDivisi());
    }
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
      `Berhasil mengimport ${res.taggedItems.length} Faktur Pending Saldo Awal (${res.batchId})${suffix}.`
    );
    return { ok: true };
  };

  const handleExportExcel = () => {
    if (filteredRows.length === 0) return;
    exportFakturPendingToExcel(filteredRows, {
      divisi: selectedDivisi,
      statusFilter,
      startDate,
      endDate,
    });
  };

  const handlePrint = () => {
    if (filteredRows.length === 0) return;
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

  const canExportOrPrint = filteredRows.length > 0;

  return (
    <div className="flex flex-col flex-1 min-h-full w-full max-w-full overflow-x-hidden">
      {/* 1. Judul Halaman + Export Excel & Print */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            List Faktur Pending
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredRows.length} faktur ditampilkan ({statusFilter})
            {hasPeriodFilter && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                Periode {formatPeriodeLabel(startDate, endDate)}
              </>
            )}
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Pending Rp {formatNominal(totalPendingNominal)}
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
                onClick={downloadFakturPendingTemplate}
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
          List Faktur Pending — SKPPF
        </div>
        <div className="text-xs text-slate-600 mt-1">
          Divisi: {selectedDivisi || 'Semua Divisi'} · Periode:{' '}
          {formatPeriodeLabel(startDate, endDate)} · Status Pengantaran: {statusFilter}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full px-5 sm:px-6 py-4 space-y-3.5 print:p-0 print:overflow-visible">
        <BackgroundSyncBanner
          visible={hasActiveInlineEdits && hasBackgroundUpdate}
          onReload={() => {
            handleCloudSync();
            clearBackgroundUpdate();
          }}
          onDismiss={clearBackgroundUpdate}
          className="no-print"
        />
        {/* 2. Filter Bagian Atas (Divisi & 4 Tab Status Pengantaran) */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3.5 border-b border-slate-200 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-3.5">
            {/* Filter Divisi */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="fp-divisi"
                className="text-xs font-semibold text-slate-800 whitespace-nowrap"
              >
                Divisi
              </label>
              <select
                id="fp-divisi"
                value={selectedDivisi}
                onChange={(e) => setSelectedDivisi(e.target.value)}
                className="px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Divisi</option>
                {masterDivisi.map((div) => (
                  <option key={div} value={div}>
                    {div}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter Status (4 Tab) */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                Status
              </span>
              <div
                role="tablist"
                aria-label="Filter status faktur pending"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
              >
                {(
                  [
                    {
                      value: 'Masih Pending' as const,
                      label: `Masih Pending (${countsByStatus.masihPending})`,
                      activeClass: 'bg-white text-amber-800 font-semibold shadow-xs',
                    },
                    {
                      value: 'Dalam Pengantaran' as const,
                      label: `Dalam Pengantaran (${countsByStatus.dalamPengantaran})`,
                      activeClass: 'bg-white text-blue-800 font-semibold shadow-xs',
                    },
                    {
                      value: 'Selesai' as const,
                      label: `Selesai (${countsByStatus.selesai})`,
                      activeClass: 'bg-white text-emerald-800 font-semibold shadow-xs',
                    },
                    {
                      value: 'Semua' as const,
                      label: `Semua (${countsByStatus.semua})`,
                      activeClass: 'bg-white text-slate-900 font-semibold shadow-xs',
                    },
                  ]
                ).map((tab) => {
                  const isActive = statusFilter === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setStatusFilter(tab.value)}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        isActive ? tab.activeClass : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
            {/* Filter Periode (Dari - S/d) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                Periode
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Tanggal Awal Periode"
                title="Tgl Faktur Dari"
                className="px-2 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="Tanggal Akhir Periode"
                title="Tgl Faktur Sampai"
                className="px-2 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                disabled={!hasPeriodFilter}
                title="Reset filter periode"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
          </div>

          {/* Pencarian cepat */}
          <div className="relative w-full xl:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari No Faktur, Toko, Area, PIC..."
              aria-label="Cari faktur pending"
              className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 3. Tabel List Faktur Pending (10 Kolom — Kolom ke-10 tampil sebagai Status Pengantaran di Print) */}
        <div className="flex-1 min-h-[380px] w-full max-w-full border border-slate-300 rounded-md overflow-x-auto overflow-y-auto bg-white print:border-slate-400 print:overflow-visible">
          <table className="w-full text-xs border-collapse min-w-[1440px] print:min-w-0">
            <thead className="sticky top-0 z-10 border-b border-slate-300">
              <tr className="font-semibold">
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                  Tgl Faktur
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[165px]">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[190px]">
                  Nama Toko
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-32">
                  Area
                </th>
                <th className="px-3 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-300 whitespace-nowrap w-32">
                  Jumlah
                </th>

                {/* 3 Kolom Header Kuning */}
                <th className="px-3 py-2.5 text-left bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-48">
                  Keterangan Pending
                </th>
                <th className="px-3 py-2.5 text-left bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-48">
                  Keterangan Barang
                </th>
                <th className="px-3 py-2.5 text-left bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-44">
                  Ket Jumlah Pending
                </th>

                {/* 9. Status Pengantaran & Aksi (Print hanya menampilkan Status Pengantaran) */}
                <th className="px-3 py-2.5 text-center bg-slate-100 text-slate-700 whitespace-nowrap min-w-[235px]">
                  <span className="print:hidden">
                    {canEditOperational ? 'Status / Aksi' : 'Status Pengantaran'}
                  </span>
                  <span className="hidden print:inline">Status Pengantaran</span>
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-14 text-center text-slate-500">
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {allPendingRows.length === 0
                        ? 'Belum ada faktur dengan nilai Pending di Setoran Pengantaran.'
                        : `Tidak ada faktur berstatus "${statusFilter}" yang cocok dengan filter.`}
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {allPendingRows.length === 0
                        ? 'Daftar ini terisi otomatis dari baris transaksi pada Setoran Pengantaran yang kolom Pending-nya bernilai lebih dari 0.'
                        : 'Coba ubah pilihan filter Divisi, Periode, tab Status, atau kata kunci pencarian.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const draft = editingDrafts[row.key];
                  const isRowEditing = canEditOperational && Boolean(draft);
                  const isSettled = row.status === 'Selesai';
                  const isInDelivery = row.status === 'Dalam Pengantaran';
                  const effTglFaktur = getEffectiveTglFaktur(row);

                  return (
                    <tr
                      key={row.key}
                      className={`${
                        isRowEditing
                          ? 'bg-amber-50/30'
                          : idx % 2 === 1
                            ? 'bg-slate-50/50 hover:bg-blue-50/35'
                            : 'bg-white hover:bg-blue-50/35'
                      } transition-colors`}
                    >
                      {/* 1. Divisi */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {row.divisi}
                      </td>

                      {/* 2. Tgl Faktur */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {effTglFaktur ? formatDateDDMMYYYY(effTglFaktur) : '-'}
                      </td>

                      {/* 3. No Faktur */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {row.noFaktur}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                          {row.tglSetor ? formatDateDDMMYYYY(row.tglSetor) : '-'} · {row.pic}
                        </div>
                      </td>

                      {/* 3. Nama Toko */}
                      <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                        {row.namaToko}
                      </td>

                      {/* 4. Area */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                        {row.area}
                      </td>

                      {/* 5. Jumlah (nominal Pending) */}
                      <td className="px-3 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        <div>{formatNominal(row.jumlahPending)}</div>
                        {row.settledReason === 'retur_full' &&
                          row.originalPendingNominal &&
                          row.originalPendingNominal > 0 && (
                            <div className="text-[10px] font-normal text-slate-400">
                              Awal: {formatNominal(row.originalPendingNominal)}
                            </div>
                          )}
                      </td>

                      {/* 6. Keterangan Pending (header kuning) */}
                      <td
                        className={`px-2.5 py-2 border-r border-slate-200 ${
                          isRowEditing ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        {isRowEditing ? (
                          <input
                            type="text"
                            value={draft.keteranganPending}
                            onChange={(e) =>
                              handleDraftFieldChange(
                                row.key,
                                'keteranganPending',
                                e.target.value
                              )
                            }
                            placeholder="Alasan pending..."
                            aria-label={`Keterangan Pending untuk ${row.noFaktur}`}
                            className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="text-slate-700">
                            {row.keteranganPending || '-'}
                          </span>
                        )}
                      </td>

                      {/* 7. Keterangan Barang (header kuning) */}
                      <td
                        className={`px-2.5 py-2 border-r border-slate-200 ${
                          isRowEditing ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        {isRowEditing ? (
                          <input
                            type="text"
                            value={draft.keteranganBarang}
                            onChange={(e) =>
                              handleDraftFieldChange(
                                row.key,
                                'keteranganBarang',
                                e.target.value
                              )
                            }
                            placeholder="Mis: Barang utuh di gudang..."
                            aria-label={`Keterangan Barang untuk ${row.noFaktur}`}
                            className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="text-slate-700">
                            {row.keteranganBarang || '-'}
                          </span>
                        )}
                      </td>

                      {/* 8. Ket Jumlah Pending (header kuning) */}
                      <td
                        className={`px-2.5 py-2 border-r border-slate-200 ${
                          isRowEditing ? 'bg-amber-50/40' : ''
                        }`}
                      >
                        {isRowEditing ? (
                          <input
                            type="text"
                            value={draft.ketJumlahPending}
                            onChange={(e) =>
                              handleDraftFieldChange(
                                row.key,
                                'ketJumlahPending',
                                e.target.value
                              )
                            }
                            placeholder="Mis: 2 karton / Rp ..."
                            aria-label={`Ket Jumlah Pending untuk ${row.noFaktur}`}
                            className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="text-slate-700">
                            {row.ketJumlahPending || '-'}
                          </span>
                        )}
                      </td>

                      {/* 9. Status Pengantaran & Aksi */}
                      <td className="px-2.5 py-2 text-center align-middle">
                        {isRowEditing ? (
                          <div className="flex flex-col gap-1.5 items-stretch no-print">
                            <select
                              value={draft.status}
                              onChange={(e) =>
                                handleDraftFieldChange(
                                  row.key,
                                  'status',
                                  e.target.value as FakturPendingManualStatus
                                )
                              }
                              aria-label={`Status penyelesaian untuk ${row.noFaktur}`}
                              className="w-full px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            >
                              <option value="Masih Pending">
                                {isInDelivery
                                  ? 'Ikuti Delivery (Dalam Pengantaran)'
                                  : 'Masih Pending'}
                              </option>
                              <option value="Selesai">Selesai (Tandai Manual)</option>
                            </select>

                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSaveRow(row)}
                                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                              >
                                <Save className="w-3.5 h-3.5" />
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCancelRowEdit(row.key)}
                                aria-label="Batal edit baris"
                                title="Batal"
                                className="inline-flex items-center justify-center px-2 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded transition-colors cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                              {canDeleteData && row.deliveryId.startsWith('awal_') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteOpeningRow(row)}
                                  aria-label={`Hapus Saldo Awal pending ${row.noFaktur}`}
                                  title="Hapus data Saldo Awal ini"
                                  className="inline-flex items-center justify-center px-2 py-1 text-xs font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-col items-start text-left min-w-0">
                              {isInDelivery ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 whitespace-nowrap">
                                  <Truck className="w-3 h-3 shrink-0 no-print" />
                                  Dalam Pengantaran
                                </span>
                              ) : isSettled ? (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap ${
                                    row.settledReason === 'retur_full'
                                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  }`}
                                >
                                  <CheckCircle2 className="w-3 h-3 shrink-0 no-print" />
                                  {row.settledReason === 'retur_full'
                                    ? 'Selesai / Lunas (Retur Full)'
                                    : 'Selesai'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                                  <Clock className="w-3 h-3 shrink-0 no-print" />
                                  Masih Pending
                                </span>
                              )}

                              {/* Info Pengantaran Ulang untuk Dalam Pengantaran & Selesai */}
                              {isInDelivery && row.reloadInfo && (
                                <div className="mt-1 text-[11px] leading-tight text-blue-700 tabular-nums">
                                  <div className="font-mono">
                                    Muat:{' '}
                                    {row.reloadInfo.tglMuat
                                      ? formatDateDDMMYYYY(row.reloadInfo.tglMuat)
                                      : '-'}
                                  </div>
                                  <div className="text-slate-600 truncate max-w-[165px]" title={`${row.reloadInfo.pic} · ${formatReloadTeamLabel(row.reloadInfo.dTeam, row.reloadInfo.rit)}`}>
                                    {row.reloadInfo.pic} ·{' '}
                                    {formatReloadTeamLabel(row.reloadInfo.dTeam, row.reloadInfo.rit)}
                                  </div>
                                </div>
                              )}

                              {isSettled && (
                                <div className="mt-0.5 text-[11px] leading-tight text-slate-500 tabular-nums">
                                  {row.settledReason === 'retur_full' ? (
                                    <span>
                                      Ditutup via Retur Full
                                      {row.returFullDate
                                        ? ` (${formatDateDDMMYYYY(row.returFullDate)})`
                                        : ''}
                                    </span>
                                  ) : row.reloadInfo ? (
                                    <span
                                      className="block truncate max-w-[165px]"
                                      title={`Muat ulang ${row.reloadInfo.tglMuat ? formatDateDDMMYYYY(row.reloadInfo.tglMuat) : '-'} · ${row.reloadInfo.pic} / ${formatReloadTeamLabel(row.reloadInfo.dTeam, row.reloadInfo.rit)}`}
                                    >
                                      {row.reloadInfo.tglSetor
                                        ? `Lunas ${formatDateDDMMYYYY(row.reloadInfo.tglSetor)}`
                                        : row.reloadInfo.tglMuat
                                          ? `Muat ${formatDateDDMMYYYY(row.reloadInfo.tglMuat)}`
                                          : 'Diantar ulang'}
                                      {' · '}
                                      {row.reloadInfo.pic}
                                    </span>
                                  ) : (
                                    <span>Diselesaikan manual</span>
                                  )}
                                </div>
                              )}
                            </div>

                            {canEditOperational && (
                              <button
                                type="button"
                                onClick={() => handleStartRowEdit(row)}
                                disabled={isSettled}
                                title={
                                  isSettled
                                    ? 'Faktur berstatus Selesai tidak dapat diedit'
                                    : `Edit keterangan ${row.noFaktur}`
                                }
                                className="no-print inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed border border-slate-300 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Baris Total Pending di bagian bawah tabel */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr className="text-xs sm:text-sm">
                <td colSpan={5} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total Pending ({filteredRows.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalPendingNominal)}
                </td>
                <td colSpan={3} className="px-3 py-2.5 border-r border-slate-200" />
                <td className="px-3 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {canEditOperational && isImportModalOpen && (
        <ImportFakturPendingModal
          existingItems={openingPendingList}
          existingSetoranFakturSet={existingSetoranPendingFakturSet}
          onClose={() => setIsImportModalOpen(false)}
          onImport={handleImportOpeningPending}
        />
      )}
    </div>
  );
}
