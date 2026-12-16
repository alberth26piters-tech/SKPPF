import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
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
import { executeVerifiedModuleImport } from '../../data/importHistoryStorage';
import { CabangWilayah } from '../../data/masterDataStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  loadTandaTerimaFromStorage,
  saveTandaTerimaToStorage,
} from '../../data/tandaTerimaStorage';
import {
  recordAuditLog,
  recordAuditLogsBatch,
} from '../../services/auditLogService';
import {
  recalculatePenjualanForTandaTerimaChanges,
  syncTandaTerimaSelesaiFlagsToParents,
} from '../../services/konfirmasiSelesaiService';
import { isPenjualanTTLocked, PenjualanItem } from '../../types/penjualan';
import {
  detectTandaTerimaJenis,
  isTandaTerimaConfirmedSelesai,
  JenisTandaTerima,
  TANDA_TERIMA_STORAGE_KEY,
  TandaTerimaItem,
} from '../../types/tandaTerima';
import {
  exportTandaTerimaToExcel,
  TandaTerimaExcelRow,
} from '../../utils/excelExports';
import { downloadTandaTerimaTemplate } from '../../utils/excelTandaTerima';
import { isExactBranchMatch, resolveExactRecordCabang } from '../../utils/branchAccess';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../../utils/partialInvoice';
import { AddTandaTerimaDrawer } from './AddTandaTerimaDrawer';
import { EditTandaTerimaDrawer } from './EditTandaTerimaDrawer';
import { ImportTandaTerimaModal } from './ImportTandaTerimaModal';
import { PrintTandaTerimaModal } from './PrintTandaTerimaModal';

type TandaTerimaViewTab = 'semua' | 'belum-selesai';

interface TandaTerimaDocumentGroup {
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
  totalFakturNominal: number;
  totalManual: number;
  totalSisaBelumSelesai: number;
  rekapList: string[];
  storeList: string[];
  originalStoreList: string[];
  fakturList: string[];
  areaList: string[];
  keteranganList: string[];
  lintasCabangOrigins: CabangWilayah[];
}

export function TandaTerimaModule() {
  const { session, canEditOperational, canDeleteData, allowedOperationalBranches } = useAuth();
  const [activeViewTab, setActiveViewTab] = useState<TandaTerimaViewTab>('semua');
  const [items, setItems] = useState<TandaTerimaItem[]>(() => loadTandaTerimaFromStorage());
  const [penjualanRefreshTick, setPenjualanRefreshTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Pagination (default 10 dokumen TT per halaman)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Right slide-over Form ADD drawer, Form Edit drawer, Import modal, Print modal, & Delete confirmation modal
  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [editDrawerNoTT, setEditDrawerNoTT] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [printNoTT, setPrintNoTT] = useState<string | null>(null);
  const [deleteTargetGroup, setDeleteTargetGroup] =
    useState<TandaTerimaDocumentGroup | null>(null);

  // Subtle inline confirmation notice
  const [notice, setNotice] = useState<string | null>(null);

  const refreshFromStorage = useCallback(() => {
    setItems(loadTandaTerimaFromStorage());
    setPenjualanRefreshTick((t) => t + 1);
  }, []);

  useBackgroundSync({
    isLocked:
      showAddDrawer ||
      Boolean(editDrawerNoTT) ||
      showImportModal ||
      Boolean(deleteTargetGroup),
    onBackgroundRefresh: refreshFromStorage,
  });

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3600);
  };

  // Lookup Penjualan records for original store name, cumulative allocation, & Status Selesai sync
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
    return parent ? isPenjualanTTLocked(parent) : false;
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

  // Cumulative allocation per invoice across all Tanda Terima entries
  const { allocationById, allocationByFaktur } = useMemo(() => {
    const byId = buildInvoiceAllocationMap(penjualanList, items);
    const byFaktur = new Map<string, ReturnType<typeof byId.get>>();
    byId.forEach((info) => {
      const fk = normInvoiceKey(info.penjualan.noFaktur);
      if (fk && fk !== '-' && !byFaktur.has(fk)) {
        byFaktur.set(fk, info);
      }
    });
    return { allocationById: byId, allocationByFaktur: byFaktur };
  }, [penjualanList, items]);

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

  // Master grouped list: 1 row per unique No Tanda Terima across scoped branch Tanda Terima
  const allGroupedDocs = useMemo<TandaTerimaDocumentGroup[]>(() => {
    const grouped = new Map<string, TandaTerimaItem[]>();
    const restrictBranch = allowedOperationalBranches.length < 2;
    items.forEach((row) => {
      if (restrictBranch) {
        const parent =
          (row.penjualanId ? penjualanLookup.byId.get(row.penjualanId) : undefined) ??
          penjualanLookup.byFaktur.get(normInvoiceKey(row.noFaktur));
        const rowCabang = row.isLintasCabang
          ? resolveExactRecordCabang({
              cabang: row.cabang,
              divisi: row.divisi,
            })
          : resolveExactRecordCabang({
              posoMw: parent?.posoMw,
              cabang: row.cabang,
              divisi: row.divisi,
            });
        if (!isExactBranchMatch(rowCabang, allowedOperationalBranches)) {
          return;
        }
      }
      const rawNo = (row.noTandaTerima || '').trim();
      const key = normInvoiceKey(rawNo) || `row-${row.id}`;
      const list = grouped.get(key) ?? [];
      list.push(row);
      grouped.set(key, list);
    });

    const groups: TandaTerimaDocumentGroup[] = [];
    grouped.forEach((groupRows, groupKey) => {
      let selesaiCount = 0;
      let waitingCheckCount = 0;
      let totalFakturNominal = 0;
      let totalManual = 0;
      let totalSisaBelumSelesai = 0;
      const rekapSet = new Set<string>();
      const storeSet = new Set<string>();
      const origStoreSet = new Set<string>();
      const fakturList: string[] = [];
      const areaSet = new Set<string>();
      const ketList: string[] = [];
      const lintasOriginSet = new Set<CabangWilayah>();

      groupRows.forEach((row) => {
        const done = isRowEffectivelySelesai(row);
        const alloc = resolveRowAllocation(row);
        totalFakturNominal += Math.max(0, Number(row.jumlahFaktur) || 0);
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
        const origSt = resolveOriginalStore(row);
        if (origSt && origSt !== '-') origStoreSet.add(origSt);
        const nf = (row.noFaktur || '').trim();
        if (nf && nf !== '-') fakturList.push(nf);
        const ar = (row.area || '').trim();
        if (ar && ar !== '-') areaSet.add(ar);
        const kt = (row.keterangan || '').trim();
        if (kt) ketList.push(kt);
        if (row.isLintasCabang) {
          const origin: CabangWilayah =
            row.cabangAsal ?? (row.cabang === 'MW' ? 'PS' : 'MW');
          lintasOriginSet.add(origin);
        }
      });

      const belumSelesaiCount = groupRows.length - selesaiCount;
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
        totalFakturNominal,
        totalManual,
        totalSisaBelumSelesai,
        rekapList: Array.from(rekapSet),
        storeList: Array.from(storeSet),
        originalStoreList: Array.from(origStoreSet),
        fakturList,
        areaList: Array.from(areaSet),
        keteranganList: ketList,
        lintasCabangOrigins: Array.from(lintasOriginSet),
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
  }, [
    items,
    penjualanLookup,
    penjualanStoreLookup,
    allocationById,
    allocationByFaktur,
    allowedOperationalBranches,
  ]);

  const allUnfinishedGroups = useMemo(
    () => allGroupedDocs.filter((grp) => grp.belumSelesaiCount > 0),
    [allGroupedDocs]
  );

  const filterGroups = (source: TandaTerimaDocumentGroup[]): TandaTerimaDocumentGroup[] => {
    const q = searchQuery.trim().toLowerCase();
    return source.filter((grp) => {
      if (startDate && grp.tglTandaTerima < startDate) return false;
      if (endDate && grp.tglTandaTerima > endDate) return false;
      if (!q) return true;
      const jenisText =
        grp.jenisTT === 'REKAP' ? 'tanda terima rekap' : 'tanda terima faktur';
      const statusText = grp.belumSelesaiCount === 0 ? 'selesai' : 'belum selesai';
      const lintasText =
        grp.lintasCabangOrigins.length > 0
          ? `lintas cabang ${grp.lintasCabangOrigins.map((o) => `faktur ${o}`).join(' ')}`
          : '';
      return (
        grp.noTandaTerima.toLowerCase().includes(q) ||
        grp.divisi.toLowerCase().includes(q) ||
        jenisText.includes(q) ||
        statusText.includes(q) ||
        lintasText.toLowerCase().includes(q) ||
        grp.rekapList.some((r) => r.toLowerCase().includes(q)) ||
        grp.storeList.some((s) => s.toLowerCase().includes(q)) ||
        grp.originalStoreList.some((s) => s.toLowerCase().includes(q)) ||
        grp.fakturList.some((f) => f.toLowerCase().includes(q)) ||
        grp.areaList.some((a) => a.toLowerCase().includes(q)) ||
        grp.keteranganList.some((k) => k.toLowerCase().includes(q))
      );
    });
  };

  const filteredAllGroups = useMemo(
    () => filterGroups(allGroupedDocs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allGroupedDocs, searchQuery, startDate, endDate]
  );

  const filteredUnfinishedGroups = useMemo(
    () => filterGroups(allUnfinishedGroups),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allUnfinishedGroups, searchQuery, startDate, endDate]
  );

  const activeGroups =
    activeViewTab === 'belum-selesai' ? filteredUnfinishedGroups : filteredAllGroups;

  const paginatedGroups = useMemo(
    () => paginateItems(activeGroups, currentPage, pageSize),
    [activeGroups, currentPage, pageSize]
  );

  const activeSummary = useMemo(() => {
    let totalFakturRows = 0;
    let totalFakturNominal = 0;
    let totalManual = 0;
    let totalSelesaiDocs = 0;

    activeGroups.forEach((grp) => {
      totalFakturRows += grp.totalFakturCount;
      totalFakturNominal += grp.totalFakturNominal;
      totalManual += grp.totalManual;
      if (grp.belumSelesaiCount === 0) totalSelesaiDocs += 1;
    });

    return {
      totalDocs: activeGroups.length,
      totalFakturRows,
      totalFakturNominal,
      totalManual,
      totalSelesaiDocs,
      selisih: totalFakturNominal - totalManual,
    };
  }, [activeGroups]);

  const printItems = useMemo(() => {
    if (!printNoTT) return [];
    const targetKey = normInvoiceKey(printNoTT);
    return items.filter((row) => normInvoiceKey(row.noTandaTerima) === targetKey);
  }, [items, printNoTT]);

  const hasActiveFilter = Boolean(searchQuery.trim() || startDate || endDate);

  const handleResetFilters = () => {
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
    setCurrentPage(1);
  };

  const handleSwitchTab = (nextTab: TandaTerimaViewTab) => {
    setActiveViewTab(nextTab);
    setCurrentPage(1);
  };

  const handleSaveNewTandaTerima = (newEntries: TandaTerimaItem[]) => {
    const latestAll = loadTandaTerimaFromStorage();
    const updated = [...newEntries, ...latestAll];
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
    }

    // Recalculate clamped non-negative balance & status for ALL newly linked Penjualan invoices
    if (newEntries.length > 0) {
      const recalc = recalculatePenjualanForTandaTerimaChanges({
        targetPenjualanIds: newEntries
          .map((e) => e.penjualanId)
          .filter((id): id is string => Boolean(id)),
        targetFakturs: newEntries.map((e) => e.noFaktur),
        currentTandaTerimaList: finalItems,
        actor: session,
        logAudit: false,
        reason: `Tambah Tanda Terima ${newEntries[0]?.noTandaTerima ?? ''}`,
      });
      finalItems = recalc.updatedTandaTerimaList;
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
    setCurrentPage(1);
    const selesaiSuffix =
      selesaiDecisions.length > 0
        ? ` (${selesaiDecisions.length} faktur langsung dicentang Selesai)`
        : '';
    triggerNotice(
      `${newEntries.length} faktur berhasil disimpan ke Tanda Terima (${newEntries[0]?.noTandaTerima ?? ''})${selesaiSuffix}.`
    );
  };

  const handleImportTandaTerima = async (
    importedItems: TandaTerimaItem[],
    mode: 'append' | 'replace',
    fileName: string,
    addedDivisiCount?: number,
    onProgress?: (msg: string) => void
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const latestTT = loadTandaTerimaFromStorage();
    const res = await executeVerifiedModuleImport<TandaTerimaItem>({
      modul: 'Tanda Terima',
      fileName,
      importedItems,
      mode,
      currentTargetItems: latestTT,
      storageKey: TANDA_TERIMA_STORAGE_KEY,
      targetStorageKey: TANDA_TERIMA_STORAGE_KEY,
      prepend: true,
      allowDuplicateDedupeKey: true,
      onProgress,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorMessage:
          res.errorMessage ||
          'Gagal menyimpan & memverifikasi import Tanda Terima ke Firebase.',
      };
    }

    // Recalculate parent Penjualan statuses & clamped balances against imported Tanda Terima
    const importRecalc = recalculatePenjualanForTandaTerimaChanges({
      syncAll: mode === 'replace',
      targetPenjualanIds:
        mode === 'replace'
          ? undefined
          : res.taggedItems
              .map((r) => r.penjualanId)
              .filter((id): id is string => Boolean(id)),
      targetFakturs: mode === 'replace' ? undefined : res.taggedItems.map((r) => r.noFaktur),
      currentTandaTerimaList: res.updatedTargetItems,
      actor: session,
      logAudit: false,
      reason: `Import Tanda Terima (${res.batchId})`,
    });

    setItems(importRecalc.updatedTandaTerimaList);
    setPenjualanRefreshTick((t) => t + 1);
    const totalManual = res.taggedItems.reduce((s, r) => s + (Number(r.jumlahManual) || 0), 0);
    if (res.taggedItems.length > 0 || mode === 'replace') {
      void recordAuditLog({
        modul: 'Tanda Terima',
        aksi: 'IMPORT',
        referensi: `${res.batchId} · ${fileName}`,
        ringkasanPerubahan: `Import ${res.taggedItems.length} baris Tanda Terima (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total Manual: ${formatNominal(totalManual)})`,
      });
    }
    setCurrentPage(1);
    const extraNotes: string[] = [];
    if (res.verifiedFromServer) {
      extraNotes.push(`terverifikasi ${res.verifiedCount}/${res.expectedCount} di server`);
    }
    if (addedDivisiCount && addedDivisiCount > 0) {
      extraNotes.push(`+${addedDivisiCount} Divisi ditambahkan ke Setup`);
    }
    const suffix = extraNotes.length > 0 ? ` (${extraNotes.join(', ')})` : '';
    triggerNotice(
      `${res.taggedItems.length} data Tanda Terima berhasil diimport (${res.batchId})${suffix}.`
    );
    return { ok: true };
  };

  const handleConfirmDeleteGroup = () => {
    if (!canDeleteData || !deleteTargetGroup) return;

    const idsToDelete = new Set(deleteTargetGroup.rows.map((r) => r.id));
    const latestAll = loadTandaTerimaFromStorage();
    const remainingItems = latestAll.filter((r) => !idsToDelete.has(r.id));
    saveTandaTerimaToStorage(remainingItems);

    // Unconditionally recalculate ALL linked invoices from the deleted Rekap TT against remaining active TT rows
    const deletedPenjualanIds = deleteTargetGroup.rows
      .map((r) => r.penjualanId)
      .filter((id): id is string => Boolean(id));
    const deletedFakturs = deleteTargetGroup.rows.map((r) => r.noFaktur);

    const recalcRes = recalculatePenjualanForTandaTerimaChanges({
      targetPenjualanIds: deletedPenjualanIds,
      targetFakturs: deletedFakturs,
      currentTandaTerimaList: remainingItems,
      actor: session,
      logAudit: false,
      reason: `Pembatalan / Hapus Tanda Terima ${deleteTargetGroup.noTandaTerima}`,
    });

    setPenjualanRefreshTick((t) => t + 1);
    setItems(recalcRes.updatedTandaTerimaList);

    void recordAuditLog({
      modul: 'Tanda Terima',
      aksi: 'HAPUS',
      referensi: `${deleteTargetGroup.noTandaTerima} (${deleteTargetGroup.totalFakturCount} faktur)`,
      ringkasanPerubahan: `Dokumen Tanda Terima dihapus (${deleteTargetGroup.jenisTT === 'REKAP' ? 'Rekap' : 'Faktur'}; Tgl: ${formatDateDDMMYYYY(deleteTargetGroup.tglTandaTerima)}; Total Manual: ${formatNominal(deleteTargetGroup.totalManual)}; ${recalcRes.unlockedToOpen} faktur dikembalikan ke Open, ${recalcRes.updatedToPartial} ke Sebagian TT; Faktur: ${deleteTargetGroup.fakturList.slice(0, 5).join(', ')}${deleteTargetGroup.fakturList.length > 5 ? ` +${deleteTargetGroup.fakturList.length - 5} lainnya` : ''})`,
    });

    const deletedNoTT = deleteTargetGroup.noTandaTerima;
    const deletedCount = deleteTargetGroup.totalFakturCount;
    setDeleteTargetGroup(null);
    const unlockSuffix =
      recalcRes.unlockedToOpen > 0 || recalcRes.updatedToPartial > 0
        ? ` · ${recalcRes.unlockedToOpen + recalcRes.updatedToPartial} faktur Penjualan disinkronkan kembali (${recalcRes.unlockedToOpen} Open${recalcRes.updatedToPartial > 0 ? `, ${recalcRes.updatedToPartial} Sebagian TT` : ''}).`
        : '.';
    triggerNotice(
      `Tanda Terima ${deletedNoTT} (${deletedCount} faktur) berhasil dihapus${unlockSuffix}`
    );
  };

  const handleExportExcel = () => {
    // Export ALL individual invoice detail rows across all filtered Tanda Terima documents
    const exportRows: TandaTerimaExcelRow[] = activeGroups.flatMap((grp) =>
      grp.rows.map((row) => {
        const alloc = resolveRowAllocation(row);
        const done = isRowEffectivelySelesai(row);
        return {
          ...row,
          sisaAlokasi: alloc.sisaAlokasi,
          statusSelesai: done ? 'Selesai' : 'Belum Selesai',
        };
      })
    );

    exportTandaTerimaToExcel(exportRows, {
      searchQuery,
      startDate,
      endDate,
      tabLabel: activeViewTab === 'belum-selesai' ? 'Belum Selesai' : 'Semua Tanda Terima',
    });

    triggerNotice(
      `${activeGroups.length} No Tanda Terima (${exportRows.length} baris rincian faktur) berhasil diekspor ke Excel (.xlsx).`
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      <div
        className={
          printNoTT
            ? 'flex flex-col flex-1 min-h-full print:hidden'
            : 'flex flex-col flex-1 min-h-full'
        }
      >
        {/* 1. Judul Halaman */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Tanda Terima / Nota Manual
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {activeSummary.totalDocs} dokumen Tanda Terima ({activeSummary.totalFakturRows} faktur)
              <span aria-hidden="true" className="mx-1.5">·</span>
              Faktur Rp {formatNominal(activeSummary.totalFakturNominal)}
              <span aria-hidden="true" className="mx-1.5">·</span>
              Manual Rp {formatNominal(activeSummary.totalManual)}
              <span aria-hidden="true" className="mx-1.5">·</span>
              {activeSummary.totalManual > activeSummary.totalFakturNominal
                ? `Sisa Alokasi Rp 0 (+Rp ${formatNominal(activeSummary.totalManual - activeSummary.totalFakturNominal)})`
                : `Sisa Alokasi Rp ${formatNominal(Math.max(0, activeSummary.selisih))}`}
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
          {/* 2. Baris Tombol Aksi Utama (ADD Tanda Terima, Import, Export Excel, Template Excel) + Tab Switcher */}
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
                disabled={activeGroups.length === 0}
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

            {/* Tab Switcher: Semua Tanda Terima (jumlah No TT unik) vs Belum Selesai */}
            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-md border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => handleSwitchTab('semua')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  activeViewTab === 'semua'
                    ? 'bg-white text-slate-900 shadow-2xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua Tanda Terima
                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums bg-slate-100 text-slate-700">
                  {allGroupedDocs.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTab('belum-selesai')}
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

          {/* Unified Grouped Table (1 Baris per No Tanda Terima) untuk kedua tab: Semua Tanda Terima & Belum Selesai */}
          <div className="flex-1 flex flex-col min-h-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
              {activeViewTab === 'belum-selesai' ? (
                <span>
                  Menampilkan <strong>{filteredUnfinishedGroups.length}</strong> dari{' '}
                  <strong>{allUnfinishedGroups.length}</strong> Tanda Terima yang masih memiliki
                  faktur berstatus <strong>Belum Selesai</strong>.
                </span>
              ) : (
                <span>
                  Menampilkan <strong>{filteredAllGroups.length}</strong> dari{' '}
                  <strong>{allGroupedDocs.length}</strong> dokumen Tanda Terima unik (
                  <strong>{activeSummary.totalFakturRows}</strong> rincian faktur).
                </span>
              )}
              <span className="text-[11px] text-slate-500">
                Klik <strong>Buka &amp; Edit</strong> untuk melihat rincian seluruh faktur dalam 1
                Tanda Terima, menambah faktur susulan, atau mengubah status Selesai.
              </span>
            </div>

            {activeGroups.length === 0 ? (
              activeViewTab === 'belum-selesai' ? (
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
                <div className="rounded-md border border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
                  <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-800">
                    {allGroupedDocs.length === 0
                      ? 'Belum ada data Tanda Terima'
                      : 'Tidak ada Tanda Terima yang cocok dengan filter'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {allGroupedDocs.length === 0
                      ? 'Klik ADD Tanda Terima atau Import Excel untuk mulai mencatat Tanda Terima.'
                      : 'Coba ubah kata kunci pencarian atau rentang tanggal periode.'}
                  </p>
                </div>
              )
            ) : (
              <>
                <div className="flex-1 min-h-[360px] border border-slate-300 rounded-md overflow-auto bg-white">
                  <table className="w-full text-xs border-collapse min-w-[940px]">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                      <tr className="font-semibold">
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-52">
                          No Tanda Terima &amp; Tanggal
                        </th>
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 min-w-[280px]">
                          Jenis &amp; Referensi
                        </th>
                        <th className="px-3.5 py-2.5 text-left border-r border-slate-200 min-w-[235px]">
                          Status Progres
                        </th>
                        <th className="px-3.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                          Total Manual
                        </th>
                        <th className="px-3.5 py-2.5 text-center whitespace-nowrap w-48">
                          Aksi
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {paginatedGroups.map((grp, idx) => {
                        const isFullyDone = grp.belumSelesaiCount === 0;
                        const pct =
                          grp.totalFakturCount > 0
                            ? Math.round((grp.selesaiCount / grp.totalFakturCount) * 100)
                            : 0;
                        const storePreview =
                          grp.storeList.length <= 2
                            ? grp.storeList.join(', ')
                            : `${grp.storeList.slice(0, 2).join(', ')} (+${grp.storeList.length - 2} toko lainnya)`;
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
                            {/* Kolom 1: No Tanda Terima & Tanggal */}
                            <td className="px-3.5 py-3 border-r border-slate-200 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-900 text-[13px]">
                                {grp.noTandaTerima}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                {formatDateDDMMYYYY(grp.tglTandaTerima)} · {grp.divisi}
                              </div>
                            </td>

                            {/* Kolom 2: Jenis & Referensi */}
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
                                {grp.lintasCabangOrigins.map((origin) => (
                                  <span
                                    key={origin}
                                    className="inline-flex items-center gap-1 rounded bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10px] font-semibold text-violet-800 whitespace-nowrap"
                                  >
                                    <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                                    Lintas Cabang (Faktur {origin})
                                  </span>
                                ))}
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
                              <div className="text-[11px] text-slate-600 mt-1 truncate max-w-[380px]">
                                Toko:{' '}
                                <span className="font-medium text-slate-800">
                                  {storePreview || '-'}
                                </span>
                                {grp.jenisTT === 'REKAP' && (
                                  <span className="text-slate-400 ml-1.5">
                                    · {grp.totalFakturCount} faktur
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Kolom 3: Status Progres */}
                            <td className="px-3.5 py-3 border-r border-slate-200">
                              {isFullyDone ? (
                                <div className="space-y-1">
                                  <span className="inline-flex items-center gap-1.5 rounded bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 whitespace-nowrap">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                                    Final TT / Siap Kirim ({grp.totalFakturCount}/{grp.totalFakturCount} Faktur)
                                  </span>
                                  {grp.totalManual > grp.totalFakturNominal &&
                                    grp.totalFakturNominal > 0 && (
                                      <div className="text-[10px] text-amber-700 font-medium">
                                        Manual +Rp{' '}
                                        {formatNominal(
                                          grp.totalManual - grp.totalFakturNominal
                                        )}{' '}
                                        dari nilai faktur awal (tetap siap di Delivery)
                                      </div>
                                    )}
                                </div>
                              ) : grp.totalFakturCount > 1 ? (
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

                            {/* Kolom 4: Total Manual */}
                            <td className="px-3.5 py-3 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              Rp {formatNominal(grp.totalManual)}
                            </td>

                            {/* Kolom 5: Aksi (Buka & Edit, Cetak, Hapus khusus Administrator) */}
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
                                {canDeleteData && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTargetGroup(grp)}
                                    title={`Hapus Tanda Terima ${grp.noTandaTerima}`}
                                    aria-label={`Hapus Tanda Terima ${grp.noTandaTerima}`}
                                    className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 hover:border-red-200 border border-slate-200 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-slate-100 border-t border-slate-300 sticky bottom-0 z-10">
                      <tr className="font-semibold text-slate-800">
                        <td
                          colSpan={3}
                          className="px-3.5 py-2.5 text-right border-r border-slate-200 text-xs"
                        >
                          Total ({activeSummary.totalDocs} Tanda Terima ·{' '}
                          {activeSummary.totalFakturRows} Faktur)
                        </td>
                        <td className="px-3.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          Rp {formatNominal(activeSummary.totalManual)}
                        </td>
                        <td className="px-3.5 py-2.5" />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Pagination */}
                <TablePagination
                  totalItems={activeGroups.length}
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

      {/* 7. Modal Konfirmasi Hapus Dokumen Tanda Terima (Khusus Administrator) */}
      {canDeleteData && deleteTargetGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-tt-modal-title"
        >
          <div className="w-full max-w-md rounded-lg bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="delete-tt-modal-title"
                  className="text-sm font-bold text-slate-900"
                >
                  Hapus Dokumen Tanda Terima?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Tindakan ini akan menghapus seluruh{' '}
                  <strong>{deleteTargetGroup.totalFakturCount} baris faktur</strong> di dalam
                  Tanda Terima berikut:
                </p>
              </div>
            </div>

            <div className="px-5 py-4 space-y-2.5 bg-slate-50/70 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">No Tanda Terima</span>
                <span className="font-mono font-bold text-slate-900">
                  {deleteTargetGroup.noTandaTerima}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Tanggal / Divisi</span>
                <span className="font-mono text-slate-800">
                  {formatDateDDMMYYYY(deleteTargetGroup.tglTandaTerima)} ·{' '}
                  {deleteTargetGroup.divisi}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Jumlah Faktur</span>
                <span className="font-semibold text-slate-800">
                  {deleteTargetGroup.totalFakturCount} faktur (
                  {deleteTargetGroup.jenisTT === 'REKAP' ? 'Rekap' : 'Faktur'})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Total Manual</span>
                <span className="font-mono font-bold text-slate-900">
                  Rp {formatNominal(deleteTargetGroup.totalManual)}
                </span>
              </div>
              {deleteTargetGroup.selesaiCount > 0 && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-2 mt-2">
                  Catatan: {deleteTargetGroup.selesaiCount} faktur yang sebelumnya dikunci Selesai
                  pada Tanda Terima ini akan dibuka kembali agar dapat ditarik ulang jika
                  diperlukan.
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2 bg-white">
              <button
                type="button"
                onClick={() => setDeleteTargetGroup(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteGroup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Ya, Hapus Tanda Terima
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
