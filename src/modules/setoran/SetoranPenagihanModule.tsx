import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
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
  BulkSetTargetDropdown,
  BulkSettlementTarget,
  PENAGIHAN_BULK_OPTIONS,
} from '../../components/BulkSetTargetDropdown';
import { SearchableCombobox } from '../../components/SearchableCombobox';
import {
  SelectedBulkMoveTarget,
  SelectedRowsBulkBar,
} from '../../components/SelectedRowsBulkBar';
import { SignedNumberInput } from '../../components/SignedNumberInput';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  CabangWilayah,
  DIVISI_DEFAULT_KAS_STORAGE_KEY,
  DivisiDefaultKasMap,
  getDefaultKasForDivisi,
  loadDivisiDefaultKasMap,
  loadMasterKas,
  MASTER_KAS_STORAGE_KEY,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import { loadOpeningKreditItems } from '../../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  loadSetoranPenagihanFromStorage,
  saveSetoranPenagihanToStorage,
  SETORAN_PENAGIHAN_STORAGE_KEY,
} from '../../data/setoranPenagihanStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import {
  diffAndLogRecordList,
  recordAuditLog,
  recordAuditLogsBatch,
} from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  computePelunasanTotal,
  getPenagihanTagihanNominal,
  PenagihanSettlementField,
  SetoranPenagihanItem,
} from '../../types/setoranPenagihan';
import {
  filterAllowedKasOptions,
  isBranchInAllowedList,
  isExactBranchMatch,
  normalizeCabangWilayah,
  resolveActiveSettlementWilayah,
  resolveExactRecordCabang,
} from '../../utils/branchAccess';
import { exportSetoranPenagihanToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { sortByNoRekapAndNoFaktur } from '../../utils/sortSetoran';
import {
  buildDisplaySetoranPenagihanRows,
  DisplaySetoranPenagihanRow,
  expandDisplaySetoranPenagihanRow,
} from '../../utils/tandaTerimaRekapSetoran';
import { AddSetoranPenagihanDrawer } from './AddSetoranPenagihanDrawer';

function normalizeIsoDate(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s;
}

const YELLOW_SETTLEMENT_FIELDS: { key: PenagihanSettlementField; label: string }[] = [
  { key: 'retur', label: 'Retur' },
  { key: 'tunai', label: 'Tunai' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'cek', label: 'Cek' },
  { key: 'aje', label: 'Aje' },
];

const SETORAN_PENAGIHAN_AUDIT_FIELDS: AuditFieldDef<SetoranPenagihanItem>[] = [
  { key: 'tglSetor', label: 'Tgl Setor', type: 'date' },
  { key: 'pic', label: 'PIC', type: 'text' },
  { key: 'retur', label: 'Retur', type: 'currency' },
  { key: 'tunai', label: 'Tunai', type: 'currency' },
  { key: 'transfer', label: 'Transfer', type: 'currency' },
  { key: 'cek', label: 'Cek', type: 'currency' },
  { key: 'aje', label: 'Aje', type: 'currency' },
  { key: 'kas', label: 'Kas', type: 'text' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
];

export function SetoranPenagihanModule() {
  const {
    canEditOperational,
    canDeleteData,
    homebaseCabang,
    allowedOperationalBranches,
    allowedKasList,
  } = useAuth();
  const [items, setItems] = useState<SetoranPenagihanItem[]>(() =>
    loadSetoranPenagihanFromStorage()
  );
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );
  const availableKasOptions = useMemo(
    () => filterAllowedKasOptions(masterKas, allowedKasList),
    [masterKas, allowedKasList]
  );

  // Lookup Tgl Faktur untuk menampilkan sub-teks Tgl Faktur pada kolom No Faktur
  const tglFakturLookup = useMemo(() => {
    const map = new Map<string, string>();
    loadPenjualanFromStorage().forEach((p) => {
      const key = p.noFaktur?.trim().toLowerCase();
      if (key && p.tglFaktur?.trim()) {
        map.set(key, p.tglFaktur.trim());
      }
    });
    loadDeliveryFromStorage().forEach((d) => {
      const key = d.noFaktur?.trim().toLowerCase();
      if (key && d.tglFaktur?.trim() && !map.has(key)) {
        map.set(key, d.tglFaktur.trim());
      }
    });
    loadOpeningKreditItems().forEach((rec) => {
      const key = rec.noFaktur?.trim().toLowerCase();
      const dateStr = (rec.tglKredit || rec.tglSetor || '').trim();
      if (key && dateStr && !map.has(key)) {
        map.set(key, dateStr);
      }
    });
    return map;
  }, [items]);

  // Quick search, Tgl Setor range & cascading PIC/Divisi filters
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedPic, setSelectedPic] = useState('');
  const [selectedDivisi, setSelectedDivisi] = useState('');

  // Edit / Save mode
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<DisplaySetoranPenagihanRow[]>([]);
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [bulkKasValue, setBulkKasValue] = useState('');
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);
  const editScopeStorageIdsRef = useRef<Set<string>>(new Set());

  // Modal Form Add Setoran Tagihan
  const [showAddDrawer, setShowAddDrawer] = useState(false);

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: isEditing || showAddDrawer,
    watchKeys: [
      SETORAN_PENAGIHAN_STORAGE_KEY,
      MASTER_KAS_STORAGE_KEY,
      DIVISI_DEFAULT_KAS_STORAGE_KEY,
    ],
    onSilentRefresh: () => {
      setItems(loadSetoranPenagihanFromStorage());
      setMasterKas(loadMasterKas());
      setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    },
  });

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

  const allDisplayItems = useMemo(
    () => buildDisplaySetoranPenagihanRows(items, loadTandaTerimaFromStorage()),
    [items]
  );

  const allowedKasSet = useMemo(
    () => new Set(allowedKasList.map((k) => k.trim().toLowerCase()).filter(Boolean)),
    [allowedKasList]
  );

  const exactBranchLookup = useMemo(() => {
    const deliveries = loadDeliveryFromStorage();
    const penjualanList = loadPenjualanFromStorage();
    const deliveryById = new Map<string, (typeof deliveries)[number]>();
    const deliveryByFaktur = new Map<string, (typeof deliveries)[number]>();
    deliveries.forEach((d) => {
      deliveryById.set(d.id, d);
      const fk = (d.noFaktur || '').trim().toLowerCase();
      if (fk && fk !== '-' && !deliveryByFaktur.has(fk)) {
        deliveryByFaktur.set(fk, d);
      }
    });

    const penjualanPosoById = new Map<string, string>();
    const penjualanPosoByFaktur = new Map<string, string>();
    penjualanList.forEach((p) => {
      const pm = (p.posoMw || '').trim();
      if (!pm) return;
      penjualanPosoById.set(p.id, pm);
      const fk = (p.noFaktur || '').trim().toLowerCase();
      if (fk && fk !== '-') {
        penjualanPosoByFaktur.set(fk, pm);
      }
    });

    const resolveItemBranch = (item: SetoranPenagihanItem): CabangWilayah | null => {
      if (item.isLintasCabang) {
        const penyetor = normalizeCabangWilayah(item.cabangPenyetor);
        if (penyetor) return penyetor;
      }
      const fk = (item.noFaktur || '').trim().toLowerCase();
      const linkedDlv =
        (item.deliveryId ? deliveryById.get(item.deliveryId) : undefined) ??
        (fk && fk !== '-' ? deliveryByFaktur.get(fk) : undefined);
      const linkedPenjualanPoso =
        (linkedDlv?.penjualanId ? penjualanPosoById.get(linkedDlv.penjualanId) : undefined) ??
        (fk && fk !== '-' ? penjualanPosoByFaktur.get(fk) : undefined);
      return resolveExactRecordCabang({
        posoMw: linkedPenjualanPoso || linkedDlv?.posoMw,
        cabang: linkedPenjualanPoso ? undefined : linkedDlv?.cabang || item.cabang,
        kas: item.kas,
        divisi: item.divisi,
      });
    };

    return (row: DisplaySetoranPenagihanRow): CabangWilayah | null => {
      const direct = resolveItemBranch(row);
      if (direct) return direct;
      if (row.memberRows?.length) {
        for (const member of row.memberRows) {
          const memberBranch = resolveItemBranch(member);
          if (memberBranch) return memberBranch;
        }
      }
      return null;
    };
  }, [items]);

  // Filter visibilitas cabang (Poso PS vs Morowali MW) sambil tetap menampilkan Setoran Lintas Cabang & baris non-kas (Retur/Aje)
  const displayItems = useMemo(() => {
    if (allowedOperationalBranches.length >= 2) return allDisplayItems;
    return allDisplayItems.filter((row) => {
      const kasLower = (row.kas || '').trim().toLowerCase();
      if (kasLower && allowedKasSet.size > 0 && allowedKasSet.has(kasLower)) {
        return true;
      }
      if (
        row.cabangPenyetor &&
        isBranchInAllowedList(row.cabangPenyetor, allowedOperationalBranches)
      ) {
        return true;
      }
      return isExactBranchMatch(exactBranchLookup(row), allowedOperationalBranches);
    });
  }, [allDisplayItems, allowedOperationalBranches, allowedKasSet, exactBranchLookup]);

  const activeSource = isEditing ? draftItems : displayItems;

  // Cascading / Dependent Filter Options mengikuti rentang Tgl Setor & PIC terpilih
  const { picOptions, divisiOptions } = useMemo(() => {
    const dateMatched = activeSource.filter((row) => {
      const normDate = normalizeIsoDate(row.tglSetor);
      if (startDate && (!normDate || normDate < startDate)) return false;
      if (endDate && (!normDate || normDate > endDate)) return false;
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

    const matched = activeSource.filter((row) => {
      if (q) {
        const matches =
          row.noFaktur.toLowerCase().includes(q) ||
          (row.noTandaTerima || '').toLowerCase().includes(q) ||
          (row.noRekap || '').toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          (row.allStoresLabel || '').toLowerCase().includes(q) ||
          row.pic.toLowerCase().includes(q) ||
          row.divisi.toLowerCase().includes(q) ||
          (row.kas || '').toLowerCase().includes(q) ||
          (row.keterangan || '').toLowerCase().includes(q) ||
          (row.memberFakturs?.some((f) => f.toLowerCase().includes(q)) ?? false);
        if (!matches) return false;
      }

      const normDate = normalizeIsoDate(row.tglSetor);
      if (startDate && (!normDate || normDate < startDate)) return false;
      if (endDate && (!normDate || normDate > endDate)) return false;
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

    return sortByNoRekapAndNoFaktur(matched);
  }, [activeSource, searchQuery, startDate, endDate, selectedPic, selectedDivisi]);

  const totals = useMemo(() => {
    return filteredItems.reduce(
      (acc, row) => {
        const jumlahFaktur = getPenagihanTagihanNominal(row);
        const retur = Number(row.retur) || 0;
        const tunai = Number(row.tunai) || 0;
        const transfer = Number(row.transfer) || 0;
        const cek = Number(row.cek) || 0;
        const aje = Number(row.aje) || 0;
        const disetor = retur + tunai + transfer + cek + aje;
        const saldo = jumlahFaktur - disetor;

        acc.jumlahFaktur += jumlahFaktur;
        acc.retur += retur;
        acc.tunai += tunai;
        acc.transfer += transfer;
        acc.cek += cek;
        acc.aje += aje;
        acc.disetor += disetor;
        acc.saldo += saldo;
        return acc;
      },
      {
        jumlahFaktur: 0,
        retur: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        disetor: 0,
        saldo: 0,
      }
    );
  }, [filteredItems]);

  const paginatedItems = useMemo(
    () => paginateItems(filteredItems, currentPage, pageSize),
    [filteredItems, currentPage, pageSize]
  );

  const pageRowIds = useMemo(() => paginatedItems.map((r) => r.id), [paginatedItems]);

  const selectedOnPageCount = useMemo(
    () => pageRowIds.filter((id) => selectedRowIds.has(id)).length,
    [pageRowIds, selectedRowIds]
  );

  const isAllPageSelected = pageRowIds.length > 0 && selectedOnPageCount === pageRowIds.length;
  const isSomePageSelected =
    selectedOnPageCount > 0 && selectedOnPageCount < pageRowIds.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = isSomePageSelected;
    }
  }, [isSomePageSelected]);

  const { selectedCount, selectedTotalNominal } = useMemo(() => {
    if (!isEditing || selectedRowIds.size === 0) {
      return { selectedCount: 0, selectedTotalNominal: 0 };
    }
    let count = 0;
    let total = 0;
    draftItems.forEach((row) => {
      if (!selectedRowIds.has(row.id)) return;
      count += 1;
      total += getPenagihanTagihanNominal(row);
    });
    return { selectedCount: count, selectedTotalNominal: total };
  }, [isEditing, selectedRowIds, draftItems]);

  const handleToggleSelectRow = (id: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllPage = () => {
    if (pageRowIds.length === 0) return;
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (isAllPageSelected) {
        pageRowIds.forEach((id) => next.delete(id));
      } else {
        pageRowIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedRowIds(new Set());
  };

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

  const collectDisplayMemberStorageIds = (rows: DisplaySetoranPenagihanRow[]): Set<string> => {
    const set = new Set<string>();
    rows.forEach((r) => {
      if (r.isTTRekapGroup && r.memberRowIds?.length) {
        r.memberRowIds.forEach((id) => set.add(id));
      } else {
        set.add(r.id);
      }
    });
    return set;
  };

  const handleStartEdit = () => {
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    editScopeStorageIdsRef.current = collectDisplayMemberStorageIds(displayItems);
    setDraftItems(displayItems.map((row) => ({ ...row })));
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedRowIds(new Set());
    setBulkKasValue('');
    markSynced();
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftItems([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedRowIds(new Set());
    setBulkKasValue('');
    markSynced();
    setIsEditing(false);
  };

  const handleReloadFromBackground = () => {
    const freshItems = loadSetoranPenagihanFromStorage();
    setItems(freshItems);
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    setIsEditing(false);
    setDraftItems([]);
    setSelectedRowIds(new Set());
    markSynced();
    triggerNotice('Data Setoran Penagihan terbaru berhasil dimuat ulang.');
  };

  const handleSaveEdit = () => {
    const sanitizedDisplayDrafts: DisplaySetoranPenagihanRow[] = draftItems.map((row) => {
      const retur = Math.max(0, Math.round(Number(row.retur) || 0));
      const tunai = Math.max(0, Math.round(Number(row.tunai) || 0));
      const transfer = Math.max(0, Math.round(Number(row.transfer) || 0));
      const cek = Math.max(0, Math.round(Number(row.cek) || 0));
      const aje = Math.round(Number(row.aje) || 0);
      const jumlahTagihan = getPenagihanTagihanNominal(row);
      const jumlahDisetor = retur + tunai + transfer + cek + aje;

      return {
        ...row,
        tglSetor: normalizeIsoDate(row.tglSetor) || getTodayISO(),
        pic: row.pic.trim() || '-',
        kas: row.kas.trim(),
        keterangan: (row.keterangan || '').trim(),
        retur,
        tunai,
        transfer,
        cek,
        aje,
        jumlahDisetor,
        saldoAkhir: jumlahTagihan - jumlahDisetor,
      };
    });

    const expandedStorageItems: SetoranPenagihanItem[] = sanitizedDisplayDrafts.flatMap((row) =>
      expandDisplaySetoranPenagihanRow(row)
    );

    // Gabungkan secara aman dengan data cabang lain / entri baru dari PC lain agar tidak pernah saling menimpa
    const latestStorageItems = loadSetoranPenagihanFromStorage();
    const untouchedFromOtherScopeOrPC = latestStorageItems.filter(
      (item) => !editScopeStorageIdsRef.current.has(item.id)
    );
    const mergedStorageItems = [...expandedStorageItems, ...untouchedFromOtherScopeOrPC];

    const deletedDisplayCount = Math.max(0, displayItems.length - sanitizedDisplayDrafts.length);
    setItems(mergedStorageItems);
    saveSetoranPenagihanToStorage(mergedStorageItems);
    diffAndLogRecordList({
      modul: 'Setoran Penagihan',
      beforeItems: displayItems,
      afterItems: sanitizedDisplayDrafts,
      getId: (r) => r.id,
      getReferensi: (r) => {
        const crossTag = r.isLintasCabang
          ? ` [Setoran Lintas Cabang ${r.cabangAsal || r.cabang || ''}→${r.cabangPenyetor || ''}]`
          : '';
        return r.isTTRekapGroup
          ? `${r.noTandaTerima || r.noFaktur} (${r.fakturCount || r.memberFakturs?.length || 1} Faktur Rekap · ${r.namaToko})${crossTag}`
          : `${r.noFaktur} (${r.namaToko})${crossTag}`;
      },
      fields: SETORAN_PENAGIHAN_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Setoran penagihan dihapus (Tgl Setor: ${formatDateDDMMYYYY(r.tglSetor)}; PIC: ${r.pic}; Disetor: ${formatNominal(computePelunasanTotal(r))})`,
    });
    setDraftItems([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedRowIds(new Set());
    setBulkKasValue('');
    markSynced();
    setIsEditing(false);
    triggerNotice(
      deletedDisplayCount > 0
        ? `Perubahan Setoran Penagihan disimpan (${deletedDisplayCount} baris dihapus — sisa piutang di List Kredit & Laporan LK otomatis diperbarui).`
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

    if (field === 'kas') {
      const kasStr = String(value ?? '').trim();
      setManualKasIds((prev) => {
        const next = new Set(prev);
        if (kasStr) next.add(id);
        else next.delete(id);
        return next;
      });
    }

    const isExceptionField = field === 'retur' || field === 'transfer' || field === 'cek';
    const isSettlementField =
      field === 'retur' ||
      field === 'tunai' ||
      field === 'transfer' ||
      field === 'cek' ||
      field === 'aje';
    const isSmartRow = smartTunaiIds.has(id);

    setDraftItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next: DisplaySetoranPenagihanRow = { ...row, [field]: value };
        const targetTotal = getPenagihanTagihanNominal(row);

        if (isExceptionField) {
          const num = Number(value) || 0;
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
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

        if (isSettlementField) {
          if (!normalizeIsoDate(next.tglSetor)) {
            next.tglSetor = getTodayISO();
          }
          next.kas = resolveAutoKasValue({
            divisi: next.divisi,
            tunai: Number(next.tunai) || 0,
            transfer: Number(next.transfer) || 0,
            cek: Number(next.cek) || 0,
            currentKas: next.kas,
            isManualKas: manualKasIds.has(id),
            defaultKasMap: divisiDefaultKasMap,
            wilayah: resolveActiveSettlementWilayah(homebaseCabang, next.cabang),
            allowedKas: allowedKasList,
          });
        }

        const jumlahDisetor = computePelunasanTotal(next);
        return {
          ...next,
          jumlahDisetor,
          saldoAkhir: targetTotal - jumlahDisetor,
        };
      })
    );
  };

  // Double-click shortcut on Tunai or Transfer in Edit mode to fill remaining Saldo
  const handleAutoFillSaldo = (id: string, field: 'tunai' | 'transfer') => {
    if (!isEditing) return;
    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
    }
    setDraftItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const targetTotal = getPenagihanTagihanNominal(row);
        const currentSaldo = targetTotal - computePelunasanTotal(row);
        const nextVal = Math.max(0, (Number(row[field]) || 0) + currentSaldo);
        const nextRow: DisplaySetoranPenagihanRow = { ...row, [field]: nextVal };
        nextRow.kas = resolveAutoKasValue({
          divisi: nextRow.divisi,
          tunai: Number(nextRow.tunai) || 0,
          transfer: Number(nextRow.transfer) || 0,
          cek: Number(nextRow.cek) || 0,
          currentKas: nextRow.kas,
          isManualKas: manualKasIds.has(id),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: resolveActiveSettlementWilayah(homebaseCabang, nextRow.cabang),
          allowedKas: allowedKasList,
        });
        const jumlahDisetor = computePelunasanTotal(nextRow);
        return {
          ...nextRow,
          jumlahDisetor,
          saldoAkhir: targetTotal - jumlahDisetor,
        };
      })
    );
  };

  const getBulkAllocationPreview = () => {
    let eligibleCount = 0;
    let totalSaldo = 0;
    const defaultKasSet = new Set<string>();

    filteredItems.forEach((row) => {
      const targetTotal = getPenagihanTagihanNominal(row);
      const sisa = targetTotal - computePelunasanTotal(row);
      if (sisa > 0) {
        eligibleCount += 1;
        totalSaldo += sisa;
        const mapped = getDefaultKasForDivisi(
          row.divisi,
          divisiDefaultKasMap,
          resolveActiveSettlementWilayah(homebaseCabang, row.cabang)
        );
        if (mapped && (allowedKasList.length === 0 || allowedKasList.includes(mapped))) {
          defaultKasSet.add(mapped);
        }
      }
    });

    const todayIso = getTodayISO();
    const defaultKas =
      bulkKasValue ||
      (defaultKasSet.size === 1
        ? Array.from(defaultKasSet)[0]
        : defaultKasSet.size > 1
          ? 'Otomatis per Divisi'
          : '');
    return {
      eligibleCount,
      totalSaldo,
      defaultKas,
      defaultDateLabel: formatDateDDMMYYYY(todayIso),
    };
  };

  const handleBulkAllocateTarget = (target: BulkSettlementTarget) => {
    if (!isEditing || filteredItems.length === 0) return;
    if (target !== 'tunai' && target !== 'transfer' && target !== 'cek' && target !== 'aje') {
      return;
    }

    const targetField: PenagihanSettlementField = target;
    const fallbackDate = getTodayISO();
    const visibleIds = new Set(filteredItems.map((row) => row.id));
    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = draftItems.map((row) => {
      if (!visibleIds.has(row.id)) return row;
      const targetTotal = getPenagihanTagihanNominal(row);
      const currentSaldo = targetTotal - computePelunasanTotal(row);
      if (currentSaldo <= 0) {
        if (target === 'tunai' && (Number(row.tunai) || 0) > 0 && currentSaldo === 0) {
          nextSmart.add(row.id);
        }
        return row;
      }

      filledCount += 1;
      if (target === 'tunai') {
        nextSmart.add(row.id);
      }

      const nextTargetVal =
        targetField === 'aje'
          ? (Number(row.aje) || 0) + currentSaldo
          : Math.max(0, (Number(row[targetField]) || 0) + currentSaldo);

      const nextRow: DisplaySetoranPenagihanRow = {
        ...row,
        [targetField]: nextTargetVal,
        tglSetor: row.tglSetor?.trim() || fallbackDate,
      };

      nextRow.kas = resolveAutoKasValue({
        divisi: nextRow.divisi,
        tunai: Number(nextRow.tunai) || 0,
        transfer: Number(nextRow.transfer) || 0,
        cek: Number(nextRow.cek) || 0,
        currentKas: nextRow.kas,
        isManualKas: manualKasIds.has(row.id),
        defaultKasMap: divisiDefaultKasMap,
        fallbackKas: bulkKasValue,
        wilayah: resolveActiveSettlementWilayah(homebaseCabang, nextRow.cabang),
        allowedKas: allowedKasList,
      });

      const jumlahDisetor = computePelunasanTotal(nextRow);
      return {
        ...nextRow,
        jumlahDisetor,
        saldoAkhir: targetTotal - jumlahDisetor,
      };
    });

    setSmartTunaiIds(nextSmart);
    setDraftItems(updated);

    const optLabel =
      PENAGIHAN_BULK_OPTIONS.find((o) => o.key === target)?.shortLabel ?? target;
    const scopeLabel = hasActiveFilter ? ' pada filter aktif' : '';
    triggerNotice(
      filledCount > 0
        ? `Draft diperbarui: ${filledCount} faktur penagihan${scopeLabel} dialokasikan ke ${optLabel} (Saldo = 0). Klik Save untuk menyimpan permanen.`
        : `Seluruh faktur penagihan${scopeLabel} sudah tidak memiliki sisa Saldo.`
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
        const targetTotal = getPenagihanTagihanNominal(row);
        return {
          ...row,
          retur: 0,
          tunai: 0,
          transfer: 0,
          cek: 0,
          aje: 0,
          kas: manualKasIds.has(row.id) ? row.kas : '',
          jumlahDisetor: 0,
          saldoAkhir: targetTotal,
        };
      })
    );
    triggerNotice(`Seluruh nominal pelunasan (${visibleIds.size} faktur tampil) direset ke 0.`);
  };

  const handleBulkSetKas = (kasValue: string) => {
    setBulkKasValue(kasValue);
    if (!isEditing || !kasValue || filteredItems.length === 0) return;
    const visibleIds = new Set(filteredItems.map((row) => row.id));
    setManualKasIds((prev) => {
      const next = new Set(prev);
      visibleIds.forEach((id) => next.add(id));
      return next;
    });
    setDraftItems((prev) =>
      prev.map((row) => (visibleIds.has(row.id) ? { ...row, kas: kasValue } : row))
    );
    triggerNotice(`Kas "${kasValue}" diterapkan ke ${visibleIds.size} faktur yang tampil.`);
  };

  const handleMoveSelectedRows = (target: SelectedBulkMoveTarget) => {
    if (!isEditing || selectedRowIds.size === 0) return;
    if (target === 'kredit' || target === 'pending') return;

    const fallbackDate = getTodayISO();
    let affectedCount = 0;
    const nextSmart = new Set(smartTunaiIds);
    const nextManual = new Set(manualKasIds);

    const updated = draftItems.map((row) => {
      if (!selectedRowIds.has(row.id)) return row;
      affectedCount += 1;
      const targetTotal = getPenagihanTagihanNominal(row);

      if (target === 'reset') {
        nextSmart.delete(row.id);
        nextManual.delete(row.id);
        return {
          ...row,
          retur: 0,
          tunai: 0,
          transfer: 0,
          cek: 0,
          aje: 0,
          kas: '',
          jumlahDisetor: 0,
          saldoAkhir: targetTotal,
        };
      }

      const existingRetur = Math.max(0, Math.round(Number(row.retur) || 0));
      const moveAmount =
        target === 'aje' ? targetTotal - existingRetur : Math.max(0, targetTotal - existingRetur);

      if (target === 'tunai') nextSmart.add(row.id);
      else nextSmart.delete(row.id);

      const nextRow: DisplaySetoranPenagihanRow = {
        ...row,
        retur: existingRetur,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        [target]: moveAmount,
        tglSetor: row.tglSetor?.trim() || fallbackDate,
      };
      nextRow.kas = resolveAutoKasValue({
        divisi: nextRow.divisi,
        tunai: Number(nextRow.tunai) || 0,
        transfer: Number(nextRow.transfer) || 0,
        cek: Number(nextRow.cek) || 0,
        currentKas: nextRow.kas,
        isManualKas: nextManual.has(row.id),
        defaultKasMap: divisiDefaultKasMap,
        fallbackKas: bulkKasValue,
        wilayah: resolveActiveSettlementWilayah(homebaseCabang, nextRow.cabang),
        allowedKas: allowedKasList,
      });
      const jumlahDisetor = computePelunasanTotal(nextRow);
      return {
        ...nextRow,
        jumlahDisetor,
        saldoAkhir: targetTotal - jumlahDisetor,
      };
    });

    setSmartTunaiIds(nextSmart);
    setManualKasIds(nextManual);
    setDraftItems(updated);

    const labelMap: Record<string, string> = {
      tunai: 'Tunai',
      transfer: 'Transfer (TF)',
      cek: 'Cek',
      aje: 'Aje',
      reset: '0 (Reset)',
    };
    triggerNotice(
      target === 'reset'
        ? `${affectedCount} faktur penagihan terpilih dikosongkan ke 0. Klik Save untuk menyimpan permanen.`
        : `${affectedCount} faktur penagihan terpilih dipindahkan ke ${labelMap[target]} (Saldo = 0). Klik Save untuk menyimpan permanen.`
    );
  };

  const handleSetKasSelectedRows = (kasValue: string) => {
    if (!isEditing || selectedRowIds.size === 0) return;

    let affectedCount = 0;
    const updatedIds: string[] = [];
    setDraftItems((prev) =>
      prev.map((row) => {
        if (!selectedRowIds.has(row.id)) return row;
        affectedCount += 1;
        updatedIds.push(row.id);
        return { ...row, kas: kasValue };
      })
    );
    setManualKasIds((prev) => {
      const next = new Set(prev);
      updatedIds.forEach((id) => {
        if (kasValue.trim()) next.add(id);
        else next.delete(id);
      });
      return next;
    });

    triggerNotice(
      kasValue
        ? `Kas ${affectedCount} faktur penagihan terpilih diubah menjadi "${kasValue}". Klik Save untuk menyimpan permanen.`
        : `Kas ${affectedCount} faktur penagihan terpilih dikosongkan (-). Klik Save untuk menyimpan permanen.`
    );
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    setDraftItems((prev) => prev.filter((row) => row.id !== id));
    setSmartTunaiIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setManualKasIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setSelectedRowIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const handleSaveNewPenagihan = (newEntries: SetoranPenagihanItem[]) => {
    const latestExisting = loadSetoranPenagihanFromStorage();
    const updated = [...newEntries, ...latestExisting];
    setItems(updated);
    saveSetoranPenagihanToStorage(updated);
    if (newEntries.length > 0) {
      if (newEntries.length <= 10) {
        void recordAuditLogsBatch(
          newEntries.map((entry) => {
            const parts = [
              `Tgl Setor: ${formatDateDDMMYYYY(entry.tglSetor)}`,
              `PIC: ${entry.pic}`,
              entry.retur ? `Retur: ${formatNominal(entry.retur)}` : '',
              entry.tunai ? `Tunai: ${formatNominal(entry.tunai)}` : '',
              entry.transfer ? `Transfer: ${formatNominal(entry.transfer)}` : '',
              entry.cek ? `Cek: ${formatNominal(entry.cek)}` : '',
              entry.aje ? `Aje: ${formatNominal(entry.aje)}` : '',
              entry.kas ? `Kas: ${entry.kas}` : '',
              entry.isLintasCabang
                ? `Setoran Lintas Cabang (${entry.cabangAsal || entry.cabang || ''}→${entry.cabangPenyetor || ''})`
                : '',
            ].filter(Boolean);
            return {
              modul: 'Setoran Penagihan',
              aksi: 'TAMBAH',
              referensi: `${entry.noFaktur} (${entry.namaToko})${entry.isLintasCabang ? ' [Setoran Lintas Cabang]' : ''}`,
              ringkasanPerubahan: parts.join('; '),
            };
          })
        );
      } else {
        const totalDisetor = newEntries.reduce((s, r) => s + computePelunasanTotal(r), 0);
        const crossCount = newEntries.filter((e) => e.isLintasCabang).length;
        void recordAuditLog({
          modul: 'Setoran Penagihan',
          aksi: 'TAMBAH',
          referensi: `${newEntries[0]?.pic ?? '-'} (${newEntries.length} faktur)`,
          ringkasanPerubahan: `Tgl Setor: ${formatDateDDMMYYYY(newEntries[0]?.tglSetor ?? '')}; Jumlah Faktur: ${newEntries.length}; Total Disetor: ${formatNominal(totalDisetor)}${crossCount > 0 ? `; Termasuk ${crossCount} Setoran Lintas Cabang` : ''}`,
        });
      }
    }
    if (isEditing) {
      setDraftItems(
        buildDisplaySetoranPenagihanRows(updated, loadTandaTerimaFromStorage()).map((row) => ({
          ...row,
        }))
      );
    }
    markSynced();
    setCurrentPage(1);
    const hasGroupedNew = newEntries.some((e) => e.isTTRekapGrouped === true);
    triggerNotice(
      hasGroupedNew
        ? `Setoran penagihan (${newEntries.length} faktur induk) berhasil disimpan & disinkronkan.`
        : `${newEntries.length} setoran penagihan berhasil disimpan.`
    );
  };

  const colCount = 14 + (isEditing ? 1 : 0) + (isEditing && canDeleteData ? 1 : 0);

  return (
    <div className="flex flex-col flex-1 min-h-full w-full max-w-full min-w-0 overflow-x-hidden">
      {/* 1. Judul & Header Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Setoran Penagihan - Nota Kredit
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredItems.length} transaksi setoran
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Tagihan Rp {formatNominal(totals.jumlahFaktur)}
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Disetor Rp {formatNominal(totals.disetor)}
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span
              className={
                totals.saldo === 0
                  ? 'text-emerald-700 font-semibold'
                  : totals.saldo < 0
                    ? 'text-red-700 font-semibold'
                    : 'text-amber-700 font-semibold'
              }
            >
              Sisa Saldo Rp {formatNominal(totals.saldo)}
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

      {/* Workspace Body */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full max-w-full px-5 sm:px-6 py-4 space-y-3.5 overflow-x-hidden">
        <BackgroundSyncBanner
          show={isEditing && hasBackgroundUpdate}
          onReload={handleReloadFromBackground}
          onDismiss={markSynced}
        />

        {/* Tombol Utama Add Setoran Tagihan & Export */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            {canEditOperational && (
              <button
                type="button"
                onClick={() => setShowAddDrawer(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Setoran Tagihan
              </button>
            )}

            <span className="text-xs text-slate-500">
              Seluruh rincian pelunasan (Retur, Tunai, Transfer, Cek, Aje, Saldo, Kas, Keterangan) tampil langsung di tabel.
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
                placeholder="Cari No TT, No Faktur, Nama Toko, Kas, Ket..."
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

        {/* Baris Aksi Tabel (Kanan Atas: Set Semua Tunai / Reset 0 / Set Semua Kas / Edit | Save) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isEditing ? (
              <span className="text-amber-800 font-medium">
                Mode Edit aktif — edit langsung kolom kuning, Kas, Tgl Setor, PIC, atau Keterangan (double-click Tunai/Transfer untuk isi sisa Saldo).
                {canDeleteData && displayItems.length > draftItems.length && (
                  <strong className="ml-1.5 text-red-700">
                    ({displayItems.length - draftItems.length} baris akan dihapus saat Save)
                  </strong>
                )}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                {canEditOperational
                  ? `Read-only · Menampilkan ${filteredItems.length} dari ${displayItems.length} data · Klik Edit untuk ubah pelunasan`
                  : `Mode Viewer (Read-only) · Menampilkan ${filteredItems.length} dari ${displayItems.length} data`}
              </span>
            )}
          </div>

          {canEditOperational && (
            <div className="flex flex-wrap items-center gap-2">
              {isEditing ? (
                <>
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
                  <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-blue-50/80 border border-blue-200 rounded-md">
                    <label
                      htmlFor="spn-bulk-kas"
                      className="text-xs font-semibold text-blue-900 whitespace-nowrap"
                    >
                      Set Semua Kas
                    </label>
                    <select
                      id="spn-bulk-kas"
                      value={bulkKasValue}
                      onChange={(e) => handleBulkSetKas(e.target.value)}
                      aria-label="Set Semua Kas untuk faktur yang tampil"
                      className="px-2 py-0.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                    >
                      <option value="">-- Pilih Kas --</option>
                      {availableKasOptions.map((kasOpt) => (
                        <option key={kasOpt} value={kasOpt}>
                          {kasOpt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <BulkSetTargetDropdown
                    options={PENAGIHAN_BULK_OPTIONS}
                    isFiltered={hasActiveFilter}
                    disabled={filteredItems.length === 0}
                    getPreview={getBulkAllocationPreview}
                    onEmptyNotice={triggerNotice}
                    onConfirmApply={handleBulkAllocateTarget}
                  />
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
                  disabled={displayItems.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bilah Aksi Massal Baris Terpilih (muncul saat Mode Edit & minimal 1 faktur dicentang) */}
        {isEditing && selectedCount > 0 && (
          <SelectedRowsBulkBar
            mode="penagihan"
            selectedCount={selectedCount}
            selectedTotalNominal={selectedTotalNominal}
            masterKas={availableKasOptions}
            onMoveSelected={handleMoveSelectedRows}
            onSetKasSelected={handleSetKasSelectedRows}
            onClearSelection={handleClearSelection}
          />
        )}

        {/* 2. Tabel Utama Daftar Setoran Penagihan (Seragam dengan Setoran Pengantaran) */}
        <div className="flex-1 min-h-[380px] w-full max-w-full border border-slate-300 rounded-md overflow-x-auto overflow-y-auto bg-white">
          <table className="w-full text-xs border-collapse min-w-[1580px]">
            <thead className="sticky top-0 z-10 border-b border-slate-300">
              <tr className="font-semibold">
                {isEditing && (
                  <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-10">
                    <input
                      ref={selectAllCheckboxRef}
                      type="checkbox"
                      checked={isAllPageSelected}
                      disabled={pageRowIds.length === 0}
                      onChange={handleToggleSelectAllPage}
                      aria-label="Pilih semua faktur pada halaman ini"
                      title="Pilih Semua"
                      className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer align-middle"
                    />
                  </th>
                )}
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-24">
                  Divisi
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-32">
                  Tgl Setor
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-32">
                  PIC
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-40">
                  No Faktur / No TT
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[165px]">
                  Nama Toko
                </th>
                <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-300 whitespace-nowrap w-28">
                  Jumlah Faktur
                </th>

                {/* 5 Kolom Pelunasan Header Kuning Lembut (seragam dengan Setoran Pengantaran) */}
                {YELLOW_SETTLEMENT_FIELDS.map((col) => (
                  <th
                    key={col.key}
                    className="px-2.5 py-2.5 text-right bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-28"
                  >
                    {col.label}
                  </th>
                ))}

                <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                  Saldo
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-32">
                  Kas
                </th>
                <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 whitespace-nowrap min-w-[160px]">
                  Keterangan
                </th>
                {isEditing && canDeleteData && (
                  <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 border-l border-slate-200 whitespace-nowrap w-14">
                    Hapus
                  </th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-6 py-14 text-center text-slate-500">
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data Setoran Penagihan yang sesuai dengan filter.'
                        : 'Belum ada riwayat Setoran Penagihan.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                      {hasActiveFilter
                        ? 'Ubah kata kunci pencarian atau rentang Tgl Setor untuk melihat transaksi lainnya.'
                        : canEditOperational
                          ? 'Klik tombol Add Setoran Tagihan untuk mencatat pelunasan faktur Kredit dari Setoran Pengantaran.'
                          : 'Belum ada transaksi setoran penagihan yang tercatat.'}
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
                        Add Setoran Tagihan
                      </button>
                    ) : null}
                  </td>
                </tr>
              ) : (
                paginatedItems.map((row, idx) => {
                  const jumlahFaktur = getPenagihanTagihanNominal(row);
                  const disetor = computePelunasanTotal(row);
                  const saldo = jumlahFaktur - disetor;
                  const resolvedTglFaktur =
                    row.tglFaktur?.trim() ||
                    tglFakturLookup.get(row.noFaktur.trim().toLowerCase()) ||
                    '';
                  const hasRekap = Boolean(row.noRekap && row.noRekap !== '-');

                  const isRowChecked = isEditing && selectedRowIds.has(row.id);

                  return (
                    <tr
                      key={row.id}
                      className={`${
                        isRowChecked
                          ? 'bg-blue-50/75 hover:bg-blue-100/60'
                          : isEditing
                            ? 'bg-amber-50/15'
                            : idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/35'
                              : 'bg-white hover:bg-blue-50/35'
                      } transition-colors`}
                    >
                      {/* 0. Checkbox Tandai (Mode Edit) */}
                      {isEditing && (
                        <td className="px-2 py-2 text-center border-r border-slate-200 whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={isRowChecked}
                            onChange={() => handleToggleSelectRow(row.id)}
                            aria-label={`Tandai faktur ${row.noFaktur}`}
                            className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer align-middle"
                          />
                        </td>
                      )}

                      {/* 1. Divisi */}
                      <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {row.divisi}
                      </td>

                      {/* 2. Tgl Setor */}
                      <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                        {isEditing ? (
                          <input
                            type="date"
                            value={row.tglSetor}
                            onChange={(e) =>
                              handleDraftFieldChange(row.id, 'tglSetor', e.target.value)
                            }
                            aria-label={`Tgl Setor untuk ${row.noFaktur}`}
                            className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="px-0.5 text-slate-800 font-medium">
                            {row.tglSetor ? formatDateDDMMYYYY(row.tglSetor) : '-'}
                          </span>
                        )}
                      </td>

                      {/* 3. PIC */}
                      <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="text"
                            value={row.pic}
                            onChange={(e) =>
                              handleDraftFieldChange(row.id, 'pic', e.target.value)
                            }
                            aria-label={`PIC untuk ${row.noFaktur}`}
                            className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="px-0.5 text-slate-800">{row.pic}</span>
                        )}
                      </td>

                      {/* 4. No Faktur / No TT (+ badge Rekap / sub-teks Tgl Faktur / No Rekap) */}
                      <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap">
                        {row.isTTRekapGroup ? (
                          <div className="flex flex-col items-start gap-0.5">
                            <div
                              className="font-mono tabular-nums font-semibold text-indigo-950"
                              title={
                                row.memberFakturs?.length
                                  ? `Anggota Faktur (${row.memberFakturs.length}): ${row.memberFakturs.join(', ')}`
                                  : undefined
                              }
                            >
                              {row.noTandaTerima || row.noFaktur}
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                              <span
                                title={
                                  row.memberFakturs?.length
                                    ? `Anggota Faktur: ${row.memberFakturs.join(', ')}`
                                    : undefined
                                }
                                className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200"
                              >
                                {row.fakturCount || row.memberFakturs?.length || 1} Faktur Rekap
                              </span>
                              {hasRekap && (
                                <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                  Rekap: {row.noRekap}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="font-mono tabular-nums font-medium text-slate-900">
                              {row.noFaktur}
                            </div>
                            {row.noTandaTerima && (
                              <div className="text-[10px] font-mono tabular-nums font-semibold text-blue-700 mt-0.5">
                                TT: {row.noTandaTerima}
                              </div>
                            )}
                            {(resolvedTglFaktur || hasRekap) && (
                              <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
                                {resolvedTglFaktur
                                  ? `Faktur: ${formatDateDDMMYYYY(resolvedTglFaktur)}`
                                  : ''}
                                {resolvedTglFaktur && hasRekap ? ' · ' : ''}
                                {hasRekap ? `Rekap: ${row.noRekap}` : ''}
                              </div>
                            )}
                          </>
                        )}
                      </td>

                      {/* 5. Nama Toko */}
                      <td
                        className="px-2.5 py-2 border-r border-slate-200 font-medium text-slate-900"
                        title={
                          row.isTTRekapGroup && row.allStoresLabel
                            ? row.allStoresLabel
                            : undefined
                        }
                      >
                        <div>{row.namaToko}</div>
                        {row.isLintasCabang && (
                          <div className="mt-0.5">
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wide rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                              <ArrowLeftRight className="w-2.5 h-2.5" />
                              Setoran Lintas Cabang
                              {row.cabangAsal && row.cabangPenyetor
                                ? ` (${row.cabangAsal}→${row.cabangPenyetor})`
                                : ''}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* 6. Jumlah Faktur (Nilai Tagihan/Kredit) */}
                      <td className="px-2.5 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        {formatNominal(jumlahFaktur)}
                      </td>

                      {/* 7–11. Retur, Tunai, Transfer, Cek, Aje */}
                      {YELLOW_SETTLEMENT_FIELDS.map((col) => {
                        const canAutoFill = col.key === 'tunai' || col.key === 'transfer';
                        const val = Number(row[col.key]) || 0;

                        return (
                          <td
                            key={col.key}
                            onDoubleClick={
                              canAutoFill && isEditing
                                ? () =>
                                    handleAutoFillSaldo(
                                      row.id,
                                      col.key as 'tunai' | 'transfer'
                                    )
                                : undefined
                            }
                            title={
                              canAutoFill && isEditing
                                ? 'Double-click untuk otomatis mengisi sisa Saldo'
                                : undefined
                            }
                            className={`px-1.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums ${
                              isEditing ? 'bg-amber-50/40' : ''
                            }`}
                          >
                            {isEditing ? (
                              col.key === 'aje' ? (
                                <SignedNumberInput
                                  value={val}
                                  onChange={(nextNum) =>
                                    handleDraftFieldChange(row.id, 'aje', nextNum)
                                  }
                                  ariaLabel={`${col.label} untuk ${row.noFaktur}`}
                                  className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                                />
                              ) : (
                                <input
                                  type="number"
                                  min={0}
                                  value={val}
                                  onWheel={(e) => e.currentTarget.blur()}
                                  onChange={(e) =>
                                    handleDraftFieldChange(
                                      row.id,
                                      col.key,
                                      Math.max(0, Math.round(Number(e.target.value) || 0))
                                    )
                                  }
                                  onDoubleClick={
                                    canAutoFill
                                      ? (e) => {
                                          e.stopPropagation();
                                          handleAutoFillSaldo(
                                            row.id,
                                            col.key as 'tunai' | 'transfer'
                                          );
                                        }
                                      : undefined
                                  }
                                  aria-label={`${col.label} untuk ${row.noFaktur}`}
                                  className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                                />
                              )
                            ) : (
                              <span
                                className={`px-1 ${
                                  val < 0
                                    ? 'text-red-700 font-medium'
                                    : val > 0
                                      ? 'text-slate-900 font-medium'
                                      : 'text-slate-400'
                                }`}
                              >
                                {formatNominal(val)}
                              </span>
                            )}
                          </td>
                        );
                      })}

                      {/* 12. Saldo (Otomatis: Jumlah Faktur - (Retur + Tunai + Transfer + Cek + Aje)) */}
                      <td
                        className={`px-2.5 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                          saldo < 0
                            ? 'text-red-700'
                            : saldo === 0
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {formatNominal(saldo)}
                      </td>

                      {/* 13. Kas */}
                      <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap">
                        {isEditing ? (
                          <select
                            value={row.kas}
                            onChange={(e) =>
                              handleDraftFieldChange(row.id, 'kas', e.target.value)
                            }
                            aria-label={`Kas untuk ${row.noFaktur}`}
                            className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                          >
                            <option value="">-- Kas --</option>
                            {filterAllowedKasOptions(masterKas, allowedKasList, row.kas).map(
                              (kasOpt) => (
                                <option key={kasOpt} value={kasOpt}>
                                  {kasOpt}
                                </option>
                              )
                            )}
                          </select>
                        ) : (
                          <span className="px-0.5 text-slate-700">{row.kas || '-'}</span>
                        )}
                      </td>

                      {/* 14. Keterangan (Catatan Tambahan / BKM) */}
                      <td className="px-2 py-1.5 text-slate-700">
                        {isEditing ? (
                          <input
                            type="text"
                            value={row.keterangan || ''}
                            onChange={(e) =>
                              handleDraftFieldChange(row.id, 'keterangan', e.target.value)
                            }
                            placeholder="Catatan / No BKM..."
                            aria-label={`Keterangan untuk ${row.noFaktur}`}
                            className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                          />
                        ) : (
                          <span className="px-0.5 text-slate-600">
                            {row.keterangan?.trim() || '-'}
                          </span>
                        )}
                      </td>

                      {/* Kolom Hapus (hanya saat Mode Edit & Administrator) */}
                      {isEditing && canDeleteData && (
                        <td className="px-2 py-1.5 text-center border-l border-slate-200">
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
                  );
                })
              )}
            </tbody>

            {/* Baris Total Dinamis di bagian paling bawah tabel */}
            <tfoot className="bg-slate-100 sticky bottom-0 z-10 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr className="text-xs">
                <td
                  colSpan={isEditing ? 6 : 5}
                  className="px-3 py-2.5 text-right border-r border-slate-200"
                >
                  {hasActiveFilter
                    ? `Total (Menampilkan ${filteredItems.length} dari ${displayItems.length} baris)`
                    : `Total (${filteredItems.length} Baris)`}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totals.jumlahFaktur)}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap bg-amber-100/70">
                  {formatNominal(totals.retur)}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap bg-amber-100/70">
                  {formatNominal(totals.tunai)}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap bg-amber-100/70">
                  {formatNominal(totals.transfer)}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap bg-amber-100/70">
                  {formatNominal(totals.cek)}
                </td>
                <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap bg-amber-100/70">
                  {formatNominal(totals.aje)}
                </td>
                <td
                  className={`px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap ${
                    totals.saldo < 0
                      ? 'text-red-700'
                      : totals.saldo === 0
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                  }`}
                >
                  {formatNominal(totals.saldo)}
                </td>
                <td className="px-2.5 py-2.5 border-r border-slate-200" />
                <td className="px-2.5 py-2.5" />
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

      {/* 3. Modal Form Add Setoran Tagihan */}
      {canEditOperational && (
        <AddSetoranPenagihanDrawer
          open={showAddDrawer}
          existingItems={items}
          onClose={() => setShowAddDrawer(false)}
          onSave={handleSaveNewPenagihan}
        />
      )}
    </div>
  );
}
