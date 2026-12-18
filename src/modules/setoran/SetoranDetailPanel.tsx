import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  FileSpreadsheet,
  Link2,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import {
  BulkSetTargetDropdown,
  BulkSettlementTarget,
  PENGANTARAN_BULK_OPTIONS,
} from '../../components/BulkSetTargetDropdown';
import {
  SelectedBulkMoveTarget,
  SelectedRowsBulkBar,
} from '../../components/SelectedRowsBulkBar';
import { SignedNumberInput } from '../../components/SignedNumberInput';
import { useAuth } from '../../context/AuthContext';
import { DELIVERY_STORAGE_KEY, loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  DIVISI_DEFAULT_KAS_STORAGE_KEY,
  DivisiDefaultKasMap,
  getDefaultKasForDivisi,
  loadDivisiDefaultKasMap,
  loadMasterKas,
  MASTER_KAS_STORAGE_KEY,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage, PENJUALAN_STORAGE_KEY } from '../../data/penjualanStorage';
import {
  deleteSetoranPengantaranByDeliveryIds,
  deleteSetoranRekapRecords,
  flushSetoranPengantaranToCloud,
  loadSetoranPengantaranFromStorage,
  loadSetoranRekapMapFromStorage,
  makeRekapRecordId,
  SETORAN_PENGANTARAN_STORAGE_KEY,
  SETORAN_REKAP_MAP_STORAGE_KEY,
  upsertSetoranPengantaranRowsVerified,
  upsertSetoranRekapRecordsVerified,
} from '../../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { diffAndLogRecordList, recordAuditLog } from '../../services/auditLogService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  DeliveryItem,
  isFakturMenyusulDelivery,
  isKanvasParentDelivery,
  isMergedDelivery,
} from '../../types/delivery';
import { PenjualanItem } from '../../types/penjualan';
import {
  computeSetoranSaldo,
  SetoranNumericField,
  SetoranPengantaranItem,
  SetoranRekapRecord,
} from '../../types/setoranPengantaran';
import {
  filterAllowedKasOptions,
  formatCabangShortLabel,
  resolveActiveSettlementWilayah,
} from '../../utils/branchAccess';
import { syncDeliveryStatusesFromSetoran } from '../../utils/deliveryPendingSync';
import { exportSetoranPengantaranToExcel } from '../../utils/excelExports';
import {
  formatDeliverySjWithBarang,
  getDeliverySjLabel,
  LinkFakturMenyusulResult,
} from '../../utils/fakturMenyusulSync';
import {
  formatDateDDMMYYYY,
  formatNominal,
  generateId,
  getTodayISO,
  normalizeDateISO,
} from '../../utils/format';
import {
  buildSavedSetoranRekapFakturMap,
  findSavedSetoranForKanvasInvoice,
  getLinkedPenjualanForKanvas,
  makeKanvasVirtualDeliveryId,
  normalizeKanvasCode,
  normalizeKanvasFaktur,
} from '../../utils/kanvasSync';
import {
  makeMuatanGroupKey,
  PenjualanDivisiLookup,
  resolveDeliveryDivisi,
  SetoranMuatanSummary,
} from '../../utils/setoranMuatan';
import { sortByNoRekapAndNoFaktur } from '../../utils/sortSetoran';
import {
  buildDisplaySetoranPengantaranRows,
  buildSavedSetoranLookupIndex,
  buildSetoranRekapRecordFromDisplayRow,
  DisplaySetoranPengantaranRow,
  distributeSetoranPengantaranToMembers,
} from '../../utils/tandaTerimaRekapSetoran';
import { TautkanFakturModal } from '../delivery/TautkanFakturModal';
import { AddKanvasFakturModal, ImportKanvasFakturModal } from './KanvasFakturModals';

const YELLOW_FIELDS: { key: SetoranNumericField; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'retur', label: 'Retur' },
  { key: 'kredit', label: 'Kredit' },
  { key: 'tunai', label: 'Tunai' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'cek', label: 'Cek' },
  { key: 'aje', label: 'Aje' },
];

const SETORAN_PENGANTARAN_AUDIT_FIELDS: AuditFieldDef<SetoranPengantaranItem>[] = [
  { key: 'tglSetor', label: 'Tgl Setor', type: 'date' },
  { key: 'pending', label: 'Pending', type: 'currency' },
  { key: 'retur', label: 'Retur', type: 'currency' },
  { key: 'kredit', label: 'Kredit', type: 'currency' },
  { key: 'tunai', label: 'Tunai', type: 'currency' },
  { key: 'transfer', label: 'Transfer', type: 'currency' },
  { key: 'cek', label: 'Cek', type: 'currency' },
  { key: 'aje', label: 'Aje', type: 'currency' },
  { key: 'kas', label: 'Kas', type: 'text' },
  { key: 'ketPending', label: 'Ket Pending', type: 'text' },
];

interface SetoranDetailPanelProps {
  selectedMuatan: SetoranMuatanSummary;
  divisiLookup: PenjualanDivisiLookup;
  isExpanded: boolean;
  syncVersion?: number;
  onToggleExpand: () => void;
  onClose: () => void;
  onSaved: (allSavedRows: SetoranPengantaranItem[], savedCount: number) => void;
  onSetoranDeleted?: (allSavedRows: SetoranPengantaranItem[], message: string) => void;
  onPenjualanUpdated?: (allPenjualan: PenjualanItem[], message: string) => void;
  onDeliveryLinked?: (
    updatedDeliveries: DeliveryItem[],
    updatedPenjualan: PenjualanItem[],
    message: string
  ) => void;
}

export function SetoranDetailPanel({
  selectedMuatan,
  divisiLookup,
  isExpanded,
  syncVersion = 0,
  onToggleExpand,
  onClose,
  onSaved,
  onSetoranDeleted,
  onPenjualanUpdated,
  onDeliveryLinked,
}: SetoranDetailPanelProps) {
  const { canEditOperational, canDeleteData, homebaseCabang, allowedKasList } = useAuth();
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );
  const availableKasOptions = useMemo(
    () => filterAllowedKasOptions(masterKas, allowedKasList),
    [masterKas, allowedKasList]
  );
  const activeWilayah = useMemo(
    () => resolveActiveSettlementWilayah(homebaseCabang, selectedMuatan.cabang),
    [homebaseCabang, selectedMuatan.cabang]
  );
  const isCrossBranchMuatan =
    homebaseCabang !== 'ALL' && selectedMuatan.cabang !== homebaseCabang;

  const [tglSetor, setTglSetor] = useState<string>(() =>
    selectedMuatan.isKanvas
      ? getTodayISO()
      : normalizeDateISO(selectedMuatan.latestTglSetor) || getTodayISO()
  );

  // Invoice table MUST stay hidden until user explicitly clicks Search
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [rows, setRows] = useState<DisplaySetoranPengantaranRow[]>([]);
  const [savedRowIds, setSavedRowIds] = useState<Set<string>>(() => new Set());
  const [tglFakturByDeliveryId, setTglFakturByDeliveryId] = useState<Record<string, string>>({});
  const [deliveryMetaById, setDeliveryMetaById] = useState<Record<string, DeliveryItem>>({});
  const [linkTargetDelivery, setLinkTargetDelivery] = useState<DeliveryItem | null>(null);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draftRows, setDraftRows] = useState<DisplaySetoranPengantaranRow[]>([]);
  const [resetDeliveryIds, setResetDeliveryIds] = useState<Set<string>>(() => new Set());
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [saveConflictMsg, setSaveConflictMsg] = useState<string | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [showAddKanvasModal, setShowAddKanvasModal] = useState<boolean>(false);
  const [showImportKanvasModal, setShowImportKanvasModal] = useState<boolean>(false);
  const [filterSearch, setFilterSearch] = useState<string>('');
  const [selectedDeliveryIds, setSelectedDeliveryIds] = useState<Set<string>>(() => new Set());
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);
  const editBaselineRef = useRef<Map<string, string>>(new Map());

  const fingerprintSetoranItem = (item?: SetoranPengantaranItem): string => {
    if (!item) return 'NONE';
    return [
      item.tglSetor || '',
      Number(item.pending) || 0,
      Number(item.retur) || 0,
      Number(item.kredit) || 0,
      Number(item.tunai) || 0,
      Number(item.transfer) || 0,
      Number(item.cek) || 0,
      Number(item.aje) || 0,
      item.kas || '',
      item.ketPending || '',
    ].join('|');
  };

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked:
      isEditing ||
      showAddKanvasModal ||
      showImportKanvasModal ||
      Boolean(linkTargetDelivery),
    watchKeys: [
      SETORAN_PENGANTARAN_STORAGE_KEY,
      SETORAN_REKAP_MAP_STORAGE_KEY,
      DELIVERY_STORAGE_KEY,
      PENJUALAN_STORAGE_KEY,
      MASTER_KAS_STORAGE_KEY,
      DIVISI_DEFAULT_KAS_STORAGE_KEY,
    ],
    onSilentRefresh: () => {
      setMasterKas(loadMasterKas());
      setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
      if (hasSearched && !isEditing) {
        handleSearchInvoices();
      }
    },
  });

  // Reset right panel cleanly ONLY when a different muatan / PIC is clicked on the left
  useEffect(() => {
    setTglSetor(
      selectedMuatan.isKanvas
        ? getTodayISO()
        : normalizeDateISO(selectedMuatan.latestTglSetor) || getTodayISO()
    );
    setHasSearched(false);
    setRows([]);
    setSavedRowIds(new Set());
    setTglFakturByDeliveryId({});
    setDeliveryMetaById({});
    setLinkTargetDelivery(null);
    setIsEditing(false);
    setDraftRows([]);
    setResetDeliveryIds(new Set());
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedDeliveryIds(new Set());
    setLocalNotice(null);
    setSaveConflictMsg(null);
    setSaveErrorMsg(null);
    setShowAddKanvasModal(false);
    setShowImportKanvasModal(false);
    setFilterSearch('');
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    markSynced();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMuatan.groupKey]);

  // Re-sync visible invoice rows if a group-level delete happened from the left table
  useEffect(() => {
    if (syncVersion > 0 && hasSearched) {
      handleSearchInvoices();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncVersion]);

  const triggerLocalNotice = (msg: string) => {
    setLocalNotice(msg);
    window.setTimeout(() => {
      setLocalNotice((curr) => (curr === msg ? null : curr));
    }, 3400);
  };

  // Changing the header Tgl Setor updates unsaved rows and any legacy saved row with empty tglSetor
  const handleHeaderTglSetorChange = (nextDate: string) => {
    const normalized = normalizeDateISO(nextDate) || nextDate;
    setTglSetor(normalized);
    if (!normalized) return;
    setRows((prev) =>
      prev.map((r) =>
        savedRowIds.has(r.deliveryId) && normalizeDateISO(r.tglSetor)
          ? r
          : { ...r, tglSetor: normalized }
      )
    );
    setDraftRows((prev) =>
      prev.map((r) =>
        savedRowIds.has(r.deliveryId) && normalizeDateISO(r.tglSetor)
          ? r
          : { ...r, tglSetor: normalized }
      )
    );
  };

  // Shared builder for Kanvas invoice rows (pulls skppf_penjualan + any orphan saved Kanvas setoran)
  const buildKanvasMergedState = (penjualanSource: PenjualanItem[]) => {
    const savedList = loadSetoranPengantaranFromStorage();
    const latestSaved = new Map<string, SetoranPengantaranItem>();
    savedList.forEach((item) => {
      latestSaved.set(item.deliveryId, item);
    });

    const latestDeliveries = loadDeliveryFromStorage();
    const parent = latestDeliveries.find((d) => d.id === selectedMuatan.kanvasParentId);
    const linkedInvoices = parent ? getLinkedPenjualanForKanvas(parent, penjualanSource) : [];
    const savedByRekapFaktur = buildSavedSetoranRekapFakturMap(savedList);
    const activeTglSetor = normalizeDateISO(tglSetor) || getTodayISO();

    const nextSavedIds = new Set<string>();
    const nextTglFakturMap: Record<string, string> = {};
    const seenFakturs = new Set<string>();

    const mergedRows: SetoranPengantaranItem[] = linkedInvoices.map((inv) => {
      const virtualId = makeKanvasVirtualDeliveryId(parent!.id, inv);
      nextTglFakturMap[virtualId] = inv.tglFaktur || '';
      const normF = normalizeKanvasFaktur(inv.noFaktur);
      if (normF) seenFakturs.add(normF);

      const divisi = (parent!.divisi && parent!.divisi !== '-' ? parent!.divisi : inv.divisi) || '-';
      const saved = findSavedSetoranForKanvasInvoice(
        virtualId,
        parent!.noRekap,
        inv.noFaktur,
        latestSaved,
        savedByRekapFaktur
      );

      if (saved) {
        nextSavedIds.add(virtualId);
        return {
          ...saved,
          deliveryId: virtualId,
          tglSetor: normalizeDateISO(saved.tglSetor) || activeTglSetor,
          divisi,
          noRekap: parent!.noRekap,
          noFaktur: inv.noFaktur,
          namaToko: inv.namaToko,
          jumlah: Math.max(0, Number(inv.jumlah) || 0),
          tglMuat: normalizeDateISO(parent!.tglMuat) || parent!.tglMuat,
          pic: parent!.pic,
          dTeam: parent!.dTeam,
          rit: parent!.rit || 'Kanvas',
          import_batch_id: saved.import_batch_id || inv.import_batch_id,
        };
      }

      return {
        id: generateId('sp'),
        deliveryId: virtualId,
        tglSetor: activeTglSetor,
        tglMuat: normalizeDateISO(parent!.tglMuat) || parent!.tglMuat,
        pic: parent!.pic,
        dTeam: parent!.dTeam,
        rit: parent!.rit || 'Kanvas',
        divisi,
        noRekap: parent!.noRekap,
        noFaktur: inv.noFaktur,
        namaToko: inv.namaToko,
        jumlah: Math.max(0, Number(inv.jumlah) || 0),
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        kas: '',
        ketPending: '',
        import_batch_id: inv.import_batch_id,
      };
    });

    // Preserve any previously saved direct Kanvas setoran rows not yet present in skppf_penjualan
    if (parent) {
      const virtualPrefix = `kanvas::${parent.id}::`;
      const normParentRekap = normalizeKanvasCode(parent.noRekap);
      savedList.forEach((sp) => {
        const matchesParent =
          sp.deliveryId.startsWith(virtualPrefix) ||
          (normParentRekap !== '' && normalizeKanvasCode(sp.noRekap) === normParentRekap);
        if (!matchesParent) return;
        const normF = normalizeKanvasFaktur(sp.noFaktur);
        if (normF && seenFakturs.has(normF)) return;
        if (normF) seenFakturs.add(normF);
        nextSavedIds.add(sp.deliveryId);
        mergedRows.push(sp);
      });
    }

    return {
      mergedRows: sortByNoRekapAndNoFaktur(mergedRows),
      nextSavedIds,
      nextTglFakturMap,
    };
  };

  // Called after adding or importing Kanvas invoices directly inside Panel Kanan
  const handleKanvasInvoicesCommitted = (
    addedItems: PenjualanItem[],
    allPenjualan: PenjualanItem[],
    skippedDuplicates = 0
  ) => {
    const { mergedRows, nextSavedIds, nextTglFakturMap } = buildKanvasMergedState(allPenjualan);
    setSavedRowIds(nextSavedIds);
    setTglFakturByDeliveryId(nextTglFakturMap);
    setRows(mergedRows);
    setHasSearched(true);

    // If user is currently in Edit mode, merge new rows into draftRows while keeping unsaved edits intact
    if (isEditing) {
      setDraftRows((prevDraft) => {
        const draftByDeliveryId = new Map(prevDraft.map((r) => [r.deliveryId, r]));
        return mergedRows.map((row) => draftByDeliveryId.get(row.deliveryId) ?? row);
      });
    }

    const dupInfo = skippedDuplicates > 0 ? ` (${skippedDuplicates} duplikat dilewati)` : '';
    const msg = `${addedItems.length} faktur kanvas (${selectedMuatan.kanvasCode}) ditambahkan ke Penjualan & siap disetor${dupInfo}.`;
    if (addedItems.length > 0) {
      const totalKanvas = addedItems.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
      void recordAuditLog({
        modul: 'Penjualan',
        aksi: addedItems.length > 1 ? 'IMPORT' : 'TAMBAH',
        referensi: `Kanvas ${selectedMuatan.kanvasCode || '-'} (${addedItems.length} faktur)`,
        ringkasanPerubahan: `Faktur kanvas ditambahkan via Setoran Pengantaran (PIC: ${selectedMuatan.pic}; Total: ${formatNominal(totalKanvas)})`,
      });
    }
    triggerLocalNotice(msg);
    onPenjualanUpdated?.(allPenjualan, msg);
  };

  // Search button: loads invoices for regular delivery OR dynamic Kanvas invoices from skppf_penjualan
  // merged with saved entries from skppf_setoran_pengantaran
  const handleSearchInvoices = () => {
    setIsEditing(false);
    setDraftRows([]);
    setResetDeliveryIds(new Set());
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedDeliveryIds(new Set());
    setSaveConflictMsg(null);
    setSaveErrorMsg(null);
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    markSynced();

    const savedList = loadSetoranPengantaranFromStorage();
    const savedIndex = buildSavedSetoranLookupIndex(savedList);

    const latestDeliveries = loadDeliveryFromStorage();
    const nextSavedIds = new Set<string>();
    const nextTglFakturMap: Record<string, string> = {};

    if (selectedMuatan.isKanvas && selectedMuatan.kanvasParentId) {
      const latestPenjualan = loadPenjualanFromStorage();
      const result = buildKanvasMergedState(latestPenjualan);
      setSavedRowIds(result.nextSavedIds);
      setTglFakturByDeliveryId(result.nextTglFakturMap);
      setRows(result.mergedRows);
      setHasSearched(true);
      return;
    }

    const matchedDeliveries = latestDeliveries.filter((dlv) => {
      if (isKanvasParentDelivery(dlv)) return false;
      const divisi = resolveDeliveryDivisi(dlv, divisiLookup);
      const key = makeMuatanGroupKey(
        dlv.tglMuat || '',
        dlv.pic || '-',
        dlv.dTeam || '-',
        dlv.rit || '-',
        divisi
      );
      return key === selectedMuatan.groupKey;
    });

    const nextDeliveryMeta: Record<string, DeliveryItem> = {};
    const activeTglSetor = normalizeDateISO(tglSetor) || getTodayISO();
    const usedSavedDeliveryIds = new Set<string>();
    const mergedRows: SetoranPengantaranItem[] = matchedDeliveries.map((dlv) => {
      const candidateSaved = savedIndex.findForDelivery(dlv);
      const saved =
        candidateSaved && !usedSavedDeliveryIds.has(candidateSaved.deliveryId)
          ? candidateSaved
          : undefined;
      if (saved) {
        usedSavedDeliveryIds.add(saved.deliveryId);
      }
      const divisi = resolveDeliveryDivisi(dlv, divisiLookup);
      nextTglFakturMap[dlv.id] = dlv.tglFaktur || '';
      nextDeliveryMeta[dlv.id] = dlv;
      const normDlvMuat = normalizeDateISO(dlv.tglMuat) || dlv.tglMuat;

      if (saved) {
        nextSavedIds.add(dlv.id);
        return {
          ...saved,
          deliveryId: dlv.id,
          tglSetor: normalizeDateISO(saved.tglSetor) || activeTglSetor,
          divisi,
          noRekap: dlv.noRekap,
          noFaktur: dlv.noFaktur,
          noTandaTerima: saved.noTandaTerima || saved.noTT || dlv.noTandaTerima,
          noTT: saved.noTT || saved.noTandaTerima || dlv.noTandaTerima,
          namaToko: dlv.namaToko,
          jumlah: Number(dlv.jumlah) || 0,
          tglMuat: normDlvMuat,
          pic: dlv.pic,
          dTeam: dlv.dTeam,
          rit: dlv.rit,
        };
      }

      return {
        id: generateId('sp'),
        deliveryId: dlv.id,
        tglSetor: activeTglSetor,
        tglMuat: normDlvMuat,
        pic: dlv.pic,
        dTeam: dlv.dTeam,
        rit: dlv.rit,
        divisi,
        noRekap: dlv.noRekap,
        noFaktur: dlv.noFaktur,
        noTandaTerima: dlv.noTandaTerima,
        noTT: dlv.noTandaTerima,
        namaToko: dlv.namaToko,
        jumlah: Number(dlv.jumlah) || 0,
        pending: 0,
        retur: 0,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        kas: '',
        ketPending: '',
      };
    });

    const { displayRows, displaySavedIds } = buildDisplaySetoranPengantaranRows({
      rawRows: mergedRows,
      deliveryMetaById: nextDeliveryMeta,
      savedRowIds: nextSavedIds,
      tandaTerimaList: loadTandaTerimaFromStorage(),
      allSavedSetoran: savedList,
      rekapMap: loadSetoranRekapMapFromStorage(),
    });

    setSavedRowIds(displaySavedIds);
    setTglFakturByDeliveryId(nextTglFakturMap);
    setDeliveryMetaById(nextDeliveryMeta);
    setRows(displayRows);
    setHasSearched(true);
  };

  const handleFakturMenyusulLinked = (result: LinkFakturMenyusulResult) => {
    setLinkTargetDelivery(null);
    triggerLocalNotice(result.summaryMessage);
    onDeliveryLinked?.(
      result.updatedDeliveries,
      result.updatedPenjualan,
      result.summaryMessage
    );
    handleSearchInvoices();
  };

  const activeRows = isEditing ? draftRows : rows;

  const isTableFiltered = filterSearch.trim() !== '';

  const visibleRows = useMemo(() => {
    const normalizedQuery = filterSearch.trim().toLowerCase();
    const filtered = activeRows.filter((row) => {
      if (normalizedQuery) {
        const namaToko = (row.namaToko || '').toLowerCase();
        const allStores = (row.allStoresLabel || '').toLowerCase();
        const noFaktur = (row.noFaktur || '').toLowerCase();
        const noTT = (row.noTandaTerima || '').toLowerCase();
        const noRekap = (row.noRekap || '').toLowerCase();
        const matchesMemberFaktur =
          row.memberFakturs?.some((f) => f.toLowerCase().includes(normalizedQuery)) ?? false;
        if (
          !namaToko.includes(normalizedQuery) &&
          !allStores.includes(normalizedQuery) &&
          !noFaktur.includes(normalizedQuery) &&
          !noTT.includes(normalizedQuery) &&
          !noRekap.includes(normalizedQuery) &&
          !matchesMemberFaktur
        ) {
          return false;
        }
      }
      return true;
    });
    return sortByNoRekapAndNoFaktur(filtered);
  }, [activeRows, filterSearch]);

  const visibleDeliveryIdSet = useMemo(
    () => new Set(visibleRows.map((r) => r.deliveryId)),
    [visibleRows]
  );

  const selectableVisibleIds = useMemo(
    () =>
      visibleRows
        .filter((r) => {
          const meta = deliveryMetaById[r.deliveryId];
          return !isFakturMenyusulDelivery(meta) && !isMergedDelivery(meta);
        })
        .map((r) => r.deliveryId),
    [visibleRows, deliveryMetaById]
  );

  const selectedVisibleCount = useMemo(
    () => selectableVisibleIds.filter((id) => selectedDeliveryIds.has(id)).length,
    [selectableVisibleIds, selectedDeliveryIds]
  );

  const isAllVisibleSelected =
    selectableVisibleIds.length > 0 && selectedVisibleCount === selectableVisibleIds.length;
  const isSomeVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < selectableVisibleIds.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = isSomeVisibleSelected;
    }
  }, [isSomeVisibleSelected]);

  const { selectedCount, selectedTotalNominal } = useMemo(() => {
    if (!isEditing || selectedDeliveryIds.size === 0) {
      return { selectedCount: 0, selectedTotalNominal: 0 };
    }
    let count = 0;
    let total = 0;
    draftRows.forEach((row) => {
      if (!selectedDeliveryIds.has(row.deliveryId)) return;
      const meta = deliveryMetaById[row.deliveryId];
      if (isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) return;
      count += 1;
      total += Number(row.jumlah) || 0;
    });
    return { selectedCount: count, selectedTotalNominal: total };
  }, [isEditing, selectedDeliveryIds, draftRows, deliveryMetaById]);

  const handleToggleSelectRow = (deliveryId: string) => {
    setSelectedDeliveryIds((prev) => {
      const next = new Set(prev);
      if (next.has(deliveryId)) next.delete(deliveryId);
      else next.add(deliveryId);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    if (selectableVisibleIds.length === 0) return;
    setSelectedDeliveryIds((prev) => {
      const next = new Set(prev);
      if (isAllVisibleSelected) {
        selectableVisibleIds.forEach((id) => next.delete(id));
      } else {
        selectableVisibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedDeliveryIds(new Set());
  };

  const handleResetTableFilters = () => {
    setFilterSearch('');
  };

  const totals = useMemo(() => {
    const acc = {
      jumlah: 0,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      saldo: 0,
    };
    visibleRows.forEach((row) => {
      acc.jumlah += Number(row.jumlah) || 0;
      acc.pending += Number(row.pending) || 0;
      acc.retur += Number(row.retur) || 0;
      acc.kredit += Number(row.kredit) || 0;
      acc.tunai += Number(row.tunai) || 0;
      acc.transfer += Number(row.transfer) || 0;
      acc.cek += Number(row.cek) || 0;
      acc.aje += Number(row.aje) || 0;
      acc.saldo += computeSetoranSaldo(row);
    });
    return acc;
  }, [visibleRows]);

  const handleStartEdit = () => {
    if (!hasSearched || rows.length === 0) return;
    setMasterKas(loadMasterKas());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    const latestMap = new Map<string, string>();
    loadSetoranPengantaranFromStorage().forEach((item) => {
      latestMap.set(item.deliveryId, fingerprintSetoranItem(item));
    });
    editBaselineRef.current = latestMap;
    setSaveConflictMsg(null);
    setSaveErrorMsg(null);
    markSynced();
    setDraftRows(sortByNoRekapAndNoFaktur(rows.map((r) => ({ ...r }))));
    setResetDeliveryIds(new Set());
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedDeliveryIds(new Set());
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftRows([]);
    setResetDeliveryIds(new Set());
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedDeliveryIds(new Set());
    setSaveConflictMsg(null);
    setSaveErrorMsg(null);
    markSynced();
    setIsEditing(false);
  };

  const handleSaveEdit = () => {
    setSaveErrorMsg(null);
    const fallbackDate = normalizeDateISO(tglSetor) || getTodayISO();
    const rowsToPersist: SetoranPengantaranItem[] = [];
    const rekapRecordsToPersist: SetoranRekapRecord[] = [];
    const rekapNoRekapsToClear: string[] = [];
    const persistedDisplayIds = new Set<string>();
    const persistedDisplayRows: DisplaySetoranPengantaranRow[] = [];

    const sanitizedDisplayRows: DisplaySetoranPengantaranRow[] = draftRows.map((row) => {
      const pending = Math.max(0, Math.round(Number(row.pending) || 0));
      const retur = Math.max(0, Math.round(Number(row.retur) || 0));
      const kredit = Math.max(0, Math.round(Number(row.kredit) || 0));
      const tunai = Math.max(0, Math.round(Number(row.tunai) || 0));
      const transfer = Math.max(0, Math.round(Number(row.transfer) || 0));
      const cek = Math.max(0, Math.round(Number(row.cek) || 0));
      const aje = Math.round(Number(row.aje) || 0);
      const cleanKas = String(row.kas ?? '').trim();
      const cleanKetPending = String(row.ketPending ?? '').trim();

      const dlvMeta = deliveryMetaById[row.deliveryId];
      const memberCrossMeta = row.memberDeliveryIds
        ?.map((id) => deliveryMetaById[id])
        .find((m) => m?.isLintasCabang);
      const effectiveDlvCross = dlvMeta?.isLintasCabang ? dlvMeta : memberCrossMeta;
      const isRowLintas = Boolean(
        isCrossBranchMuatan || row.isLintasCabang || effectiveDlvCross?.isLintasCabang
      );
      const effectiveCabangAsal =
        row.cabangAsal ||
        effectiveDlvCross?.cabangAsal ||
        (isCrossBranchMuatan ? selectedMuatan.cabang : undefined);
      const effectiveCabangPenyetor =
        homebaseCabang !== 'ALL'
          ? homebaseCabang
          : row.cabangPenyetor || effectiveDlvCross?.cabang || selectedMuatan.cabang;

      const sanitizedRow: DisplaySetoranPengantaranRow = {
        ...row,
        // Normalize Tgl Setor & Tgl Muat to strict YYYY-MM-DD on all persisted rows so Laporan Pengantaran always matches
        tglSetor: normalizeDateISO(row.tglSetor) || fallbackDate,
        tglMuat: normalizeDateISO(row.tglMuat || selectedMuatan.tglMuat),
        pic: row.pic || selectedMuatan.pic,
        dTeam: row.dTeam || selectedMuatan.dTeam,
        rit: row.rit || selectedMuatan.rit,
        pending,
        retur,
        kredit,
        tunai,
        transfer,
        cek,
        aje,
        kas: cleanKas,
        ketPending: cleanKetPending,
        cabang: row.cabang || effectiveDlvCross?.cabang || selectedMuatan.cabang,
        ...(isRowLintas
          ? {
              isLintasCabang: true,
              ...(effectiveCabangAsal ? { cabangAsal: effectiveCabangAsal } : {}),
              ...(effectiveCabangPenyetor ? { cabangPenyetor: effectiveCabangPenyetor } : {}),
            }
          : {}),
      };

      const hasAnyValue =
        pending !== 0 ||
        retur !== 0 ||
        kredit !== 0 ||
        tunai !== 0 ||
        transfer !== 0 ||
        cek !== 0 ||
        aje !== 0 ||
        cleanKas !== '' ||
        cleanKetPending !== '';
      const hasSavedMatch =
        savedRowIds.has(row.deliveryId) ||
        Boolean(row.rekapId && savedRowIds.has(row.rekapId)) ||
        Boolean(row.memberDeliveryIds?.some((id) => savedRowIds.has(id)));
      const shouldPersist =
        hasAnyValue || (hasSavedMatch && !resetDeliveryIds.has(row.deliveryId));

      if (row.isTTRekapGroup && row.memberRows && row.memberRows.length > 0) {
        const distributedMembers = distributeSetoranPengantaranToMembers(
          sanitizedRow,
          fallbackDate,
          selectedMuatan
        );
        const firstDistributed = distributedMembers[0];
        const canonicalRekapId =
          makeRekapRecordId(
            sanitizedRow.noRekap,
            sanitizedRow.noTT || sanitizedRow.noTandaTerima || sanitizedRow.noFaktur
          ) ||
          firstDistributed?.rekapId ||
          sanitizedRow.rekapId ||
          sanitizedRow.deliveryId;
        const syncedGroupRow: DisplaySetoranPengantaranRow = {
          ...sanitizedRow,
          isTTRekapGrouped: true,
          isRekapGroup: true,
          rekapId: canonicalRekapId,
          ttId: firstDistributed?.ttId || sanitizedRow.ttId,
          noTT: firstDistributed?.noTT || sanitizedRow.noTT || sanitizedRow.noTandaTerima,
          noTandaTerima:
            firstDistributed?.noTandaTerima || sanitizedRow.noTandaTerima || sanitizedRow.noTT,
          memberRows: distributedMembers,
        };
        if (shouldPersist) {
          rowsToPersist.push(...distributedMembers);
          rekapRecordsToPersist.push(
            buildSetoranRekapRecordFromDisplayRow(syncedGroupRow, fallbackDate, selectedMuatan)
          );
          persistedDisplayIds.add(row.deliveryId);
          persistedDisplayIds.add(canonicalRekapId);
          persistedDisplayRows.push(syncedGroupRow);
        } else if (resetDeliveryIds.has(row.deliveryId) && sanitizedRow.noRekap?.trim()) {
          rekapNoRekapsToClear.push(sanitizedRow.noRekap.trim());
        }
        return syncedGroupRow;
      }

      if (shouldPersist) {
        const storageRow: SetoranPengantaranItem = {
          id: sanitizedRow.id,
          deliveryId: sanitizedRow.deliveryId,
          tglSetor: sanitizedRow.tglSetor,
          tglMuat: sanitizedRow.tglMuat,
          pic: sanitizedRow.pic,
          dTeam: sanitizedRow.dTeam,
          rit: sanitizedRow.rit,
          divisi: sanitizedRow.divisi,
          noRekap: sanitizedRow.noRekap,
          noFaktur: sanitizedRow.noFaktur,
          namaToko: sanitizedRow.namaToko,
          jumlah: sanitizedRow.jumlah,
          pending: sanitizedRow.pending,
          retur: sanitizedRow.retur,
          kredit: sanitizedRow.kredit,
          tunai: sanitizedRow.tunai,
          transfer: sanitizedRow.transfer,
          cek: sanitizedRow.cek,
          aje: sanitizedRow.aje,
          kas: sanitizedRow.kas,
          ketPending: sanitizedRow.ketPending,
          ...(sanitizedRow.noTandaTerima ? { noTandaTerima: sanitizedRow.noTandaTerima } : {}),
          ...(sanitizedRow.noTT ? { noTT: sanitizedRow.noTT } : {}),
          ...(sanitizedRow.ttId ? { ttId: sanitizedRow.ttId } : {}),
          ...(sanitizedRow.rekapId ? { rekapId: sanitizedRow.rekapId } : {}),
          ...(sanitizedRow.isTTRekapGrouped ? { isTTRekapGrouped: true } : {}),
          ...(sanitizedRow.isRekapGroup ? { isRekapGroup: true } : {}),
          ...(sanitizedRow.noFakturList && sanitizedRow.noFakturList.length > 0
            ? { noFakturList: sanitizedRow.noFakturList }
            : {}),
          ...(sanitizedRow.import_batch_id ? { import_batch_id: sanitizedRow.import_batch_id } : {}),
          ...(sanitizedRow.cabang ? { cabang: sanitizedRow.cabang } : {}),
          ...(sanitizedRow.isLintasCabang ? { isLintasCabang: true } : {}),
          ...(sanitizedRow.cabangAsal ? { cabangAsal: sanitizedRow.cabangAsal } : {}),
          ...(sanitizedRow.cabangPenyetor ? { cabangPenyetor: sanitizedRow.cabangPenyetor } : {}),
        };
        rowsToPersist.push(storageRow);
        persistedDisplayIds.add(row.deliveryId);
        persistedDisplayRows.push(sanitizedRow);
      }

      return sanitizedRow;
    });

    // Validasi sisa saldo / konflik terbaru sebelum menyimpan (anti double-setor antar PC/cabang)
    if (rowsToPersist.length > 0) {
      const latestSavedMap = new Map<string, SetoranPengantaranItem>();
      loadSetoranPengantaranFromStorage().forEach((item) => {
        latestSavedMap.set(item.deliveryId, item);
      });
      const conflictedFakturs: string[] = [];
      for (const candidate of rowsToPersist) {
        if (resetDeliveryIds.has(candidate.deliveryId)) continue;
        const baselineFp = editBaselineRef.current.get(candidate.deliveryId) ?? 'NONE';
        const latestFp = fingerprintSetoranItem(latestSavedMap.get(candidate.deliveryId));
        if (baselineFp !== latestFp) {
          conflictedFakturs.push(candidate.noFaktur || candidate.deliveryId);
        }
      }
      if (conflictedFakturs.length > 0) {
        const preview = conflictedFakturs.slice(0, 3).join(', ');
        const more = conflictedFakturs.length > 3 ? ` (+${conflictedFakturs.length - 3} lainnya)` : '';
        setSaveConflictMsg(
          `Penyimpanan dibatalkan otomatis: ${conflictedFakturs.length} faktur (${preview}${more}) baru saja diperbarui oleh komputer/cabang lain. Klik "Muat Ulang Data Form" untuk menarik sisa saldo terbaru agar tidak terjadi pelunasan ganda.`
        );
        return;
      }
    }

    // Simpan secara terverifikasi (memori otoritatif + localStorage quota-safe + IndexedDB mirror)
    let allSaved: SetoranPengantaranItem[] = loadSetoranPengantaranFromStorage();
    if (rowsToPersist.length > 0) {
      const saveRes = upsertSetoranPengantaranRowsVerified(rowsToPersist);
      if (!saveRes.ok) {
        setSaveErrorMsg(
          saveRes.errorMessage ||
            'Gagal menyimpan data Setoran Pengantaran ke penyimpanan perangkat. Data belum disimpan — silakan coba klik Save kembali.'
        );
        return;
      }
      allSaved = saveRes.data;
    }

    if (rekapRecordsToPersist.length > 0) {
      const rekapRes = upsertSetoranRekapRecordsVerified(rekapRecordsToPersist);
      if (!rekapRes.ok) {
        setSaveErrorMsg(
          rekapRes.errorMessage ||
            'Gagal menyimpan data Rekap Gabungan Setoran Pengantaran. Data belum tersimpan penuh — silakan coba klik Save kembali.'
        );
        return;
      }
    }

    if (rekapNoRekapsToClear.length > 0) {
      deleteSetoranRekapRecords({
        noRekaps: rekapNoRekapsToClear,
        muatan: selectedMuatan,
      });
    }

    // Verifikasi read-back langsung dari penyimpanan sebelum menutup Mode Edit
    const verifiedAllSaved = loadSetoranPengantaranFromStorage();
    if (rowsToPersist.length > 0) {
      const verifiedByDeliveryId = new Map(verifiedAllSaved.map((item) => [item.deliveryId, item]));
      const missingCount = rowsToPersist.filter((r) => !verifiedByDeliveryId.has(r.deliveryId)).length;
      if (missingCount > 0) {
        setSaveErrorMsg(
          `Verifikasi penyimpanan gagal: ${missingCount} baris faktur tidak ditemukan setelah disimpan. Periksa ruang penyimpanan browser lalu klik Save ulang.`
        );
        return;
      }
      allSaved = verifiedAllSaved;
    }

    if (rekapRecordsToPersist.length > 0) {
      const verifiedRekapMap = loadSetoranRekapMapFromStorage();
      const missingRekap = rekapRecordsToPersist.filter((rec) => !verifiedRekapMap[rec.entryKey]).length;
      if (missingRekap > 0) {
        setSaveErrorMsg(
          `Verifikasi penyimpanan gagal: ${missingRekap} baris Rekap Gabungan tidak ditemukan setelah disimpan. Silakan klik Save ulang.`
        );
        return;
      }
    }

    if (rowsToPersist.length > 0 || rekapRecordsToPersist.length > 0 || rekapNoRekapsToClear.length > 0) {
      void flushSetoranPengantaranToCloud().then((cloudRes) => {
        if (!cloudRes.ok && cloudRes.errorMessage) {
          setSaveErrorMsg(
            `Data tersimpan di perangkat lokal, namun sinkronisasi cloud gagal: ${cloudRes.errorMessage}`
          );
        }
      });
    }

    if (persistedDisplayRows.length > 0) {
      diffAndLogRecordList({
        modul: 'Setoran Pengantaran',
        beforeItems: rows.filter((r) => persistedDisplayIds.has(r.deliveryId)),
        afterItems: persistedDisplayRows,
        getId: (r) => r.deliveryId,
        getReferensi: (r) => {
          const crossTag = r.isLintasCabang
            ? ` [Setoran Lintas Cabang ${r.cabangAsal || selectedMuatan.cabang}→${r.cabangPenyetor || homebaseCabang}]`
            : '';
          return r.isTTRekapGroup
            ? `${r.noTandaTerima || r.noFaktur} (${r.fakturCount || r.memberFakturs?.length || 1} Faktur Rekap · ${r.namaToko})${crossTag}`
            : `${r.noFaktur} (${r.namaToko})${crossTag}`;
        },
        fields: SETORAN_PENGANTARAN_AUDIT_FIELDS,
      });
    }

    // Sinkronkan status Delivery secara otomatis (Pending / Siap Muat Ulang, Selesai, Dalam Pengantaran)
    syncDeliveryStatusesFromSetoran(allSaved);

    // Perbarui baseline edit agar pengeditan berikutnya langsung selaras dengan data tersimpan
    const nextBaseline = new Map<string, string>();
    allSaved.forEach((item) => {
      nextBaseline.set(item.deliveryId, fingerprintSetoranItem(item));
    });
    editBaselineRef.current = nextBaseline;

    const nextSavedIds = new Set(savedRowIds);
    resetDeliveryIds.forEach((id) => nextSavedIds.delete(id));
    persistedDisplayIds.forEach((id) => nextSavedIds.add(id));
    setSavedRowIds(nextSavedIds);

    setRows(sanitizedDisplayRows);
    setDraftRows([]);
    setResetDeliveryIds(new Set());
    setSmartTunaiIds(new Set());
    setManualKasIds(new Set());
    setSelectedDeliveryIds(new Set());
    setSaveConflictMsg(null);
    markSynced();
    setIsEditing(false);
    onSaved(allSaved, rowsToPersist.length);
    const hasGroupedPersisted = persistedDisplayRows.some((r) => r.isTTRekapGroup);
    triggerLocalNotice(
      hasGroupedPersisted
        ? `Pelunasan ${persistedDisplayRows.length} baris (${rowsToPersist.length} faktur induk) berhasil disimpan & disinkronkan.`
        : `Pelunasan ${rowsToPersist.length} faktur berhasil disimpan.`
    );
  };

  const handleResetRowSetoran = (targetRow: DisplaySetoranPengantaranRow) => {
    if (!canDeleteData) return;
    const idSet = new Set<string>([targetRow.deliveryId]);
    const rekapIds: string[] = [];
    const noRekaps: string[] = [];
    if (targetRow.rekapId) {
      idSet.add(targetRow.rekapId);
      rekapIds.push(targetRow.rekapId);
    }
    const canonicalRekapId = makeRekapRecordId(
      targetRow.noRekap,
      targetRow.noTT || targetRow.noTandaTerima || targetRow.noFaktur
    );
    if (canonicalRekapId) {
      idSet.add(canonicalRekapId);
      rekapIds.push(canonicalRekapId);
    }
    if (targetRow.isTTRekapGroup && targetRow.noRekap?.trim() && targetRow.noRekap.trim() !== '-') {
      noRekaps.push(targetRow.noRekap.trim());
    }
    if (targetRow.isTTRekapGroup && targetRow.memberDeliveryIds?.length) {
      targetRow.memberDeliveryIds.forEach((id) => idSet.add(id));
    }
    const idsToDelete = Array.from(idSet);
    const { remaining } = deleteSetoranPengantaranByDeliveryIds(idsToDelete, {
      rekapIds,
      noRekaps,
      muatan: {
        tglMuat: targetRow.tglMuat || selectedMuatan.tglMuat,
        pic: targetRow.pic || selectedMuatan.pic,
        dTeam: targetRow.dTeam || selectedMuatan.dTeam,
        rit: targetRow.rit || selectedMuatan.rit,
      },
    });
    void flushSetoranPengantaranToCloud();
    syncDeliveryStatusesFromSetoran(remaining);

    // Sync edit baseline so re-entering values after reset never triggers a false save conflict
    idsToDelete.forEach((id) => {
      editBaselineRef.current.set(id, 'NONE');
    });

    const zeroedMemberRows = targetRow.memberRows?.map((m) => ({
      ...m,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      kas: '',
      ketPending: '',
    }));

    const zeroedRow: DisplaySetoranPengantaranRow = {
      ...targetRow,
      pending: 0,
      retur: 0,
      kredit: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      kas: '',
      ketPending: '',
      ...(zeroedMemberRows ? { memberRows: zeroedMemberRows } : {}),
    };

    setDraftRows((prev) =>
      prev.map((row) => (row.deliveryId === targetRow.deliveryId ? zeroedRow : row))
    );
    setRows((prev) =>
      prev.map((row) => (row.deliveryId === targetRow.deliveryId ? zeroedRow : row))
    );
    setSavedRowIds((prev) => {
      const next = new Set(prev);
      idsToDelete.forEach((id) => next.delete(id));
      return next;
    });
    setResetDeliveryIds((prev) => {
      const next = new Set(prev);
      idsToDelete.forEach((id) => next.add(id));
      return next;
    });
    setSmartTunaiIds((prev) => {
      if (!prev.has(targetRow.deliveryId)) return prev;
      const next = new Set(prev);
      next.delete(targetRow.deliveryId);
      return next;
    });
    setManualKasIds((prev) => {
      if (!prev.has(targetRow.deliveryId)) return prev;
      const next = new Set(prev);
      next.delete(targetRow.deliveryId);
      return next;
    });

    const prevDetails = [
      targetRow.pending ? `Pending: ${formatNominal(targetRow.pending)}` : '',
      targetRow.retur ? `Retur: ${formatNominal(targetRow.retur)}` : '',
      targetRow.kredit ? `Kredit: ${formatNominal(targetRow.kredit)}` : '',
      targetRow.tunai ? `Tunai: ${formatNominal(targetRow.tunai)}` : '',
      targetRow.transfer ? `Transfer: ${formatNominal(targetRow.transfer)}` : '',
      targetRow.cek ? `Cek: ${formatNominal(targetRow.cek)}` : '',
      targetRow.aje ? `Aje: ${formatNominal(targetRow.aje)}` : '',
    ]
      .filter(Boolean)
      .join('; ');
    const memberCount = targetRow.memberDeliveryIds?.length || targetRow.fakturCount || 1;
    void recordAuditLog({
      modul: 'Setoran Pengantaran',
      aksi: 'HAPUS',
      referensi: targetRow.isTTRekapGroup
        ? `${targetRow.noTandaTerima || targetRow.noFaktur} (${memberCount} Faktur Rekap · ${targetRow.namaToko})`
        : `${targetRow.noFaktur} (${targetRow.namaToko})`,
      ringkasanPerubahan: `Setoran direset ke 0${prevDetails ? ` (Sebelumnya: ${prevDetails})` : ''}`,
    });

    const msg = targetRow.isTTRekapGroup
      ? `Setoran Tanda Terima Rekap ${targetRow.noTandaTerima || targetRow.noFaktur} (${memberCount} faktur) dihapus & direset ke 0 (Saldo kembali Rp ${formatNominal(targetRow.jumlah)}).`
      : `Setoran faktur ${targetRow.noFaktur} dihapus & direset ke 0 (Saldo kembali Rp ${formatNominal(targetRow.jumlah)}).`;
    triggerLocalNotice(msg);
    onSetoranDeleted?.(remaining, msg);
  };

  const markRowModified = (deliveryId: string) => {
    const matched = draftRows.find((r) => r.deliveryId === deliveryId);
    const idsToClear = [deliveryId];
    if (matched?.rekapId) idsToClear.push(matched.rekapId);
    if (matched?.memberDeliveryIds?.length) {
      idsToClear.push(...matched.memberDeliveryIds);
    }
    setResetDeliveryIds((prev) => {
      if (!idsToClear.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      idsToClear.forEach((id) => next.delete(id));
      return next;
    });
  };

  const handleNumericChange = (
    deliveryId: string,
    field: SetoranNumericField,
    rawValue: string
  ) => {
    const parsed = Math.round(Number(rawValue) || 0);
    const num = field === 'aje' ? parsed : Math.max(0, parsed);
    markRowModified(deliveryId);

    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        if (!prev.has(deliveryId)) return prev;
        const next = new Set(prev);
        next.delete(deliveryId);
        return next;
      });
    }

    const isExceptionField =
      field === 'pending' ||
      field === 'retur' ||
      field === 'kredit' ||
      field === 'transfer' ||
      field === 'cek';
    const isSmartRow = smartTunaiIds.has(deliveryId);

    const fallbackDate = normalizeDateISO(tglSetor) || getTodayISO();

    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.deliveryId !== deliveryId) return row;
        const nextRow: DisplaySetoranPengantaranRow = {
          ...row,
          [field]: num,
          tglSetor: normalizeDateISO(row.tglSetor) || fallbackDate,
        };

        if (isExceptionField) {
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
          const oldSaldo = computeSetoranSaldo(row);

          if (isSmartRow) {
            const otherSum =
              (Number(nextRow.pending) || 0) +
              (Number(nextRow.retur) || 0) +
              (Number(nextRow.kredit) || 0) +
              (Number(nextRow.transfer) || 0) +
              (Number(nextRow.cek) || 0) +
              (Number(nextRow.aje) || 0);
            nextRow.tunai = Math.max(0, (Number(row.jumlah) || 0) - otherSum);
          } else if (oldSaldo === 0 && oldTunai > 0 && num > oldVal) {
            nextRow.tunai = Math.max(0, oldTunai - (num - oldVal));
          }
        }

        nextRow.kas = resolveAutoKasValue({
          divisi: nextRow.divisi,
          tunai: Number(nextRow.tunai) || 0,
          transfer: Number(nextRow.transfer) || 0,
          cek: Number(nextRow.cek) || 0,
          currentKas: nextRow.kas,
          isManualKas: manualKasIds.has(deliveryId),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: activeWilayah,
          allowedKas: allowedKasList,
        });

        return nextRow;
      })
    );
  };

  // Double-click on Tunai or Kredit auto-fills remaining Saldo
  const handleAutoFillSaldo = (deliveryId: string, targetField: 'tunai' | 'kredit') => {
    if (!isEditing) return;
    markRowModified(deliveryId);
    if (targetField === 'tunai') {
      setSmartTunaiIds((prev) => {
        const next = new Set(prev);
        next.add(deliveryId);
        return next;
      });
    }
    const fallbackDate = normalizeDateISO(tglSetor) || getTodayISO();
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.deliveryId !== deliveryId) return row;
        const currentSaldo = computeSetoranSaldo(row);
        const nextVal = Math.max(0, (Number(row[targetField]) || 0) + currentSaldo);
        const nextRow: DisplaySetoranPengantaranRow = {
          ...row,
          [targetField]: nextVal,
          tglSetor: normalizeDateISO(row.tglSetor) || fallbackDate,
        };
        nextRow.kas = resolveAutoKasValue({
          divisi: nextRow.divisi,
          tunai: Number(nextRow.tunai) || 0,
          transfer: Number(nextRow.transfer) || 0,
          cek: Number(nextRow.cek) || 0,
          currentKas: nextRow.kas,
          isManualKas: manualKasIds.has(deliveryId),
          defaultKasMap: divisiDefaultKasMap,
          wilayah: activeWilayah,
          allowedKas: allowedKasList,
        });
        return nextRow;
      })
    );
  };

  const getBulkAllocationPreview = () => {
    let eligibleCount = 0;
    let totalSaldo = 0;
    const defaultKasSet = new Set<string>();

    visibleRows.forEach((row) => {
      const meta = deliveryMetaById[row.deliveryId];
      if (isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) return;
      const sisa = computeSetoranSaldo(row);
      if (sisa > 0) {
        eligibleCount += 1;
        totalSaldo += sisa;
        const mapped = getDefaultKasForDivisi(row.divisi, divisiDefaultKasMap, activeWilayah);
        if (mapped && (allowedKasList.length === 0 || allowedKasList.includes(mapped))) {
          defaultKasSet.add(mapped);
        }
      }
    });

    const resolvedDate = tglSetor || getTodayISO();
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
      defaultDateLabel: formatDateDDMMYYYY(resolvedDate),
    };
  };

  const handleBulkAllocateTarget = (target: BulkSettlementTarget) => {
    if (!isEditing || visibleRows.length === 0) return;
    const targetField = target as SetoranNumericField;
    const fallbackDate = normalizeDateISO(tglSetor) || getTodayISO();

    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);
    const modifiedIds = new Set<string>();

    const updated = draftRows.map((row) => {
      if (!visibleDeliveryIdSet.has(row.deliveryId)) {
        return row;
      }
      const meta = deliveryMetaById[row.deliveryId];
      if (isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) {
        return row;
      }
      const currentSaldo = computeSetoranSaldo(row);
      if (currentSaldo <= 0) {
        if (target === 'tunai' && (Number(row.tunai) || 0) > 0 && currentSaldo === 0) {
          nextSmart.add(row.deliveryId);
        }
        return row;
      }

      filledCount += 1;
      modifiedIds.add(row.deliveryId);
      if (target === 'tunai') {
        nextSmart.add(row.deliveryId);
      }

      const nextRow: DisplaySetoranPengantaranRow = {
        ...row,
        [targetField]: Math.max(0, (Number(row[targetField]) || 0) + currentSaldo),
        tglSetor: normalizeDateISO(row.tglSetor) || fallbackDate,
      };

      nextRow.kas = resolveAutoKasValue({
        divisi: nextRow.divisi,
        tunai: Number(nextRow.tunai) || 0,
        transfer: Number(nextRow.transfer) || 0,
        cek: Number(nextRow.cek) || 0,
        currentKas: nextRow.kas,
        isManualKas: manualKasIds.has(row.deliveryId),
        defaultKasMap: divisiDefaultKasMap,
        fallbackKas: bulkKasValue,
        wilayah: activeWilayah,
        allowedKas: allowedKasList,
      });

      return nextRow;
    });

    if (modifiedIds.size > 0) {
      setResetDeliveryIds((prev) => {
        const next = new Set(prev);
        modifiedIds.forEach((id) => next.delete(id));
        return next;
      });
    }
    setSmartTunaiIds(nextSmart);
    setDraftRows(updated);

    const optLabel =
      PENGANTARAN_BULK_OPTIONS.find((o) => o.key === target)?.shortLabel ?? target;
    const scopeLabel = isTableFiltered ? ' pada filter aktif' : '';
    triggerLocalNotice(
      filledCount > 0
        ? `Draft diperbarui: ${filledCount} faktur${scopeLabel} dialokasikan ke ${optLabel} (Saldo = 0). Klik Save untuk menyimpan permanen.`
        : `Seluruh faktur${scopeLabel} sudah tidak memiliki sisa Saldo.`
    );
  };

  const handleBulkResetZero = () => {
    if (!isEditing || visibleRows.length === 0) return;
    setSmartTunaiIds((prev) => {
      const next = new Set(prev);
      visibleDeliveryIdSet.forEach((id) => next.delete(id));
      return next;
    });
    setDraftRows((prev) =>
      prev.map((row) =>
        visibleDeliveryIdSet.has(row.deliveryId)
          ? {
              ...row,
              pending: 0,
              retur: 0,
              kredit: 0,
              tunai: 0,
              transfer: 0,
              cek: 0,
              aje: 0,
              kas: manualKasIds.has(row.deliveryId) ? row.kas : '',
            }
          : row
      )
    );
    const scopeLabel = isTableFiltered ? ' pada filter aktif' : '';
    triggerLocalNotice(
      `Nominal pelunasan (${visibleRows.length} faktur${scopeLabel}) direset ke 0.`
    );
  };

  const handleTextFieldChange = (
    deliveryId: string,
    field: 'kas' | 'ketPending' | 'tglSetor',
    value: string
  ) => {
    markRowModified(deliveryId);
    if (field === 'kas') {
      setManualKasIds((prev) => {
        const next = new Set(prev);
        if (value.trim()) next.add(deliveryId);
        else next.delete(deliveryId);
        return next;
      });
    }
    const nextVal = field === 'tglSetor' ? normalizeDateISO(value) || value : value;
    setDraftRows((prev) =>
      prev.map((row) => (row.deliveryId === deliveryId ? { ...row, [field]: nextVal } : row))
    );
  };

  const bulkKasValue = useMemo(() => {
    if (!isEditing || visibleRows.length === 0) return '';
    const firstKas = (visibleRows[0].kas || '').trim();
    if (!firstKas) return '';
    const allSame = visibleRows.every((row) => (row.kas || '').trim() === firstKas);
    return allSame ? firstKas : '';
  }, [isEditing, visibleRows]);

  const handleBulkSetKas = (selectedKas: string) => {
    if (!isEditing || !selectedKas || visibleRows.length === 0) return;
    const hasEmptyKasRows = visibleRows.some((row) => !(row.kas || '').trim());
    const hasPreservedSavedKas =
      selectedMuatan.isKanvas &&
      hasEmptyKasRows &&
      visibleRows.some((row) => savedRowIds.has(row.deliveryId) && (row.kas || '').trim() !== '');

    if (hasPreservedSavedKas) {
      let filledCount = 0;
      const updatedManualIds: string[] = [];
      setDraftRows((prev) =>
        prev.map((row) => {
          if (!visibleDeliveryIdSet.has(row.deliveryId)) return row;
          if (savedRowIds.has(row.deliveryId) && (row.kas || '').trim() !== '') {
            return row;
          }
          filledCount += 1;
          updatedManualIds.push(row.deliveryId);
          return { ...row, kas: selectedKas };
        })
      );
      setManualKasIds((prev) => {
        const next = new Set(prev);
        updatedManualIds.forEach((id) => next.add(id));
        return next;
      });
      triggerLocalNotice(
        `Kas untuk ${filledCount} faktur baru/kosong diisi "${selectedKas}" (Kas faktur tersimpan sebelumnya tetap utuh).`
      );
      return;
    }

    setResetDeliveryIds((prev) => {
      const next = new Set(prev);
      visibleDeliveryIdSet.forEach((id) => next.delete(id));
      return next;
    });
    setManualKasIds((prev) => {
      const next = new Set(prev);
      visibleDeliveryIdSet.forEach((id) => next.add(id));
      return next;
    });
    setDraftRows((prev) =>
      prev.map((row) =>
        visibleDeliveryIdSet.has(row.deliveryId) ? { ...row, kas: selectedKas } : row
      )
    );
    const scopeLabel = isTableFiltered ? ' pada filter aktif' : '';
    triggerLocalNotice(
      `Kas ${visibleRows.length} faktur${scopeLabel} diisi menjadi "${selectedKas}".`
    );
  };

  const handleMoveSelectedRows = (target: SelectedBulkMoveTarget) => {
    if (!isEditing || selectedDeliveryIds.size === 0) return;

    const fallbackDate = normalizeDateISO(tglSetor) || getTodayISO();

    let affectedCount = 0;
    const modifiedIds = new Set<string>();
    const nextSmart = new Set(smartTunaiIds);
    const nextManual = new Set(manualKasIds);

    const updated = draftRows.map((row) => {
      if (!selectedDeliveryIds.has(row.deliveryId)) return row;
      const meta = deliveryMetaById[row.deliveryId];
      if (isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) return row;

      affectedCount += 1;
      modifiedIds.add(row.deliveryId);

      if (target === 'reset') {
        nextSmart.delete(row.deliveryId);
        nextManual.delete(row.deliveryId);
        return {
          ...row,
          pending: 0,
          retur: 0,
          kredit: 0,
          tunai: 0,
          transfer: 0,
          cek: 0,
          aje: 0,
          kas: '',
        };
      }

      const existingRetur = Math.max(0, Math.round(Number(row.retur) || 0));
      const baseTotal = Math.max(0, Math.round(Number(row.jumlah) || 0));
      const moveAmount =
        target === 'aje' ? baseTotal - existingRetur : Math.max(0, baseTotal - existingRetur);

      if (target === 'tunai') nextSmart.add(row.deliveryId);
      else nextSmart.delete(row.deliveryId);

      const nextRow: DisplaySetoranPengantaranRow = {
        ...row,
        pending: 0,
        retur: existingRetur,
        kredit: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        [target]: moveAmount,
        tglSetor: normalizeDateISO(row.tglSetor) || fallbackDate,
      };

      // Only real cash targets (Tunai/Transfer/Cek) receive auto Kas; Pending/Kredit/Aje stay empty unless manually set
      nextRow.kas = resolveAutoKasValue({
        divisi: nextRow.divisi,
        tunai: Number(nextRow.tunai) || 0,
        transfer: Number(nextRow.transfer) || 0,
        cek: Number(nextRow.cek) || 0,
        currentKas: nextRow.kas,
        isManualKas: nextManual.has(row.deliveryId),
        defaultKasMap: divisiDefaultKasMap,
        fallbackKas: bulkKasValue,
        wilayah: activeWilayah,
        allowedKas: allowedKasList,
      });

      return nextRow;
    });

    if (modifiedIds.size > 0) {
      setResetDeliveryIds((prev) => {
        const next = new Set(prev);
        modifiedIds.forEach((id) => next.delete(id));
        return next;
      });
    }
    setSmartTunaiIds(nextSmart);
    setManualKasIds(nextManual);
    setDraftRows(updated);

    const labelMap: Record<SelectedBulkMoveTarget, string> = {
      tunai: 'Tunai',
      transfer: 'Transfer (TF)',
      kredit: 'Kredit',
      cek: 'Cek',
      pending: 'Pending',
      aje: 'Aje',
      reset: '0 (Reset)',
    };
    triggerLocalNotice(
      target === 'reset'
        ? `${affectedCount} faktur terpilih dikosongkan ke 0. Klik Save untuk menyimpan permanen.`
        : `${affectedCount} faktur terpilih dipindahkan ke ${labelMap[target]} (Saldo = 0). Klik Save untuk menyimpan permanen.`
    );
  };

  const handleSetKasSelectedRows = (selectedKas: string) => {
    if (!isEditing || selectedDeliveryIds.size === 0) return;

    let affectedCount = 0;
    const modifiedIds = new Set<string>();

    setDraftRows((prev) =>
      prev.map((row) => {
        if (!selectedDeliveryIds.has(row.deliveryId)) return row;
        const meta = deliveryMetaById[row.deliveryId];
        if (isFakturMenyusulDelivery(meta) || isMergedDelivery(meta)) return row;
        affectedCount += 1;
        modifiedIds.add(row.deliveryId);
        return { ...row, kas: selectedKas };
      })
    );

    if (modifiedIds.size > 0) {
      setResetDeliveryIds((prev) => {
        const next = new Set(prev);
        modifiedIds.forEach((id) => next.delete(id));
        return next;
      });
      setManualKasIds((prev) => {
        const next = new Set(prev);
        modifiedIds.forEach((id) => {
          if (selectedKas.trim()) next.add(id);
          else next.delete(id);
        });
        return next;
      });
    }

    triggerLocalNotice(
      selectedKas
        ? `Kas ${affectedCount} faktur terpilih diubah menjadi "${selectedKas}". Klik Save untuk menyimpan permanen.`
        : `Kas ${affectedCount} faktur terpilih dikosongkan (-). Klik Save untuk menyimpan permanen.`
    );
  };

  const handleExportDetail = () => {
    if (!hasSearched || visibleRows.length === 0) return;
    exportSetoranPengantaranToExcel(visibleRows, {
      tglSetor: tglSetor || getTodayISO(),
      tglMuat: selectedMuatan.tglMuat,
      pic: selectedMuatan.pic,
      dTeam: selectedMuatan.dTeam,
      rit: selectedMuatan.rit,
      divisi: selectedMuatan.divisi,
    });
    triggerLocalNotice(`${visibleRows.length} rincian faktur diexport ke Excel.`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full bg-white min-w-0">
      {/* Top Bar Panel Kanan */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-slate-900 truncate">
              Pelunasan Faktur — {selectedMuatan.pic}
            </h3>
            {selectedMuatan.isKanvas && selectedMuatan.kanvasCode && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
                KANVAS · {selectedMuatan.kanvasCode}
              </span>
            )}
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap ${
                selectedMuatan.cabang === 'MW'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-sky-50 text-sky-800 border-sky-200'
              }`}
            >
              {formatCabangShortLabel(selectedMuatan.cabang)}
            </span>
            {(isCrossBranchMuatan || selectedMuatan.hasLintasCabang) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
                <ArrowLeftRight className="w-3 h-3" />
                Setoran Lintas Cabang
              </span>
            )}
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap ${
                selectedMuatan.status === 'Selesai'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : selectedMuatan.status === 'Selesai (Ada Pending)'
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {selectedMuatan.status}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
            {selectedMuatan.invoiceCount} faktur
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Muatan Rp {formatNominal(selectedMuatan.totalMuatan)}
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span
              className={
                selectedMuatan.saldo <= 0
                  ? 'text-emerald-700 font-semibold'
                  : 'text-red-700 font-semibold'
              }
            >
              Saldo Rp {formatNominal(selectedMuatan.saldo)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {localNotice && (
            <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {localNotice}
            </span>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            title={isExpanded ? 'Kembali ke tampilan 2 panel' : 'Perluas panel pelunasan'}
            className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
          >
            {isExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-slate-500" />
                2 Panel
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                Perluas
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel pelunasan"
            title="Tutup panel"
            className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body Panel Kanan */}
      <div className="flex-1 flex flex-col min-h-0 p-3.5 sm:p-4 space-y-3 overflow-y-auto">
        <BackgroundSyncBanner
          show={isEditing && hasBackgroundUpdate}
          onReload={() => {
            setSaveConflictMsg(null);
            handleSearchInvoices();
          }}
          onDismiss={markSynced}
        />

        {saveConflictMsg && (
          <div className="px-3.5 py-2.5 rounded-md border border-red-300 bg-red-50 text-red-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-start gap-2 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <span>{saveConflictMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSaveConflictMsg(null);
                handleSearchInvoices();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer whitespace-nowrap"
            >
              Muat Ulang Data Form
            </button>
          </div>
        )}

        {saveErrorMsg && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-md border border-red-300 bg-red-50 text-red-900 flex flex-wrap items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-start gap-2 text-xs leading-relaxed font-medium">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <span>{saveErrorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSaveErrorMsg(null)}
              aria-label="Tutup pesan error"
              className="inline-flex items-center justify-center w-6 h-6 rounded text-red-700 hover:bg-red-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4 Kotak Informasi Otomatis di Panel Kanan */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
          {/* 1. Tgl Setor (Editable untuk Administrator & Admin Staf) */}
          <div
            className={`border rounded-md px-3 py-2 ${
              canEditOperational ? 'border-slate-300 bg-white' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <label
              htmlFor="detail-tgl-setor"
              className="block text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-1"
            >
              Tgl Setor
            </label>
            {canEditOperational ? (
              <input
                id="detail-tgl-setor"
                type="date"
                value={tglSetor}
                onChange={(e) => handleHeaderTglSetorChange(e.target.value)}
                className="w-full text-xs sm:text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            ) : (
              <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 py-0.5">
                {tglSetor ? formatDateDDMMYYYY(tglSetor) : '-'}
              </div>
            )}
          </div>

          {/* 2. Tgl Muat (Read-only otomatis) */}
          <div className="border border-slate-200 rounded-md bg-slate-50 px-3 py-2">
            <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Tgl Muat
            </span>
            <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 py-0.5">
              {selectedMuatan.tglMuat ? formatDateDDMMYYYY(selectedMuatan.tglMuat) : '-'}
            </div>
          </div>

          {/* 3. Pic (Read-only otomatis) */}
          <div className="border border-slate-200 rounded-md bg-slate-50 px-3 py-2">
            <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              Pic
            </span>
            <div className="text-sm font-semibold text-slate-900 py-0.5 truncate" title={selectedMuatan.pic}>
              {selectedMuatan.pic}
            </div>
          </div>

          {/* 4. D Team (+ info Rit & Divisi) */}
          <div className="border border-slate-200 rounded-md bg-slate-50 px-3 py-2">
            <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
              D Team
            </span>
            <div className="text-sm font-semibold text-slate-900 truncate" title={selectedMuatan.dTeam}>
              {selectedMuatan.dTeam}
            </div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5">
              {selectedMuatan.rit} · {selectedMuatan.divisi}
            </div>
          </div>
        </div>

        {/* Baris Tombol Aksi Panel Kanan ("Search" di kiri, "Set Semua Kas" & "Edit | Save" di kanan) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-slate-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSearchInvoices}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              Search
            </button>

            {canEditOperational && selectedMuatan.isKanvas && selectedMuatan.kanvasCode && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAddKanvasModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Faktur Kanvas
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportKanvasModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Faktur Kanvas (Excel)
                </button>
              </>
            )}

            {hasSearched && activeRows.length > 0 && (
              <>
                {/* Kotak Pencarian Nama Toko / No Faktur / No Rekap */}
                <div className="relative inline-flex items-center">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={filterSearch}
                    onChange={(e) => setFilterSearch(e.target.value)}
                    placeholder="Cari Nama Toko / No Faktur..."
                    aria-label="Cari Nama Toko, No Faktur, atau No Rekap"
                    className={`w-48 sm:w-56 pl-7 pr-7 py-1.5 text-xs rounded-md border placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                      filterSearch.trim()
                        ? 'bg-blue-50/70 border-blue-400 text-slate-900 font-medium'
                        : 'bg-white border-slate-300 text-slate-800 hover:border-slate-400'
                    }`}
                  />
                  {filterSearch && (
                    <button
                      type="button"
                      onClick={() => setFilterSearch('')}
                      aria-label="Hapus teks pencarian"
                      title="Hapus pencarian"
                      className="absolute right-1.5 inline-flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Tombol Reset Filter (muncul otomatis saat ada teks pencarian) */}
                {isTableFiltered && (
                  <button
                    type="button"
                    onClick={handleResetTableFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Filter
                  </button>
                )}
              </>
            )}

            {hasSearched && (
              <span className="text-xs text-slate-500">
                {canEditOperational && isEditing ? (
                  <span className="text-amber-800 font-medium">
                    Mode Edit — double-click sel Tunai / Kredit untuk isi sisa Saldo otomatis.
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    {canEditOperational ? 'Read-only · Klik Edit untuk pelunasan' : 'Mode Viewer (Read-only)'}
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Aksi Cepat Massal & Set Semua Kas (aktif saat Mode Edit) */}
            {canEditOperational && isEditing && (
              <>
                <button
                  type="button"
                  onClick={handleBulkResetZero}
                  disabled={visibleRows.length === 0}
                  title={
                    isTableFiltered
                      ? 'Kembalikan nominal pelunasan faktur yang sedang tampil ke 0'
                      : 'Kembalikan seluruh nominal pelunasan ke 0'
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset 0
                </button>
                <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-blue-50/80 border border-blue-200 rounded-md">
                  <label
                    htmlFor="detail-bulk-kas"
                    className="text-xs font-semibold text-blue-900 whitespace-nowrap"
                  >
                    Set Semua Kas
                  </label>
                  <select
                    id="detail-bulk-kas"
                    value={bulkKasValue}
                    onChange={(e) => handleBulkSetKas(e.target.value)}
                    aria-label="Set Semua Kas untuk faktur yang ditampilkan"
                    className="px-2 py-0.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                  >
                    <option value="">-- Pilih Kas --</option>
                    {bulkKasValue && !availableKasOptions.includes(bulkKasValue) && (
                      <option value={bulkKasValue}>{bulkKasValue}</option>
                    )}
                    {availableKasOptions.map((kasOpt) => (
                      <option key={kasOpt} value={kasOpt}>
                        {kasOpt}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={handleExportDetail}
              disabled={!hasSearched || visibleRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export
            </button>

            {canEditOperational &&
              (isEditing ? (
                <>
                  <BulkSetTargetDropdown
                    options={PENGANTARAN_BULK_OPTIONS}
                    isFiltered={isTableFiltered}
                    disabled={visibleRows.length === 0}
                    getPreview={getBulkAllocationPreview}
                    onEmptyNotice={triggerLocalNotice}
                    onConfirmApply={handleBulkAllocateTarget}
                  />
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
              ))}
          </div>
        </div>

        {/* Bilah Aksi Massal Baris Terpilih (muncul saat Mode Edit & minimal 1 faktur dicentang) */}
        {hasSearched && isEditing && selectedCount > 0 && (
          <SelectedRowsBulkBar
            mode="pengantaran"
            selectedCount={selectedCount}
            selectedTotalNominal={selectedTotalNominal}
            masterKas={availableKasOptions}
            onMoveSelected={handleMoveSelectedRows}
            onSetKasSelected={handleSetKasSelectedRows}
            onClearSelection={handleClearSelection}
          />
        )}

        {/* Tabel Rincian Pelunasan Faktur (hanya muncul setelah tombol Search diklik) */}
        {!hasSearched ? (
          <div className="flex-1 min-h-[200px] border border-dashed border-slate-300 rounded-md bg-slate-50/70 flex items-center justify-center p-8 text-center">
            <div className="max-w-md">
              <Search className="w-7 h-7 text-slate-400 mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-slate-800 mb-1">
                {selectedMuatan.isKanvas
                  ? `Muatan Kanvas ${selectedMuatan.kanvasCode} Siap Dikelola`
                  : 'Rincian Faktur Siap Ditarik'}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                {selectedMuatan.isKanvas ? (
                  <>
                    Klik tombol <strong>Search</strong> untuk menarik{' '}
                    <span className="font-mono font-semibold text-slate-700">
                      {selectedMuatan.invoiceCount}
                    </span>{' '}
                    faktur dari Penjualan, atau gunakan{' '}
                    <strong>+ Tambah Faktur Kanvas</strong> /{' '}
                    <strong>Import Faktur Kanvas (Excel)</strong> di atas untuk menginput rincian
                    faktur langsung di sini.
                  </>
                ) : (
                  <>
                    Pastikan <strong>Tgl Setor</strong> di atas sudah sesuai, lalu klik tombol{' '}
                    <strong>Search</strong> untuk menampilkan{' '}
                    <span className="font-mono font-semibold text-slate-700">
                      {selectedMuatan.invoiceCount}
                    </span>{' '}
                    faktur milik <strong>{selectedMuatan.pic}</strong> ({selectedMuatan.rit} ·{' '}
                    {selectedMuatan.divisi}).
                  </>
                )}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
            <table className="w-full text-xs border-collapse min-w-[1620px]">
              <thead className="sticky top-0 z-10 border-b border-slate-300">
                <tr className="font-semibold">
                  {isEditing && (
                    <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-10">
                      <input
                        ref={selectAllCheckboxRef}
                        type="checkbox"
                        checked={isAllVisibleSelected}
                        disabled={selectableVisibleIds.length === 0}
                        onChange={handleToggleSelectAllVisible}
                        aria-label="Pilih semua faktur tampil"
                        title="Pilih Semua"
                        className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer align-middle"
                      />
                    </th>
                  )}
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-24">
                    Divisi
                  </th>
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                    No Rekap
                  </th>
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-40">
                    No Faktur / No TT
                  </th>
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap min-w-[160px]">
                    Nama Toko
                  </th>
                  <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-300 whitespace-nowrap w-28">
                    Jumlah
                  </th>

                  {/* 7 Kolom Header Kuning */}
                  {YELLOW_FIELDS.map((col) => (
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
                    Tgl Setor
                  </th>
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                    Kas
                  </th>
                  <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 whitespace-nowrap w-44">
                    Ket Pending
                  </th>
                  {isEditing && canDeleteData && (
                    <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 border-l border-slate-200 whitespace-nowrap w-24">
                      Hapus / Reset
                    </th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {activeRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={16 + (isEditing ? 1 : 0) + (isEditing && canDeleteData ? 1 : 0)}
                      className="px-6 py-12 text-center text-slate-500"
                    >
                      {selectedMuatan.isKanvas
                        ? `Belum ada faktur untuk kode Kanvas "${selectedMuatan.kanvasCode}". Gunakan tombol "+ Tambah Faktur Kanvas" / "Import Faktur Kanvas (Excel)" di atas, atau import harian di menu Penjualan.`
                        : 'Tidak ditemukan rincian faktur Delivery untuk kelompok muatan ini.'}
                    </td>
                  </tr>
                ) : visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={16 + (isEditing ? 1 : 0) + (isEditing && canDeleteData ? 1 : 0)}
                      className="px-6 py-10 text-center text-slate-500"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span>
                          Tidak ada faktur yang cocok dengan pencarian &ldquo;
                          {filterSearch.trim()}&rdquo;.
                        </span>
                        <button
                          type="button"
                          onClick={handleResetTableFilters}
                          className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-md transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset Filter
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idx) => {
                    const saldo = computeSetoranSaldo(row);
                    const meta = deliveryMetaById[row.deliveryId];
                    const isMenyusul = isFakturMenyusulDelivery(meta);
                    const isMerged = isMergedDelivery(meta);
                    const isRowLocked = isMenyusul || isMerged;
                    const isRowChecked =
                      isEditing && !isRowLocked && selectedDeliveryIds.has(row.deliveryId);
                    const sjLabel = meta ? getDeliverySjLabel(meta) : '';

                    return (
                      <tr
                        key={row.deliveryId}
                        className={`${
                          isRowChecked
                            ? 'bg-blue-50/75 hover:bg-blue-100/60'
                            : isMenyusul
                              ? 'bg-amber-50/55 hover:bg-amber-100/50'
                              : isMerged
                                ? 'bg-slate-50/70'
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
                              disabled={isRowLocked}
                              onChange={() => handleToggleSelectRow(row.deliveryId)}
                              aria-label={`Tandai faktur ${row.noFaktur}`}
                              className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer align-middle"
                            />
                          </td>
                        )}

                        {/* 1. Divisi */}
                        <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                          {row.divisi}
                        </td>

                        {/* 2. No Rekap */}
                        <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {isMenyusul ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-bold uppercase tracking-wide rounded bg-amber-100 text-amber-900 border border-amber-300">
                                FAKTUR MENYUSUL
                              </span>
                              {sjLabel && (
                                <span className="text-[10px] font-mono text-amber-900">
                                  SJ: {sjLabel}
                                </span>
                              )}
                              {meta?.ketBarangDikirim && (
                                <span className="text-[10px] font-sans font-semibold text-amber-950 whitespace-normal max-w-[160px]">
                                  {meta.ketBarangDikirim}
                                </span>
                              )}
                            </div>
                          ) : (
                            row.noRekap
                          )}
                        </td>

                        {/* 3. No Faktur */}
                        <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap">
                          {isMenyusul ? (
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono text-[11px] font-semibold text-amber-900">
                                {row.noFaktur}
                              </span>
                              {sjLabel && (
                                <span className="text-[10px] font-mono text-amber-800">
                                  SJ: {sjLabel}
                                </span>
                              )}
                              {canEditOperational && meta && (
                                <button
                                  type="button"
                                  onClick={() => setLinkTargetDelivery(meta)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded transition-colors cursor-pointer"
                                >
                                  <Link2 className="w-3 h-3" />
                                  Tautkan Faktur
                                </button>
                              )}
                            </div>
                          ) : isMerged ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <div className="font-mono tabular-nums font-medium text-slate-700">
                                {row.noFaktur}
                              </div>
                              <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                Selesai (Gabungan {meta?.merged_into_faktur || row.noFaktur})
                              </span>
                            </div>
                          ) : row.isTTRekapGroup ? (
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
                            </div>
                          ) : (
                            <>
                              <div className="font-mono tabular-nums font-medium text-slate-900">
                                {row.noFaktur}
                              </div>
                              {tglFakturByDeliveryId[row.deliveryId] && (
                                <div className="text-[10px] font-mono tabular-nums text-slate-400">
                                  Faktur: {formatDateDDMMYYYY(tglFakturByDeliveryId[row.deliveryId])}
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        {/* 4. Nama Toko */}
                        <td className="px-2.5 py-2 border-r border-slate-200 font-medium text-slate-900">
                          <div
                            title={
                              row.isTTRekapGroup && row.allStoresLabel
                                ? row.allStoresLabel
                                : undefined
                            }
                          >
                            {row.namaToko}
                          </div>
                          {isMenyusul && meta?.ketBarangDikirim && (
                            <div className="text-[10px] font-semibold text-amber-900 mt-0.5">
                              Barang: {meta.ketBarangDikirim}
                            </div>
                          )}
                          {meta && !isMenyusul && (meta.noSuratJalanAwal || meta.ketBarangDikirim) && (
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              Ex SJ: {formatDeliverySjWithBarang(meta)}
                            </div>
                          )}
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

                        {/* 5. Jumlah */}
                        <td className="px-2.5 py-2 border-r border-slate-300 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                          {isMerged ? (
                            <span className="text-slate-400">0</span>
                          ) : (
                            formatNominal(row.jumlah)
                          )}
                        </td>

                        {/* 6-12. Pending, Retur, Kredit, Tunai, Transfer, Cek, Aje */}
                        {YELLOW_FIELDS.map((col) => {
                          const canAutoFill =
                            !isRowLocked && (col.key === 'tunai' || col.key === 'kredit');
                          const val = isRowLocked ? 0 : Number(row[col.key]) || 0;

                          return (
                            <td
                              key={col.key}
                              onDoubleClick={
                                canAutoFill && isEditing
                                  ? () =>
                                      handleAutoFillSaldo(
                                        row.deliveryId,
                                        col.key as 'tunai' | 'kredit'
                                      )
                                  : undefined
                              }
                              title={
                                isMenyusul
                                  ? 'Tautkan ke faktur resmi terlebih dahulu sebelum menginput setoran'
                                  : isMerged
                                    ? 'Baris pengiriman gabungan otomatis Rp 0 (anti double saldo)'
                                    : canAutoFill && isEditing
                                      ? 'Double-click untuk otomatis mengisi sisa Saldo'
                                      : undefined
                              }
                              className={`px-1.5 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums ${
                                isEditing && !isRowLocked ? 'bg-amber-50/40' : ''
                              }`}
                            >
                              {isEditing && !isRowLocked ? (
                                col.key === 'aje' ? (
                                  <SignedNumberInput
                                    value={val}
                                    onChange={(nextNum) =>
                                      handleNumericChange(
                                        row.deliveryId,
                                        'aje',
                                        String(nextNum)
                                      )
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
                                      handleNumericChange(row.deliveryId, col.key, e.target.value)
                                    }
                                    onDoubleClick={
                                      canAutoFill
                                        ? (e) => {
                                            e.stopPropagation();
                                            handleAutoFillSaldo(
                                              row.deliveryId,
                                              col.key as 'tunai' | 'kredit'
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

                        {/* 13. Saldo */}
                        <td
                          className={`px-2.5 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold ${
                            isMenyusul
                              ? 'text-amber-800'
                              : saldo === 0
                                ? 'text-emerald-700'
                                : 'text-red-700'
                          }`}
                        >
                          {isMerged ? (
                            <span className="text-emerald-700">0</span>
                          ) : isMenyusul ? (
                            <span className="text-[11px] font-sans font-semibold text-amber-800">
                              Menunggu Faktur
                            </span>
                          ) : (
                            formatNominal(saldo)
                          )}
                        </td>

                        {/* 14. Tgl Setor per Baris (Preserved across multi-day Kanvas) */}
                        <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                          {isEditing ? (
                            <input
                              type="date"
                              value={normalizeDateISO(row.tglSetor)}
                              onChange={(e) =>
                                handleTextFieldChange(row.deliveryId, 'tglSetor', e.target.value)
                              }
                              aria-label={`Tgl Setor untuk ${row.noFaktur}`}
                              className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <span
                              className={
                                savedRowIds.has(row.deliveryId)
                                  ? 'text-slate-900 font-medium'
                                  : 'text-slate-400'
                              }
                            >
                              {row.tglSetor ? formatDateDDMMYYYY(row.tglSetor) : '-'}
                            </span>
                          )}
                        </td>

                        {/* 15. Kas */}
                        <td className="px-2 py-1.5 border-r border-slate-200 whitespace-nowrap">
                          {isEditing ? (
                            <select
                              value={row.kas}
                              onChange={(e) =>
                                handleTextFieldChange(row.deliveryId, 'kas', e.target.value)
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

                        {/* 15. Ket Pending */}
                        <td className="px-2 py-1.5">
                          {isEditing ? (
                            <input
                              type="text"
                              value={row.ketPending}
                              onChange={(e) =>
                                handleTextFieldChange(
                                  row.deliveryId,
                                  'ketPending',
                                  e.target.value
                                )
                              }
                              placeholder="Alasan pending..."
                              aria-label={`Ket Pending untuk ${row.noFaktur}`}
                              className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                            />
                          ) : (
                            <span className="text-slate-700">{row.ketPending || '-'}</span>
                          )}
                        </td>

                        {/* 16. Hapus / Reset Setoran Baris (Mode Edit, Administrator only) */}
                        {isEditing && canDeleteData && (
                          <td className="px-2 py-1.5 text-center border-l border-slate-200 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleResetRowSetoran(row)}
                              title={`Hapus & reset setoran faktur ${row.noFaktur} ke 0`}
                              aria-label={`Hapus atau reset setoran faktur ${row.noFaktur}`}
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

              {/* Baris Total Rincian Faktur */}
              <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
                <tr>
                  <td
                    colSpan={isEditing ? 5 : 4}
                    className="px-2.5 py-2.5 text-right border-r border-slate-200"
                  >
                    {isTableFiltered ? (
                      <span>
                        Total{' '}
                        <span className="font-semibold text-blue-800">
                          (Menampilkan {visibleRows.length} dari {activeRows.length} baris)
                        </span>
                      </span>
                    ) : (
                      <span>
                        {(() => {
                          const totalFaktur = activeRows.reduce(
                            (sum, r) => sum + (r.isTTRekapGroup ? r.fakturCount || 1 : 1),
                            0
                          );
                          return totalFaktur > activeRows.length
                            ? `Total (${activeRows.length} Baris · ${totalFaktur} Faktur)`
                            : `Total (${activeRows.length} Faktur)`;
                        })()}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.jumlah)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.pending)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.retur)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                    {formatNominal(totals.kredit)}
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
                      totals.saldo === 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {formatNominal(totals.saldo)}
                  </td>
                  <td colSpan={isEditing && canDeleteData ? 4 : 3} className="px-2.5 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Modals Input & Import Faktur Kanvas Langsung di Panel Kanan */}
      {canEditOperational && showAddKanvasModal && selectedMuatan.isKanvas && selectedMuatan.kanvasCode && (
        <AddKanvasFakturModal
          meta={{
            kanvasCode: selectedMuatan.kanvasCode,
            divisi: selectedMuatan.divisi,
            posoMw: selectedMuatan.posoMw || 'Poso',
            pic: selectedMuatan.pic,
            dTeam: selectedMuatan.dTeam,
            tglMuat: selectedMuatan.tglMuat,
          }}
          onClose={() => setShowAddKanvasModal(false)}
          onCommitted={(addedItems, allPenjualan) =>
            handleKanvasInvoicesCommitted(addedItems, allPenjualan, 0)
          }
        />
      )}

      {canEditOperational &&
        showImportKanvasModal &&
        selectedMuatan.isKanvas &&
        selectedMuatan.kanvasCode && (
          <ImportKanvasFakturModal
            meta={{
              kanvasCode: selectedMuatan.kanvasCode,
              divisi: selectedMuatan.divisi,
              posoMw: selectedMuatan.posoMw || 'Poso',
              pic: selectedMuatan.pic,
              dTeam: selectedMuatan.dTeam,
              tglMuat: selectedMuatan.tglMuat,
            }}
            onClose={() => setShowImportKanvasModal(false)}
            onImported={(addedItems, allPenjualan, skippedDuplicates) =>
              handleKanvasInvoicesCommitted(addedItems, allPenjualan, skippedDuplicates)
            }
          />
        )}

      {/* Modal Tautkan Faktur Resmi (dari Panel Pelunasan Setoran Pengantaran) */}
      {canEditOperational && (
        <TautkanFakturModal
          isOpen={Boolean(linkTargetDelivery)}
          targetDelivery={linkTargetDelivery}
          allDeliveries={loadDeliveryFromStorage()}
          allPenjualan={loadPenjualanFromStorage()}
          onClose={() => setLinkTargetDelivery(null)}
          onLinked={handleFakturMenyusulLinked}
        />
      )}
    </div>
  );
}
