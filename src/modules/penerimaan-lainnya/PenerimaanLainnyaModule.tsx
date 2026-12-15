import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import {
  loadPenerimaanLainnyaFromStorage,
  savePenerimaanLainnyaToStorage,
} from '../../data/kasTransaksiStorage';
import {
  DivisiDefaultKasMap,
  loadDivisiDefaultKasMap,
  loadMasterDivisi,
  loadMasterKas,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import {
  diffAndLogRecordList,
  recordAuditLog,
  recordAuditLogsBatch,
} from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import { PenerimaanLainnyaItem } from '../../types/kasTransaksi';
import {
  filterAllowedKasOptions,
  isBranchInAllowedList,
  resolveActiveSettlementWilayah,
  resolveRecordCabang,
} from '../../utils/branchAccess';
import { exportPenerimaanLainnyaToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { AddPenerimaanLainnyaDrawer } from './AddPenerimaanLainnyaDrawer';

const PENERIMAAN_LAIN_AUDIT_FIELDS: AuditFieldDef<PenerimaanLainnyaItem>[] = [
  { key: 'tglSetor', label: 'Tgl Setor', type: 'date' },
  { key: 'divisi', label: 'Divisi', type: 'text' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
  { key: 'tunai', label: 'Tunai', type: 'currency' },
  { key: 'transfer', label: 'Transfer', type: 'currency' },
  { key: 'cek', label: 'Cek', type: 'currency' },
  { key: 'kas', label: 'Kas', type: 'text' },
];

export function PenerimaanLainnyaModule() {
  const {
    canEditOperational,
    canDeleteData,
    homebaseCabang,
    allowedOperationalBranches,
    allowedKasList,
  } = useAuth();
  const [items, setItems] = useState<PenerimaanLainnyaItem[]>(() =>
    loadPenerimaanLainnyaFromStorage()
  );
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );

  // Search & Periode filter (based on Tgl Setor)
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Edit / Save mode
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<PenerimaanLainnyaItem[]>([]);
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());
  const editScopeIdsRef = useRef<Set<string>>(new Set());

  // Right Form ADD drawer
  const [showAddDrawer, setShowAddDrawer] = useState(false);

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Inline confirmation notice
  const [notice, setNotice] = useState<string | null>(null);

  const refreshFromStorage = useCallback(() => {
    setItems(loadPenerimaanLainnyaFromStorage());
    setMasterKas(loadMasterKas());
    setMasterDivisi(loadMasterDivisi());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
  }, []);

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: isEditing || showAddDrawer,
    onBackgroundRefresh: refreshFromStorage,
  });

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const scopedItems = useMemo(() => {
    const isFullScope =
      allowedOperationalBranches.length >= 2 &&
      (allowedKasList.length === 0 || allowedKasList.length >= masterKas.length);
    if (isFullScope) return items;

    const allowedKasSet = new Set(allowedKasList.map((k) => k.trim().toLowerCase()));
    return items.filter((row) => {
      const kasClean = (row.kas || '').trim().toLowerCase();
      if (kasClean && allowedKasSet.size > 0 && allowedKasSet.has(kasClean)) {
        return true;
      }
      const cabang = resolveRecordCabang({
        cabang: row.cabang,
        divisi: row.divisi,
        kas: row.kas,
      });
      return isBranchInAllowedList(cabang, allowedOperationalBranches);
    });
  }, [items, allowedOperationalBranches, allowedKasList, masterKas.length]);

  const activeSource = isEditing ? draftItems : scopedItems;

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return activeSource.filter((row) => {
      if (q) {
        const matches =
          row.keterangan.toLowerCase().includes(q) ||
          row.kas.toLowerCase().includes(q) ||
          (row.divisi || '').toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (startDate && row.tglSetor < startDate) return false;
      if (endDate && row.tglSetor > endDate) return false;

      return true;
    });
  }, [activeSource, searchQuery, startDate, endDate]);

  const totals = useMemo(() => {
    return filteredItems.reduce(
      (acc, row) => {
        acc.tunai += Number(row.tunai) || 0;
        acc.transfer += Number(row.transfer) || 0;
        acc.cek += Number(row.cek) || 0;
        return acc;
      },
      { tunai: 0, transfer: 0, cek: 0 }
    );
  }, [filteredItems]);

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const hasActiveFilter = Boolean(searchQuery.trim() || startDate || endDate);

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    if (filteredItems.length === 0) return;
    exportPenerimaanLainnyaToExcel(filteredItems, { searchQuery, startDate, endDate });
    triggerNotice(`${filteredItems.length} data Penerimaan Lainnya berhasil diexport ke Excel.`);
  };

  const handleStartEdit = () => {
    setMasterKas(loadMasterKas());
    setMasterDivisi(loadMasterDivisi());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    editScopeIdsRef.current = new Set(scopedItems.map((row) => row.id));
    setDraftItems(scopedItems.map((row) => ({ ...row })));
    setManualKasIds(new Set());
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setManualKasIds(new Set());
    editScopeIdsRef.current = new Set();
    setIsEditing(false);
    refreshFromStorage();
    markSynced();
  };

  const handleReloadDraftFromBackground = () => {
    const freshAll = loadPenerimaanLainnyaFromStorage();
    const freshMasterKas = loadMasterKas();
    setItems(freshAll);
    setMasterKas(freshMasterKas);
    setMasterDivisi(loadMasterDivisi());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    const isFullScope =
      allowedOperationalBranches.length >= 2 &&
      (allowedKasList.length === 0 || allowedKasList.length >= freshMasterKas.length);
    const allowedKasSet = new Set(allowedKasList.map((k) => k.trim().toLowerCase()));
    const freshScoped = isFullScope
      ? freshAll
      : freshAll.filter((row) => {
          const kasClean = (row.kas || '').trim().toLowerCase();
          if (kasClean && allowedKasSet.size > 0 && allowedKasSet.has(kasClean)) return true;
          return isBranchInAllowedList(
            resolveRecordCabang({ cabang: row.cabang, divisi: row.divisi, kas: row.kas }),
            allowedOperationalBranches
          );
        });
    editScopeIdsRef.current = new Set(freshScoped.map((row) => row.id));
    setDraftItems(freshScoped.map((row) => ({ ...row })));
    setManualKasIds(new Set());
    markSynced();
    triggerNotice('Data form edit dimuat ulang dengan pembaruan terbaru.');
  };

  const handleSaveEdit = () => {
    const sanitized: PenerimaanLainnyaItem[] = draftItems.map((row) => {
      const cleanDivisi = (row.divisi || '').trim();
      const cleanKas = row.kas.trim();
      return {
        ...row,
        ...(cleanDivisi ? { divisi: cleanDivisi } : { divisi: undefined }),
        keterangan: row.keterangan.trim() || '-',
        tunai: Math.max(0, Math.round(Number(row.tunai) || 0)),
        transfer: Math.max(0, Math.round(Number(row.transfer) || 0)),
        cek: Math.max(0, Math.round(Number(row.cek) || 0)),
        kas: cleanKas,
        cabang:
          row.cabang ??
          resolveActiveSettlementWilayah(
            homebaseCabang,
            allowedOperationalBranches,
            cleanKas
          ),
      };
    });

    const latestAll = loadPenerimaanLainnyaFromStorage();
    const scopeIds = editScopeIdsRef.current;
    const preservedOtherRows = latestAll.filter((r) => !scopeIds.has(r.id));
    const mergedAll = [...sanitized, ...preservedOtherRows];

    setItems(mergedAll);
    savePenerimaanLainnyaToStorage(mergedAll);
    diffAndLogRecordList({
      modul: 'Penerimaan Lain',
      beforeItems: scopedItems,
      afterItems: sanitized,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.keterangan} (${formatDateDDMMYYYY(r.tglSetor)})`,
      fields: PENERIMAAN_LAIN_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Transaksi dihapus (Tunai: ${formatNominal(r.tunai)}; Transfer: ${formatNominal(r.transfer)}; Cek: ${formatNominal(r.cek)}; Kas: ${r.kas || '-'})`,
    });
    setDraftItems([]);
    setManualKasIds(new Set());
    editScopeIdsRef.current = new Set();
    setIsEditing(false);
    markSynced();
    triggerNotice('Perubahan data Penerimaan Lainnya berhasil disimpan.');
  };

  const handleDraftFieldChange = <K extends keyof PenerimaanLainnyaItem>(
    id: string,
    field: K,
    value: PenerimaanLainnyaItem[K]
  ) => {
    if (field === 'kas') {
      const kasStr = String(value ?? '').trim();
      setManualKasIds((prev) => {
        const next = new Set(prev);
        if (kasStr) next.add(id);
        else next.delete(id);
        return next;
      });
    }

    const isCashOrDivisi =
      field === 'tunai' || field === 'transfer' || field === 'cek' || field === 'divisi';

    setDraftItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const nextRow: PenerimaanLainnyaItem = { ...row, [field]: value };
        if (isCashOrDivisi) {
          const isManual = manualKasIds.has(id);
          const baseKas = field === 'divisi' && !isManual ? '' : nextRow.kas;
          nextRow.kas = resolveAutoKasValue({
            divisi: nextRow.divisi,
            tunai: Number(nextRow.tunai) || 0,
            transfer: Number(nextRow.transfer) || 0,
            cek: Number(nextRow.cek) || 0,
            currentKas: baseKas,
            isManualKas: isManual,
            defaultKasMap: divisiDefaultKasMap,
            wilayah: resolveActiveSettlementWilayah(
              homebaseCabang,
              allowedOperationalBranches,
              nextRow.kas
            ),
            allowedKas: allowedKasList,
          });
        }
        return nextRow;
      })
    );
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
    setManualKasIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleSaveNewItems = (newItems: PenerimaanLainnyaItem[]) => {
    const latestAll = loadPenerimaanLainnyaFromStorage();
    const updated = [...newItems, ...latestAll];
    setItems(updated);
    savePenerimaanLainnyaToStorage(updated);
    if (newItems.length > 0) {
      if (newItems.length <= 10) {
        void recordAuditLogsBatch(
          newItems.map((entry) => ({
            modul: 'Penerimaan Lain',
            aksi: 'TAMBAH',
            referensi: `${entry.keterangan} (${formatDateDDMMYYYY(entry.tglSetor)})`,
            ringkasanPerubahan: [
              entry.tunai ? `Tunai: ${formatNominal(entry.tunai)}` : '',
              entry.transfer ? `Transfer: ${formatNominal(entry.transfer)}` : '',
              entry.cek ? `Cek: ${formatNominal(entry.cek)}` : '',
              entry.kas ? `Kas: ${entry.kas}` : '',
            ]
              .filter(Boolean)
              .join('; ') || 'Transaksi penerimaan ditambahkan',
          }))
        );
      } else {
        const total = newItems.reduce(
          (s, r) => s + (Number(r.tunai) || 0) + (Number(r.transfer) || 0) + (Number(r.cek) || 0),
          0
        );
        void recordAuditLog({
          modul: 'Penerimaan Lain',
          aksi: 'TAMBAH',
          referensi: `${newItems.length} transaksi penerimaan`,
          ringkasanPerubahan: `Total Penerimaan: ${formatNominal(total)}`,
        });
      }
    }
    if (isEditing) {
      setDraftItems(updated.map((row) => ({ ...row })));
    }
    setCurrentPage(1);
    triggerNotice(`${newItems.length} data Penerimaan Lainnya berhasil disimpan.`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* Header Judul Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Penerimaan Lainnya</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredItems.length} transaksi
            <span aria-hidden="true" className="mx-1.5">
              ·
            </span>
            Tunai Rp {formatNominal(totals.tunai)}
            <span aria-hidden="true" className="mx-1.5">
              ·
            </span>
            Transfer Rp {formatNominal(totals.transfer)}
            <span aria-hidden="true" className="mx-1.5">
              ·
            </span>
            Cek Rp {formatNominal(totals.cek)}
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
        {/* Baris Tombol Utama Add & Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          {canEditOperational ? (
            <button
              type="button"
              onClick={() => setShowAddDrawer(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-500">Mode Lihat (Read-only)</span>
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

        {/* Baris Filter Search & Periode (Tgl Setor) */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 py-3 border-y border-slate-200 shrink-0">
          <div className="relative w-full xl:w-96">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search (Divisi, Keterangan, Kas)"
              aria-label="Search Penerimaan Lainnya"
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

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
              Periode
            </span>

            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setCurrentPage(1);
              }}
              aria-label="Tanggal Awal Periode"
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
              aria-label="Tanggal Akhir Periode"
              className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />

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

        <BackgroundSyncBanner
          visible={isEditing && hasBackgroundUpdate}
          onReload={handleReloadDraftFromBackground}
          onDismiss={markSynced}
          message="Ada pembaruan data Penerimaan Lainnya dari perangkat lain di latar belakang. Draft edit Anda tetap aman."
        />

        {/* Baris Aksi Tabel (Kanan Atas: Edit | Save) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isEditing ? (
              <span className="text-amber-700 font-medium">
                {canDeleteData
                  ? 'Mode Edit aktif — koreksi Tgl Setor, Keterangan, nominal, Kas, atau hapus baris, lalu klik Save.'
                  : 'Mode Edit aktif — koreksi Tgl Setor, Keterangan, nominal, atau Kas, lalu klik Save.'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Tabel terkunci (read-only) · Menampilkan {filteredItems.length} dari {scopedItems.length} data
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
                  disabled={scopedItems.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>

        {/* Tabel Utama Daftar Penerimaan Lainnya */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-sm border-collapse min-w-[920px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Tgl Setor
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                  Keterangan
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Tunai
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Transfer
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Cek
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap w-32">Kas</th>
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
                    colSpan={isEditing && canDeleteData ? 8 : 7}
                    className="px-6 py-14 text-center text-slate-500"
                  >
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data Penerimaan Lainnya yang sesuai dengan filter.'
                        : 'Belum ada data Penerimaan Lainnya.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                      {hasActiveFilter
                        ? 'Ubah kata kunci pencarian atau rentang Periode untuk melihat data lainnya.'
                        : canEditOperational
                          ? 'Klik tombol Add untuk mencatat transaksi penerimaan kas di luar faktur penjualan.'
                          : 'Belum ada transaksi penerimaan lainnya yang tercatat.'}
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
                      <button
                        type="button"
                        onClick={() => setShowAddDrawer(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    ) : null}
                  </td>
                </tr>
              ) : (
                paginatedItems.map((row, idx) => (
                  <tr
                    key={row.id}
                    className={`${
                      isEditing
                        ? 'bg-amber-50/20'
                        : idx % 2 === 1
                          ? 'bg-slate-50/50 hover:bg-blue-50/35'
                          : 'bg-white hover:bg-blue-50/35'
                    } transition-colors`}
                  >
                    {/* 1. Tgl Setor */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="date"
                          value={row.tglSetor}
                          onChange={(e) =>
                            handleDraftFieldChange(row.id, 'tglSetor', e.target.value)
                          }
                          aria-label="Tgl Setor"
                          className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-700">{formatDateDDMMYYYY(row.tglSetor)}</span>
                      )}
                    </td>

                    {/* 2. Divisi */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={row.divisi || ''}
                          onChange={(e) =>
                            handleDraftFieldChange(row.id, 'divisi', e.target.value)
                          }
                          aria-label="Divisi"
                          className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          <option value="">-- Divisi --</option>
                          {row.divisi && !masterDivisi.includes(row.divisi) && (
                            <option value={row.divisi}>{row.divisi}</option>
                          )}
                          {masterDivisi.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-700">{row.divisi || '-'}</span>
                      )}
                    </td>

                    {/* 3. Keterangan */}
                    <td className="px-3 py-2 border-r border-slate-200">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.keterangan}
                          onChange={(e) =>
                            handleDraftFieldChange(row.id, 'keterangan', e.target.value)
                          }
                          aria-label="Keterangan"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="font-medium text-slate-900">{row.keterangan}</span>
                      )}
                    </td>

                    {/* 3. Tunai */}
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={row.tunai}
                          onChange={(e) =>
                            handleDraftFieldChange(
                              row.id,
                              'tunai',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label="Tunai"
                          className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span
                          className={
                            row.tunai > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                          }
                        >
                          {formatNominal(row.tunai)}
                        </span>
                      )}
                    </td>

                    {/* 4. Transfer */}
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={row.transfer}
                          onChange={(e) =>
                            handleDraftFieldChange(
                              row.id,
                              'transfer',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label="Transfer"
                          className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span
                          className={
                            row.transfer > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'
                          }
                        >
                          {formatNominal(row.transfer)}
                        </span>
                      )}
                    </td>

                    {/* 5. Cek */}
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={row.cek}
                          onChange={(e) =>
                            handleDraftFieldChange(
                              row.id,
                              'cek',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label="Cek"
                          className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span
                          className={row.cek > 0 ? 'text-slate-900 font-medium' : 'text-slate-400'}
                        >
                          {formatNominal(row.cek)}
                        </span>
                      )}
                    </td>

                    {/* 6. Kas */}
                    <td className="px-3 py-2 whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={row.kas}
                          onChange={(e) => handleDraftFieldChange(row.id, 'kas', e.target.value)}
                          aria-label="Kas"
                          className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          <option value="">-- Kas --</option>
                          {filterAllowedKasOptions(masterKas, allowedKasList, row.kas).map((k) => (
                            <option key={k} value={k}>
                              {k}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-800">{row.kas || '-'}</span>
                      )}
                    </td>

                    {/* Hapus (Mode Edit, Administrator only) */}
                    {isEditing && canDeleteData && (
                      <td className="px-2 py-2 text-center border-l border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleDeleteDraftRow(row.id)}
                          aria-label={`Hapus ${row.keterangan}`}
                          title="Hapus baris"
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>

            {/* Baris Total di bagian bawah tabel untuk Tunai, Transfer, Cek */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr className="text-xs sm:text-sm">
                <td colSpan={3} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total ({filteredItems.length} Transaksi)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totals.tunai)}
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totals.transfer)}
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totals.cek)}
                </td>
                <td colSpan={isEditing && canDeleteData ? 2 : 1} className="px-3 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Kontrol Pagination (default 10 data) */}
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

      {/* Panel Form ADD (Kanan — 6 Kolom Input Mendatar) */}
      {canEditOperational && (
        <AddPenerimaanLainnyaDrawer
          open={showAddDrawer}
          onClose={() => setShowAddDrawer(false)}
          onSave={handleSaveNewItems}
        />
      )}
    </div>
  );
}
