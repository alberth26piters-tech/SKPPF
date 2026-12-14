import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Lock,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { recordModuleImportBatch } from '../../data/importHistoryStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  loadAllKnownStoreNames,
  loadTandaTerimaFromStorage,
  saveTandaTerimaToStorage,
  syncTandaTerimaStoreNamesToDownstream,
} from '../../data/tandaTerimaStorage';
import {
  diffAndLogRecordList,
  recordAuditLog,
  recordAuditLogsBatch,
} from '../../services/auditLogService';
import { syncTandaTerimaSelesaiFlagsToParents } from '../../services/konfirmasiSelesaiService';
import { AuditFieldDef } from '../../types/auditLog';
import { isPenjualanConfirmedSelesai, PenjualanItem } from '../../types/penjualan';
import {
  detectTandaTerimaJenis,
  isTandaTerimaConfirmedSelesai,
  JenisTandaTerima,
  TANDA_TERIMA_STORAGE_KEY,
  TandaTerimaItem,
} from '../../types/tandaTerima';
import { exportTandaTerimaToExcel } from '../../utils/excelExports';
import { downloadTandaTerimaTemplate } from '../../utils/excelTandaTerima';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../../utils/partialInvoice';
import { AddTandaTerimaDrawer } from './AddTandaTerimaDrawer';
import { EditTandaTerimaDrawer } from './EditTandaTerimaDrawer';
import { ImportTandaTerimaModal } from './ImportTandaTerimaModal';
import { PrintTandaTerimaModal } from './PrintTandaTerimaModal';

type TandaTerimaViewTab = 'semua' | 'belum-selesai';

interface UnfinishedTandaTerimaGroup {
  groupKey: string;
  noTandaTerima: string;
  tglTandaTerima: string;
  divisi: string;
  jenisTT: JenisTandaTerima;
  rows: TandaTerimaItem[];
  totalFakturCount: number;
  selesaiCount: number;
  belumSelesaiCount: number;
  waitingCheckCount: number;
  totalManual: number;
  totalSisaBelumSelesai: number;
  rekapList: string[];
  storeList: string[];
  fakturList: string[];
}

const TANDA_TERIMA_AUDIT_FIELDS: AuditFieldDef<TandaTerimaItem>[] = [
  { key: 'tglTandaTerima', label: 'Tgl Tanda Terima', type: 'date' },
  { key: 'noTandaTerima', label: 'No Tanda Terima', type: 'text' },
  { key: 'namaToko', label: 'Nama Toko', type: 'text' },
  { key: 'jumlahFaktur', label: 'Jumlah Faktur', type: 'currency' },
  { key: 'jumlahManual', label: 'Jumlah Manual', type: 'currency' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
];

export function TandaTerimaModule() {
  const { session, canEditOperational, canDeleteData } = useAuth();
  const [activeViewTab, setActiveViewTab] = useState<TandaTerimaViewTab>('semua');
  const [items, setItems] = useState<TandaTerimaItem[]>(() => loadTandaTerimaFromStorage());
  const [penjualanRefreshTick, setPenjualanRefreshTick] = useState(0);
  const [knownStoreNames, setKnownStoreNames] = useState<string[]>(() =>
    loadAllKnownStoreNames()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Pagination (default 10 rows per page for fast rendering of bulk imports)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Edit / Save mode
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<TandaTerimaItem[]>([]);

  // Right slide-over Form ADD drawer, Form Edit drawer, Import modal & Print modal
  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [editDrawerNoTT, setEditDrawerNoTT] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [printNoTT, setPrintNoTT] = useState<string | null>(null);

  // Subtle inline confirmation notice & validation error
  const [notice, setNotice] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3600);
  };

  // Lookup Penjualan records for audit trail ("Faktur awal: Toko A"), cumulative allocation, & Status Selesai sync
  const penjualanList = useMemo(
    () => loadPenjualanFromStorage(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, penjualanRefreshTick]
  );

  const penjualanLookup = useMemo(() => {
    const byId = new Map<string, PenjualanItem>();
    const byFaktur = new Map<string, PenjualanItem>();
    penjualanList.forEach((p) => {
      if (p.id) byId.set(p.id, p);
      const fk = normInvoiceKey(p.noFaktur);
      if (fk && fk !== '-' && !byFaktur.has(fk)) byFaktur.set(fk, p);
    });
    return { byId, byFaktur };
  }, [penjualanList]);

  const penjualanStoreLookup = useMemo(() => {
    const byId = new Map<string, string>();
    const byFaktur = new Map<string, string>();
    penjualanList.forEach((p) => {
      const store = (p.namaToko || '').trim();
      if (!store) return;
      if (p.id) byId.set(p.id, store);
      const fk = normInvoiceKey(p.noFaktur);
      if (fk && !byFaktur.has(fk)) byFaktur.set(fk, store);
    });
    return { byId, byFaktur };
  }, [penjualanList]);

  const isRowEffectivelySelesai = (row: TandaTerimaItem): boolean => {
    if (isTandaTerimaConfirmedSelesai(row)) return true;
    const parent =
      (row.penjualanId ? penjualanLookup.byId.get(row.penjualanId) : undefined) ??
      penjualanLookup.byFaktur.get(normInvoiceKey(row.noFaktur));
    return parent ? isPenjualanConfirmedSelesai(parent) : false;
  };

  const resolveOriginalStore = (row: TandaTerimaItem): string => {
    if (row.namaTokoAsli?.trim()) return row.namaTokoAsli.trim();
    if (row.penjualanId && penjualanStoreLookup.byId.has(row.penjualanId)) {
      return penjualanStoreLookup.byId.get(row.penjualanId) || '';
    }
    const fk = normInvoiceKey(row.noFaktur);
    if (fk && penjualanStoreLookup.byFaktur.has(fk)) {
      return penjualanStoreLookup.byFaktur.get(fk) || '';
    }
    return '';
  };

  const activeSource = isEditing ? draftItems : items;

  // Cumulative allocation per invoice across all Tanda Terima entries (reacts live during Edit mode too)
  const { allocationById, allocationByFaktur } = useMemo(() => {
    const byId = buildInvoiceAllocationMap(penjualanList, activeSource);
    const byFaktur = new Map<string, ReturnType<typeof byId.get>>();
    byId.forEach((info) => {
      const fk = normInvoiceKey(info.penjualan.noFaktur);
      if (fk && fk !== '-' && !byFaktur.has(fk)) {
        byFaktur.set(fk, info);
      }
    });
    return { allocationById: byId, allocationByFaktur: byFaktur };
  }, [penjualanList, activeSource]);

  const resolveRowAllocation = (row: TandaTerimaItem) => {
    const linked =
      (row.penjualanId ? allocationById.get(row.penjualanId) : undefined) ??
      allocationByFaktur.get(normInvoiceKey(row.noFaktur));
    if (linked) {
      return {
        sisaAlokasi: linked.sisaNominal,
        excessNominal: linked.excessNominal,
        totalAllocated: linked.allocatedManual,
        entryCount: linked.entries.length,
      };
    }
    const fakturVal = Math.max(0, Number(row.jumlahFaktur) || 0);
    const manualVal = Math.max(0, Number(row.jumlahManual) || 0);
    return {
      sisaAlokasi: Math.max(0, fakturVal - manualVal),
      excessNominal: Math.max(0, manualVal - fakturVal),
      totalAllocated: manualVal,
      entryCount: 1,
    };
  };

  const excessInvoiceSummary = useMemo(() => {
    let count = 0;
    let totalExcess = 0;
    allocationById.forEach((info) => {
      if (info.excessNominal > 0) {
        count += 1;
        totalExcess += info.excessNominal;
      }
    });
    return { count, totalExcess };
  }, [allocationById]);

  // Count how many rows share the same No Tanda Terima in draft (for 1-click "Samakan 1 TT")
  const draftCountByNoTT = useMemo(() => {
    const map = new Map<string, number>();
    if (!isEditing) return map;
    draftItems.forEach((row) => {
      const key = row.noTandaTerima.trim().toLowerCase();
      if (!key || key === '-') return;
      map.set(key, (map.get(key) ?? 0) + 1);
    });
    return map;
  }, [isEditing, draftItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return activeSource.filter((row) => {
      if (q) {
        const origStore = resolveOriginalStore(row).toLowerCase();
        const matches =
          row.divisi.toLowerCase().includes(q) ||
          row.noTandaTerima.toLowerCase().includes(q) ||
          row.noRekap.toLowerCase().includes(q) ||
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          origStore.includes(q) ||
          (row.area || '').toLowerCase().includes(q) ||
          row.keterangan.toLowerCase().includes(q);
        if (!matches) return false;
      }

      if (startDate && row.tglTandaTerima < startDate) {
        return false;
      }
      if (endDate && row.tglTandaTerima > endDate) {
        return false;
      }

      return true;
    });
  }, [activeSource, searchQuery, startDate, endDate, penjualanStoreLookup]);

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const totals = useMemo(() => {
    let jumlahFaktur = 0;
    let jumlahManual = 0;
    filteredItems.forEach((row) => {
      jumlahFaktur += Number(row.jumlahFaktur) || 0;
      jumlahManual += Number(row.jumlahManual) || 0;
    });
    return {
      jumlahFaktur,
      jumlahManual,
      selisih: jumlahFaktur - jumlahManual,
    };
  }, [filteredItems]);

  // Grouped list of ALL Tanda Terima (lama maupun baru) that still have >= 1 invoiceBelum Selesai
  const allUnfinishedGroups = useMemo<UnfinishedTandaTerimaGroup[]>(() => {
    const grouped = new Map<string, TandaTerimaItem[]>();
    items.forEach((row) => {
      const rawNo = (row.noTandaTerima || '').trim();
      const key = normInvoiceKey(rawNo) || `row-${row.id}`;
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    });

    const groups: UnfinishedTandaTerimaGroup[] = [];
    grouped.forEach((groupRows, groupKey) => {
      let selesaiCount = 0;
      let waitingCheckCount = 0;
      let totalManual = 0;
      let totalSisaBelumSelesai = 0;
      const rekapSet = new Set<string>();
      const storeSet = new Set<string>();
      const fakturList: string[] = [];

      groupRows.forEach((row) => {
        const done = isRowEffectivelySelesai(row);
        const alloc = resolveRowAllocation(row);
        totalManual += Math.max(0, Number(row.jumlahManual) || 0);

        if (done) {
          selesaiCount += 1;
        } else {
          totalSisaBelumSelesai += alloc.sisaAlokasi;
          if (alloc.sisaAlokasi <= 0) {
            waitingCheckCount += 1;
          }
        }

        const rk = (row.noRekap || '').trim();
        if (rk && rk !== '-') rekapSet.add(rk);
        const st = (row.namaToko || '').trim();
        if (st && st !== '-') storeSet.add(st);
        const nf = (row.noFaktur || '').trim();
        if (nf && nf !== '-') fakturList.push(nf);
      });

      const belumSelesaiCount = groupRows.length - selesaiCount;
      if (belumSelesaiCount <= 0) return;

      const sortedDates = groupRows
        .map((r) => r.tglTandaTerima || '')
        .filter(Boolean)
        .sort((a, b) => b.localeCompare(a));

      groups.push({
        groupKey,
        noTandaTerima: groupRows[0]?.noTandaTerima?.trim() || '-',
        tglTandaTerima: sortedDates[0] || groupRows[0]?.tglTandaTerima || '',
        divisi: groupRows[0]?.divisi || '-',
        jenisTT: detectTandaTerimaJenis(groupRows),
        rows: groupRows,
        totalFakturCount: groupRows.length,
        selesaiCount,
        belumSelesaiCount,
        waitingCheckCount,
        totalManual,
        totalSisaBelumSelesai,
        rekapList: Array.from(rekapSet),
        storeList: Array.from(storeSet),
        fakturList,
      });
    });

    return groups.sort((a, b) => {
      const dateCmp = (b.tglTandaTerima || '').localeCompare(a.tglTandaTerima || '');
      if (dateCmp !== 0) return dateCmp;
      return b.noTandaTerima.localeCompare(a.noTandaTerima, 'id', {
        numeric: true,
        sensitivity: 'base',
      });
    });
  }, [items, penjualanLookup, allocationById, allocationByFaktur]);

  const filteredUnfinishedGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUnfinishedGroups.filter((grp) => {
      if (startDate && grp.tglTandaTerima < startDate) return false;
      if (endDate && grp.tglTandaTerima > endDate) return false;
      if (!q) return true;
      return (
        grp.noTandaTerima.toLowerCase().includes(q) ||
        grp.divisi.toLowerCase().includes(q) ||
        (grp.jenisTT === 'REKAP' ? 'tanda terima rekap' : 'tanda terima faktur').includes(q) ||
        grp.rekapList.some((r) => r.toLowerCase().includes(q)) ||
        grp.storeList.some((s) => s.toLowerCase().includes(q)) ||
        grp.fakturList.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [allUnfinishedGroups, searchQuery, startDate, endDate]);

  const printItems = useMemo(() => {
    if (!printNoTT) return [];
    const targetKey = printNoTT.trim().toLowerCase();
    return items.filter((row) => row.noTandaTerima.trim().toLowerCase() === targetKey);
  }, [items, printNoTT]);

  const hasActiveFilter = Boolean(searchQuery.trim() || startDate || endDate);

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setCurrentPage(1);
  };

  const handleStartEdit = () => {
    setKnownStoreNames(loadAllKnownStoreNames());
    setDraftItems(items.map((row) => ({ ...row })));
    setEditError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setEditError(null);
    setIsEditing(false);
  };

  const handleApplyStoreToSameTT = (noTandaTerima: string, nextStore: string) => {
    const cleanStore = nextStore.trim();
    const key = noTandaTerima.trim().toLowerCase();
    if (!cleanStore || !key || key === '-') return;

    let count = 0;
    setDraftItems((prev) =>
      prev.map((row) => {
        if (row.noTandaTerima.trim().toLowerCase() !== key) return row;
        count += 1;
        return { ...row, namaToko: cleanStore };
      })
    );
    triggerNotice(`Nama Toko "${cleanStore}" diterapkan ke ${count} faktur pada ${noTandaTerima}.`);
  };

  const handleSaveEdit = () => {
    for (const row of draftItems) {
      if (!row.namaToko.trim()) {
        setEditError(`Nama Toko untuk faktur ${row.noFaktur} tidak boleh kosong.`);
        return;
      }
    }

    const sanitized = draftItems.map((row) => {
      const nextManual = Math.max(0, Math.round(Number(row.jumlahManual) || 0));
      // For standalone manual/imported records without a Penjualan link, keep jumlahFaktur aligned
      const isStandalone = !row.penjualanId && (row.source === 'manual' || row.source === 'import');
      const nextStore = row.namaToko.trim();
      const origStore = resolveOriginalStore(row);

      return {
        ...row,
        noTandaTerima: row.noTandaTerima.trim() || '-',
        namaToko: nextStore,
        namaTokoAsli: row.namaTokoAsli?.trim() || origStore || undefined,
        jumlahFaktur: isStandalone ? nextManual : Math.max(0, Math.round(Number(row.jumlahFaktur) || 0)),
        jumlahManual: nextManual,
        keterangan: row.keterangan.trim(),
      };
    });

    // Soft warning only when cumulative Jumlah Manual exceeds Jumlah Faktur (no hard-block)
    const previousSnapshot = items;
    setItems(sanitized);
    saveTandaTerimaToStorage(sanitized);
    syncTandaTerimaStoreNamesToDownstream(sanitized, previousSnapshot);
    diffAndLogRecordList({
      modul: 'Tanda Terima',
      beforeItems: previousSnapshot,
      afterItems: sanitized,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.noTandaTerima} / ${r.noFaktur} (${r.namaToko})`,
      fields: TANDA_TERIMA_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Tanda Terima dihapus (Tgl: ${formatDateDDMMYYYY(r.tglTandaTerima)}; Manual: ${formatNominal(r.jumlahManual)})`,
    });
    setKnownStoreNames(loadAllKnownStoreNames());
    setDraftItems([]);
    setEditError(null);
    setIsEditing(false);
    triggerNotice('Perubahan data Tanda Terima berhasil disimpan.');
  };

  const handleDraftChange = <K extends keyof TandaTerimaItem>(
    id: string,
    field: K,
    value: TandaTerimaItem[K]
  ) => {
    setDraftItems((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
    if (editError) setEditError(null);
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSaveNewTandaTerima = (newEntries: TandaTerimaItem[]) => {
    const updated = [...newEntries, ...items];
    saveTandaTerimaToStorage(updated);

    // Sync any rows checked `Selesai` directly during Form ADD onto parent skppf_penjualan & sibling TT rows
    const selesaiDecisions = newEntries
      .filter((entry) => isTandaTerimaConfirmedSelesai(entry))
      .map((entry) => ({
        penjualanId: entry.penjualanId,
        noFaktur: entry.noFaktur,
        confirmed: true,
      }));

    let finalItems = updated;
    if (selesaiDecisions.length > 0) {
      const syncRes = syncTandaTerimaSelesaiFlagsToParents({
        decisions: selesaiDecisions,
        noTandaTerima: newEntries[0]?.noTandaTerima ?? '',
        actor: session,
        currentTandaTerimaList: updated,
        logAudit: true,
      });
      finalItems = syncRes.updatedTandaTerimaList;
      setPenjualanRefreshTick((t) => t + 1);
    }

    setItems(finalItems);

    if (newEntries.length > 0) {
      if (newEntries.length <= 10) {
        void recordAuditLogsBatch(
          newEntries.map((entry) => ({
            modul: 'Tanda Terima',
            aksi: 'TAMBAH',
            referensi: `${entry.noTandaTerima} / ${entry.noFaktur} (${entry.namaToko})`,
            ringkasanPerubahan: `Tgl TT: ${formatDateDDMMYYYY(entry.tglTandaTerima)}; Mode: ${entry.jenisTT === 'FAKTUR' ? 'Faktur' : 'Rekap'}; Faktur: ${formatNominal(entry.jumlahFaktur)}; Manual: ${formatNominal(entry.jumlahManual)}; Status: ${isTandaTerimaConfirmedSelesai(entry) ? 'Selesai' : 'Belum Selesai'}`,
          }))
        );
      } else {
        const totalManual = newEntries.reduce((s, r) => s + (Number(r.jumlahManual) || 0), 0);
        void recordAuditLog({
          modul: 'Tanda Terima',
          aksi: 'TAMBAH',
          referensi: `${newEntries[0]?.noTandaTerima ?? '-'} (${newEntries.length} faktur)`,
          ringkasanPerubahan: `Tgl TT: ${formatDateDDMMYYYY(newEntries[0]?.tglTandaTerima ?? '')}; Mode: ${newEntries[0]?.jenisTT === 'FAKTUR' ? 'Faktur' : 'Rekap'}; Jumlah Faktur: ${newEntries.length}; Selesai: ${selesaiDecisions.length}; Total Manual: ${formatNominal(totalManual)}`,
        });
      }
    }
    setKnownStoreNames(loadAllKnownStoreNames());
    if (isEditing) {
      setDraftItems(finalItems.map((row) => ({ ...row })));
    }
    setCurrentPage(1);
    const selesaiSuffix =
      selesaiDecisions.length > 0
        ? ` (${selesaiDecisions.length} faktur langsung dicentang Selesai & dikunci)`
        : '';
    triggerNotice(
      `${newEntries.length} faktur berhasil disimpan ke Tanda Terima (${newEntries[0]?.noTandaTerima ?? ''})${selesaiSuffix}.`
    );
  };

  const handleImportTandaTerima = (
    importedItems: TandaTerimaItem[],
    mode: 'append' | 'replace',
    fileName: string,
    addedDivisiCount?: number
  ) => {
    const { batchId, taggedItems } = recordModuleImportBatch<TandaTerimaItem>({
      modul: 'Tanda Terima',
      fileName,
      importedItems,
      mode,
      previousSnapshot: items,
      storageKey: TANDA_TERIMA_STORAGE_KEY,
    });
    const updated = mode === 'replace' ? taggedItems : [...taggedItems, ...items];
    setItems(updated);
    saveTandaTerimaToStorage(updated);
    const totalManual = taggedItems.reduce((s, r) => s + (Number(r.jumlahManual) || 0), 0);
    void recordAuditLog({
      modul: 'Tanda Terima',
      aksi: 'IMPORT',
      referensi: `${batchId} · ${fileName}`,
      ringkasanPerubahan: `Import ${taggedItems.length} baris Tanda Terima (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total Manual: ${formatNominal(totalManual)})`,
    });
    setKnownStoreNames(loadAllKnownStoreNames());
    if (isEditing) {
      setDraftItems(updated.map((row) => ({ ...row })));
    }
    setCurrentPage(1);
    const divisiNote =
      addedDivisiCount && addedDivisiCount > 0
        ? ` (+${addedDivisiCount} Divisi ditambahkan ke Setup)`
        : '';
    triggerNotice(
      `${taggedItems.length} data Tanda Terima berhasil diimport (${batchId})${divisiNote}.`
    );
  };

  const handleExportExcel = () => {
    exportTandaTerimaToExcel(filteredItems, { searchQuery, startDate, endDate });
    triggerNotice(`${filteredItems.length} baris Tanda Terima berhasil diekspor ke Excel (.xlsx).`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      <div className={printNoTT ? 'flex flex-col flex-1 min-h-full print:hidden' : 'flex flex-col flex-1 min-h-full'}>
        {/* 1. Judul Halaman */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Tanda Terima / Nota Manual
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {filteredItems.length} data ditampilkan
              <span aria-hidden="true" className="mx-1.5">·</span>
              Faktur Rp {formatNominal(totals.jumlahFaktur)}
              <span aria-hidden="true" className="mx-1.5">·</span>
              Manual Rp {formatNominal(totals.jumlahManual)}
              <span aria-hidden="true" className="mx-1.5">·</span>
              {totals.jumlahManual > totals.jumlahFaktur
                ? `Sisa Alokasi Rp 0 (+Rp ${formatNominal(totals.jumlahManual - totals.jumlahFaktur)})`
                : `Sisa Alokasi Rp ${formatNominal(Math.max(0, totals.selisih))}`}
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
          {/* 2. Baris Tombol Aksi Utama (ADD Tanda Terima, Import, Export Excel, Template Excel) */}
          <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {canEditOperational && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAddDrawer(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    ADD Tanda Terima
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed border border-emerald-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Export Excel
              </button>

              {canEditOperational && (
                <button
                  type="button"
                  onClick={downloadTandaTerimaTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Template Excel
                </button>
              )}
            </div>

            {/* Tab Switcher: Semua Tanda Terima vs Tanda Terima Belum Selesai (Badge Jumlah) */}
            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-md border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setActiveViewTab('semua')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  activeViewTab === 'semua'
                    ? 'bg-white text-slate-900 shadow-2xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua Tanda Terima
                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums bg-slate-100 text-slate-700">
                  {items.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isEditing) handleCancelEdit();
                  setActiveViewTab('belum-selesai');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  activeViewTab === 'belum-selesai'
                    ? 'bg-white text-slate-900 shadow-2xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Clock
                  className={`w-3.5 h-3.5 shrink-0 ${
                    allUnfinishedGroups.length > 0 ? 'text-amber-600' : 'text-emerald-600'
                  }`}
                />
                Belum Selesai
                <span
                  className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                    allUnfinishedGroups.length > 0
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-100 text-emerald-900'
                  }`}
                >
                  {allUnfinishedGroups.length}
                </span>
              </button>
            </div>
          </div>

          {/* Baris Filter & Pencarian */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 py-3 border-y border-slate-200 shrink-0">
            {/* Kiri: Search */}
            <div className="relative w-full xl:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search (Divisi, No TT, No Rekap, No Faktur, Nama Toko, Area)"
                aria-label="Search Tanda Terima"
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

            {/* Kanan: Filter Periode (Tanggal Awal S/d Tanggal Akhir) */}
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">Periode</span>

              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Tanggal Awal"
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
                aria-label="Tanggal Akhir"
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

          {activeViewTab === 'belum-selesai' ? (
            /* TAB 2: Daftar Tanda Terima Belum Selesai (Per Nomor Tanda Terima) */
            <div className="flex-1 flex flex-col min-h-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  Menampilkan <strong>{filteredUnfinishedGroups.length}</strong> dari{' '}
                  <strong>{allUnfinishedGroups.length}</strong> Tanda Terima yang masih memiliki
                  faktur berstatus <strong>Belum Selesai</strong>.
                </span>
                <span className="text-[11px] text-slate-500">
                  Klik <strong>Buka &amp; Edit</strong> untuk melihat seluruh faktur dalam 1 Tanda
                  Terima, menambah faktur susulan, atau mencentang Status Selesai.
                </span>
              </div>

              {filteredUnfinishedGroups.length === 0 ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50/50 px-6 py-12 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-emerald-950">
                    {allUnfinishedGroups.length === 0
                      ? 'Semua Tanda Terima sudah berstatus Selesai'
                      : 'Tidak ada Tanda Terima Belum Selesai yang cocok dengan filter'}
                  </p>
                  <p className="text-xs text-emerald-800/80 mt-1">
                    {allUnfinishedGroups.length === 0
                      ? 'Seluruh faktur pada setiap Tanda Terima telah dicentang Selesai.'
                      : 'Coba ubah kata kunci pencarian atau rentang tanggal periode.'}
                  </p>
                </div>
              ) : (
                <div className="flex-1 min-h-[360px] border border-slate-300 rounded-md overflow-auto bg-white">
                  <table className="w-full text-xs border-collapse min-w-[920px]">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                      <tr className="font-semibold">
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-48">
                          No Tanda Terima &amp; Tanggal
                        </th>
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 min-w-[270px]">
                          Jenis &amp; Referensi
                        </th>
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 min-w-[240px]">
                          Status Progres
                        </th>
                        <th className="px-3.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                          Total Manual
                        </th>
                        <th className="px-3.5 py-2.5 text-center whitespace-nowrap w-44">
                          Aksi Langsung
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredUnfinishedGroups.map((grp, idx) => {
                        const pct =
                          grp.totalFakturCount > 0
                            ? Math.round((grp.selesaiCount / grp.totalFakturCount) * 100)
                            : 0;
                        const storePreview =
                          grp.storeList.length <= 2
                            ? grp.storeList.join(', ')
                            : `${grp.storeList.slice(0, 2).join(', ')} (+${grp.storeList.length - 2} toko)`;
                        const fakturPreview =
                          grp.fakturList.length <= 2
                            ? grp.fakturList.join(', ')
                            : `${grp.fakturList.slice(0, 2).join(', ')} (+${grp.fakturList.length - 2} faktur)`;

                        return (
                          <tr
                            key={grp.groupKey}
                            className={`${
                              idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                            } hover:bg-blue-50/40 transition-colors`}
                          >
                            {/* 1. No Tanda Terima & Tanggal */}
                            <td className="px-3.5 py-3 border-r border-slate-200 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-900 text-[13px]">
                                {grp.noTandaTerima}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                {formatDateDDMMYYYY(grp.tglTandaTerima)} · {grp.divisi}
                              </div>
                            </td>

                            {/* 2. Jenis & Referensi */}
                            <td className="px-3.5 py-3 border-r border-slate-200">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {grp.jenisTT === 'REKAP' ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-bold text-indigo-800 whitespace-nowrap">
                                    <Layers className="w-3 h-3 shrink-0" />
                                    Tanda Terima Rekap
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-bold text-sky-800 whitespace-nowrap">
                                    <FileText className="w-3 h-3 shrink-0" />
                                    Tanda Terima Faktur
                                  </span>
                                )}
                                {grp.jenisTT === 'REKAP' && grp.rekapList.length > 0 && (
                                  <span className="font-mono font-semibold text-slate-800">
                                    No Rekap: {grp.rekapList.slice(0, 2).join(', ')}
                                    {grp.rekapList.length > 2
                                      ? ` (+${grp.rekapList.length - 2})`
                                      : ''}
                                  </span>
                                )}
                                {grp.jenisTT === 'FAKTUR' && (
                                  <span className="font-mono font-semibold text-slate-800">
                                    {fakturPreview || '-'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-600 mt-1 truncate max-w-[360px]">
                                Toko: <span className="font-medium text-slate-800">{storePreview || '-'}</span>
                                {grp.jenisTT === 'REKAP' && (
                                  <span className="text-slate-400 ml-1.5">
                                    · {grp.totalFakturCount} faktur
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 3. Status Progres */}
                            <td className="px-3.5 py-3 border-r border-slate-200">
                              {grp.totalFakturCount > 1 ? (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                                    <span className="text-slate-800">
                                      {grp.selesaiCount} dari {grp.totalFakturCount} Faktur Selesai
                                    </span>
                                    <span className="font-mono text-amber-700">
                                      {grp.belumSelesaiCount} belum
                                    </span>
                                  </div>
                                  <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-600 transition-all"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    {grp.totalSisaBelumSelesai <= 0 ? (
                                      <span className="text-amber-800 font-medium">
                                        Sisa Alokasi: Rp 0 (Menunggu Centang Selesai)
                                      </span>
                                    ) : (
                                      <span>
                                        Sisa Alokasi: Rp {formatNominal(grp.totalSisaBelumSelesai)}
                                        {grp.waitingCheckCount > 0
                                          ? ` · ${grp.waitingCheckCount} faktur siap dicentang`
                                          : ''}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {grp.totalSisaBelumSelesai <= 0 ? (
                                    <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                      <Clock className="w-3 h-3 shrink-0 text-amber-700" />
                                      Sisa Alokasi: Rp 0 (Menunggu Centang Selesai)
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                                      Sisa Alokasi: Rp {formatNominal(grp.totalSisaBelumSelesai)}
                                    </span>
                                  )}
                                  <div className="text-[10px] text-slate-500">
                                    0 dari 1 Faktur Selesai
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* 4. Total Manual */}
                            <td className="px-3.5 py-3 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              Rp {formatNominal(grp.totalManual)}
                            </td>

                            {/* 5. Aksi Langsung */}
                            <td className="px-3.5 py-3 text-center whitespace-nowrap">
                              <div className="inline-flex items-center justify-center gap-1.5">
                                {canEditOperational && (
                                  <button
                                    type="button"
                                    onClick={() => setEditDrawerNoTT(grp.noTandaTerima)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3 shrink-0" />
                                    Buka &amp; Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setPrintNoTT(grp.noTandaTerima)}
                                  title={`Cetak Tanda Terima ${grp.noTandaTerima}`}
                                  aria-label={`Cetak Tanda Terima ${grp.noTandaTerima}`}
                                  className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-600 hover:text-blue-700 hover:bg-blue-50 border border-slate-200 transition-colors cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Baris Aksi Tabel (Kanan Atas Tabel: Edit | Save) */}
              <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  {editError ? (
                    <span className="text-red-700 font-semibold">{editError}</span>
                  ) : isEditing ? (
                    <>
                      <span className="text-amber-700 font-medium">
                        {canDeleteData
                          ? 'Mode Edit aktif — ubah No TT, Nama Toko penerima, Jumlah Manual, Keterangan, atau hapus baris, lalu klik Save.'
                          : 'Mode Edit aktif — ubah No TT, Nama Toko penerima, Jumlah Manual, atau Keterangan, lalu klik Save.'}
                      </span>
                      {excessInvoiceSummary.count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                          {excessInvoiceSummary.count} faktur Melebihi Nilai Faktur (+Rp{' '}
                          {formatNominal(excessInvoiceSummary.totalExcess)}) — tetap dapat disimpan
                        </span>
                      )}
                    </>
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

              <datalist id="tt-module-known-stores">
                {knownStoreNames.map((store) => (
                  <option key={store} value={store} />
                ))}
              </datalist>

              {/* 3. Tabel Utama Daftar Tanda Terima */}
              <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
            <table className="w-full text-sm border-collapse min-w-[1160px]">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                <tr className="text-xs font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                    No Tanda Terima
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                    No rekap
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                    No Faktur
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[210px]">
                    Nama Toko
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                    Jumlah Faktur
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                    Jumlah Manual
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap min-w-[160px]">
                    Sisa Alokasi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-48">
                    Keterangan
                  </th>
                  <th className="px-2 py-2.5 text-center whitespace-nowrap w-24">
                    {isEditing && canDeleteData ? 'Hapus' : 'Aksi'}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 text-[13px]">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-14 text-center text-slate-500">
                      <p className="text-sm font-medium text-slate-700 mb-1">
                        {hasActiveFilter
                          ? 'Tidak ada data Tanda Terima yang sesuai dengan filter.'
                          : 'Belum ada data Tanda Terima / Nota Manual.'}
                      </p>
                      <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                        {hasActiveFilter
                          ? 'Ubah kata kunci pencarian atau rentang tanggal periode untuk melihat data lainnya.'
                          : 'Klik ADD Tanda Terima untuk menarik faktur dari Penjualan / input manual, atau klik Import untuk mengunggah file Excel.'}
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
                            ADD Tanda Terima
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
                    const rowAlloc = resolveRowAllocation(row);
                    const originalStore = resolveOriginalStore(row);
                    const isStoreDifferent =
                      Boolean(originalStore) &&
                      originalStore.toLowerCase() !== row.namaToko.trim().toLowerCase();
                    const sameTTCount =
                      draftCountByNoTT.get(row.noTandaTerima.trim().toLowerCase()) ?? 0;

                    return (
                      <tr
                        key={row.id}
                        className={`${
                          isEditing
                            ? 'bg-amber-50/25'
                            : idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/40'
                              : 'bg-white hover:bg-blue-50/40'
                        } transition-colors`}
                      >
                        {/* 1. Divisi */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                          {row.divisi}
                        </td>

                        {/* 2. No Tanda Terima */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.noTandaTerima}
                              onChange={(e) =>
                                handleDraftChange(row.id, 'noTandaTerima', e.target.value)
                              }
                              aria-label="No Tanda Terima"
                              className="w-full px-2 py-1 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <div>
                              <span className="font-mono font-medium text-slate-900">
                                {row.noTandaTerima}
                              </span>
                              <span className="block text-[11px] font-mono tabular-nums text-slate-400">
                                {formatDateDDMMYYYY(row.tglTandaTerima)}
                              </span>
                            </div>
                          )}
                        </td>

                        {/* 3. No rekap */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {row.noRekap}
                        </td>

                        {/* 4. No Faktur */}
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                          <div className="font-mono tabular-nums font-medium text-slate-900">
                            {row.noFaktur}
                          </div>
                          {row.tglFaktur && (
                            <div className="text-[11px] font-mono tabular-nums text-slate-400">
                              Faktur: {formatDateDDMMYYYY(row.tglFaktur)}
                            </div>
                          )}
                        </td>

                        {/* 5. Nama Toko (Editable di Mode Edit + Audit Note Faktur Awal) */}
                        <td className="px-3 py-2 border-r border-slate-200">
                          {isEditing ? (
                            <div className="space-y-1">
                              <input
                                type="text"
                                list="tt-module-known-stores"
                                value={row.namaToko}
                                onChange={(e) =>
                                  handleDraftChange(row.id, 'namaToko', e.target.value)
                                }
                                placeholder="Nama Toko penerima..."
                                aria-label={`Nama Toko untuk ${row.noFaktur}`}
                                className="w-full px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                {isStoreDifferent ? (
                                  <span className="text-[10px] text-amber-700 truncate max-w-[160px]">
                                    Faktur awal: {originalStore}
                                  </span>
                                ) : (
                                  <span />
                                )}
                                {sameTTCount > 1 && row.namaToko.trim() && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleApplyStoreToSameTT(row.noTandaTerima, row.namaToko)
                                    }
                                    title={`Terapkan "${row.namaToko.trim()}" ke seluruh ${sameTTCount} faktur di ${row.noTandaTerima}`}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer whitespace-nowrap"
                                  >
                                    <ArrowDownToLine className="w-2.5 h-2.5" />
                                    Samakan {sameTTCount} faktur TT ini
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="font-medium text-slate-900">{row.namaToko}</div>
                              {isStoreDifferent && (
                                <div className="text-[11px] text-amber-700">
                                  Faktur awal: {originalStore}
                                </div>
                              )}
                              {row.area && row.area !== '-' && (
                                <div className="text-[11px] text-slate-500">{row.area}</div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 6. Jumlah Faktur */}
                        <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums text-slate-800">
                          {formatNominal(row.jumlahFaktur)}
                        </td>

                        {/* 7. Jumlah Manual */}
                        <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                          {isEditing ? (
                            <input
                              type="number"
                              min={0}
                              value={row.jumlahManual}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) =>
                                handleDraftChange(
                                  row.id,
                                  'jumlahManual',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              aria-label="Jumlah Manual"
                              className={`w-full px-2 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                rowAlloc.excessNominal > 0
                                  ? 'border-amber-400 bg-amber-50/30 focus:ring-amber-500'
                                  : 'border-slate-300 focus:ring-blue-600'
                              }`}
                            />
                          ) : (
                            <div>
                              <span className="font-medium text-slate-900">
                                {formatNominal(row.jumlahManual)}
                              </span>
                              {rowAlloc.entryCount > 1 && (
                                <div className="text-[10px] text-slate-500 font-sans">
                                  Total {rowAlloc.entryCount} TT: Rp{' '}
                                  {formatNominal(rowAlloc.totalAllocated)}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 8. Sisa Alokasi (clamped >= 0) + Warning Badge jika Melebihi Nilai Faktur */}
                        <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                          <div
                            className={`font-medium ${
                              rowAlloc.sisaAlokasi > 0 ? 'text-blue-700' : 'text-slate-600'
                            }`}
                          >
                            {formatNominal(rowAlloc.sisaAlokasi)}
                          </div>
                          {rowAlloc.excessNominal > 0 && (
                            <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-900">
                              <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                              Melebihi Nilai Faktur (+Rp {formatNominal(rowAlloc.excessNominal)})
                            </div>
                          )}
                        </td>

                        {/* 9. Keterangan */}
                        <td className="px-3 py-2 border-r border-slate-200">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.keterangan}
                              onChange={(e) =>
                                handleDraftChange(row.id, 'keterangan', e.target.value)
                              }
                              placeholder="Catatan selisih..."
                              aria-label="Keterangan"
                              className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <span className="text-slate-700">{row.keterangan || '-'}</span>
                          )}
                        </td>

                        {/* 10. Hapus (Edit mode & Administrator) / Edit Form + Cetak TT */}
                        <td className="px-2 py-2 text-center whitespace-nowrap">
                          {isEditing && canDeleteData ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteDraftRow(row.id)}
                              aria-label={`Hapus tanda terima faktur ${row.noFaktur}`}
                              title="Hapus baris"
                              className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <div className="inline-flex items-center justify-center gap-0.5">
                              {canEditOperational && (
                                <button
                                  type="button"
                                  onClick={() => setEditDrawerNoTT(row.noTandaTerima)}
                                  aria-label={`Buka Form Edit Tanda Terima ${row.noTandaTerima}`}
                                  title={`Buka Form Edit lengkap ${row.noTandaTerima}`}
                                  className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-600 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setPrintNoTT(row.noTandaTerima)}
                                aria-label={`Cetak Tanda Terima ${row.noTandaTerima}`}
                                title={`Cetak Tanda Terima ${row.noTandaTerima}`}
                                className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-600 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* Baris Total untuk Jumlah Faktur, Jumlah Manual, dan Selisih */}
              <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300">
                <tr className="text-xs sm:text-sm font-bold text-slate-900">
                  <td colSpan={5} className="px-3 py-2.5 text-right border-r border-slate-200">
                    Total ({filteredItems.length} Baris)
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.jumlahFaktur)}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.jumlahManual)}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {totals.jumlahManual > totals.jumlahFaktur ? (
                      <div className="text-right">
                        <div className="text-slate-700">0</div>
                        <div className="text-[10px] font-sans font-semibold text-amber-800">
                          +Rp {formatNominal(totals.jumlahManual - totals.jumlahFaktur)}
                        </div>
                      </div>
                    ) : (
                      <span
                        className={
                          totals.selisih !== 0 ? 'text-blue-700' : 'text-slate-900'
                        }
                      >
                        {formatNominal(Math.max(0, totals.selisih))}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 border-r border-slate-200" />
                  <td className="px-2 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Pagination */}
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
            </>
          )}
        </div>
      </div>

      {/* 4. Panel / Drawer Form ADD (Kanan) */}
      {canEditOperational && (
        <AddTandaTerimaDrawer
          open={showAddDrawer}
          existingItems={items}
          onClose={() => setShowAddDrawer(false)}
          onSave={handleSaveNewTandaTerima}
        />
      )}

      {/* 4b. Panel / Drawer Form Edit Tanda Terima Lengkap (Kanan) */}
      {canEditOperational && (
        <EditTandaTerimaDrawer
          open={Boolean(editDrawerNoTT)}
          targetNoTandaTerima={editDrawerNoTT}
          allItems={items}
          onClose={() => setEditDrawerNoTT(null)}
          onSaved={({ updatedList, summaryMessage }) => {
            setItems(updatedList);
            setPenjualanRefreshTick((t) => t + 1);
            setKnownStoreNames(loadAllKnownStoreNames());
            if (isEditing) {
              setDraftItems(updatedList.map((row) => ({ ...row })));
            }
            triggerNotice(summaryMessage);
          }}
        />
      )}

      {/* 5. Modal Import Excel/CSV */}
      {canEditOperational && showImportModal && (
        <ImportTandaTerimaModal
          onClose={() => setShowImportModal(false)}
          onImport={handleImportTandaTerima}
        />
      )}

      {/* 6. Modal Preview & Cetak Tanda Terima */}
      {printNoTT && (
        <PrintTandaTerimaModal
          noTandaTerima={printNoTT}
          items={printItems}
          resolveOriginalStore={resolveOriginalStore}
          onClose={() => setPrintNoTT(null)}
        />
      )}

    </div>
  );
}
