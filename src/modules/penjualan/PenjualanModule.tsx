import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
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
  Upload,
  X,
} from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { executePenjualanImport } from '../../data/importHistoryStorage';
import {
  addMissingDivisiToMaster,
  findUnregisteredDivisi,
  loadMasterDivisi,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage, savePenjualanToStorage } from '../../data/penjualanStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { diffAndLogRecordList, recordAuditLog } from '../../services/auditLogService';
import { setPenjualanConfirmedSelesai } from '../../services/konfirmasiSelesaiService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  DeliveryItem,
  isDeliveryConfirmedSelesai,
  isLinkedFromFakturMenyusul,
} from '../../types/delivery';
import {
  isPenjualanConfirmedSelesai,
  PenjualanItem,
  WILAYAH_OPTIONS,
} from '../../types/penjualan';
import { isTandaTerimaConfirmedSelesai } from '../../types/tandaTerima';
import { exportPenjualanToExcel } from '../../utils/excelExports';
import {
  downloadPenjualanTemplate,
  normalizePenjualanFakturKey,
  QuarantinedDuplicateItem,
} from '../../utils/excelPenjualan';
import {
  AutoLinkFakturMenyusulMatch,
  findAutoLinkableFakturMenyusulMatches,
  getDeliverySjLabel,
  linkFakturMenyusulToInvoices,
} from '../../utils/fakturMenyusulSync';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { findMatchingKanvasDeliveries } from '../../utils/kanvasSync';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../../utils/partialInvoice';
import { AddPenjualanModal } from './AddPenjualanModal';
import { DuplicateQuarantineModal } from './DuplicateQuarantineModal';
import { ImportPenjualanModal, PenjualanImportSubmitPayload } from './ImportPenjualanModal';

type SortField = 'posoMw' | 'divisi' | 'tglFaktur' | 'noRekap' | 'noFaktur' | 'namaToko' | 'area' | 'jumlah';
type SortDirection = 'asc' | 'desc';

const PENJUALAN_AUDIT_FIELDS: AuditFieldDef<PenjualanItem>[] = [
  { key: 'posoMw', label: 'Poso/MW', type: 'text' },
  { key: 'divisi', label: 'Divisi', type: 'text' },
  { key: 'tglFaktur', label: 'Tgl Faktur', type: 'date' },
  { key: 'noRekap', label: 'No Rekap', type: 'text' },
  { key: 'noFaktur', label: 'No Faktur', type: 'text' },
  { key: 'namaToko', label: 'Nama Toko', type: 'text' },
  { key: 'area', label: 'Area', type: 'text' },
  { key: 'jumlah', label: 'Jumlah', type: 'currency' },
];

/**
 * Default multi-level sort for Penjualan:
 * 1. Tgl Faktur DESC (terbaru ke terlama)
 * 2. Divisi ASC (A -> Z)
 * 3. No Rekap ASC (berurutan numerik), lalu No Faktur ASC
 */
function comparePenjualanDefault(a: PenjualanItem, b: PenjualanItem): number {
  const dateA = (a.tglFaktur || '').trim();
  const dateB = (b.tglFaktur || '').trim();
  if (dateA !== dateB) {
    if (!dateA) return 1;
    if (!dateB) return -1;
    return dateB.localeCompare(dateA);
  }

  const divA = (a.divisi || '').trim();
  const divB = (b.divisi || '').trim();
  const isDashA = !divA || divA === '-';
  const isDashB = !divB || divB === '-';
  if (isDashA !== isDashB) return isDashA ? 1 : -1;
  const cmpDiv = divA.localeCompare(divB, 'id', { sensitivity: 'base' });
  if (cmpDiv !== 0) return cmpDiv;

  const cmpRekap = (a.noRekap || '').localeCompare(b.noRekap || '', 'id', {
    numeric: true,
    sensitivity: 'base',
  });
  if (cmpRekap !== 0) return cmpRekap;

  return (a.noFaktur || '').localeCompare(b.noFaktur || '', 'id', {
    numeric: true,
    sensitivity: 'base',
  });
}

export function PenjualanModule() {
  const { session, canEditOperational, canDeleteData } = useAuth();
  const [items, setItems] = useState<PenjualanItem[]>(() => loadPenjualanFromStorage());
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Edit / Save mode state
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<PenjualanItem[]>([]);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [quarantineSession, setQuarantineSession] = useState<{
    items: QuarantinedDuplicateItem[];
    fileName: string;
    savedValidCount: number;
    autoAddDivisi: boolean;
  } | null>(null);

  // Deteksi otomatis pengiriman 'Kirim Dulu (Faktur Menyusul)' saat faktur resmi masuk
  const [autoLinkMatches, setAutoLinkMatches] = useState<AutoLinkFakturMenyusulMatch[]>([]);
  const [selectedAutoLinkIds, setSelectedAutoLinkIds] = useState<string[]>([]);

  // Sorting (applied in read-only mode so inline editing rows never jump while typing)
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Modal konfirmasi manual faktur selesai (Lunas / Selesai)
  const [confirmSelesaiTarget, setConfirmSelesaiTarget] = useState<PenjualanItem | null>(null);

  // Subtle transient inline notice
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3200);
  };

  const activeSource = isEditing ? draftItems : items;

  const tandaTerimaList = useMemo(() => loadTandaTerimaFromStorage(), [items]);
  const deliveryList = useMemo(() => loadDeliveryFromStorage(), [items]);

  const allocationMap = useMemo(
    () => buildInvoiceAllocationMap(activeSource, tandaTerimaList),
    [activeSource, tandaTerimaList]
  );

  // Track linked Faktur Menyusul Delivery counts (total & confirmed Selesai) per Penjualan invoice
  const fmProgressByPenjualanId = useMemo(() => {
    const map = new Map<string, { total: number; confirmed: number }>();
    const fmByFaktur = new Map<string, DeliveryItem[]>();
    const fmByPid = new Map<string, DeliveryItem[]>();

    deliveryList.forEach((dlv) => {
      if (!isLinkedFromFakturMenyusul(dlv)) return;
      if (dlv.penjualanId) {
        const arr = fmByPid.get(dlv.penjualanId) ?? [];
        arr.push(dlv);
        fmByPid.set(dlv.penjualanId, arr);
      }
      const fk = normInvoiceKey(dlv.noFaktur);
      if (fk && fk !== '-') {
        const arr = fmByFaktur.get(fk) ?? [];
        arr.push(dlv);
        fmByFaktur.set(fk, arr);
      }
    });

    activeSource.forEach((inv) => {
      const seen = new Map<string, DeliveryItem>();
      (fmByPid.get(inv.id) ?? []).forEach((d) => seen.set(d.id, d));
      const fk = normInvoiceKey(inv.noFaktur);
      if (fk && fk !== '-') {
        (fmByFaktur.get(fk) ?? []).forEach((d) => seen.set(d.id, d));
      }
      if (seen.size > 0) {
        const list = Array.from(seen.values());
        map.set(inv.id, {
          total: list.length,
          confirmed: list.filter((d) => isDeliveryConfirmedSelesai(d)).length,
        });
      }
    });

    return map;
  }, [activeSource, deliveryList]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = activeSource.filter((row) => {
      if (query) {
        const alloc = allocationMap.get(row.id);
        const statusText = isPenjualanConfirmedSelesai(row)
          ? 'lunas selesai terkonfirmasi'
          : alloc && alloc.entries.length > 0 && alloc.sisaNominal === 0
            ? `dalam tanda terima sisa alokasi 0 ${alloc.excessNominal > 0 ? 'melebihi nilai faktur' : ''}`
            : alloc && alloc.entries.length > 0
              ? 'tanda terima parsial'
              : 'belum tanda terima';

        const matchesText =
          row.divisi.toLowerCase().includes(query) ||
          row.noFaktur.toLowerCase().includes(query) ||
          row.namaToko.toLowerCase().includes(query) ||
          row.area.toLowerCase().includes(query) ||
          row.noRekap.toLowerCase().includes(query) ||
          row.posoMw.toLowerCase().includes(query) ||
          (row.saldoAwalPeriode || '').toLowerCase().includes(query) ||
          statusText.includes(query);

        if (!matchesText) return false;
      }

      if (startDate && row.tglFaktur < startDate) {
        return false;
      }
      if (endDate && row.tglFaktur > endDate) {
        return false;
      }

      return true;
    });

    if (isEditing) {
      return filtered;
    }

    if (sortField) {
      return [...filtered].sort((a, b) => {
        const valA = a[sortField];
        const valB = b[sortField];
        if (typeof valA === 'number' && typeof valB === 'number') {
          const diff = sortDirection === 'asc' ? valA - valB : valB - valA;
          return diff !== 0 ? diff : comparePenjualanDefault(a, b);
        }
        const cmp = String(valA).localeCompare(String(valB), 'id', {
          numeric: true,
          sensitivity: 'base',
        });
        const ordered = sortDirection === 'asc' ? cmp : -cmp;
        return ordered !== 0 ? ordered : comparePenjualanDefault(a, b);
      });
    }

    return [...filtered].sort(comparePenjualanDefault);
  }, [activeSource, allocationMap, searchQuery, startDate, endDate, isEditing, sortField, sortDirection]);

  const totalNominal = useMemo(
    () => filteredItems.reduce((sum, item) => sum + (Number(item.jumlah) || 0), 0),
    [filteredItems]
  );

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

  const handleToggleSort = (field: SortField) => {
    if (isEditing) return;
    if (sortField === field) {
      if (sortDirection === 'asc') {
        setSortDirection('desc');
      } else {
        setSortField(null);
        setSortDirection('asc');
      }
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    if (filteredItems.length === 0) return;
    exportPenjualanToExcel(filteredItems, { searchQuery, startDate, endDate });
    triggerNotice(`${filteredItems.length} data penjualan berhasil diexport ke Excel.`);
  };

  const handleStartEdit = () => {
    setDraftItems([...items].sort(comparePenjualanDefault).map((row) => ({ ...row })));
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    const sanitized = draftItems.map((row) => ({
      ...row,
      posoMw: row.posoMw.trim() || 'Poso',
      divisi: row.divisi.trim() || '-',
      noRekap: row.noRekap.trim() || '-',
      noFaktur: row.noFaktur.trim() || '-',
      namaToko: row.namaToko.trim() || '-',
      area: row.area.trim() || '-',
      jumlah: Number.isFinite(Number(row.jumlah)) ? Math.max(0, Math.round(Number(row.jumlah))) : 0,
    }));
    setItems(sanitized);
    savePenjualanToStorage(sanitized);
    diffAndLogRecordList({
      modul: 'Penjualan',
      beforeItems: items,
      afterItems: sanitized,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.noFaktur} (${r.namaToko})`,
      fields: PENJUALAN_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Faktur dihapus (Divisi: ${r.divisi}; Tgl: ${formatDateDDMMYYYY(r.tglFaktur)}; Jumlah: ${formatNominal(r.jumlah)})`,
    });
    setDraftItems([]);
    setIsEditing(false);
    triggerNotice('Perubahan data penjualan berhasil disimpan.');
  };

  const handleDraftChange = <K extends keyof PenjualanItem>(
    id: string,
    field: K,
    value: PenjualanItem[K]
  ) => {
    setDraftItems((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
  };

  const handleConfirmFakturSelesai = () => {
    if (!confirmSelesaiTarget || !canEditOperational) return;
    const target = confirmSelesaiTarget;
    const alloc = allocationMap.get(target.id);
    const totalTT = alloc?.allocatedManual ?? 0;

    const { updatedList } = setPenjualanConfirmedSelesai({
      penjualanId: target.id,
      confirmed: true,
      actor: session,
      currentList: items,
      totalTT,
    });

    setItems(updatedList);
    setConfirmSelesaiTarget(null);
    triggerNotice(`Faktur ${target.noFaktur} berhasil dikonfirmasi Lunas / Selesai & nomor faktur dikunci.`);
  };

  const checkFakturMenyusulAutoLink = (incomingInvoices: PenjualanItem[]) => {
    const detected = findAutoLinkableFakturMenyusulMatches(
      incomingInvoices,
      loadDeliveryFromStorage()
    );
    if (detected.length > 0) {
      setAutoLinkMatches(detected);
      setSelectedAutoLinkIds(detected.map((m) => m.delivery.id));
    }
  };

  const handleConfirmAutoLink = () => {
    const chosen = autoLinkMatches.filter((m) => selectedAutoLinkIds.includes(m.delivery.id));
    if (chosen.length === 0) {
      setAutoLinkMatches([]);
      setSelectedAutoLinkIds([]);
      return;
    }

    let currentDeliveries = loadDeliveryFromStorage();
    let currentPenjualan = loadPenjualanFromStorage();
    let linkedCount = 0;

    chosen.forEach((pair) => {
      const freshDelivery = currentDeliveries.find((d) => d.id === pair.delivery.id);
      if (!freshDelivery) return;
      const res = linkFakturMenyusulToInvoices({
        selectedDeliveries: [freshDelivery],
        selectedInvoices: [pair.invoice],
        allDeliveries: currentDeliveries,
        allPenjualan: currentPenjualan,
      });
      currentDeliveries = res.updatedDeliveries;
      currentPenjualan = res.updatedPenjualan;
      linkedCount += 1;
    });

    setAutoLinkMatches([]);
    setSelectedAutoLinkIds([]);
    if (linkedCount > 0) {
      triggerNotice(
        `${linkedCount} pengiriman 'Faktur Menyusul' di Delivery berhasil ditautkan otomatis ke faktur resmi.`
      );
    }
  };

  const handleAddItem = (newItem: PenjualanItem) => {
    if (isEditing) {
      setDraftItems((prev) => [newItem, ...prev]);
      triggerNotice('Faktur ditambahkan ke draft. Klik Save untuk menyimpan permanen.');
    } else {
      const updated = [newItem, ...items];
      setItems(updated);
      savePenjualanToStorage(updated);
      void recordAuditLog({
        modul: 'Penjualan',
        aksi: 'TAMBAH',
        referensi: `${newItem.noFaktur} (${newItem.namaToko})`,
        ringkasanPerubahan: `Divisi: ${newItem.divisi}; No Rekap: ${newItem.noRekap}; Tgl Faktur: ${formatDateDDMMYYYY(newItem.tglFaktur)}; Jumlah: ${formatNominal(newItem.jumlah)}`,
      });
      const kanvasMatch = findMatchingKanvasDeliveries(
        [newItem],
        updated,
        loadDeliveryFromStorage()
      );
      if (kanvasMatch.linkedCount > 0) {
        const code = kanvasMatch.matchedCodes[0];
        const totalLinked = kanvasMatch.totalLinkedPerCode[code] ?? 1;
        triggerNotice(
          `Faktur berhasil ditambahkan & auto-link ke Kanvas ${code} (${totalLinked} faktur tertaut).`
        );
      } else {
        triggerNotice('Faktur penjualan baru berhasil ditambahkan.');
      }
      checkFakturMenyusulAutoLink([newItem]);
    }
  };

  const handleImportItems = (payload: PenjualanImportSubmitPayload) => {
    const {
      validItems,
      quarantinedItems,
      mode,
      fileName,
      addedDivisiCount,
      autoAddDivisi,
    } = payload;

    let savedRecordId = '';
    let kanvasSuffix = '';

    if (validItems.length > 0) {
      const result = executePenjualanImport({
        fileName,
        importedItems: validItems,
        mode,
      });
      savedRecordId = result.record.id;
      setItems(result.updatedPenjualan);
      const importedTotal = validItems.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0);
      void recordAuditLog({
        modul: 'Penjualan',
        aksi: 'IMPORT',
        referensi: `${savedRecordId} · ${fileName}`,
        ringkasanPerubahan: `Import ${validItems.length} faktur (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(importedTotal)}${quarantinedItems.length > 0 ? `; ${quarantinedItems.length} dobel dikarantina` : ''})`,
      });
      if (addedDivisiCount > 0) {
        setMasterDivisi(loadMasterDivisi());
      }
      if (isEditing) {
        setDraftItems(result.updatedPenjualan.map((row) => ({ ...row })));
      }
      const kanvasMatch = findMatchingKanvasDeliveries(
        validItems,
        result.updatedPenjualan,
        loadDeliveryFromStorage()
      );
      kanvasSuffix =
        kanvasMatch.linkedCount > 0
          ? ` · Auto-link ke Kanvas ${kanvasMatch.matchedCodes
              .map((c) => `${c} (${kanvasMatch.totalLinkedPerCode[c] ?? 0} faktur)`)
              .join(', ')}`
          : '';
    }

    const divisiSuffix =
      addedDivisiCount > 0 ? ` (+${addedDivisiCount} divisi baru ditambahkan ke Master)` : '';

    if (quarantinedItems.length > 0) {
      setQuarantineSession({
        items: quarantinedItems,
        fileName,
        savedValidCount: validItems.length,
        autoAddDivisi,
      });

      if (validItems.length > 0) {
        triggerNotice(
          `${validItems.length} faktur baru masuk (${savedRecordId}). ${quarantinedItems.length} No Faktur dobel ditahan sementara untuk konfirmasi.${kanvasSuffix}${divisiSuffix}`
        );
      } else {
        triggerNotice(
          `Ditemukan ${quarantinedItems.length} No Faktur yang sudah terdaftar (dobel) dan ditahan sementara.`
        );
      }
      return;
    }

    if (validItems.length > 0) {
      triggerNotice(
        mode === 'replace'
          ? `${validItems.length} data penjualan berhasil diimport (${savedRecordId}) menggantikan data sebelumnya.${kanvasSuffix}${divisiSuffix}`
          : `${validItems.length} data penjualan berhasil diimport (${savedRecordId}) dan tercatat di History Import.${kanvasSuffix}${divisiSuffix}`
      );
      checkFakturMenyusulAutoLink(validItems);
    }
  };

  const syncMissingDivisiIfEnabled = (incoming: PenjualanItem[], enabled: boolean): number => {
    if (!enabled || incoming.length === 0) return 0;
    const missing = findUnregisteredDivisi(
      incoming.map((r) => r.divisi),
      loadMasterDivisi()
    );
    if (missing.length === 0) return 0;
    addMissingDivisiToMaster(missing);
    setMasterDivisi(loadMasterDivisi());
    return missing.length;
  };

  const handleQuarantineOverwrite = (selected: QuarantinedDuplicateItem[]) => {
    if (!quarantineSession || selected.length === 0) return;

    const currentPenjualan = loadPenjualanFromStorage();
    const updatedPenjualan = [...currentPenjualan];
    let overwrittenCount = 0;
    let insertedFallbackCount = 0;

    selected.forEach((sel) => {
      const inc = sel.incoming;
      let targetIdx = updatedPenjualan.findIndex((row) => row.id === sel.existing.id);
      if (targetIdx === -1) {
        targetIdx = updatedPenjualan.findIndex(
          (row) => normalizePenjualanFakturKey(row.noFaktur) === sel.normalizedFaktur
        );
      }

      if (targetIdx !== -1) {
        const prevRow = updatedPenjualan[targetIdx];
        updatedPenjualan[targetIdx] = {
          ...prevRow,
          posoMw: inc.posoMw,
          divisi: inc.divisi,
          tglFaktur: inc.tglFaktur,
          noRekap: inc.noRekap,
          noFaktur: inc.noFaktur,
          namaToko: inc.namaToko,
          area: inc.area,
          jumlah: inc.jumlah,
        };
        overwrittenCount += 1;
      } else {
        updatedPenjualan.unshift(inc);
        insertedFallbackCount += 1;
      }
    });

    syncMissingDivisiIfEnabled(
      selected.map((s) => s.incoming),
      quarantineSession.autoAddDivisi
    );

    savePenjualanToStorage(updatedPenjualan);
    diffAndLogRecordList({
      modul: 'Penjualan',
      beforeItems: currentPenjualan,
      afterItems: updatedPenjualan,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.noFaktur} (${r.namaToko})`,
      fields: PENJUALAN_AUDIT_FIELDS,
    });
    setItems(updatedPenjualan);
    if (isEditing) {
      setDraftItems(updatedPenjualan.map((row) => ({ ...row })));
    }

    const processedIds = new Set(selected.map((s) => s.quarantineId));
    const remaining = quarantineSession.items.filter((q) => !processedIds.has(q.quarantineId));

    if (remaining.length === 0) {
      setQuarantineSession(null);
      triggerNotice(
        `${overwrittenCount + insertedFallbackCount} faktur dobel disetujui & berhasil menimpa/memperbarui data lama.`
      );
      checkFakturMenyusulAutoLink(selected.map((s) => s.incoming));
    } else {
      setQuarantineSession({ ...quarantineSession, items: remaining });
      triggerNotice(
        `${overwrittenCount + insertedFallbackCount} faktur berhasil memperbarui data lama (${remaining.length} faktur dobel tersisa di karantina).`
      );
    }
  };

  const handleQuarantineAppend = (selected: QuarantinedDuplicateItem[]) => {
    if (!quarantineSession || selected.length === 0) return;

    const toAppend = selected.map((s) => s.incoming);
    syncMissingDivisiIfEnabled(toAppend, quarantineSession.autoAddDivisi);

    const result = executePenjualanImport({
      fileName: `${quarantineSession.fileName} (Agree Dobel)`,
      importedItems: toAppend,
      mode: 'append',
    });

    setItems(result.updatedPenjualan);
    if (isEditing) {
      setDraftItems(result.updatedPenjualan.map((row) => ({ ...row })));
    }

    const processedIds = new Set(selected.map((s) => s.quarantineId));
    const remaining = quarantineSession.items.filter((q) => !processedIds.has(q.quarantineId));

    if (remaining.length === 0) {
      setQuarantineSession(null);
      triggerNotice(
        `${toAppend.length} faktur dobel disetujui & ditambahkan sebagai baris baru (${result.record.id}).`
      );
      checkFakturMenyusulAutoLink(toAppend);
    } else {
      setQuarantineSession({ ...quarantineSession, items: remaining });
      triggerNotice(
        `${toAppend.length} faktur ditambahkan sebagai baris baru (${remaining.length} faktur dobel tersisa di karantina).`
      );
    }
  };

  const handleQuarantineRejectRemaining = () => {
    if (!quarantineSession) return;
    const rejectedCount = quarantineSession.items.length;
    const savedValidCount = quarantineSession.savedValidCount;
    setQuarantineSession(null);
    triggerNotice(
      savedValidCount > 0
        ? `${rejectedCount} faktur dobel diabaikan/ditolak. ${savedValidCount} faktur baru tetap tersimpan bersih.`
        : `${rejectedCount} faktur dobel diabaikan/ditolak. Tidak ada data dobel yang masuk ke database.`
    );
  };

  const renderSortIcon = (field: SortField) => {
    if (isEditing) return null;
    if (sortField !== field) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-blue-700 shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-blue-700 shrink-0" />
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Penjualan</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredItems.length} faktur ditampilkan
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Rp {formatNominal(totalNominal)}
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
        {/* 2. Baris Tombol Aksi Utama */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          {canEditOperational ? (
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              ADD
            </button>
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {canEditOperational && (
              <>
                <button
                  type="button"
                  onClick={downloadPenjualanTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-slate-500" />
                  Template Excel
                </button>

                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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

        {/* 3. Baris Filter & Pencarian */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 py-3 border-y border-slate-200 shrink-0">
          {/* Kiri: Search (Divisi) */}
          <div className="relative w-full xl:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search (Divisi)"
              aria-label="Search (Divisi)"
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

          {/* Tengah/Kanan: Filter Periode (Tanggal Awal S/d Tanggal Akhir) + Reset */}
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

        {/* 4. Baris Aksi Tabel (Kanan Atas Tabel: Edit | Save) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isEditing ? (
              <span className="text-amber-700 font-medium">
                {canDeleteData
                  ? 'Mode Edit aktif — ubah sel secara langsung atau hapus baris, lalu klik Save.'
                  : 'Mode Edit aktif — ubah sel secara langsung, lalu klik Save.'}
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

        {/* 5. Tabel Data Penjualan */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-sm border-collapse min-w-[1160px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-24">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('posoMw')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Poso/MW
                    {renderSortIcon('posoMw')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('divisi')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Divisi
                    {renderSortIcon('divisi')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('tglFaktur')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Tgl Faktur
                    {renderSortIcon('tglFaktur')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('noRekap')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    No Rekap
                    {renderSortIcon('noRekap')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('noFaktur')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    No Faktur
                    {renderSortIcon('noFaktur')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('namaToko')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Nama Toko
                    {renderSortIcon('namaToko')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('area')}
                    className={`inline-flex items-center gap-1 ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Area
                    {renderSortIcon('area')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap w-40">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('jumlah')}
                    className={`inline-flex items-center justify-end gap-1 ml-auto ${isEditing ? 'cursor-default' : 'cursor-pointer hover:text-slate-900'}`}
                  >
                    Jumlah
                    {renderSortIcon('jumlah')}
                  </button>
                </th>
                {!isEditing && (
                  <th className="px-3 py-2.5 text-left border-l border-slate-200 whitespace-nowrap min-w-[220px]">
                    Status Faktur
                  </th>
                )}
                {!isEditing && canEditOperational && (
                  <th className="px-2.5 py-2.5 text-center border-l border-slate-200 whitespace-nowrap w-40">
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
                    colSpan={isEditing ? (canDeleteData ? 9 : 8) : canEditOperational ? 10 : 9}
                    className="px-6 py-14 text-center text-slate-500"
                  >
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data penjualan yang sesuai dengan filter.'
                        : 'Belum ada data penjualan tersimpan.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4">
                      {hasActiveFilter
                        ? 'Ubah kata kunci pencarian atau rentang periode tanggal untuk melihat data lainnya.'
                        : 'Klik tombol ADD untuk menambah faktur secara manual atau Import dari file Excel/CSV.'}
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
                        onClick={() => setShowAddModal(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Tambah Faktur Pertama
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
                        ? 'bg-amber-50/25'
                        : idx % 2 === 1
                          ? 'bg-slate-50/50 hover:bg-blue-50/40'
                          : 'bg-white hover:bg-blue-50/40'
                    } transition-colors`}
                  >
                    {/* 1. Poso/MW */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={row.posoMw}
                          onChange={(e) => handleDraftChange(row.id, 'posoMw', e.target.value)}
                          aria-label="Poso/MW"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          {!WILAYAH_OPTIONS.includes(row.posoMw as (typeof WILAYAH_OPTIONS)[number]) && (
                            <option value={row.posoMw}>{row.posoMw}</option>
                          )}
                          {WILAYAH_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-medium text-slate-800">{row.posoMw}</span>
                      )}
                    </td>

                    {/* 2. Divisi */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={row.divisi}
                          onChange={(e) => handleDraftChange(row.id, 'divisi', e.target.value)}
                          aria-label="Divisi"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          {row.divisi && !masterDivisi.includes(row.divisi) && (
                            <option value={row.divisi}>{row.divisi}</option>
                          )}
                          {masterDivisi.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-800">{row.divisi}</span>
                      )}
                    </td>

                    {/* 3. Tgl Faktur */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="date"
                          value={row.tglFaktur}
                          onChange={(e) => handleDraftChange(row.id, 'tglFaktur', e.target.value)}
                          aria-label="Tgl Faktur"
                          className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-700">{formatDateDDMMYYYY(row.tglFaktur)}</span>
                      )}
                    </td>

                    {/* 4. No Rekap */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.noRekap}
                          onChange={(e) => handleDraftChange(row.id, 'noRekap', e.target.value)}
                          aria-label="No Rekap"
                          className="w-full px-2 py-1 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-700">{row.noRekap}</span>
                      )}
                    </td>

                    {/* 5. No Faktur */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.noFaktur}
                          onChange={(e) => handleDraftChange(row.id, 'noFaktur', e.target.value)}
                          aria-label="No Faktur"
                          className="w-full px-2 py-1 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <div className="flex flex-col">
                          <span className="font-medium text-slate-900">{row.noFaktur}</span>
                          {row.saldoAwalPeriode && (
                            <span className="font-sans text-[10px] font-medium text-indigo-700">
                              {row.saldoAwalPeriode}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    {/* 6. Nama Toko */}
                    <td className="px-3 py-2 border-r border-slate-200">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.namaToko}
                          onChange={(e) => handleDraftChange(row.id, 'namaToko', e.target.value)}
                          aria-label="Nama Toko"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-900 font-medium">{row.namaToko}</span>
                      )}
                    </td>

                    {/* 7. Area */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={row.area}
                          onChange={(e) => handleDraftChange(row.id, 'area', e.target.value)}
                          aria-label="Area"
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      ) : (
                        <span className="text-slate-700">{row.area}</span>
                      )}
                    </td>

                    {/* 8. Jumlah */}
                    <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums">
                      {isEditing ? (
                        <input
                          type="number"
                          min={0}
                          value={row.jumlah}
                          onWheel={(e) => e.currentTarget.blur()}
                          onChange={(e) =>
                            handleDraftChange(
                              row.id,
                              'jumlah',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          aria-label="Jumlah"
                          className="w-full px-2 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      ) : (
                        <span className="font-medium text-slate-900">{formatNominal(row.jumlah)}</span>
                      )}
                    </td>

                    {/* 9. Status Faktur (read-only mode) */}
                    {!isEditing && (() => {
                      const alloc = allocationMap.get(row.id);
                      const hasTT = Boolean(alloc && alloc.entries.length > 0);
                      const ttConfirmedCount = hasTT
                        ? alloc!.entries.filter((tt) => isTandaTerimaConfirmedSelesai(tt)).length
                        : 0;
                      const fmStats = fmProgressByPenjualanId.get(row.id);
                      const isZeroAllocation = hasTT && alloc!.sisaNominal === 0;
                      const excessNominal = alloc?.excessNominal ?? 0;
                      const confirmed = isPenjualanConfirmedSelesai(row);

                      return (
                        <td className="px-3 py-2 border-l border-slate-200">
                          <div className="flex flex-col items-start gap-1">
                            {confirmed ? (
                              <>
                                <span className="inline-flex items-center gap-1 rounded bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                                  Lunas / Selesai
                                </span>
                                {row.confirmedSelesaiBy && (
                                  <span className="text-[10px] text-slate-500">
                                    Konfirmasi: {row.confirmedSelesaiBy}
                                  </span>
                                )}
                              </>
                            ) : isZeroAllocation ? (
                              <span className="inline-flex items-center rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-800 whitespace-nowrap">
                                Dalam Tanda Terima (Sisa Alokasi 0)
                              </span>
                            ) : hasTT ? (
                              <>
                                <span className="inline-flex items-center rounded bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800 whitespace-nowrap">
                                  Tanda Terima Parsial
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                  Sisa Alokasi: Rp {formatNominal(alloc!.sisaNominal)}
                                </span>
                              </>
                            ) : (
                              <span className="text-xs text-slate-400">Belum Tanda Terima</span>
                            )}

                            {excessNominal > 0 && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 whitespace-nowrap">
                                <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                Melebihi Nilai Faktur (+Rp {formatNominal(excessNominal)})
                              </span>
                            )}

                            {hasTT && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                TT: {ttConfirmedCount}/{alloc!.entries.length} Selesai · Rp{' '}
                                {formatNominal(alloc!.allocatedManual)}
                              </span>
                            )}

                            {fmStats && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                SJ Menyusul: {fmStats.confirmed}/{fmStats.total} Selesai
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })()}

                    {/* 10. Aksi Konfirmasi Selesai (Administrator & Admin Staf saja) */}
                    {!isEditing && canEditOperational && (
                      <td className="px-2.5 py-2 text-center border-l border-slate-200 whitespace-nowrap">
                        {isPenjualanConfirmedSelesai(row) ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Terkonfirmasi
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmSelesaiTarget(row)}
                            title="Konfirmasi manual bahwa faktur ini sudah selesai / lunas"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                            Konfirmasi Selesai
                          </button>
                        )}
                      </td>
                    )}

                    {/* Delete button column in Edit Mode (Administrator only) */}
                    {isEditing && canDeleteData && (
                      <td className="px-2 py-2 text-center border-l border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleDeleteDraftRow(row.id)}
                          aria-label={`Hapus faktur ${row.noFaktur}`}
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

            {/* Baris Total Nominal di Bagian Bawah Tabel */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300">
              <tr className="text-xs sm:text-sm font-bold text-slate-900">
                <td colSpan={7} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total ({filteredItems.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalNominal)}
                </td>
                {!isEditing && <td className="border-l border-slate-200" />}
                {!isEditing && canEditOperational && <td className="border-l border-slate-200" />}
                {isEditing && canDeleteData && <td className="border-l border-slate-200" />}
              </tr>
            </tfoot>
          </table>
        </div>

        {/* 6. Kontrol Pagination */}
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

      {/* Modals */}
      {canEditOperational && showAddModal && (
        <AddPenjualanModal
          masterDivisi={masterDivisi}
          onClose={() => setShowAddModal(false)}
          onAdd={handleAddItem}
        />
      )}

      {canEditOperational && showImportModal && (
        <ImportPenjualanModal
          onClose={() => setShowImportModal(false)}
          onImport={handleImportItems}
        />
      )}

      {quarantineSession && quarantineSession.items.length > 0 && (
        <DuplicateQuarantineModal
          quarantinedItems={quarantineSession.items}
          fileName={quarantineSession.fileName}
          savedValidCount={quarantineSession.savedValidCount}
          onApproveOverwrite={handleQuarantineOverwrite}
          onApproveAppend={handleQuarantineAppend}
          onRejectRemaining={handleQuarantineRejectRemaining}
        />
      )}

      {/* Dialog Konfirmasi Auto-Link Pengiriman 'Faktur Menyusul' */}
      {autoLinkMatches.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="autolink-faktur-menyusul-title"
        >
          <div className="bg-white border border-amber-300 rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                  <Link2 className="w-3 h-3" />
                  Deteksi Otomatis Kirim Dulu
                </div>
                <h3
                  id="autolink-faktur-menyusul-title"
                  className="mt-1.5 text-sm font-bold text-slate-900"
                >
                  Ditemukan pengiriman &ldquo;Faktur Menyusul&rdquo; untuk toko ini. Tautkan
                  otomatis ke faktur resmi sekarang?
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Nomor Rekap, No Faktur resmi, dan nilai Rupiah akan langsung mengisi baris
                  Delivery terkait tanpa menggandakan data di Penjualan maupun Laporan LK.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAutoLinkMatches([]);
                  setSelectedAutoLinkIds([]);
                }}
                aria-label="Tutup dialog"
                className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5">
              {autoLinkMatches.map(({ delivery, invoice }) => {
                const checked = selectedAutoLinkIds.includes(delivery.id);
                const sjLabel = getDeliverySjLabel(delivery);
                return (
                  <label
                    key={delivery.id}
                    className={`flex items-start gap-3 rounded-lg border p-3 text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-blue-300 bg-blue-50/50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedAutoLinkIds((prev) =>
                          prev.includes(delivery.id)
                            ? prev.filter((id) => id !== delivery.id)
                            : [...prev, delivery.id]
                        )
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{invoice.namaToko}</span>
                        <span className="font-mono font-bold text-emerald-800 tabular-nums">
                          Rp {formatNominal(invoice.jumlah)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        <span className="font-semibold text-amber-800">Delivery Kirim Dulu:</span>{' '}
                        Muat {formatDateDDMMYYYY(delivery.tglMuat)} · PIC {delivery.pic} ·{' '}
                        {delivery.dTeam} ({delivery.rit})
                        {sjLabel && (
                          <span className="ml-1.5 font-mono font-semibold text-slate-700">
                            · SJ: {sjLabel}
                          </span>
                        )}
                        {delivery.ketBarangDikirim && (
                          <span className="ml-1.5 font-semibold text-amber-900">
                            · Barang: {delivery.ketBarangDikirim}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        <span className="font-semibold text-blue-800">Faktur Resmi:</span>{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {invoice.noFaktur}
                        </span>{' '}
                        · Rekap <span className="font-mono">{invoice.noRekap || '-'}</span> ·
                        Divisi {invoice.divisi} · Tgl {formatDateDDMMYYYY(invoice.tglFaktur)}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setAutoLinkMatches([]);
                  setSelectedAutoLinkIds([]);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Nanti Saja
              </button>
              <button
                type="button"
                onClick={handleConfirmAutoLink}
                disabled={selectedAutoLinkIds.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-md cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                Tautkan Otomatis ({selectedAutoLinkIds.length})
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Konfirmasi Manual Faktur Selesai */}
      {canEditOperational && confirmSelesaiTarget && (() => {
        const alloc = allocationMap.get(confirmSelesaiTarget.id);
        const totalTT = alloc?.allocatedManual ?? 0;
        const sisaAlokasi = alloc?.sisaNominal ?? Math.max(0, Number(confirmSelesaiTarget.jumlah) || 0);
        const excessNominal = alloc?.excessNominal ?? 0;
        const ttCount = alloc?.entries.length ?? 0;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-faktur-selesai-title"
          >
            <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
              <div className="px-5 py-4 bg-emerald-50 border-b border-emerald-200 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h3
                      id="confirm-faktur-selesai-title"
                      className="text-sm font-bold text-slate-900"
                    >
                      Konfirmasi Faktur Selesai?
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Pastikan seluruh pengantaran, selisih harga/barang bonus, dan penagihan
                      faktur ini telah beres.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmSelesaiTarget(null)}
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
                      {confirmSelesaiTarget.noFaktur}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Nama Toko</span>
                    <span className="font-semibold text-slate-900 text-right">
                      {confirmSelesaiTarget.namaToko}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Divisi / Tgl Faktur</span>
                    <span className="text-slate-700 font-mono tabular-nums">
                      {confirmSelesaiTarget.divisi} ·{' '}
                      {formatDateDDMMYYYY(confirmSelesaiTarget.tglFaktur)}
                    </span>
                  </div>
                  <div className="pt-2 mt-2 border-t border-slate-200 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">Nilai Faktur Awal</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        Rp {formatNominal(confirmSelesaiTarget.jumlah)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">
                        Total Tanda Terima ({ttCount} pecahan)
                      </span>
                      <span className="font-mono font-semibold text-blue-800 tabular-nums">
                        Rp {formatNominal(totalTT)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">Sisa Alokasi Faktur</span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        Rp {formatNominal(sisaAlokasi)}
                      </span>
                    </div>
                  </div>
                </div>

                {excessNominal > 0 && (
                  <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                    <span>
                      Total Tanda Terima <strong>Melebihi Nilai Faktur (+Rp {formatNominal(excessNominal)})</strong>.
                      Konfirmasi ini akan menandai faktur sebagai <strong>Lunas / Selesai</strong> dan
                      mencatat perbandingan nominal di Audit Log.
                    </span>
                  </div>
                )}

                <p className="text-[11px] text-slate-500">
                  Setelah dikonfirmasi, nomor faktur dikunci dari penarikan ulang. Jika keliru,
                  status Selesai dapat dibatalkan kapan saja melalui{' '}
                  <strong>Beranda → Tab Riwayat Sudah Dikonfirmasi Selesai</strong>.
                </p>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSelesaiTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmFakturSelesai}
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
