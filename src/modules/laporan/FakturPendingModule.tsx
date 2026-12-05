import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileSpreadsheet,
  Pencil,
  Printer,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  loadFakturPendingStatusMap,
  upsertFakturPendingStatus,
} from '../../data/fakturPendingStorage';
import { recordModuleImportBatch } from '../../data/importHistoryStorage';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import {
  deleteOpeningPendingItem,
  loadOpeningPendingItems,
  OpeningPendingItem,
  saveOpeningPendingItems,
  updateOpeningPendingItem,
} from '../../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import {
  FakturPendingRow,
  FakturPendingStatus,
  FakturPendingStatusRecord,
  makeFakturPendingKey,
} from '../../types/fakturPending';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { exportFakturPendingToExcel } from '../../utils/excelFakturPending';
import {
  downloadFakturPendingTemplate,
  makeOpeningFakturKey,
} from '../../utils/excelOpeningBalance';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { FAKTUR_PENDING_AWAL_STORAGE_KEY } from '../../utils/laporanLK';
import { ImportFakturPendingModal } from './ImportFakturPendingModal';

type StatusTab = 'Masih Pending' | 'Selesai' | 'Semua';

interface RowEditDraft {
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  status: FakturPendingStatus;
}

interface FakturPendingModuleProps {
  initialSearchQuery?: string;
}

export function FakturPendingModule({ initialSearchQuery }: FakturPendingModuleProps) {
  const [setoranList] = useState(() => loadSetoranPengantaranFromStorage());
  const [openingPendingList, setOpeningPendingList] = useState<OpeningPendingItem[]>(() =>
    loadOpeningPendingItems()
  );
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [statusMap, setStatusMap] = useState<Record<string, FakturPendingStatusRecord>>(() =>
    loadFakturPendingStatusMap()
  );
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // Filters
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusTab>('Masih Pending');
  const [searchQuery, setSearchQuery] = useState<string>(() => initialSearchQuery ?? '');

  useEffect(() => {
    if (initialSearchQuery && initialSearchQuery.trim()) {
      setSearchQuery(initialSearchQuery.trim());
      setStatusFilter('Masih Pending');
      setSelectedDivisi('');
    }
  }, [initialSearchQuery]);

  // Per-row inline Edit / Save state (map of key -> draft so user can edit one or multiple rows cleanly)
  const [editingDrafts, setEditingDrafts] = useState<Record<string, RowEditDraft>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  // Lookup Area from skppf_penjualan by No Faktur (with delivery fallback)
  const areaByFaktur = useMemo(() => {
    const map = new Map<string, string>();
    loadDeliveryFromStorage().forEach((dlv) => {
      if (dlv.noFaktur && dlv.area?.trim()) {
        map.set(dlv.noFaktur.trim().toLowerCase(), dlv.area.trim());
      }
    });
    loadPenjualanFromStorage().forEach((inv) => {
      if (inv.noFaktur && inv.area?.trim()) {
        map.set(inv.noFaktur.trim().toLowerCase(), inv.area.trim());
      }
    });
    return map;
  }, []);

  // Build full list of Pending rows (Pending > 0 from skppf_setoran_pengantaran + skppf_faktur_pending_awal)
  const allPendingRows = useMemo<FakturPendingRow[]>(() => {
    const seenFakturs = new Set<string>();
    const rows: FakturPendingRow[] = setoranList
      .filter((row) => (Number(row.pending) || 0) > 0)
      .map((row) => {
        const key = makeFakturPendingKey(row.noFaktur, row.tglSetor);
        const saved = statusMap[key];
        const normF = row.noFaktur.trim().toLowerCase();
        if (normF) seenFakturs.add(normF);
        const area = areaByFaktur.get(normF) || '-';

        return {
          key,
          deliveryId: row.deliveryId,
          tglSetor: row.tglSetor,
          pic: row.pic,
          divisi: row.divisi,
          noFaktur: row.noFaktur,
          namaToko: row.namaToko,
          area,
          jumlahPending: Number(row.pending) || 0,
          keteranganPending: saved ? saved.keteranganPending : row.ketPending || '',
          keteranganBarang: saved ? saved.keteranganBarang : '',
          ketJumlahPending: saved ? saved.ketJumlahPending : '',
          status: saved ? saved.status : 'Masih Pending',
        };
      });

    openingPendingList.forEach((rec) => {
      const normF = rec.noFaktur.trim().toLowerCase();
      if (!normF || seenFakturs.has(normF)) return;
      const key = makeFakturPendingKey(rec.noFaktur, rec.tglSetor || rec.tglFaktur);
      const saved = statusMap[key];
      rows.push({
        key,
        deliveryId: `awal_${rec.id}`,
        tglSetor: rec.tglSetor || rec.tglFaktur,
        pic: 'Saldo Awal',
        divisi: rec.divisi,
        noFaktur: rec.noFaktur,
        namaToko: rec.namaToko,
        area: rec.area || areaByFaktur.get(normF) || '-',
        jumlahPending: rec.jumlah,
        keteranganPending: saved ? saved.keteranganPending : rec.keteranganPending,
        keteranganBarang: saved ? saved.keteranganBarang : rec.keteranganBarang,
        ketJumlahPending: saved ? saved.ketJumlahPending : rec.ketJumlahPending,
        status: saved
          ? saved.status
          : rec.status === 'Selesai'
            ? 'Selesai'
            : 'Masih Pending',
      });
    });

    return rows;
  }, [setoranList, openingPendingList, statusMap, areaByFaktur]);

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

  // Counts per status tab (respecting active Divisi filter)
  const countsByStatus = useMemo(() => {
    let masihPending = 0;
    let selesai = 0;

    allPendingRows.forEach((row) => {
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return;
      }
      if (row.status === 'Selesai') {
        selesai += 1;
      } else {
        masihPending += 1;
      }
    });

    return {
      masihPending,
      selesai,
      semua: masihPending + selesai,
    };
  }, [allPendingRows, selectedDivisi]);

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

      if (statusFilter !== 'Semua' && row.status !== statusFilter) {
        return false;
      }

      if (q) {
        const matches =
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          row.area.toLowerCase().includes(q) ||
          row.divisi.toLowerCase().includes(q) ||
          row.keteranganPending.toLowerCase().includes(q) ||
          row.keteranganBarang.toLowerCase().includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [allPendingRows, selectedDivisi, statusFilter, searchQuery]);

  const totalPendingNominal = useMemo(
    () => filteredRows.reduce((sum, row) => sum + row.jumlahPending, 0),
    [filteredRows]
  );

  const handleStartRowEdit = (row: FakturPendingRow) => {
    setEditingDrafts((prev) => ({
      ...prev,
      [row.key]: {
        keteranganPending: row.keteranganPending,
        keteranganBarang: row.keteranganBarang,
        ketJumlahPending: row.ketJumlahPending,
        status: row.status,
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

    handleCancelRowEdit(row.key);
    triggerNotice(
      `Faktur ${row.noFaktur} tersimpan (Status: ${record.status}).`
    );
  };

  const handleDeleteOpeningRow = (row: FakturPendingRow) => {
    if (!row.deliveryId.startsWith('awal_')) return;
    const openingId = row.deliveryId.slice('awal_'.length);
    const updatedOpening = deleteOpeningPendingItem(openingId);
    setOpeningPendingList(updatedOpening);
    handleCancelRowEdit(row.key);
    triggerNotice(`Data Saldo Awal pending ${row.noFaktur} berhasil dihapus.`);
  };

  const handleImportOpeningPending = (
    imported: OpeningPendingItem[],
    mode: 'append' | 'replace',
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount?: number
  ) => {
    const { batchId, taggedItems } = recordModuleImportBatch<OpeningPendingItem>({
      modul: 'Faktur Pending',
      fileName,
      importedItems: imported,
      mode,
      previousSnapshot: openingPendingList,
      storageKey: FAKTUR_PENDING_AWAL_STORAGE_KEY,
    });
    const nextList = mode === 'replace' ? taggedItems : [...openingPendingList, ...taggedItems];
    saveOpeningPendingItems(nextList);
    setOpeningPendingList(nextList);
    if (addedDivisiCount && addedDivisiCount > 0) {
      setMasterDivisi(loadMasterDivisi());
    }
    const dupInfo = skippedDuplicates > 0 ? ` (${skippedDuplicates} duplikat dilewati)` : '';
    const divInfo =
      addedDivisiCount && addedDivisiCount > 0
        ? ` · ${addedDivisiCount} divisi baru ditambahkan`
        : '';
    triggerNotice(
      `Berhasil mengimport ${taggedItems.length} Faktur Pending Saldo Awal (${batchId})${dupInfo}${divInfo}.`
    );
  };

  const handleExportExcel = () => {
    if (filteredRows.length === 0) return;
    exportFakturPendingToExcel(filteredRows, {
      divisi: selectedDivisi,
      statusFilter,
    });
  };

  const handlePrint = () => {
    if (filteredRows.length === 0) return;
    window.print();
  };

  const companyName = useMemo(() => {
    try {
      const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
      return saved && saved.trim() ? saved.trim() : DEFAULT_COMPANY_NAME;
    } catch {
      return DEFAULT_COMPANY_NAME;
    }
  }, []);

  const canExportOrPrint = filteredRows.length > 0;

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman + Export Excel & Print */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            List Faktur Pending
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredRows.length} faktur ditampilkan ({statusFilter})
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
          Divisi: {selectedDivisi || 'Semua Divisi'} · Status: {statusFilter}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5 print:p-0 print:overflow-visible">
        {/* 3. Filter Bagian Atas (Divisi & Status) */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3.5 border-b border-slate-200 shrink-0 no-print">
          <div className="flex flex-wrap items-center gap-4">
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

            {/* Filter Status */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
                Status
              </span>
              <div
                role="tablist"
                aria-label="Filter status faktur pending"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
              >
                {(
                  [
                    {
                      value: 'Masih Pending' as const,
                      label: `Masih Pending (${countsByStatus.masihPending})`,
                    },
                    {
                      value: 'Selesai' as const,
                      label: `Selesai (${countsByStatus.selesai})`,
                    },
                    {
                      value: 'Semua' as const,
                      label: `Semua (${countsByStatus.semua})`,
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
                        isActive
                          ? 'bg-white text-blue-800 font-semibold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Pencarian cepat */}
          <div className="relative w-full xl:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari No Faktur, Toko, Area..."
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

        {/* 4. Tabel List Faktur Pending (9 Kolom) */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white print:border-slate-400 print:overflow-visible">
          <table className="w-full text-xs border-collapse min-w-[1280px] print:min-w-0">
            <thead className="sticky top-0 z-10 border-b border-slate-300">
              <tr className="font-semibold">
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-36">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[170px]">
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

                {/* 9. Aksi */}
                <th className="px-3 py-2.5 text-center bg-slate-100 text-slate-700 whitespace-nowrap w-48 no-print">
                  Aksi
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-14 text-center text-slate-500">
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {allPendingRows.length === 0
                        ? 'Belum ada faktur dengan nilai Pending di Setoran Pengantaran.'
                        : `Tidak ada faktur berstatus "${statusFilter}" yang cocok dengan filter.`}
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {allPendingRows.length === 0
                        ? 'Daftar ini terisi otomatis dari baris transaksi pada Setoran Pengantaran yang kolom Pending-nya bernilai lebih dari 0.'
                        : 'Coba ubah pilihan filter Divisi, tab Status, atau kata kunci pencarian.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const draft = editingDrafts[row.key];
                  const isRowEditing = Boolean(draft);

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

                      {/* 2. No Faktur */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {row.noFaktur}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-400">
                          {formatDateDDMMYYYY(row.tglSetor)} · {row.pic}
                        </div>
                      </td>

                      {/* 3. Nama Toko */}
                      <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                        {row.namaToko}
                      </td>

                      {/* 4. Area (dari skppf_penjualan) */}
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                        {row.area}
                      </td>

                      {/* 5. Jumlah (nominal Pending) */}
                      <td className="px-3 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        {formatNominal(row.jumlahPending)}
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

                      {/* 9. Aksi (Edit | Save + Pilihan Status saat Mode Edit) */}
                      <td className="px-2.5 py-2 text-center whitespace-nowrap no-print">
                        {isRowEditing ? (
                          <div className="flex flex-col gap-1.5 items-stretch">
                            <select
                              value={draft.status}
                              onChange={(e) =>
                                handleDraftFieldChange(
                                  row.key,
                                  'status',
                                  e.target.value as FakturPendingStatus
                                )
                              }
                              aria-label={`Status penyelesaian untuk ${row.noFaktur}`}
                              className="w-full px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            >
                              <option value="Masih Pending">Masih Pending</option>
                              <option value="Selesai">Selesai</option>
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
                              {row.deliveryId.startsWith('awal_') && (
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
                          <div className="inline-flex items-center justify-center gap-2">
                            <span
                              className={`text-xs font-medium ${
                                row.status === 'Selesai'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {row.status}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleStartRowEdit(row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 border border-slate-300 rounded transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3 h-3 text-slate-600" />
                              Edit
                            </button>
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
                <td colSpan={4} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total Pending ({filteredRows.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalPendingNominal)}
                </td>
                <td colSpan={3} className="px-3 py-2.5 border-r border-slate-200" />
                <td className="px-3 py-2.5 no-print" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {isImportModalOpen && (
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
