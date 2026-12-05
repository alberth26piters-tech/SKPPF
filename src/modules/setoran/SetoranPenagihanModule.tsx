import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { SearchableCombobox } from '../../components/SearchableCombobox';
import { SignedNumberInput } from '../../components/SignedNumberInput';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { loadMasterKas } from '../../data/masterDataStorage';
import {
  loadSetoranPenagihanFromStorage,
  saveSetoranPenagihanToStorage,
} from '../../data/setoranPenagihanStorage';
import {
  computePelunasanTotal,
  PenagihanSettlementField,
  SetoranPenagihanItem,
} from '../../types/setoranPenagihan';
import { exportSetoranPenagihanToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { AddSetoranPenagihanDrawer } from './AddSetoranPenagihanDrawer';

export function SetoranPenagihanModule() {
  const [items, setItems] = useState<SetoranPenagihanItem[]>(() =>
    loadSetoranPenagihanFromStorage()
  );
  const [masterKas] = useState<string[]>(() => loadMasterKas());

  // Quick search, Tgl Setor range & cascading PIC/Divisi filters
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedPic, setSelectedPic] = useState('');
  const [selectedDivisi, setSelectedDivisi] = useState('');

  // Row detail expansion (click row to inspect breakdown)
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // Edit / Save mode
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<SetoranPenagihanItem[]>([]);
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());

  // Right slide-over Form Add drawer
  const [showAddDrawer, setShowAddDrawer] = useState(false);

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Inline confirmation notice
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const activeSource = isEditing ? draftItems : items;

  // Cascading / Dependent Filter Options mengikuti rentang Tgl Setor & PIC terpilih
  const { picOptions, divisiOptions } = useMemo(() => {
    const dateMatched = activeSource.filter((row) => {
      if (startDate && row.tglSetor < startDate) return false;
      if (endDate && row.tglSetor > endDate) return false;
      return true;
    });

    const picSet = new Set<string>();
    dateMatched.forEach((row) => {
      if (row.pic?.trim()) picSet.add(row.pic.trim());
    });
    const pics = Array.from(picSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activePic =
      selectedPic && pics.some((p) => p.toLowerCase() === selectedPic.trim().toLowerCase())
        ? selectedPic.trim().toLowerCase()
        : '';

    const picMatched = activePic
      ? dateMatched.filter((row) => row.pic.trim().toLowerCase() === activePic)
      : dateMatched;

    const divisiSet = new Set<string>();
    picMatched.forEach((row) => {
      if (row.divisi?.trim()) divisiSet.add(row.divisi.trim());
    });
    const divisis = Array.from(divisiSet).sort((a, b) => a.localeCompare(b, 'id'));

    return { picOptions: pics, divisiOptions: divisis };
  }, [activeSource, startDate, endDate, selectedPic]);

  // Auto-reset PIC / Divisi jika nilainya tidak lagi ada pada rentang Tgl Setor baru
  useEffect(() => {
    if (
      selectedPic &&
      !picOptions.some((p) => p.toLowerCase() === selectedPic.trim().toLowerCase())
    ) {
      setSelectedPic('');
    }
  }, [picOptions, selectedPic]);

  useEffect(() => {
    if (
      selectedDivisi &&
      !divisiOptions.some((d) => d.toLowerCase() === selectedDivisi.trim().toLowerCase())
    ) {
      setSelectedDivisi('');
    }
  }, [divisiOptions, selectedDivisi]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return activeSource.filter((row) => {
      if (q) {
        const matches =
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          row.pic.toLowerCase().includes(q) ||
          row.divisi.toLowerCase().includes(q) ||
          row.kas.toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (startDate && row.tglSetor < startDate) return false;
      if (endDate && row.tglSetor > endDate) return false;
      if (
        selectedPic &&
        row.pic.trim().toLowerCase() !== selectedPic.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return false;
      }

      return true;
    });
  }, [activeSource, searchQuery, startDate, endDate, selectedPic, selectedDivisi]);

  const totalJumlahDisetor = useMemo(
    () => filteredItems.reduce((sum, row) => sum + computePelunasanTotal(row), 0),
    [filteredItems]
  );

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const hasActiveFilter = Boolean(
    searchQuery.trim() || startDate || endDate || selectedPic || selectedDivisi
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setSelectedPic('');
    setSelectedDivisi('');
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    if (filteredItems.length === 0) return;
    exportSetoranPenagihanToExcel(filteredItems, { searchQuery, startDate, endDate });
    triggerNotice(`${filteredItems.length} data Setoran Penagihan berhasil diexport ke Excel.`);
  };

  const handleStartEdit = () => {
    setDraftItems(items.map((row) => ({ ...row })));
    setSmartTunaiIds(new Set());
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setSmartTunaiIds(new Set());
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    const sanitized: SetoranPenagihanItem[] = draftItems.map((row) => {
      const retur = Math.max(0, Math.round(Number(row.retur) || 0));
      const tunai = Math.max(0, Math.round(Number(row.tunai) || 0));
      const transfer = Math.max(0, Math.round(Number(row.transfer) || 0));
      const cek = Math.max(0, Math.round(Number(row.cek) || 0));
      const aje = Math.round(Number(row.aje) || 0);
      const jumlahDisetor = retur + tunai + transfer + cek + aje;

      return {
        ...row,
        pic: row.pic.trim() || '-',
        kas: row.kas.trim(),
        retur,
        tunai,
        transfer,
        cek,
        aje,
        jumlahDisetor,
        saldoAkhir: Math.max(0, row.sisaSebelumSetor - jumlahDisetor),
      };
    });

    const deletedCount = Math.max(0, items.length - sanitized.length);
    setItems(sanitized);
    saveSetoranPenagihanToStorage(sanitized);
    setDraftItems([]);
    setSmartTunaiIds(new Set());
    setIsEditing(false);
    triggerNotice(
      deletedCount > 0
        ? `Perubahan Setoran Penagihan disimpan (${deletedCount} baris dihapus — sisa piutang di List Kredit & Laporan LK otomatis diperbarui).`
        : 'Perubahan data Setoran Penagihan berhasil disimpan.'
    );
  };

  const handleDraftFieldChange = <K extends keyof SetoranPenagihanItem>(
    id: string,
    field: K,
    value: SetoranPenagihanItem[K]
  ) => {
    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }

    const isExceptionField = field === 'retur' || field === 'transfer' || field === 'cek';
    const isSmartRow = smartTunaiIds.has(id);

    setDraftItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next: SetoranPenagihanItem = { ...row, [field]: value };

        if (isExceptionField) {
          const num = Number(value) || 0;
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
          const targetTotal = Number(row.sisaSebelumSetor) || 0;
          const oldSaldo = targetTotal - computePelunasanTotal(row);

          if (isSmartRow) {
            const otherSum =
              (Number(next.retur) || 0) +
              (Number(next.transfer) || 0) +
              (Number(next.cek) || 0) +
              (Number(next.aje) || 0);
            next.tunai = Math.max(0, targetTotal - otherSum);
          } else if (oldSaldo === 0 && oldTunai > 0 && num > oldVal) {
            next.tunai = Math.max(0, oldTunai - (num - oldVal));
          }
        }

        const jumlahDisetor = computePelunasanTotal(next);
        return {
          ...next,
          jumlahDisetor,
          saldoAkhir: next.sisaSebelumSetor - jumlahDisetor,
        };
      })
    );
  };

  const handleBulkSetAllTunai = () => {
    if (!isEditing || filteredItems.length === 0) return;
    const visibleIds = new Set(filteredItems.map((row) => row.id));
    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = draftItems.map((row) => {
      if (!visibleIds.has(row.id)) return row;
      const targetTotal = Number(row.sisaSebelumSetor) || 0;
      const currentSaldo = targetTotal - computePelunasanTotal(row);
      if (currentSaldo > 0) {
        filledCount += 1;
        nextSmart.add(row.id);
        const nextTunai = Math.max(0, (Number(row.tunai) || 0) + currentSaldo);
        const nextRow = { ...row, tunai: nextTunai };
        const jumlahDisetor = computePelunasanTotal(nextRow);
        return {
          ...nextRow,
          jumlahDisetor,
          saldoAkhir: targetTotal - jumlahDisetor,
        };
      }
      if ((Number(row.tunai) || 0) > 0 && currentSaldo === 0) {
        nextSmart.add(row.id);
      }
      return row;
    });

    setSmartTunaiIds(nextSmart);
    setDraftItems(updated);
    triggerNotice(
      filledCount > 0
        ? `${filledCount} faktur penagihan otomatis diisi lunas Tunai (Sisa Saldo = 0). Edit kolom pengecualian jika diperlukan.`
        : 'Seluruh faktur penagihan yang tampil sudah lunas (Sisa Saldo = 0).'
    );
  };

  const handleBulkResetZero = () => {
    if (!isEditing || filteredItems.length === 0) return;
    const visibleIds = new Set(filteredItems.map((row) => row.id));
    setSmartTunaiIds((prev) => {
      const next = new Set(prev);
      visibleIds.forEach((id) => next.delete(id));
      return next;
    });
    setDraftItems((prev) =>
      prev.map((row) => {
        if (!visibleIds.has(row.id)) return row;
        return {
          ...row,
          retur: 0,
          tunai: 0,
          transfer: 0,
          cek: 0,
          aje: 0,
          jumlahDisetor: 0,
          saldoAkhir: Number(row.sisaSebelumSetor) || 0,
        };
      })
    );
    triggerNotice(`Seluruh nominal pelunasan (${visibleIds.size} faktur tampil) direset ke 0.`);
  };

  const handleDeleteDraftRow = (id: string) => {
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
    setSmartTunaiIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (expandedRowId === id) {
      setExpandedRowId(null);
    }
  };

  const handleSaveNewPenagihan = (newEntries: SetoranPenagihanItem[]) => {
    const updated = [...newEntries, ...items];
    setItems(updated);
    saveSetoranPenagihanToStorage(updated);
    if (isEditing) {
      setDraftItems(updated.map((row) => ({ ...row })));
    }
    triggerNotice(`${newEntries.length} setoran penagihan berhasil disimpan.`);
  };

  const buildHoverSummary = (row: SetoranPenagihanItem): string => {
    const parts = [
      `Kas: ${row.kas || '-'}`,
      `Retur: ${formatNominal(row.retur)}`,
      `Tunai: ${formatNominal(row.tunai)}`,
      `Transfer: ${formatNominal(row.transfer)}`,
      `Cek: ${formatNominal(row.cek)}`,
      `Aje: ${formatNominal(row.aje)}`,
      `Sisa Saldo: ${formatNominal(row.saldoAkhir)}`,
    ];
    return parts.join(' | ');
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul & Header Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Setoran Penagihan - Nota Kredit
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredItems.length} transaksi setoran
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Disetor Rp {formatNominal(totalJumlahDisetor)}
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
        {/* Tombol Utama Add Setoran Tagihan & Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowAddDrawer(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Setoran Tagihan
            </button>

            <span className="text-xs text-slate-500">
              Klik baris tabel untuk melihat rincian Retur, Tunai, Transfer, Cek, Aje, Kas, dan Sisa Saldo.
            </span>
          </div>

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

        {/* Filter Search, Rentang Tgl Setor & Cascading PIC / Divisi */}
        <div className="relative z-20 flex flex-col gap-2.5 py-3 border-y border-slate-200 shrink-0">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="relative w-full xl:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search (No Faktur, Nama Toko, Kas)"
                aria-label="Search Setoran Penagihan"
                className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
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

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Tgl Setor
              </span>

              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Tanggal Awal Setor"
                className="px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />

              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>

              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Tanggal Akhir Setor"
                className="px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">PIC</span>
                <SearchableCombobox
                  id="spn-filter-pic"
                  value={selectedPic}
                  options={picOptions}
                  onChange={(val) => {
                    setSelectedPic(val);
                    setCurrentPage(1);
                  }}
                  allLabel="Semua PIC"
                  ariaLabel="Filter PIC Kolektor"
                  className="w-44"
                  emptyMessage="Tidak ada PIC pada rentang Tgl Setor ini"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Divisi</span>
                <SearchableCombobox
                  id="spn-filter-divisi"
                  value={selectedDivisi}
                  options={divisiOptions}
                  onChange={(val) => {
                    setSelectedDivisi(val);
                    setCurrentPage(1);
                  }}
                  allLabel="Semua Divisi"
                  ariaLabel="Filter Divisi"
                  className="w-40"
                  emptyMessage="Tidak ada Divisi pada filter ini"
                />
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
        </div>

        {/* Baris Aksi Tabel (Kanan Atas: Edit | Save) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isEditing ? (
              <span className="text-amber-700 font-medium">
                Mode Edit aktif — koreksi Tgl Setor, PIC, rincian pelunasan, atau hapus baris, lalu klik Save.
                {items.length > draftItems.length && (
                  <strong className="ml-1.5 text-red-700">
                    ({items.length - draftItems.length} baris akan dihapus saat Save)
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

          <div className="flex flex-wrap items-center gap-2">
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={handleBulkSetAllTunai}
                  disabled={filteredItems.length === 0}
                  title="Isi otomatis kolom Tunai = Sisa Tagihan untuk seluruh faktur yang tampil"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Set Semua Tunai
                </button>
                <button
                  type="button"
                  onClick={handleBulkResetZero}
                  disabled={filteredItems.length === 0}
                  title="Kembalikan seluruh nominal pelunasan yang tampil ke 0"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset 0
                </button>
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
                disabled={items.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </button>
            )}
          </div>
        </div>

        {/* 2. Tabel Utama Daftar Setoran Tagihan (6 Kolom persis) */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-sm border-collapse min-w-[820px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  DIVISI
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  TGL Setor
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  PIC
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  NO FAKTUR
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                  NAMA TOKO
                </th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap w-40">
                  JUMLAH FAKTUR
                </th>
                {isEditing && (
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
                    colSpan={isEditing ? 7 : 6}
                    className="px-6 py-14 text-center text-slate-500"
                  >
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data Setoran Penagihan yang sesuai dengan filter.'
                        : 'Belum ada riwayat Setoran Penagihan.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                      {hasActiveFilter
                        ? 'Ubah kata kunci pencarian atau rentang Tgl Setor untuk melihat transaksi lainnya.'
                        : 'Klik tombol Add Setoran Tagihan untuk mencatat pelunasan faktur Kredit dari Setoran Pengantaran.'}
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
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowAddDrawer(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Setoran Tagihan
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedItems.map((row, idx) => {
                  const isExpanded = isEditing || expandedRowId === row.id;
                  const disetor = computePelunasanTotal(row);
                  const saldoSisa = row.sisaSebelumSetor - disetor;

                  return (
                    <Fragment key={row.id}>
                      <tr
                        title={buildHoverSummary(row)}
                        onClick={() => {
                          if (!isEditing) {
                            setExpandedRowId((prev) => (prev === row.id ? null : row.id));
                          }
                        }}
                        className={`${
                          isEditing
                            ? 'bg-amber-50/25'
                            : idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/40 cursor-pointer'
                              : 'bg-white hover:bg-blue-50/40 cursor-pointer'
                        } transition-colors`}
                      >
                        {/* 1. DIVISI */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                          <div className="inline-flex items-center gap-1.5">
                            {!isEditing &&
                              (isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ))}
                            <span>{row.divisi}</span>
                          </div>
                        </td>

                        {/* 2. TGL Setor */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                          {isEditing ? (
                            <input
                              type="date"
                              value={row.tglSetor}
                              onChange={(e) =>
                                handleDraftFieldChange(row.id, 'tglSetor', e.target.value)
                              }
                              aria-label="TGL Setor"
                              className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <span className="text-slate-700">
                              {formatDateDDMMYYYY(row.tglSetor)}
                            </span>
                          )}
                        </td>

                        {/* 3. PIC */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.pic}
                              onChange={(e) =>
                                handleDraftFieldChange(row.id, 'pic', e.target.value)
                              }
                              aria-label="PIC"
                              className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <span className="text-slate-800">{row.pic}</span>
                          )}
                        </td>

                        {/* 4. NO FAKTUR */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">
                          {row.noFaktur}
                        </td>

                        {/* 5. NAMA TOKO */}
                        <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                          {row.namaToko}
                        </td>

                        {/* 6. JUMLAH FAKTUR */}
                        <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                          {formatNominal(disetor)}
                        </td>

                        {isEditing && (
                          <td className="px-2 py-2 text-center border-l border-slate-200">
                            <button
                              type="button"
                              onClick={() => handleDeleteDraftRow(row.id)}
                              aria-label={`Hapus setoran faktur ${row.noFaktur}`}
                              title="Hapus baris"
                              className="inline-flex items-center justify-center w-7 h-7 rounded text-red-600 hover:text-red-800 hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>

                      {/* Detail Rincian Pelunasan (saat baris diklik atau dalam Mode Edit) */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td
                            colSpan={isEditing ? 7 : 6}
                            className="px-5 py-2.5 border-t border-slate-200"
                          >
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-700">Kas:</span>
                                  <select
                                    value={row.kas}
                                    onChange={(e) =>
                                      handleDraftFieldChange(row.id, 'kas', e.target.value)
                                    }
                                    aria-label={`Kas untuk ${row.noFaktur}`}
                                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                  >
                                    <option value="">-- Kas --</option>
                                    {row.kas && !masterKas.includes(row.kas) && (
                                      <option value={row.kas}>{row.kas}</option>
                                    )}
                                    {masterKas.map((k) => (
                                      <option key={k} value={k}>
                                        {k}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {(
                                  [
                                    { key: 'retur', label: 'Retur' },
                                    { key: 'tunai', label: 'Tunai' },
                                    { key: 'transfer', label: 'Transfer' },
                                    { key: 'cek', label: 'Cek' },
                                    { key: 'aje', label: 'Aje' },
                                  ] as { key: PenagihanSettlementField; label: string }[]
                                ).map((f) => (
                                  <div key={f.key} className="flex items-center gap-1">
                                    <span className="font-medium text-slate-600">{f.label}:</span>
                                    {f.key === 'aje' ? (
                                      <SignedNumberInput
                                        value={Number(row.aje) || 0}
                                        onChange={(nextNum) =>
                                          handleDraftFieldChange(row.id, 'aje', nextNum)
                                        }
                                        ariaLabel={`${f.label} untuk ${row.noFaktur}`}
                                        className="w-24 px-2 py-1 text-xs font-mono tabular-nums text-right bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                      />
                                    ) : (
                                      <input
                                        type="number"
                                        min={0}
                                        value={row[f.key]}
                                        onChange={(e) =>
                                          handleDraftFieldChange(
                                            row.id,
                                            f.key,
                                            Math.max(0, Math.round(Number(e.target.value) || 0))
                                          )
                                        }
                                        aria-label={`${f.label} untuk ${row.noFaktur}`}
                                        className="w-24 px-2 py-1 text-xs font-mono tabular-nums text-right bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                      />
                                    )}
                                  </div>
                                ))}

                                <span
                                  className={`font-mono tabular-nums font-semibold ml-auto ${
                                    saldoSisa === 0 ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  Sisa Saldo: Rp {formatNominal(saldoSisa)}
                                </span>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-700 tabular-nums">
                                <span>
                                  Kas Tujuan:{' '}
                                  <strong className="text-slate-900">{row.kas || '-'}</strong>
                                </span>
                                <span aria-hidden="true" className="text-slate-300">|</span>
                                <span className="font-mono">
                                  Retur: <strong>{formatNominal(row.retur)}</strong>
                                </span>
                                <span className="font-mono">
                                  Tunai: <strong>{formatNominal(row.tunai)}</strong>
                                </span>
                                <span className="font-mono">
                                  Transfer: <strong>{formatNominal(row.transfer)}</strong>
                                </span>
                                <span className="font-mono">
                                  Cek: <strong>{formatNominal(row.cek)}</strong>
                                </span>
                                <span className="font-mono">
                                  Aje: <strong>{formatNominal(row.aje)}</strong>
                                </span>
                                <span aria-hidden="true" className="text-slate-300">|</span>
                                <span
                                  className={`font-mono font-semibold ${
                                    saldoSisa === 0 ? 'text-emerald-700' : 'text-amber-700'
                                  }`}
                                >
                                  Sisa Saldo: Rp {formatNominal(saldoSisa)}
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>

            {/* Baris Total Nominal di bagian bawah tabel */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr className="text-xs sm:text-sm">
                <td colSpan={5} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total Setoran Tagihan ({filteredItems.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalJumlahDisetor)}
                </td>
                {isEditing && <td className="border-l border-slate-200" />}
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

      {/* 3. Panel / Drawer Form Add (Kanan) */}
      <AddSetoranPenagihanDrawer
        open={showAddDrawer}
        existingItems={items}
        onClose={() => setShowAddDrawer(false)}
        onSave={handleSaveNewPenagihan}
      />
    </div>
  );
}
