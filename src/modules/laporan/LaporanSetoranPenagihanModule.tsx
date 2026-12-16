import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileSpreadsheet,
  Lock,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { SearchableCombobox } from '../../components/SearchableCombobox';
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
  DivisiDefaultKasMap,
  loadDivisiDefaultKasMap,
  loadMasterKas,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  loadSetoranPenagihanFromStorage,
  saveSetoranPenagihanToStorage,
} from '../../data/setoranPenagihanStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { diffAndLogRecordList } from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import { DeliveryItem } from '../../types/delivery';
import { PenjualanItem } from '../../types/penjualan';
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
  resolveRecordCabang,
} from '../../utils/branchAccess';
import { exportLaporanSetoranPenagihanToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { sortByNoRekapAndNoFaktur } from '../../utils/sortSetoran';
import {
  buildDisplaySetoranPenagihanRows,
  DisplaySetoranPenagihanRow,
  expandDisplaySetoranPenagihanRow,
} from '../../utils/tandaTerimaRekapSetoran';

const SETTLEMENT_FIELDS: { key: PenagihanSettlementField; label: string }[] = [
  { key: 'retur', label: 'Retur' },
  { key: 'tunai', label: 'Tunai' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'cek', label: 'Cek' },
  { key: 'aje', label: 'Aje' },
];

const LAP_SETORAN_PENAGIHAN_AUDIT_FIELDS: AuditFieldDef<SetoranPenagihanItem>[] = [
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

function hasAnyPenagihanSettlement(row: SetoranPenagihanItem): boolean {
  return (
    (Number(row.retur) || 0) > 0 ||
    (Number(row.tunai) || 0) > 0 ||
    (Number(row.transfer) || 0) > 0 ||
    (Number(row.cek) || 0) > 0 ||
    (Number(row.aje) || 0) !== 0
  );
}

function makePenagihanRekapPicKey(
  row: Pick<SetoranPenagihanItem, 'noRekap' | 'pic' | 'divisi'>
): string {
  const rekap = (row.noRekap || '').trim().toLowerCase();
  if (!rekap || rekap === '-') return '';
  return [
    rekap,
    (row.pic || '').trim().toLowerCase(),
    (row.divisi || '').trim().toLowerCase(),
  ].join('::');
}

function buildPenagihanLookupContext(
  items: readonly SetoranPenagihanItem[],
  deliveries: readonly DeliveryItem[],
  penjualanList: readonly PenjualanItem[]
) {
  const deliveryById = new Map<string, DeliveryItem>();
  const deliveryByFaktur = new Map<string, DeliveryItem>();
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

  const resolveDirectBranch = (item: SetoranPenagihanItem): CabangWilayah | null => {
    if (item.isLintasCabang) {
      const penyetor = normalizeCabangWilayah(item.cabangPenyetor);
      if (penyetor) return penyetor;
      return resolveExactRecordCabang({
        cabang: item.cabang,
        kas: item.kas,
        divisi: item.divisi,
      });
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

  const siblingDateByGroup = new Map<string, string>();
  const siblingDateByTT = new Map<string, string>();
  const siblingDateByRekapPic = new Map<string, string>();

  const siblingBranchByGroup = new Map<string, CabangWilayah>();
  const siblingBranchByTT = new Map<string, CabangWilayah>();
  const siblingBranchByRekapPic = new Map<string, CabangWilayah>();

  items.forEach((item) => {
    const dateKey = normalizeIsoDate(item.tglSetor);
    const groupKey = (item.rekapGroupId || '').trim().toLowerCase();
    const ttKey = (item.noTandaTerima || '').trim().toLowerCase();
    const rekapPicKey = makePenagihanRekapPicKey(item);

    if (dateKey) {
      if (groupKey && (!siblingDateByGroup.has(groupKey) || dateKey > siblingDateByGroup.get(groupKey)!)) {
        siblingDateByGroup.set(groupKey, dateKey);
      }
      if (ttKey && ttKey !== '-' && (!siblingDateByTT.has(ttKey) || dateKey > siblingDateByTT.get(ttKey)!)) {
        siblingDateByTT.set(ttKey, dateKey);
      }
      if (rekapPicKey && (!siblingDateByRekapPic.has(rekapPicKey) || dateKey > siblingDateByRekapPic.get(rekapPicKey)!)) {
        siblingDateByRekapPic.set(rekapPicKey, dateKey);
      }
    }

    const directBranch = resolveDirectBranch(item);
    if (directBranch) {
      if (groupKey && !siblingBranchByGroup.has(groupKey)) {
        siblingBranchByGroup.set(groupKey, directBranch);
      }
      if (ttKey && ttKey !== '-' && !siblingBranchByTT.has(ttKey)) {
        siblingBranchByTT.set(ttKey, directBranch);
      }
      if (rekapPicKey && !siblingBranchByRekapPic.has(rekapPicKey)) {
        siblingBranchByRekapPic.set(rekapPicKey, directBranch);
      }
    }
  });

  const getEffectiveTglSetor = (item: SetoranPenagihanItem): string => {
    const own = normalizeIsoDate(item.tglSetor);
    if (own) return own;
    const groupKey = (item.rekapGroupId || '').trim().toLowerCase();
    if (groupKey && siblingDateByGroup.has(groupKey)) {
      return siblingDateByGroup.get(groupKey)!;
    }
    const ttKey = (item.noTandaTerima || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && siblingDateByTT.has(ttKey)) {
      return siblingDateByTT.get(ttKey)!;
    }
    const rekapPicKey = makePenagihanRekapPicKey(item);
    return (rekapPicKey && siblingDateByRekapPic.get(rekapPicKey)) || '';
  };

  const getEffectiveBranch = (item: SetoranPenagihanItem): CabangWilayah | null => {
    const direct = resolveDirectBranch(item);
    if (direct) return direct;
    const groupKey = (item.rekapGroupId || '').trim().toLowerCase();
    if (groupKey && siblingBranchByGroup.has(groupKey)) {
      return siblingBranchByGroup.get(groupKey)!;
    }
    const ttKey = (item.noTandaTerima || '').trim().toLowerCase();
    if (ttKey && ttKey !== '-' && siblingBranchByTT.has(ttKey)) {
      return siblingBranchByTT.get(ttKey)!;
    }
    const rekapPicKey = makePenagihanRekapPicKey(item);
    return (rekapPicKey ? siblingBranchByRekapPic.get(rekapPicKey) : undefined) ?? null;
  };

  return {
    getEffectiveTglSetor,
    getEffectiveBranch,
  };
}

export function LaporanSetoranPenagihanModule() {
  const {
    canEditOperational,
    canDeleteData,
    homebaseCabang,
    allowedOperationalBranches,
    allowedKasList,
  } = useAuth();
  const [allStoredItems, setAllStoredItems] = useState<SetoranPenagihanItem[]>(() =>
    loadSetoranPenagihanFromStorage()
  );
  const [deliveryList, setDeliveryList] = useState<DeliveryItem[]>(() =>
    loadDeliveryFromStorage()
  );
  const [penjualanList, setPenjualanList] = useState<PenjualanItem[]>(() =>
    loadPenjualanFromStorage()
  );
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );

  // 4 Filter fields in exact vertical order
  const [tglSetorStart, setTglSetorStart] = useState<string>('');
  const [tglSetorEnd, setTglSetorEnd] = useState<string>('');
  const [selectedPic, setSelectedPic] = useState<string>('');
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [selectedKas, setSelectedKas] = useState<string>('');

  // Table state — strictly hidden until user clicks Search
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [rows, setRows] = useState<DisplaySetoranPenagihanRow[]>([]);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draftRows, setDraftRows] = useState<DisplaySetoranPenagihanRow[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());

  const handleSilentRefresh = useCallback(() => {
    setAllStoredItems(loadSetoranPenagihanFromStorage());
    setDeliveryList(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
  }, []);

  const { hasBackgroundUpdate, clearBackgroundUpdate } = useBackgroundSync({
    isLocked: isEditing,
    onSilentRefresh: handleSilentRefresh,
  });

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Snapshot of applied filter metadata for Excel Export header
  const [appliedMeta, setAppliedMeta] = useState({
    tglSetorStart: '',
    tglSetorEnd: '',
    pic: '',
    divisi: '',
    kas: '',
  });

  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3400);
  };

  const allowedKasSet = useMemo(
    () => new Set(allowedKasList.map((k) => k.trim().toLowerCase()).filter(Boolean)),
    [allowedKasList]
  );

  const lookupContext = useMemo(
    () => buildPenagihanLookupContext(allStoredItems, deliveryList, penjualanList),
    [allStoredItems, deliveryList, penjualanList]
  );

  const isPenagihanInAllowedScope = useCallback(
    (
      item: SetoranPenagihanItem,
      ctx: ReturnType<typeof buildPenagihanLookupContext> = lookupContext
    ) => {
      if (allowedOperationalBranches.length >= 2) return true;
      const kasLower = (item.kas || '').trim().toLowerCase();
      if (kasLower && allowedKasSet.size > 0 && allowedKasSet.has(kasLower)) {
        return true;
      }
      if (
        item.cabangPenyetor &&
        isBranchInAllowedList(item.cabangPenyetor, allowedOperationalBranches)
      ) {
        return true;
      }
      return isExactBranchMatch(ctx.getEffectiveBranch(item), allowedOperationalBranches);
    },
    [allowedOperationalBranches, allowedKasSet, lookupContext]
  );

  const scopedStoredItems = useMemo(
    () =>
      allStoredItems.filter(
        (item) => isPenagihanInAllowedScope(item) && hasAnyPenagihanSettlement(item)
      ),
    [allStoredItems, isPenagihanInAllowedScope]
  );

  // Cascading / Dependent Filter Options mengikuti rentang Tgl Setor & PIC terpilih
  const { picOptions, divisiOptions } = useMemo(() => {
    const dateMatched = scopedStoredItems.filter((item) => {
      const effSetor = lookupContext.getEffectiveTglSetor(item);
      if (tglSetorStart && (!effSetor || effSetor < tglSetorStart)) return false;
      if (tglSetorEnd && (!effSetor || effSetor > tglSetorEnd)) return false;
      return true;
    });

    const picSet = new Set<string>();
    dateMatched.forEach((item) => {
      if (item.pic?.trim()) picSet.add(item.pic.trim());
    });
    const pics = Array.from(picSet).sort((a, b) => a.localeCompare(b, 'id'));

    const activePic =
      selectedPic && pics.some((p) => p.toLowerCase() === selectedPic.trim().toLowerCase())
        ? selectedPic.trim().toLowerCase()
        : '';

    const picMatched = activePic
      ? dateMatched.filter((item) => item.pic.trim().toLowerCase() === activePic)
      : dateMatched;

    const divisiSet = new Set<string>();
    picMatched.forEach((item) => {
      if (item.divisi?.trim()) divisiSet.add(item.divisi.trim());
    });
    const divisis = Array.from(divisiSet).sort((a, b) => a.localeCompare(b, 'id'));

    return { picOptions: pics, divisiOptions: divisis };
  }, [scopedStoredItems, lookupContext, tglSetorStart, tglSetorEnd, selectedPic]);

  // Auto-reset PIC / Divisi jika nilai terpilih tidak lagi tersedia pada rentang Tgl Setor baru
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

  const hasAnyFilterValue = Boolean(
    tglSetorStart || tglSetorEnd || selectedPic || selectedDivisi || selectedKas
  );

  const handleResetFilters = () => {
    setTglSetorStart('');
    setTglSetorEnd('');
    setSelectedPic('');
    setSelectedDivisi('');
    setSelectedKas('');
  };

  const handleSearch = () => {
    const latestData = loadSetoranPenagihanFromStorage();
    const latestDeliveries = loadDeliveryFromStorage();
    const latestPenjualan = loadPenjualanFromStorage();
    setAllStoredItems(latestData);
    setDeliveryList(latestDeliveries);
    setPenjualanList(latestPenjualan);

    const freshContext = buildPenagihanLookupContext(
      latestData,
      latestDeliveries,
      latestPenjualan
    );

    const filtered: SetoranPenagihanItem[] = [];
    latestData.forEach((row) => {
      if (!isPenagihanInAllowedScope(row, freshContext)) return;
      if (!hasAnyPenagihanSettlement(row)) return;
      const effSetor = freshContext.getEffectiveTglSetor(row);
      if (tglSetorStart && (!effSetor || effSetor < tglSetorStart)) return;
      if (tglSetorEnd && (!effSetor || effSetor > tglSetorEnd)) return;
      if (selectedPic && row.pic.trim().toLowerCase() !== selectedPic.trim().toLowerCase()) {
        return;
      }
      if (
        selectedDivisi &&
        row.divisi.trim().toLowerCase() !== selectedDivisi.trim().toLowerCase()
      ) {
        return;
      }
      if (
        selectedKas &&
        (row.kas || '').trim().toLowerCase() !== selectedKas.trim().toLowerCase()
      ) {
        return;
      }
      filtered.push(
        effSetor && effSetor !== row.tglSetor ? { ...row, tglSetor: effSetor } : row
      );
    });

    // Group Tanda Terima Rekap (baru & lama belum dilunasi per faktur) menjadi 1 baris per No TT,
    // lalu sort ascending by No Rekap, then No Faktur (multi-level natural sort)
    const grouped = buildDisplaySetoranPenagihanRows(filtered, loadTandaTerimaFromStorage());
    const sorted = sortByNoRekapAndNoFaktur(grouped);

    setIsEditing(false);
    setDraftRows([]);
    setDeletedIds([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setRows(sorted);
    setAppliedMeta({
      tglSetorStart,
      tglSetorEnd,
      pic: selectedPic,
      divisi: selectedDivisi,
      kas: selectedKas,
    });
    setCurrentPage(1);
    setHasSearched(true);
  };

  const activeRows = useMemo(
    () => sortByNoRekapAndNoFaktur(isEditing ? draftRows : rows),
    [isEditing, draftRows, rows]
  );

  const paginatedRows = useMemo(
    () => paginateItems(activeRows, currentPage, pageSize),
    [activeRows, currentPage, pageSize]
  );

  const totals = useMemo(() => {
    return activeRows.reduce(
      (acc, row) => {
        const jumlahTagihan = getPenagihanTagihanNominal(row);
        const disetor = computePelunasanTotal(row);
        const saldo = jumlahTagihan - disetor;
        acc.jumlahTagihan += jumlahTagihan;
        acc.retur += Number(row.retur) || 0;
        acc.tunai += Number(row.tunai) || 0;
        acc.transfer += Number(row.transfer) || 0;
        acc.cek += Number(row.cek) || 0;
        acc.aje += Number(row.aje) || 0;
        acc.saldo += saldo;
        return acc;
      },
      { jumlahTagihan: 0, retur: 0, tunai: 0, transfer: 0, cek: 0, aje: 0, saldo: 0 }
    );
  }, [activeRows]);

  const totalFakturCount = useMemo(
    () =>
      activeRows.reduce(
        (sum, row) => sum + (row.isTTRekapGroup ? row.fakturCount ?? row.memberFakturs?.length ?? 1 : 1),
        0
      ),
    [activeRows]
  );

  const handleStartEdit = () => {
    if (!canEditOperational || !hasSearched || rows.length === 0) return;
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    setDraftRows(rows.map((r) => ({ ...r })));
    setDeletedIds([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftRows([]);
    setDeletedIds([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    if (!canEditOperational) return;
    const sanitizedDisplayRows: DisplaySetoranPenagihanRow[] = draftRows.map((row) => {
      const retur = Math.max(0, Math.round(Number(row.retur) || 0));
      const tunai = Math.max(0, Math.round(Number(row.tunai) || 0));
      const transfer = Math.max(0, Math.round(Number(row.transfer) || 0));
      const cek = Math.max(0, Math.round(Number(row.cek) || 0));
      const aje = Math.round(Number(row.aje) || 0);
      const jumlahDisetor = retur + tunai + transfer + cek + aje;
      const targetTagihan = getPenagihanTagihanNominal(row);

      return {
        ...row,
        tglSetor: normalizeIsoDate(row.tglSetor) || getTodayISO(),
        pic: row.pic.trim() || '-',
        kas: row.kas.trim(),
        retur,
        tunai,
        transfer,
        cek,
        aje,
        jumlahDisetor,
        saldoAkhir: targetTagihan - jumlahDisetor,
      };
    });

    // Merge edited rows & explicit deletions back into skppf_setoran_penagihan safely.
    // For 1-row Tanda Terima Rekap groups, expand exact settlement values back to all member invoices.
    const deletedSet = new Set(canDeleteData ? deletedIds : []);
    const updatedById = new Map<string, SetoranPenagihanItem>();
    const syncedDisplayRows: DisplaySetoranPenagihanRow[] = sanitizedDisplayRows.map((item) => {
      const expanded = expandDisplaySetoranPenagihanRow(item);
      expanded.forEach((child) => {
        updatedById.set(child.id, child);
      });
      if (item.isTTRekapGroup) {
        return {
          ...item,
          memberRows: expanded,
        };
      }
      return item;
    });

    const latestStored = loadSetoranPenagihanFromStorage();
    const merged: SetoranPenagihanItem[] = [];
    latestStored.forEach((existing) => {
      if (deletedSet.has(existing.id)) return;
      const replacement = updatedById.get(existing.id);
      if (replacement) {
        merged.push(replacement);
        updatedById.delete(existing.id);
      } else {
        merged.push(existing);
      }
    });
    updatedById.forEach((item) => merged.push(item));

    saveSetoranPenagihanToStorage(merged);
    diffAndLogRecordList({
      modul: 'Setoran Penagihan',
      beforeItems: rows,
      afterItems: syncedDisplayRows,
      getId: (r) => r.id,
      getReferensi: (r) =>
        r.isTTRekapGroup
          ? `${r.noTandaTerima || r.noFaktur} (${r.fakturCount ?? r.memberFakturs?.length ?? 1} Faktur Rekap · ${r.namaToko})`
          : `${r.noFaktur} (${r.namaToko})`,
      fields: LAP_SETORAN_PENAGIHAN_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Setoran penagihan dihapus via Laporan (Tgl Setor: ${formatDateDDMMYYYY(r.tglSetor)}; PIC: ${r.pic}; Disetor: ${formatNominal(computePelunasanTotal(r))})`,
    });
    setAllStoredItems(merged);
    setRows(syncedDisplayRows);
    setDraftRows([]);
    setDeletedIds([]);
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setIsEditing(false);

    const deletedMsg =
      deletedSet.size > 0
        ? ` (${deletedSet.size} faktur dihapus — sisa piutang di List Kredit & Laporan LK otomatis diperbarui)`
        : '';
    triggerNotice(
      `Perubahan Laporan Setoran Penagihan berhasil disimpan ke penyimpanan${deletedMsg}.`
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

    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next: DisplaySetoranPenagihanRow = { ...row, [field]: value };

        if (isExceptionField) {
          const num = Number(value) || 0;
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
          const targetTotal = getPenagihanTagihanNominal(row);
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
            wilayah: resolveActiveSettlementWilayah(
              homebaseCabang,
              resolveRecordCabang({
                cabang: next.cabang,
                divisi: next.divisi,
                kas: next.kas,
              }),
              undefined,
              allowedKasList
            ),
            allowedKas: allowedKasList,
          });
        }

        const jumlahDisetor = computePelunasanTotal(next);
        return {
          ...next,
          jumlahDisetor,
          saldoAkhir: getPenagihanTagihanNominal(next) - jumlahDisetor,
        };
      })
    );
  };

  const handleAutoFillTunai = (id: string) => {
    if (!isEditing) return;
    setSmartTunaiIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const targetTotal = getPenagihanTagihanNominal(row);
        const currentSaldo = targetTotal - computePelunasanTotal(row);
        const nextTunai = Math.max(0, (Number(row.tunai) || 0) + currentSaldo);
        const next: DisplaySetoranPenagihanRow = { ...row, tunai: nextTunai };
        next.kas = resolveAutoKasValue({
          divisi: next.divisi,
          tunai: nextTunai,
          transfer: Number(next.transfer) || 0,
          cek: Number(next.cek) || 0,
          currentKas: next.kas,
          isManualKas: manualKasIds.has(id),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: resolveActiveSettlementWilayah(
            homebaseCabang,
            resolveRecordCabang({
              cabang: next.cabang,
              divisi: next.divisi,
              kas: next.kas,
            }),
            undefined,
            allowedKasList
          ),
          allowedKas: allowedKasList,
        });
        const jumlahDisetor = computePelunasanTotal(next);
        return {
          ...next,
          jumlahDisetor,
          saldoAkhir: targetTotal - jumlahDisetor,
        };
      })
    );
  };

  const handleBulkSetAllTunai = () => {
    if (!isEditing || draftRows.length === 0) return;
    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = draftRows.map((row) => {
      const targetTotal = getPenagihanTagihanNominal(row);
      const currentSaldo = targetTotal - computePelunasanTotal(row);
      if (currentSaldo > 0) {
        filledCount += 1;
        nextSmart.add(row.id);
        const nextTunai = Math.max(0, (Number(row.tunai) || 0) + currentSaldo);
        const nextRow: DisplaySetoranPenagihanRow = {
          ...row,
          tunai: nextTunai,
          kas: resolveAutoKasValue({
            divisi: row.divisi,
            tunai: nextTunai,
            transfer: Number(row.transfer) || 0,
            cek: Number(row.cek) || 0,
            currentKas: row.kas,
            isManualKas: manualKasIds.has(row.id),
            defaultKasMap: divisiDefaultKasMap,
            wilayah: resolveActiveSettlementWilayah(
              homebaseCabang,
              resolveRecordCabang({
                cabang: row.cabang,
                divisi: row.divisi,
                kas: row.kas,
              }),
              undefined,
              allowedKasList
            ),
            allowedKas: allowedKasList,
          }),
        };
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
    setDraftRows(updated);
    triggerNotice(
      filledCount > 0
        ? `${filledCount} baris penagihan otomatis diisi lunas Tunai (Saldo = 0). Edit kolom Transfer/Retur/Cek untuk pengecualian.`
        : 'Seluruh transaksi pada hasil pencarian ini sudah lunas penuh (Saldo = 0).'
    );
  };

  const handleBulkResetZero = () => {
    if (!isEditing || draftRows.length === 0) return;
    setSmartTunaiIds(new Set());
    setDraftRows((prev) =>
      prev.map((row) => ({
        ...row,
        retur: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        kas: manualKasIds.has(row.id) ? row.kas : '',
        jumlahDisetor: 0,
        saldoAkhir: getPenagihanTagihanNominal(row),
      }))
    );
    triggerNotice(`Seluruh nominal pelunasan (${draftRows.length} baris) direset ke 0.`);
  };

  const handleDeleteDraftRow = (id: string) => {
    if (!canDeleteData) return;
    const target = draftRows.find((row) => row.id === id);
    const idsToDelete =
      target?.isTTRekapGroup && target.memberRowIds && target.memberRowIds.length > 0
        ? target.memberRowIds
        : [id];

    setDraftRows((prev) => prev.filter((row) => row.id !== id));
    setDeletedIds((prev) => {
      const next = [...prev];
      idsToDelete.forEach((memberId) => {
        if (!next.includes(memberId)) next.push(memberId);
      });
      return next;
    });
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
  };

  const handleExportExcel = () => {
    if (!hasSearched || activeRows.length === 0) return;
    exportLaporanSetoranPenagihanToExcel(activeRows, appliedMeta);
    triggerNotice(`${activeRows.length} data Laporan Setoran Penagihan berhasil diexport ke Excel.`);
  };

  const canExport = hasSearched && activeRows.length > 0;
  const showDeleteCol = isEditing && canDeleteData;

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul Halaman + Tombol Export di kanan atas */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Laporan Setoran Penagihan
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {hasSearched ? (
              <>
                {totalFakturCount > activeRows.length
                  ? `${activeRows.length} baris (${totalFakturCount} faktur) ditemukan`
                  : `${activeRows.length} transaksi ditemukan`}
                <span aria-hidden="true" className="mx-1.5">·</span>
                Jumlah Tagihan Rp {formatNominal(totals.jumlahTagihan)}
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span
                  className={
                    totals.saldo === 0
                      ? 'text-emerald-700 font-medium'
                      : 'text-amber-700 font-medium'
                  }
                >
                  Saldo Rp {formatNominal(totals.saldo)}
                </span>
              </>
            ) : (
              <>
                Sumber: Setoran Penagihan ({scopedStoredItems.length} transaksi tersimpan) · Atur filter lalu klik Search
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!canExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5">
        {/* 2. Form Filter Pencarian (4 baris berurutan ke bawah) */}
        <div className="relative z-20 border border-slate-200 rounded-md bg-slate-50/50 p-4 shrink-0">
          <div className="max-w-2xl space-y-2.5">
            {/* 1. Tgl Setor (rentang Tanggal Awal S/d Tanggal Akhir) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsg-tgl-setor-start"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Tgl Setor
              </label>
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <input
                  id="lsg-tgl-setor-start"
                  type="date"
                  value={tglSetorStart}
                  onChange={(e) => setTglSetorStart(e.target.value)}
                  aria-label="Tanggal Awal Setor"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs font-medium text-slate-500 whitespace-nowrap">S/d</span>
                <input
                  id="lsg-tgl-setor-end"
                  type="date"
                  value={tglSetorEnd}
                  onChange={(e) => setTglSetorEnd(e.target.value)}
                  aria-label="Tanggal Akhir Setor"
                  className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* 2. PIC */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsg-pic"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                PIC
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsg-pic"
                  value={selectedPic}
                  options={picOptions}
                  onChange={setSelectedPic}
                  allLabel="Semua PIC"
                  ariaLabel="Filter PIC Kolektor"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada PIC pada rentang Tgl Setor ini"
                />
              </div>
            </div>

            {/* 3. Divisi */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsg-divisi"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Divisi
              </label>
              <div className="sm:col-span-9">
                <SearchableCombobox
                  id="lsg-divisi"
                  value={selectedDivisi}
                  options={divisiOptions}
                  onChange={setSelectedDivisi}
                  allLabel="Semua Divisi"
                  ariaLabel="Filter Divisi"
                  className="w-full sm:w-72"
                  emptyMessage="Tidak ada Divisi pada filter ini"
                />
              </div>
            </div>

            {/* 4. Kas (dari Master Data Setup skppf_master_kas) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsg-kas"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Kas
              </label>
              <div className="sm:col-span-9">
                <select
                  id="lsg-kas"
                  value={selectedKas}
                  onChange={(e) => setSelectedKas(e.target.value)}
                  className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua Kas</option>
                  {filterAllowedKasOptions(masterKas, allowedKasList, selectedKas).map((kas) => (
                    <option key={kas} value={kas}>
                      {kas}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* 3. Baris Tombol Aksi (Search di kiri, Edit | Save di kanan) */}
        <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSearch}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              Search
            </button>

            <button
              type="button"
              onClick={handleResetFilters}
              disabled={!hasAnyFilterValue}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filter
            </button>

            {hasSearched && (
              <span className="text-xs text-slate-500">
                {isEditing ? (
                  <span className="text-amber-800 font-medium">
                    {canDeleteData
                      ? 'Mode Edit aktif — double-click Tunai untuk isi sisa Saldo otomatis atau hapus baris, lalu klik Save.'
                      : 'Mode Edit aktif — double-click Tunai untuk isi sisa Saldo otomatis, lalu klik Save.'}
                    {canDeleteData && deletedIds.length > 0 && (
                      <strong className="ml-1.5 text-red-700">
                        ({deletedIds.length} baris akan dihapus saat Save)
                      </strong>
                    )}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    Tabel terkunci (read-only)
                  </span>
                )}
              </span>
            )}
          </div>

          {canEditOperational && (
            <div className="flex flex-wrap items-center gap-2">
              {isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={handleBulkSetAllTunai}
                    disabled={draftRows.length === 0}
                    title="Isi otomatis kolom Tunai = Sisa Tagihan untuk seluruh faktur hasil pencarian"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Set Semua Tunai
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkResetZero}
                    disabled={draftRows.length === 0}
                    title="Kembalikan seluruh nominal pelunasan ke 0"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset 0
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  disabled={!hasSearched || rows.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              )}
            </div>
          )}
        </div>

        <BackgroundSyncBanner
          visible={isEditing && hasBackgroundUpdate}
          onReload={() => {
            handleSilentRefresh();
            clearBackgroundUpdate();
          }}
          onDismiss={clearBackgroundUpdate}
        />

        {/* 4. Tabel Laporan Setoran Penagihan (13 Kolom — tidak tampil sebelum Search diklik) */}
        {!hasSearched ? (
          <div className="flex-1 min-h-[180px] border border-dashed border-slate-300 rounded-md bg-slate-50/60 flex items-center justify-center p-8 text-center">
            <div className="max-w-md">
              <p className="text-sm font-semibold text-slate-800 mb-1">
                Laporan Setoran Penagihan Belum Ditampilkan
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Atur filter <strong>Tgl Setor</strong>, <strong>PIC</strong>, <strong>Divisi</strong>, dan <strong>Kas</strong> di atas (atau kosongkan untuk semua riwayat penagihan), lalu klik tombol <strong>Search</strong>.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
              <table className="w-full text-xs border-collapse min-w-[1440px]">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="font-semibold">
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      Tgl Setor
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                      PIC
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-24">
                      Divisi
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-44">
                      No Faktur / No TT
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[160px]">
                      Nama Toko
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-300 whitespace-nowrap w-32">
                      Jumlah Tagihan
                    </th>
                    {SETTLEMENT_FIELDS.map((col) => (
                      <th
                        key={col.key}
                        className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-28"
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-28">
                      Saldo
                    </th>
                    <th className="px-2.5 py-2.5 text-left whitespace-nowrap w-28">
                      Kas
                    </th>
                    {showDeleteCol && (
                      <th className="px-2 py-2.5 text-center border-l border-slate-200 whitespace-nowrap w-14">
                        Hapus
                      </th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {activeRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={showDeleteCol ? 14 : 13}
                        className="px-6 py-12 text-center text-slate-500"
                      >
                        <p className="text-sm font-medium text-slate-700 mb-1">
                          Tidak ada data Setoran Penagihan yang cocok dengan filter tersebut.
                        </p>
                        <p className="text-xs text-slate-500">
                          Pastikan transaksi pelunasan kredit sudah dicatat di menu <strong>Setoran Penagihan</strong> atau ubah kriteria filter di atas.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    paginatedRows.map((row, idx) => {
                      const jumlahTagihan = getPenagihanTagihanNominal(row);
                      const disetor = computePelunasanTotal(row);
                      const saldo = jumlahTagihan - disetor;

                      return (
                        <tr
                          key={row.id}
                          className={`${
                            isEditing
                              ? 'bg-amber-50/15'
                              : idx % 2 === 1
                                ? 'bg-slate-50/50 hover:bg-blue-50/35'
                                : 'bg-white hover:bg-blue-50/35'
                          } transition-colors`}
                        >
                          {/* 1. Tgl Setor */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                            {isEditing ? (
                              <input
                                type="date"
                                value={row.tglSetor}
                                onChange={(e) =>
                                  handleDraftFieldChange(row.id, 'tglSetor', e.target.value)
                                }
                                aria-label={`Tgl Setor untuk ${row.noFaktur}`}
                                className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                            ) : (
                              <span className="text-slate-700">
                                {formatDateDDMMYYYY(row.tglSetor)}
                              </span>
                            )}
                          </td>

                          {/* 2. PIC */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="text"
                                value={row.pic}
                                onChange={(e) =>
                                  handleDraftFieldChange(row.id, 'pic', e.target.value)
                                }
                                aria-label={`PIC untuk ${row.noFaktur}`}
                                className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                            ) : (
                              <span className="text-slate-800">{row.pic}</span>
                            )}
                          </td>

                          {/* 3. Divisi */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.divisi}
                          </td>

                          {/* 4. No Faktur / No TT */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono tabular-nums font-medium text-slate-900">
                                {row.isTTRekapGroup
                                  ? row.noTandaTerima || row.noFaktur
                                  : row.noFaktur}
                              </span>
                              {row.isTTRekapGroup && (
                                <span
                                  title={
                                    row.memberFakturs && row.memberFakturs.length > 0
                                      ? `Rincian faktur: ${row.memberFakturs.join(', ')}`
                                      : undefined
                                  }
                                  className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded"
                                >
                                  {row.fakturCount ?? row.memberFakturs?.length ?? 1} Faktur Rekap
                                </span>
                              )}
                              {row.isLintasCabang && (
                                <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300 rounded">
                                  Setoran Lintas Cabang
                                  {row.cabangAsal && row.cabangPenyetor
                                    ? ` (${row.cabangAsal}→${row.cabangPenyetor})`
                                    : ''}
                                </span>
                              )}
                            </div>
                            {row.isTTRekapGroup && row.noRekap && row.noRekap !== '-' && (
                              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                Rekap {row.noRekap}
                              </div>
                            )}
                          </td>

                          {/* 5. Nama Toko */}
                          <td
                            title={
                              row.isTTRekapGroup && row.allStoresLabel
                                ? row.allStoresLabel
                                : undefined
                            }
                            className="px-2.5 py-2 border-r border-slate-200 font-medium text-slate-900"
                          >
                            {row.namaToko}
                          </td>

                          {/* 6. Jumlah Tagihan */}
                          <td className="px-2.5 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(jumlahTagihan)}
                          </td>

                          {/* 7-11. Retur, Tunai, Transfer, Cek, Aje */}
                          {SETTLEMENT_FIELDS.map((col) => {
                            const isTunai = col.key === 'tunai';
                            const val = Number(row[col.key]) || 0;

                            return (
                              <td
                                key={col.key}
                                onDoubleClick={
                                  isTunai && isEditing
                                    ? () => handleAutoFillTunai(row.id)
                                    : undefined
                                }
                                title={
                                  isTunai && isEditing
                                    ? 'Double-click untuk otomatis mengisi sisa Saldo'
                                    : undefined
                                }
                                className="px-1.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums"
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
                                      onChange={(e) =>
                                        handleDraftFieldChange(
                                          row.id,
                                          col.key,
                                          Math.max(0, Math.round(Number(e.target.value) || 0))
                                        )
                                      }
                                      onDoubleClick={
                                        isTunai
                                          ? (e) => {
                                              e.stopPropagation();
                                              handleAutoFillTunai(row.id);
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

                          {/* 12. Saldo */}
                          <td
                            className={`px-2.5 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                              saldo === 0
                                ? 'text-emerald-700'
                                : saldo < 0
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {formatNominal(saldo)}
                          </td>

                          {/* 13. Kas */}
                          <td className="px-2 py-1.5 whitespace-nowrap">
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
                              <span className="text-slate-800">{row.kas || '-'}</span>
                            )}
                          </td>

                          {/* Hapus (Mode Edit - khusus Administrator) */}
                          {showDeleteCol && (
                            <td className="px-2 py-1.5 text-center border-l border-slate-200">
                              <button
                                type="button"
                                onClick={() => handleDeleteDraftRow(row.id)}
                                aria-label={`Hapus penagihan faktur ${row.noFaktur}`}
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

                {/* Baris Total Akumulasi Seluruh Hasil Filter */}
                <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={5} className="px-2.5 py-2.5 text-right border-r border-slate-200">
                      {totalFakturCount > activeRows.length
                        ? `Total (${activeRows.length} Baris · ${totalFakturCount} Faktur)`
                        : `Total (${activeRows.length} Faktur)`}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.jumlahTagihan)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.retur)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.tunai)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.transfer)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.cek)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.aje)}
                    </td>
                    <td
                      className={`px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap ${
                        totals.saldo === 0
                          ? 'text-emerald-700'
                          : totals.saldo < 0
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {formatNominal(totals.saldo)}
                    </td>
                    <td colSpan={showDeleteCol ? 2 : 1} className="px-2.5 py-2.5" />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Kontrol Pagination (default 10 data) */}
            <TablePagination
              totalItems={activeRows.length}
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
  );
}
