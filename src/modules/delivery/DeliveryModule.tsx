import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Link2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Unlink2,
  Upload,
  X,
} from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../../data/deliveryStorage';
import { recordModuleImportBatch } from '../../data/importHistoryStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { deleteSetoranPengantaranForDeliveries } from '../../data/setoranPengantaranStorage';
import {
  diffAndLogRecordList,
  recordAuditLog,
  recordAuditLogsBatch,
} from '../../services/auditLogService';
import { setDeliveryConfirmedSelesai } from '../../services/konfirmasiSelesaiService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  DELIVERY_KETERANGAN_SUGGESTIONS,
  DELIVERY_STORAGE_KEY,
  DeliveryItem,
  isDeliveryConfirmedSelesai,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isLinkedFromFakturMenyusul,
  isMergedDelivery,
  RIT_SUGGESTIONS,
} from '../../types/delivery';
import {
  DELIVERY_DONE_LABEL,
  DELIVERY_IN_PROGRESS_LABEL,
  PENDING_READY_PREFIX,
  PENDING_RELOADED_PREFIX,
  syncDeliveryStatusesFromSetoran,
} from '../../utils/deliveryPendingSync';
import { downloadDeliveryTemplate, makeDeliveryDuplicateKey } from '../../utils/excelDelivery';
import { exportDeliveryToExcel } from '../../utils/excelExports';
import {
  getDeliverySjLabel,
  LinkFakturMenyusulResult,
  RelinkFakturMenyusulResult,
  UnlinkFakturMenyusulResult,
} from '../../utils/fakturMenyusulSync';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { getLinkedPenjualanForKanvas } from '../../utils/kanvasSync';
import { AddDeliveryDrawer } from './AddDeliveryDrawer';
import { EditTautanFakturModal } from './EditTautanFakturModal';
import { ImportDeliveryModal } from './ImportDeliveryModal';
import { TautkanFakturModal } from './TautkanFakturModal';

const DELIVERY_AUDIT_FIELDS: AuditFieldDef<DeliveryItem>[] = [
  { key: 'tglMuat', label: 'Tgl Muat', type: 'date' },
  { key: 'rit', label: 'Rit', type: 'text' },
  { key: 'pic', label: 'PIC', type: 'text' },
  { key: 'dTeam', label: 'D Team', type: 'text' },
  { key: 'divisi', label: 'Divisi', type: 'text' },
  { key: 'noRekap', label: 'No Rekap', type: 'text' },
  { key: 'noFaktur', label: 'No Faktur', type: 'text' },
  { key: 'namaToko', label: 'Nama Toko', type: 'text' },
  { key: 'jumlah', label: 'Jumlah', type: 'currency' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
];

export function DeliveryModule() {
  const { session, canEditOperational, canDeleteData } = useAuth();
  const [items, setItems] = useState<DeliveryItem[]>(() => {
    const initial = loadDeliveryFromStorage();
    return syncDeliveryStatusesFromSetoran(undefined, initial).deliveries;
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [ritFilter, setRitFilter] = useState('');

  // Edit / Save mode
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<DeliveryItem[]>([]);

  // Right slide-over drawer, Import modal, Tautkan & Edit Tautan Faktur modals
  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [linkTargetDelivery, setLinkTargetDelivery] = useState<DeliveryItem | null>(null);
  const [editLinkTarget, setEditLinkTarget] = useState<DeliveryItem | null>(null);
  const [editLinkInitialUnlink, setEditLinkInitialUnlink] = useState(false);
  const [confirmSelesaiDelivery, setConfirmSelesaiDelivery] = useState<DeliveryItem | null>(null);
  const [penjualanRefreshTick, setPenjualanRefreshTick] = useState(0);

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Subtle inline notice
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const activeSource = isEditing ? draftItems : items;

  // Dynamic list of Rit options (default Rit 1..5 merged with any custom Rit in data)
  const ritFilterOptions = useMemo(() => {
    const set = new Set<string>(RIT_SUGGESTIONS);
    items.forEach((row) => {
      if (row.rit?.trim()) set.add(row.rit.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return activeSource.filter((row) => {
      if (q) {
        const statusKw = isDeliveryConfirmedSelesai(row) ? 'selesai terkonfirmasi' : 'aktif berjalan';
        const matches =
          row.pic.toLowerCase().includes(q) ||
          row.dTeam.toLowerCase().includes(q) ||
          (row.divisi || '').toLowerCase().includes(q) ||
          (row.noTandaTerima || '').toLowerCase().includes(q) ||
          row.noRekap.toLowerCase().includes(q) ||
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          row.area.toLowerCase().includes(q) ||
          (row.noSuratJalanAwal || '').toLowerCase().includes(q) ||
          (row.ketBarangDikirim || '').toLowerCase().includes(q) ||
          row.keterangan.toLowerCase().includes(q) ||
          statusKw.includes(q);
        if (!matches) return false;
      }

      if (startDate && row.tglMuat < startDate) {
        return false;
      }
      if (endDate && row.tglMuat > endDate) {
        return false;
      }
      if (ritFilter && row.rit.trim().toLowerCase() !== ritFilter.toLowerCase()) {
        return false;
      }

      return true;
    });
  }, [activeSource, searchQuery, startDate, endDate, ritFilter]);

  const penjualanList = useMemo(
    () => loadPenjualanFromStorage(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, penjualanRefreshTick]
  );

  const kanvasStatsByDeliveryId = useMemo(() => {
    const map = new Map<string, { count: number; totalNominal: number }>();
    activeSource.forEach((row) => {
      if (!isKanvasParentDelivery(row)) return;
      const linked = getLinkedPenjualanForKanvas(row, penjualanList);
      const totalNominal = linked.reduce((sum, inv) => sum + (Number(inv.jumlah) || 0), 0);
      map.set(row.id, { count: linked.length, totalNominal });
    });
    return map;
  }, [activeSource, penjualanList]);

  const totalJumlah = useMemo(
    () =>
      filteredItems.reduce((sum, row) => {
        if (isKanvasParentDelivery(row)) {
          const stats = kanvasStatsByDeliveryId.get(row.id);
          const effective =
            stats && stats.count > 0 ? stats.totalNominal : Number(row.jumlah) || 0;
          return sum + effective;
        }
        return sum + (Number(row.jumlah) || 0);
      }, 0),
    [filteredItems, kanvasStatsByDeliveryId]
  );

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const hasActiveFilter = Boolean(searchQuery.trim() || startDate || endDate || ritFilter);

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setRitFilter('');
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    if (filteredItems.length === 0) return;
    exportDeliveryToExcel(filteredItems, { searchQuery, startDate, endDate, ritFilter });
    triggerNotice(`${filteredItems.length} data Delivery berhasil diexport ke Excel.`);
  };

  const handleStartEdit = () => {
    setDraftItems(items.map((row) => ({ ...row })));
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    const sanitized = draftItems.map((row) => ({
      ...row,
      rit: row.rit.trim() || 'Rit 1',
      pic: row.pic.trim() || '-',
      dTeam: row.dTeam.trim() || '-',
      keterangan: row.keterangan.trim(),
    }));

    // Cascade delete: remove matching records from skppf_setoran_pengantaran for any deleted Delivery rows
    const remainingIds = new Set(sanitized.map((r) => r.id));
    const deletedDeliveries = items.filter((orig) => !remainingIds.has(orig.id));
    let removedSetoranCount = 0;
    if (deletedDeliveries.length > 0) {
      const cascadeResult = deleteSetoranPengantaranForDeliveries(deletedDeliveries);
      removedSetoranCount = cascadeResult.removedCount;
    }

    saveDeliveryToStorage(sanitized);
    diffAndLogRecordList({
      modul: 'Delivery',
      beforeItems: items,
      afterItems: sanitized,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.noFaktur} (${r.namaToko})`,
      fields: DELIVERY_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Muatan dihapus (Tgl Muat: ${formatDateDDMMYYYY(r.tglMuat)}; ${r.rit}; PIC: ${r.pic}; Jumlah: ${formatNominal(r.jumlah)})`,
    });
    const { deliveries: syncedAfterEdit } = syncDeliveryStatusesFromSetoran(undefined, sanitized);
    setItems(syncedAfterEdit);
    setDraftItems([]);
    setIsEditing(false);

    if (deletedDeliveries.length > 0) {
      const setoranInfo =
        removedSetoranCount > 0
          ? ` & ${removedSetoranCount} setoran pengantaran terkait ikut dihapus`
          : '';
      triggerNotice(
        `Perubahan Delivery disimpan (${deletedDeliveries.length} baris Delivery dihapus${setoranInfo}).`
      );
    } else {
      triggerNotice('Perubahan data Delivery berhasil disimpan.');
    }
  };

  const handleDraftChange = <K extends keyof DeliveryItem>(
    id: string,
    field: K,
    value: DeliveryItem[K]
  ) => {
    setDraftItems((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSaveNewDelivery = (newEntries: DeliveryItem[]) => {
    const updated = [...newEntries, ...items];
    saveDeliveryToStorage(updated);
    if (newEntries.length > 0) {
      if (newEntries.length <= 10) {
        void recordAuditLogsBatch(
          newEntries.map((entry) => ({
            modul: 'Delivery',
            aksi: 'TAMBAH',
            referensi: `${entry.noFaktur} (${entry.namaToko})`,
            ringkasanPerubahan: `Tgl Muat: ${formatDateDDMMYYYY(entry.tglMuat)}; ${entry.rit}; PIC: ${entry.pic}; D Team: ${entry.dTeam}; Jumlah: ${formatNominal(entry.jumlah)}`,
          }))
        );
      } else {
        const firstEntry = newEntries[0];
        const totalNominal = newEntries.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
        void recordAuditLog({
          modul: 'Delivery',
          aksi: 'TAMBAH',
          referensi: `${firstEntry.rit} · ${firstEntry.pic} (${newEntries.length} faktur)`,
          ringkasanPerubahan: `Tgl Muat: ${formatDateDDMMYYYY(firstEntry.tglMuat)}; D Team: ${firstEntry.dTeam}; Jumlah Faktur: ${newEntries.length}; Total: ${formatNominal(totalNominal)}`,
        });
      }
    }
    const { deliveries: syncedAfterAdd } = syncDeliveryStatusesFromSetoran(undefined, updated);
    setItems(syncedAfterAdd);
    if (isEditing) {
      setDraftItems(syncedAfterAdd.map((row) => ({ ...row })));
    }
    setCurrentPage(1);
    const first = newEntries[0];
    if (first && isKanvasParentDelivery(first)) {
      const linkedCount = getLinkedPenjualanForKanvas(first, loadPenjualanFromStorage()).length;
      triggerNotice(
        linkedCount > 0
          ? `Muatan Kanvas ${first.noRekap} berhasil didaftarkan (${linkedCount} faktur Penjualan langsung tertaut).`
          : `Muatan Kanvas ${first.noRekap} berhasil didaftarkan — faktur harian dengan No Rekap ini akan otomatis tertaut.`
      );
      return;
    }
    if (first && isFakturMenyusulDelivery(first)) {
      triggerNotice(
        `${newEntries.length} pengiriman 'Kirim Dulu (Faktur Menyusul)' berhasil disimpan. Klik "Tautkan Faktur" saat faktur resmi terbit.`
      );
      return;
    }
    triggerNotice(
      `${newEntries.length} faktur berhasil ditambahkan ke Delivery (${first?.rit ?? ''}).`
    );
  };

  const handleFakturMenyusulLinked = (result: LinkFakturMenyusulResult) => {
    const targetRef = linkTargetDelivery
      ? `${linkTargetDelivery.noFaktur} (${linkTargetDelivery.namaToko})`
      : 'Faktur Menyusul';
    void recordAuditLog({
      modul: 'Delivery',
      aksi: 'EDIT',
      referensi: targetRef,
      ringkasanPerubahan: result.summaryMessage,
    });
    setItems(result.updatedDeliveries);
    if (isEditing) {
      setDraftItems(result.updatedDeliveries.map((row) => ({ ...row })));
    }
    setPenjualanRefreshTick((t) => t + 1);
    setLinkTargetDelivery(null);
    triggerNotice(result.summaryMessage);
  };

  const handleOpenEditLink = (row: DeliveryItem, startWithUnlink = false) => {
    if (!canEditOperational) return;
    setEditLinkTarget(row);
    setEditLinkInitialUnlink(startWithUnlink);
  };

  const handleFakturMenyusulRelinked = (result: RelinkFakturMenyusulResult) => {
    void recordAuditLog({
      modul: 'Delivery',
      aksi: 'EDIT',
      referensi: `${result.newNoFaktur} (${result.newNamaToko})`,
      ringkasanPerubahan: result.auditSummary,
    });
    const { deliveries: synced } = syncDeliveryStatusesFromSetoran(
      undefined,
      result.updatedDeliveries
    );
    setItems(synced);
    if (isEditing) {
      setDraftItems(synced.map((row) => ({ ...row })));
    }
    setPenjualanRefreshTick((t) => t + 1);
    setEditLinkTarget(null);
    setEditLinkInitialUnlink(false);
    triggerNotice(result.summaryMessage);
  };

  const handleFakturMenyusulUnlinked = (result: UnlinkFakturMenyusulResult) => {
    void recordAuditLog({
      modul: 'Delivery',
      aksi: 'EDIT',
      referensi: `${result.oldNoFaktur} (${result.oldNamaToko})`,
      ringkasanPerubahan: result.auditSummary,
    });
    const { deliveries: synced } = syncDeliveryStatusesFromSetoran(
      undefined,
      result.updatedDeliveries
    );
    setItems(synced);
    if (isEditing) {
      setDraftItems(synced.map((row) => ({ ...row })));
    }
    setPenjualanRefreshTick((t) => t + 1);
    setEditLinkTarget(null);
    setEditLinkInitialUnlink(false);
    triggerNotice(result.summaryMessage);
  };

  const handleConfirmDeliverySelesai = () => {
    if (!confirmSelesaiDelivery || !canEditOperational) return;
    const { updatedList, target } = setDeliveryConfirmedSelesai({
      deliveryId: confirmSelesaiDelivery.id,
      confirmed: true,
      actor: session,
      currentList: items,
    });
    setItems(updatedList);
    setConfirmSelesaiDelivery(null);
    if (target) {
      triggerNotice(
        `Faktur Menyusul ${target.noFaktur} (${target.namaToko}) dikonfirmasi Selesai & nomor faktur dikunci.`
      );
    }
  };

  const handleImportDelivery = (
    importedItems: DeliveryItem[],
    mode: 'append' | 'replace',
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount?: number
  ) => {
    let rowsToCommit: DeliveryItem[];
    let removedSetoranCount = 0;

    if (mode === 'replace') {
      rowsToCommit = importedItems;
      const newKeys = new Set(rowsToCommit.map((row) => makeDeliveryDuplicateKey(row)));
      const removedDeliveries = items.filter(
        (orig) => !newKeys.has(makeDeliveryDuplicateKey(orig))
      );
      if (removedDeliveries.length > 0) {
        removedSetoranCount = deleteSetoranPengantaranForDeliveries(removedDeliveries).removedCount;
      }
    } else {
      const existingKeys = new Set(items.map((row) => makeDeliveryDuplicateKey(row)));
      rowsToCommit = importedItems.filter(
        (row) => !existingKeys.has(makeDeliveryDuplicateKey(row))
      );
    }

    let updated: DeliveryItem[];
    let batchBadge = '';

    if (rowsToCommit.length > 0 || mode === 'replace') {
      const { batchId, taggedItems } = recordModuleImportBatch<DeliveryItem>({
        modul: 'Delivery',
        fileName,
        importedItems: rowsToCommit,
        mode,
        previousSnapshot: items,
        storageKey: DELIVERY_STORAGE_KEY,
      });
      batchBadge = ` (${batchId})`;
      updated = mode === 'replace' ? taggedItems : [...taggedItems, ...items];
    } else {
      updated = items;
    }

    const actualAddedCount = rowsToCommit.length;

    setItems(updated);
    saveDeliveryToStorage(updated);
    if (actualAddedCount > 0 || mode === 'replace') {
      const importedTotal = rowsToCommit.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
      void recordAuditLog({
        modul: 'Delivery',
        aksi: 'IMPORT',
        referensi: `${batchBadge.replace(/[()]/g, '').trim() || 'IMPORT'} · ${fileName}`,
        ringkasanPerubahan: `Import ${actualAddedCount} baris Delivery (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(importedTotal)})`,
      });
    }
    if (isEditing) {
      setDraftItems(updated.map((row) => ({ ...row })));
    }
    setCurrentPage(1);

    const extraNotes: string[] = [];
    if (skippedDuplicates > 0) extraNotes.push(`${skippedDuplicates} duplikat dilewati`);
    if (addedDivisiCount && addedDivisiCount > 0) {
      extraNotes.push(`+${addedDivisiCount} Divisi ke Setup`);
    }
    if (removedSetoranCount > 0) {
      extraNotes.push(`${removedSetoranCount} setoran yatim dibersihkan`);
    }
    const suffix = extraNotes.length > 0 ? ` (${extraNotes.join(', ')})` : '';
    triggerNotice(`${actualAddedCount} data Delivery berhasil diimport${batchBadge}${suffix}.`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Delivery</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredItems.length} faktur dimuat
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Rp {formatNominal(totalJumlah)}
          </p>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Workspace Body */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5">
        {/* 2. Tombol Add Delivery & Import / Template / Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          {canEditOperational ? (
            <button
              type="button"
              onClick={() => setShowAddDrawer(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Delivery
            </button>
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {canEditOperational && (
              <>
                <button
                  type="button"
                  onClick={downloadDeliveryTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  Template Excel
                </button>

                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-blue-700" />
                  Import
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredItems.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Export
            </button>
          </div>
        </div>

        {/* Baris Filter: Search (kiri), Periode Tgl Muat (tengah), Rit (kanan) */}
        <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 py-3 border-y border-slate-200 shrink-0">
          {/* Kiri: Search */}
          <div className="relative w-full 2xl:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search (PIC, D Team, Rekap, Faktur, Toko, Area)"
              aria-label="Search Delivery"
              className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCurrentPage(1);
                }}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Tengah & Kanan: Periode (Tgl Muat) + Filter Rit + Reset */}
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Periode</span>

            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Tanggal Awal Muat"
              className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />

            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>

            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Tanggal Akhir Muat"
              className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />

            <div className="flex items-center gap-1.5 sm:ml-2">
              <label htmlFor="filter-rit" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Rit
              </label>
              <select
                id="filter-rit"
                value={ritFilter}
                onChange={(e) => {
                  setRitFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Rit</option>
                {ritFilterOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasActiveFilter}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filter
            </button>
          </div>
        </div>

        {/* Baris Aksi Tabel (Kanan Atas Tabel: Edit | Save) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isEditing ? (
              <span className="text-amber-700 font-medium">
                {canDeleteData
                  ? 'Mode Edit aktif — menghapus baris Delivery akan otomatis menghapus data Setoran Pengantaran terkait saat Save.'
                  : 'Mode Edit aktif — ubah Tgl Muat, Rit, PIC, D Team, atau Keterangan, lalu klik Save.'}
                {canDeleteData && items.length > draftItems.length && (
                  <strong className="ml-1.5 text-red-700">
                    ({items.length - draftItems.length} baris akan dihapus)
                  </strong>
                )}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Tabel terkunci (read-only) · Menampilkan {filteredItems.length} dari {items.length} data
              </span>
            )}
          </div>

          {canEditOperational && (
            <div className="flex items-center gap-2">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-slate-600" />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>

        {/* 3. Tabel Utama Daftar Delivery */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <datalist id="inline-dlv-rit">
            {RIT_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <datalist id="inline-dlv-ket">
            {DELIVERY_KETERANGAN_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>

          <table className="w-full text-sm border-collapse min-w-[1260px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                  Tgl Muat
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-24">
                  Rit
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                  Tgl Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  PIC
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  D Team
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  No Rekap
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                  Nama Toko
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Area
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                  Jumlah
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap w-44">
                  Keterangan
                </th>
                {canEditOperational && !isEditing && (
                  <th className="px-3 py-2.5 text-center border-l border-slate-200 whitespace-nowrap w-56">
                    Aksi
                  </th>
                )}
                {isEditing && canDeleteData && (
                  <th className="px-2 py-2.5 text-center border-l border-slate-200 whitespace-nowrap w-14">
                    Hapus
                  </th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={
                      11 + (canEditOperational && !isEditing ? 1 : 0) + (isEditing && canDeleteData ? 1 : 0)
                    }
                    className="px-6 py-14 text-center text-slate-500"
                  >
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data Delivery yang sesuai dengan filter.'
                        : 'Belum ada data jadwal Delivery.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                      {hasActiveFilter
                        ? 'Ubah kata kunci pencarian, periode Tgl Muat, atau pilihan Rit untuk melihat data lainnya.'
                        : 'Klik tombol Add Delivery untuk memasukkan jadwal muatan dan menarik faktur dari data Penjualan.'}
                    </p>
                    {hasActiveFilter ? (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Filter
                      </button>
                    ) : canEditOperational ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAddDrawer(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Delivery
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowImportModal(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Import Excel
                        </button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ) : (
                paginatedItems.map((row, idx) => {
                  const isMenyusul = isFakturMenyusulDelivery(row);
                  const isMerged = isMergedDelivery(row);
                  const isLinkedMenyusul = isLinkedFromFakturMenyusul(row);
                  const sjLabel = getDeliverySjLabel(row);

                  return (
                  <tr
                    key={row.id}
                    className={`${
                      isEditing
                        ? 'bg-amber-50/25'
                        : isMenyusul
                          ? 'bg-amber-50/50 hover:bg-amber-100/50'
                          : isMerged
                            ? 'bg-slate-50/70 hover:bg-slate-100/70'
                            : idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/40'
                              : 'bg-white hover:bg-blue-50/40'
                    } transition-colors`}
                  >
                    {/* 1. Tgl Muat */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="date"
                          value={row.tglMuat}
                          onChange={(e) => handleDraftChange(row.id, 'tglMuat', e.target.value)}
                          aria-label="Tgl Muat"
                          className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-800">{formatDateDDMMYYYY(row.tglMuat)}</span>
                      )}
                    </td>

                    {/* 2. Rit */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          list="inline-dlv-rit"
                          value={row.rit}
                          onChange={(e) => handleDraftChange(row.id, 'rit', e.target.value)}
                          aria-label="Rit"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="font-medium text-slate-900">{row.rit}</span>
                      )}
                    </td>

                    {/* 3. Tgl Faktur */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {formatDateDDMMYYYY(row.tglFaktur)}
                    </td>

                    {/* 4. PIC */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.pic}
                          onChange={(e) => handleDraftChange(row.id, 'pic', e.target.value)}
                          aria-label="PIC"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-800">{row.pic}</span>
                      )}
                    </td>

                    {/* 5. D Team */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.dTeam}
                          onChange={(e) => handleDraftChange(row.id, 'dTeam', e.target.value)}
                          aria-label="D Team"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-700">{row.dTeam}</span>
                      )}
                    </td>

                    {/* 6. No Rekap */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      <div className="flex flex-col items-start gap-0.5">
                        <div className="flex items-center gap-1.5">
                          {isKanvasParentDelivery(row) && (
                            <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                              Kanvas
                            </span>
                          )}
                          {isMenyusul && (
                            <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-amber-100 text-amber-900 border border-amber-300">
                              FAKTUR MENYUSUL
                            </span>
                          )}
                          {!isMenyusul && (
                            <span className={isKanvasParentDelivery(row) ? 'font-semibold text-indigo-950' : ''}>
                              {row.noRekap}
                            </span>
                          )}
                        </div>
                        {isMenyusul && sjLabel && (
                          <span className="text-[10px] font-mono text-amber-900">
                            SJ: {sjLabel}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 7. No Faktur */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">
                      {isKanvasParentDelivery(row) ? (
                        <span className="text-indigo-800">
                          {kanvasStatsByDeliveryId.get(row.id)?.count ?? 0} Faktur Tertaut
                        </span>
                      ) : isMenyusul ? (
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-[11px] font-semibold text-amber-900">
                            {row.noFaktur}
                          </span>
                          {canEditOperational && !isEditing && (
                            <button
                              type="button"
                              onClick={() => setLinkTargetDelivery(row)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-sans font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded transition-colors cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" />
                              Tautkan Faktur
                            </button>
                          )}
                        </div>
                      ) : isMerged ? (
                        <div className="flex flex-col items-start gap-0.5">
                          <span className="text-slate-700">{row.noFaktur}</span>
                          <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            Gabungan {row.merged_into_faktur || row.noFaktur}
                          </span>
                          {isDeliveryConfirmedSelesai(row) && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                              <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-700" />
                              Selesai
                            </span>
                          )}
                        </div>
                      ) : isLinkedMenyusul ? (
                        <div className="flex flex-col items-start gap-0.5">
                          <span>{row.noFaktur}</span>
                          <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-blue-50 text-blue-700 border border-blue-200">
                            {sjLabel ? `Ex SJ: ${sjLabel}` : 'Ex Faktur Menyusul'}
                          </span>
                          {isDeliveryConfirmedSelesai(row) && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                              <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-700" />
                              Selesai
                            </span>
                          )}
                        </div>
                      ) : (
                        row.noFaktur
                      )}
                    </td>

                    {/* 8. Nama Toko */}
                    <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                      {isKanvasParentDelivery(row) ? (
                        <div>
                          <span>Muatan Kanvas ({row.divisi || '-'})</span>
                        </div>
                      ) : (
                        <div>
                          <div>{row.namaToko}</div>
                          {isMenyusul && (
                            <div className="text-[11px] font-normal text-amber-800 mt-0.5 space-y-0.5">
                              <div>
                                {row.divisi ? `Divisi ${row.divisi}` : ''}
                                {sjLabel ? `${row.divisi ? ' · ' : ''}SJ: ${sjLabel}` : ''}
                              </div>
                              {row.ketBarangDikirim && (
                                <div className="font-semibold text-amber-950">
                                  Barang: {row.ketBarangDikirim}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* 9. Area */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                      {row.area}
                    </td>

                    {/* 10. Jumlah */}
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">
                      {isKanvasParentDelivery(row) ? (
                        (() => {
                          const stats = kanvasStatsByDeliveryId.get(row.id);
                          const effective =
                            stats && stats.count > 0 ? stats.totalNominal : Number(row.jumlah) || 0;
                          return (
                            <div>
                              <div>{formatNominal(effective)}</div>
                              {stats && stats.count === 0 && (Number(row.jumlah) || 0) > 0 && (
                                <div className="text-[10px] text-slate-400 font-sans">
                                  Nilai Awal
                                </div>
                              )}
                            </div>
                          );
                        })()
                      ) : isMerged ? (
                        <div>
                          <div className="text-slate-400">0</div>
                          <div className="text-[10px] font-sans text-emerald-700">
                            Gabungan
                          </div>
                        </div>
                      ) : (
                        formatNominal(row.jumlah)
                      )}
                    </td>

                    {/* 11. Keterangan */}
                    <td className="px-3 py-2">
                      {isEditing ? (
                        <input
                          type="text"
                          list="inline-dlv-ket"
                          value={row.keterangan}
                          onChange={(e) => handleDraftChange(row.id, 'keterangan', e.target.value)}
                          placeholder="Terkirim, Pending..."
                          aria-label="Keterangan"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (() => {
                        const ket = (row.keterangan || '').trim();
                        if (ket.startsWith(PENDING_READY_PREFIX)) {
                          const detail = ket.slice(PENDING_READY_PREFIX.length).trim();
                          return (
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap">
                                {PENDING_READY_PREFIX}
                              </span>
                              {detail && (
                                <span className="text-[11px] text-amber-800">{detail}</span>
                              )}
                            </div>
                          );
                        }
                        if (ket.startsWith(PENDING_RELOADED_PREFIX)) {
                          const detail = ket.slice(PENDING_RELOADED_PREFIX.length).trim();
                          return (
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
                                {PENDING_RELOADED_PREFIX}
                              </span>
                              {detail && (
                                <span className="text-[11px] text-slate-500">{detail}</span>
                              )}
                            </div>
                          );
                        }
                        if (ket === DELIVERY_DONE_LABEL) {
                          return (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
                              {DELIVERY_DONE_LABEL}
                            </span>
                          );
                        }
                        if (ket.startsWith(DELIVERY_IN_PROGRESS_LABEL)) {
                          return (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 whitespace-nowrap">
                              {ket}
                            </span>
                          );
                        }
                        return <span className="text-slate-700">{ket || '-'}</span>;
                      })()}
                    </td>

                    {/* Kolom Aksi Tautan Faktur Menyusul (Administrator & Admin Staf) */}
                    {canEditOperational && !isEditing && (
                      <td className="px-2.5 py-2 text-center border-l border-slate-200 whitespace-nowrap">
                        {isMenyusul ? (
                          <button
                            type="button"
                            onClick={() => setLinkTargetDelivery(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded transition-colors cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            Tautkan Faktur
                          </button>
                        ) : isLinkedMenyusul ? (
                          isDeliveryConfirmedSelesai(row) ? (
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                                Selesai (Terkonfirmasi)
                              </span>
                              {row.confirmedSelesaiBy && (
                                <span className="text-[10px] text-slate-500">
                                  {row.confirmedSelesaiBy}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmSelesaiDelivery(row)}
                                title="Konfirmasi manual Faktur Menyusul ini selesai & kunci nomor faktur"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded transition-colors cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                                Konfirmasi Selesai
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditLink(row, false)}
                                title="Ubah tautan ke nomor faktur resmi lainnya"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit Tautan
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditLink(row, true)}
                                title="Lepas tautan dan kembalikan ke Faktur Menyusul"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors cursor-pointer"
                              >
                                <Unlink2 className="w-3 h-3" />
                                Lepas Tautan
                              </button>
                            </div>
                          )
                        ) : (
                          <span className="text-xs text-slate-300">-</span>
                        )}
                      </td>
                    )}

                    {/* Hapus baris (Mode Edit, Administrator only) */}
                    {isEditing && canDeleteData && (
                      <td className="px-2 py-2 text-center border-l border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleDeleteDraftRow(row.id)}
                          aria-label={`Hapus delivery faktur ${row.noFaktur}`}
                          title="Hapus baris Delivery & setoran terkait"
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-red-600 hover:text-red-800 hover:bg-red-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                  );
                })
              )}
            </tbody>

            {/* Baris Total Nominal di Bagian Bawah Tabel */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300">
              <tr className="text-xs sm:text-sm font-bold text-slate-900">
                <td colSpan={9} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total ({filteredItems.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalJumlah)}
                </td>
                <td className="px-3 py-2.5" />
                {canEditOperational && !isEditing && <td className="border-l border-slate-200" />}
                {isEditing && canDeleteData && <td className="border-l border-slate-200" />}
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Kontrol Pagination */}
        <TablePagination
          totalItems={filteredItems.length}
          currentPage={currentPage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
        />
      </div>

      {/* 4. Drawer Form Add Delivery (Kanan) */}
      {canEditOperational && (
        <AddDeliveryDrawer
          open={showAddDrawer}
          existingItems={items}
          onClose={() => setShowAddDrawer(false)}
          onSave={handleSaveNewDelivery}
        />
      )}

      {/* 5. Modal Import Delivery (Excel / CSV) */}
      {canEditOperational && showImportModal && (
        <ImportDeliveryModal
          existingItems={items}
          onClose={() => setShowImportModal(false)}
          onImport={handleImportDelivery}
        />
      )}

      {/* 6. Modal Tautkan Faktur Resmi (untuk Kirim Dulu / Faktur Menyusul) */}
      {canEditOperational && (
        <TautkanFakturModal
          isOpen={Boolean(linkTargetDelivery)}
          targetDelivery={linkTargetDelivery}
          allDeliveries={items}
          allPenjualan={penjualanList}
          onClose={() => setLinkTargetDelivery(null)}
          onLinked={handleFakturMenyusulLinked}
        />
      )}

      {/* 7. Modal Edit / Lepas Tautan Faktur Menyusul yang Sudah Tertaut */}
      {canEditOperational && (
        <EditTautanFakturModal
          isOpen={Boolean(editLinkTarget)}
          targetDelivery={editLinkTarget}
          allDeliveries={items}
          allPenjualan={penjualanList}
          initialConfirmUnlink={editLinkInitialUnlink}
          onClose={() => {
            setEditLinkTarget(null);
            setEditLinkInitialUnlink(false);
          }}
          onRelinked={handleFakturMenyusulRelinked}
          onUnlinked={handleFakturMenyusulUnlinked}
        />
      )}

      {/* 8. Modal Konfirmasi Manual Faktur Menyusul Selesai */}
      {canEditOperational && confirmSelesaiDelivery && (() => {
        const sj = getDeliverySjLabel(confirmSelesaiDelivery);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-dlv-selesai-title"
          >
            <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-200 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h3
                      id="confirm-dlv-selesai-title"
                      className="text-sm font-bold text-slate-900"
                    >
                      Konfirmasi Faktur Menyusul Selesai?
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Pengiriman ini akan ditandai <strong>Selesai</strong> dan nomor faktur induk
                      akan dikunci dari penarikan ulang.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmSelesaiDelivery(null)}
                  aria-label="Tutup dialog konfirmasi"
                  className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">No Faktur</span>
                    <span className="font-mono font-bold text-slate-900">
                      {confirmSelesaiDelivery.noFaktur}
                    </span>
                  </div>
                  {sj && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Surat Jalan (SJ)</span>
                      <span className="font-mono font-semibold text-slate-800">{sj}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Nama Toko</span>
                    <span className="font-semibold text-slate-900 text-right">
                      {confirmSelesaiDelivery.namaToko}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Tgl Muat / PIC</span>
                    <span className="text-slate-700">
                      {formatDateDDMMYYYY(confirmSelesaiDelivery.tglMuat)} ·{' '}
                      {confirmSelesaiDelivery.pic} ({confirmSelesaiDelivery.dTeam})
                    </span>
                  </div>
                  <div className="pt-2 mt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-slate-600">Nominal Faktur</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      Rp {formatNominal(confirmSelesaiDelivery.jumlah)}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-slate-500">
                  Jika keliru, status Selesai dapat dibatalkan kapan saja melalui{' '}
                  <strong>Beranda → Tab Riwayat Sudah Dikonfirmasi Selesai</strong>.
                </p>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSelesaiDelivery(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeliverySelesai}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Ya, Konfirmasi Selesai
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
