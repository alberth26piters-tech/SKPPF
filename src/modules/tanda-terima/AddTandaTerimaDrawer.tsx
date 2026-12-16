import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  CheckSquare,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { FreeTextAutocompleteInput } from '../../components/FreeTextAutocompleteInput';
import { useAuth } from '../../context/AuthContext';
import {
  CabangWilayah,
  loadMasterDivisi,
  MASTER_DIVISI_STORAGE_KEY,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage, PENJUALAN_STORAGE_KEY } from '../../data/penjualanStorage';
import {
  generateNextNoTandaTerima,
  loadAllKnownStoreNames,
  loadTandaTerimaFromStorage,
  TANDA_TERIMA_STORAGE_KEY,
} from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import {
  buildTTLockedInvoiceLookup,
  isInvoiceTTLocked,
} from '../../services/konfirmasiSelesaiService';
import { PenjualanItem } from '../../types/penjualan';
import {
  JenisTandaTerima,
  TandaTerimaItem,
  TT_STATUS_AKTIF,
  TT_STATUS_FINAL_SIAP_KIRIM,
} from '../../types/tandaTerima';
import { resolveRecordCabang } from '../../utils/branchAccess';
import { formatDateDDMMYYYY, formatNominal, generateId, getTodayISO } from '../../utils/format';
import { buildInvoiceAllocationMap, normInvoiceKey } from '../../utils/partialInvoice';
import { SearchableSelect, SelectOption } from './SearchableSelect';

interface AddTandaTerimaDrawerProps {
  open: boolean;
  existingItems: TandaTerimaItem[];
  onClose: () => void;
  onSave: (newItems: TandaTerimaItem[]) => void;
}

type InputSourceTab = 'penjualan' | 'manual';

interface RowDraft {
  checked: boolean;
  namaToko: string;
  jumlahManual: number;
  keterangan: string;
  isConfirmedSelesai: boolean;
}

interface ManualFormDraft {
  divisi: string;
  tglTandaTerima: string;
  noTandaTerima: string;
  tglFaktur: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlahManual: string;
  keterangan: string;
}

export function AddTandaTerimaDrawer({
  open,
  existingItems,
  onClose,
  onSave,
}: AddTandaTerimaDrawerProps) {
  const { session, allowedOperationalBranches, homebaseCabang, canCrossBranchSetoran } = useAuth();
  const canToggleCrossBranch = Boolean(canCrossBranchSetoran);
  const creatorCabang: CabangWilayah =
    homebaseCabang !== 'ALL'
      ? homebaseCabang
      : allowedOperationalBranches[0] ?? 'PS';
  const otherBranchCode: CabangWilayah = creatorCabang === 'PS' ? 'MW' : 'PS';

  const [activeTab, setActiveTab] = useState<InputSourceTab>('penjualan');
  const [pullMode, setPullMode] = useState<JenisTandaTerima>('REKAP');
  const [allowCrossBranch, setAllowCrossBranch] = useState<boolean>(
    allowedOperationalBranches.length >= 2
  );
  const [penjualanList, setPenjualanList] = useState<PenjualanItem[]>([]);
  const [snapshotTTList, setSnapshotTTList] = useState<TandaTerimaItem[]>(existingItems);
  const [masterDivisi, setMasterDivisi] = useState<string[]>([]);
  const [knownStoreNames, setKnownStoreNames] = useState<string[]>([]);

  // --- Tab 1: Dari Data Penjualan ---
  const [tglTandaTerima, setTglTandaTerima] = useState<string>(getTodayISO());
  const [noTandaTerima, setNoTandaTerima] = useState<string>('');
  const [selectedNoRekap, setSelectedNoRekap] = useState<string>('');
  const [stagedFakturIds, setStagedFakturIds] = useState<string[]>([]);
  const [fakturPickerValue, setFakturPickerValue] = useState<string>('');
  const [selectedTokoFilter, setSelectedTokoFilter] = useState<string>('');
  const [headerNamaToko, setHeaderNamaToko] = useState<string>('');
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({});
  const [applyFeedback, setApplyFeedback] = useState<string>('');

  // --- Tab 2: Input Manual (Tanpa Data Penjualan) ---
  const [manualForm, setManualForm] = useState<ManualFormDraft>({
    divisi: '',
    tglTandaTerima: getTodayISO(),
    noTandaTerima: '',
    tglFaktur: '',
    noRekap: '',
    noFaktur: '',
    namaToko: '',
    area: '',
    jumlahManual: '',
    keterangan: '',
  });
  const [stagedManualItems, setStagedManualItems] = useState<TandaTerimaItem[]>([]);

  const [errorMsg, setErrorMsg] = useState<string>('');

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: open,
    watchKeys: [TANDA_TERIMA_STORAGE_KEY, PENJUALAN_STORAGE_KEY, MASTER_DIVISI_STORAGE_KEY],
    onSilentRefresh: () => {},
  });

  // CRITICAL: Hanya reset form saat drawer baru dibuka (`[open]`), jangan pernah mereset draft saat `existingItems` berubah di latar belakang!
  useEffect(() => {
    if (!open) return;
    const today = getTodayISO();
    const divisiList = loadMasterDivisi();
    const freshTT = loadTandaTerimaFromStorage();
    const autoNoTT = generateNextNoTandaTerima(freshTT, today);

    setActiveTab('penjualan');
    setPullMode('REKAP');
    setAllowCrossBranch(allowedOperationalBranches.length >= 2);
    setSnapshotTTList(freshTT);
    setPenjualanList(loadPenjualanFromStorage());
    setMasterDivisi(divisiList);
    setKnownStoreNames(loadAllKnownStoreNames());
    setTglTandaTerima(today);
    setNoTandaTerima(autoNoTT);
    setSelectedNoRekap('');
    setStagedFakturIds([]);
    setFakturPickerValue('');
    setSelectedTokoFilter('');
    setHeaderNamaToko('');
    setRowDrafts({});
    setApplyFeedback('');

    setManualForm({
      divisi: divisiList[0] ?? '',
      tglTandaTerima: today,
      noTandaTerima: autoNoTT,
      tglFaktur: '',
      noRekap: '',
      noFaktur: '',
      namaToko: '',
      area: '',
      jumlahManual: '',
      keterangan: '',
    });
    setStagedManualItems([]);
    setErrorMsg('');
    markSynced();
  }, [open, markSynced]);

  const handleManualReloadFormSources = () => {
    setPenjualanList(loadPenjualanFromStorage());
    setSnapshotTTList(loadTandaTerimaFromStorage());
    setMasterDivisi(loadMasterDivisi());
    setKnownStoreNames(loadAllKnownStoreNames());
    markSynced();
    setApplyFeedback('Daftar faktur Penjualan & Tanda Terima terbaru berhasil dimuat ulang tanpa menghapus inputan Anda.');
  };

  // Compute Sisa Belum Tanda Terima = Jumlah Faktur Asli - Total (Jumlah Manual) dari semua TT sebelumnya
  const allocationMap = useMemo(
    () => buildInvoiceAllocationMap(penjualanList, snapshotTTList),
    [penjualanList, snapshotTTList]
  );

  const getSisaNominal = (inv: PenjualanItem): number =>
    allocationMap.get(inv.id)?.sisaNominal ?? Math.max(0, Number(inv.jumlah) || 0);

  const getAllocatedManual = (inv: PenjualanItem): number =>
    allocationMap.get(inv.id)?.allocatedManual ?? 0;

  // Lookup nomor faktur yang sudah terkunci khusus Tanda Terima (`isTTLocked: true`)
  const lockedLookup = useMemo(
    () =>
      buildTTLockedInvoiceLookup({
        penjualanList,
        tandaTerimaList: snapshotTTList,
      }),
    [penjualanList, snapshotTTList]
  );

  // Count of active invoices from other branch for cross-branch toggle badge
  const crossBranchInvoiceCount = useMemo(() => {
    if (!canToggleCrossBranch) return 0;
    return penjualanList.reduce((acc, inv) => {
      if (isInvoiceTTLocked(inv, lockedLookup)) return acc;
      const c = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
      return c !== creatorCabang ? acc + 1 : acc;
    }, 0);
  }, [penjualanList, lockedLookup, canToggleCrossBranch, creatorCabang]);

  // Keep all invoices that are NOT locked for new Tanda Terima (`isTTLocked !== true`) + isolasi cabang (kecuali Lintas Cabang aktif)
  const availableInvoices = useMemo(
    () =>
      penjualanList
        .filter((inv) => {
          if (isInvoiceTTLocked(inv, lockedLookup)) return false;
          if (allowCrossBranch && canCrossBranchSetoran) return true;
          const c = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
          if (allowedOperationalBranches.length >= 2) {
            return c === creatorCabang;
          }
          return allowedOperationalBranches.includes(c);
        })
        .sort((a, b) => {
          const sisaA = getSisaNominal(a) > 0 ? 0 : 1;
          const sisaB = getSisaNominal(b) > 0 ? 0 : 1;
          return sisaA - sisaB;
        }),
    [
      penjualanList,
      allocationMap,
      lockedLookup,
      allowedOperationalBranches,
      allowCrossBranch,
      canCrossBranchSetoran,
      creatorCabang,
    ]
  );

  // Unique No Rekap options from available Penjualan invoices
  const noRekapOptions: SelectOption[] = useMemo(() => {
    const map = new Map<string, { count: number; stores: string[]; crossOrigin?: CabangWilayah }>();
    availableInvoices.forEach((inv) => {
      const key = inv.noRekap?.trim() || '-';
      if (!map.has(key)) {
        map.set(key, { count: 0, stores: [] });
      }
      const entry = map.get(key)!;
      entry.count += 1;
      const storeName = inv.namaToko.trim();
      if (storeName && !entry.stores.includes(storeName)) {
        entry.stores.push(storeName);
      }
      if (allowedOperationalBranches.length === 1) {
        const invCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
        if (!allowedOperationalBranches.includes(invCabang)) {
          entry.crossOrigin = invCabang;
        }
      }
    });

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id'))
      .map(([noRekap, info]) => {
        const storePreview =
          info.stores.length === 1
            ? info.stores[0]
            : `${info.stores.length} toko`;
        const crossSuffix = info.crossOrigin ? ` · [Faktur ${info.crossOrigin}]` : '';
        return {
          value: noRekap,
          label: noRekap,
          sublabel: `${storePreview} · ${info.count} faktur${crossSuffix}`,
        };
      });
  }, [availableInvoices, allowedOperationalBranches]);

  // Options for direct No Faktur search in `Tanda Terima Faktur` mode (excludes locked Selesai & already staged)
  const noFakturOptions: SelectOption[] = useMemo(() => {
    const stagedSet = new Set(stagedFakturIds);
    return availableInvoices
      .filter((inv) => !stagedSet.has(inv.id))
      .map((inv) => {
        const sisa = getSisaNominal(inv);
        const allocated = getAllocatedManual(inv);
        const sisaTag =
          allocated > 0 && sisa === 0
            ? 'Sisa 0 (Belum Selesai)'
            : `Sisa Rp ${formatNominal(sisa)}`;
        const invCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
        const isCross =
          allowedOperationalBranches.length === 1 &&
          !allowedOperationalBranches.includes(invCabang);
        return {
          value: inv.id,
          label: `${inv.noFaktur} — ${inv.namaToko}${isCross ? ` [Faktur ${invCabang}]` : ''}`,
          sublabel: `${inv.divisi} · ${sisaTag}${isCross ? ` · Lintas Cabang (${invCabang})` : ''}`,
        };
      });
  }, [availableInvoices, stagedFakturIds, allocationMap, allowedOperationalBranches]);

  // Invoices belonging to the selected No Rekap
  const rekapInvoices = useMemo(() => {
    if (!selectedNoRekap) return [];
    return availableInvoices.filter(
      (inv) => (inv.noRekap?.trim() || '-') === selectedNoRekap
    );
  }, [availableInvoices, selectedNoRekap]);

  // Unique Nama Toko pulled automatically from selected No Rekap
  const storesInRekap = useMemo(() => {
    const unique: string[] = [];
    rekapInvoices.forEach((inv) => {
      const name = inv.namaToko.trim();
      if (name && !unique.includes(name)) {
        unique.push(name);
      }
    });
    return unique;
  }, [rekapInvoices]);

  // Invoices displayed in checklist table (depends on pullMode: REKAP vs FAKTUR)
  const matchingInvoices = useMemo(() => {
    if (pullMode === 'FAKTUR') {
      const byId = new Map<string, PenjualanItem>();
      availableInvoices.forEach((inv) => byId.set(inv.id, inv));
      return stagedFakturIds
        .map((id) => byId.get(id))
        .filter((inv): inv is PenjualanItem => Boolean(inv));
    }

    if (!selectedNoRekap) return [];
    if (storesInRekap.length > 1 && selectedTokoFilter) {
      return rekapInvoices.filter((inv) => inv.namaToko.trim() === selectedTokoFilter);
    }
    return rekapInvoices;
  }, [
    pullMode,
    availableInvoices,
    stagedFakturIds,
    selectedNoRekap,
    rekapInvoices,
    storesInRekap.length,
    selectedTokoFilter,
  ]);

  // Initialize RowDraft (namaToko defaults to inv.namaToko, jumlahManual defaults to Sisa Nominal, status defaults Belum Selesai)
  useEffect(() => {
    setRowDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      matchingInvoices.forEach((inv) => {
        if (!next[inv.id]) {
          next[inv.id] = {
            checked: pullMode === 'FAKTUR',
            namaToko: inv.namaToko.trim(),
            jumlahManual: getSisaNominal(inv),
            keterangan: '',
            isConfirmedSelesai: false,
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [matchingInvoices, allocationMap, pullMode]);

  const handleSwitchPullMode = (nextMode: JenisTandaTerima) => {
    if (nextMode === pullMode) return;
    setPullMode(nextMode);
    setErrorMsg('');
    setApplyFeedback('');
    setFakturPickerValue('');
  };

  const handleSelectNoRekap = (nextRekap: string) => {
    setSelectedNoRekap(nextRekap);
    setSelectedTokoFilter('');
    setRowDrafts({});
    setApplyFeedback('');
    setErrorMsg('');

    if (!nextRekap) {
      setHeaderNamaToko('');
      return;
    }

    const matching = availableInvoices.filter(
      (inv) => (inv.noRekap?.trim() || '-') === nextRekap
    );
    const uniqueStores = Array.from(
      new Set(matching.map((inv) => inv.namaToko.trim()).filter(Boolean))
    );
    setHeaderNamaToko(uniqueStores[0] ?? '');
  };

  const handlePickDirectFaktur = (penjualanId: string) => {
    if (!penjualanId) return;
    const inv = availableInvoices.find((i) => i.id === penjualanId);
    if (!inv) return;

    setFakturPickerValue('');
    setErrorMsg('');

    if (stagedFakturIds.includes(inv.id)) return;

    const defaultStore = headerNamaToko.trim() || inv.namaToko.trim();
    if (!headerNamaToko.trim()) {
      setHeaderNamaToko(inv.namaToko.trim());
    }

    setStagedFakturIds((prev) => [...prev, inv.id]);
    setRowDrafts((prev) => ({
      ...prev,
      [inv.id]: {
        checked: true,
        namaToko: defaultStore,
        jumlahManual: getSisaNominal(inv),
        keterangan: '',
        isConfirmedSelesai: false,
      },
    }));
  };

  const handleRemoveStagedFaktur = (penjualanId: string) => {
    setStagedFakturIds((prev) => prev.filter((id) => id !== penjualanId));
    setRowDrafts((prev) => {
      const next = { ...prev };
      delete next[penjualanId];
      return next;
    });
  };

  const handleApplyHeaderStoreToAllRows = () => {
    const targetStore = headerNamaToko.trim();
    if (!targetStore || matchingInvoices.length === 0) return;

    setRowDrafts((prev) => {
      const next = { ...prev };
      matchingInvoices.forEach((inv) => {
        next[inv.id] = {
          ...(next[inv.id] ?? {
            checked: pullMode === 'FAKTUR',
            namaToko: inv.namaToko.trim(),
            jumlahManual: getSisaNominal(inv),
            keterangan: '',
            isConfirmedSelesai: false,
          }),
          namaToko: targetStore,
        };
      });
      return next;
    });

    setApplyFeedback(
      `Nama toko "${targetStore}" diterapkan ke ${matchingInvoices.length} faktur di bawah.`
    );
    if (errorMsg) setErrorMsg('');
  };

  const handleApplyManualStoreToStaged = () => {
    const targetStore = manualForm.namaToko.trim();
    if (!targetStore || stagedManualItems.length === 0) return;
    setStagedManualItems((prev) =>
      prev.map((row) => ({ ...row, namaToko: targetStore }))
    );
    setApplyFeedback(
      `Nama toko "${targetStore}" diterapkan ke ${stagedManualItems.length} faktur manual di bawah.`
    );
  };

  const handleRegenerateNoTT = () => {
    setNoTandaTerima(generateNextNoTandaTerima(existingItems, tglTandaTerima));
  };

  const handleRegenerateManualNoTT = () => {
    const nextNo = generateNextNoTandaTerima(
      [...stagedManualItems, ...existingItems],
      manualForm.tglTandaTerima || getTodayISO()
    );
    setManualForm((prev) => ({ ...prev, noTandaTerima: nextNo }));
  };

  const getDraft = (inv: PenjualanItem): RowDraft =>
    rowDrafts[inv.id] ?? {
      checked: pullMode === 'FAKTUR',
      namaToko: inv.namaToko.trim(),
      jumlahManual: getSisaNominal(inv),
      keterangan: '',
      isConfirmedSelesai: false,
    };

  const getProjectedSisa = (inv: PenjualanItem, jumlahManual: number): number => {
    const fakturVal = Math.max(0, Number(inv.jumlah) || 0);
    const allocatedBefore = getAllocatedManual(inv);
    return Math.max(0, fakturVal - (allocatedBefore + jumlahManual));
  };

  const updateDraft = (inv: PenjualanItem, patch: Partial<RowDraft>) => {
    setRowDrafts((prev) => {
      const current: RowDraft = prev[inv.id] ?? {
        checked: pullMode === 'FAKTUR',
        namaToko: inv.namaToko.trim(),
        jumlahManual: getSisaNominal(inv),
        keterangan: '',
        isConfirmedSelesai: false,
      };
      const merged: RowDraft = { ...current, ...patch };
      // Rule: if projected Sisa Alokasi > 0, force Status Selesai back to Belum Selesai (false)
      const nextSisa = getProjectedSisa(inv, merged.jumlahManual);
      if (nextSisa > 0 || merged.jumlahManual <= 0) {
        merged.isConfirmedSelesai = false;
      }
      return {
        ...prev,
        [inv.id]: merged,
      };
    });
    if (errorMsg) setErrorMsg('');
  };

  const allChecked =
    matchingInvoices.length > 0 &&
    matchingInvoices.every((inv) => getDraft(inv).checked);

  const someChecked =
    matchingInvoices.some((inv) => getDraft(inv).checked) && !allChecked;

  const handleToggleAll = () => {
    const nextChecked = !allChecked;
    setRowDrafts((prev) => {
      const next = { ...prev };
      matchingInvoices.forEach((inv) => {
        next[inv.id] = {
          ...(next[inv.id] ?? {
            checked: false,
            namaToko: inv.namaToko.trim(),
            jumlahManual: getSisaNominal(inv),
            keterangan: '',
            isConfirmedSelesai: false,
          }),
          checked: nextChecked,
        };
      });
      return next;
    });
    if (errorMsg) setErrorMsg('');
  };

  // Eligible rows for "Centang Selesai Semua" in REKAP mode (rows with projected Sisa Alokasi <= 0 & manual > 0)
  const eligibleSelesaiInvoices = useMemo(() => {
    const checkedPool = matchingInvoices.filter((inv) => getDraft(inv).checked);
    const source = checkedPool.length > 0 ? checkedPool : matchingInvoices;
    return source.filter((inv) => {
      const d = getDraft(inv);
      return d.jumlahManual > 0 && getProjectedSisa(inv, d.jumlahManual) <= 0;
    });
  }, [matchingInvoices, rowDrafts, allocationMap]);

  const allEligibleSelesaiChecked =
    eligibleSelesaiInvoices.length > 0 &&
    eligibleSelesaiInvoices.every((inv) => getDraft(inv).isConfirmedSelesai);

  const handleCentangSelesaiSemua = () => {
    if (eligibleSelesaiInvoices.length === 0) return;
    const nextSelesai = !allEligibleSelesaiChecked;
    setRowDrafts((prev) => {
      const next = { ...prev };
      eligibleSelesaiInvoices.forEach((inv) => {
        const cur = next[inv.id] ?? {
          checked: true,
          namaToko: inv.namaToko.trim(),
          jumlahManual: getSisaNominal(inv),
          keterangan: '',
          isConfirmedSelesai: false,
        };
        next[inv.id] = {
          ...cur,
          checked: nextSelesai ? true : cur.checked,
          isConfirmedSelesai: nextSelesai,
        };
      });
      return next;
    });
    setApplyFeedback(
      nextSelesai
        ? `${eligibleSelesaiInvoices.length} faktur dengan Sisa Alokasi Rp 0 dicentang Selesai.`
        : `Centang Selesai dibatalkan untuk ${eligibleSelesaiInvoices.length} faktur.`
    );
  };

  const selectedSummary = useMemo(() => {
    let count = 0;
    let totalFaktur = 0;
    let totalManual = 0;
    let totalSisaAfter = 0;
    let totalExcess = 0;
    let excessCount = 0;
    let selesaiCount = 0;

    matchingInvoices.forEach((inv) => {
      const d = getDraft(inv);
      if (d.checked) {
        count += 1;
        const fakturVal = Math.max(0, Number(inv.jumlah) || 0);
        const allocatedBefore = getAllocatedManual(inv);
        const projectedTotalTT = allocatedBefore + d.jumlahManual;
        const projectedSisa = Math.max(0, fakturVal - projectedTotalTT);
        const excess = Math.max(0, projectedTotalTT - fakturVal);

        totalFaktur += getSisaNominal(inv);
        totalManual += d.jumlahManual;
        totalSisaAfter += projectedSisa;
        if (excess > 0) {
          totalExcess += excess;
          excessCount += 1;
        }
        if (projectedSisa <= 0 && d.jumlahManual > 0 && d.isConfirmedSelesai) {
          selesaiCount += 1;
        }
      }
    });

    return {
      count,
      totalFaktur,
      totalManual,
      totalSisaAfter,
      totalExcess,
      excessCount,
      selesaiCount,
    };
  }, [matchingInvoices, rowDrafts, allocationMap]);

  // Helper to validate & convert current manualForm into a TandaTerimaItem
  const buildManualItemFromForm = (): { item?: TandaTerimaItem; error?: string } => {
    const divisi = manualForm.divisi.trim();
    const tglTT = manualForm.tglTandaTerima.trim();
    const noTT = manualForm.noTandaTerima.trim();
    const noRekap = manualForm.noRekap.trim();
    const noFaktur = manualForm.noFaktur.trim();
    const namaToko = manualForm.namaToko.trim();
    const area = manualForm.area.trim();
    const jumlahManual = Math.max(0, Math.round(Number(manualForm.jumlahManual) || 0));

    if (!divisi) return { error: 'Divisi wajib dipilih.' };
    if (!tglTT) return { error: 'Tgl Tanda Terima wajib diisi.' };
    if (!noTT) return { error: 'No Tanda Terima wajib diisi.' };
    if (!noRekap) return { error: 'No Rekap wajib diisi.' };
    if (!noFaktur) return { error: 'No Faktur wajib diisi.' };
    if (!namaToko) return { error: 'Nama Toko wajib diisi.' };
    if (jumlahManual <= 0) return { error: 'Jumlah Manual harus lebih besar dari 0.' };

    // Optional soft-link if No Faktur happens to exist in skppf_penjualan
    const matchedPenjualan = penjualanList.find(
      (inv) => normInvoiceKey(inv.noFaktur) === normInvoiceKey(noFaktur)
    );

    const noFakturKey = normInvoiceKey(noFaktur);
    if (
      (noFakturKey && lockedLookup.lockedFakturKeys.has(noFakturKey)) ||
      (matchedPenjualan && isInvoiceTTLocked(matchedPenjualan, lockedLookup))
    ) {
      return {
        error: `No Faktur "${noFaktur}" sudah dikonfirmasi Selesai (terkunci) sehingga tidak dapat ditarik lagi. Batalkan status Selesai dari Beranda jika perlu koreksi.`,
      };
    }

    const sourceCabang: CabangWilayah = matchedPenjualan
      ? resolveRecordCabang({ posoMw: matchedPenjualan.posoMw, divisi: matchedPenjualan.divisi || divisi })
      : resolveRecordCabang({ divisi, fallback: creatorCabang });
    const isCrossBranchManual =
      allowedOperationalBranches.length === 1 &&
      !allowedOperationalBranches.includes(sourceCabang);

    return {
      item: {
        id: generateId('ttm'),
        tglTandaTerima: tglTT,
        divisi,
        noTandaTerima: noTT,
        tglFaktur: manualForm.tglFaktur.trim() || matchedPenjualan?.tglFaktur || '',
        noRekap,
        noFaktur,
        namaToko,
        namaTokoAsli: matchedPenjualan?.namaToko?.trim() || undefined,
        area: area || matchedPenjualan?.area || '-',
        jumlahFaktur: matchedPenjualan ? Number(matchedPenjualan.jumlah) || jumlahManual : jumlahManual,
        jumlahManual,
        keterangan: manualForm.keterangan.trim(),
        jenisTT: noRekap && noRekap !== '-' ? 'REKAP' : 'FAKTUR',
        penjualanId: matchedPenjualan?.id,
        source: 'manual',
        isConfirmedSelesai: false,
        isConfirmedTT: false,
        status: 'Aktif / Berjalan',
        cabang: isCrossBranchManual
          ? creatorCabang
          : allowedOperationalBranches.length === 1
            ? creatorCabang
            : sourceCabang,
        ...(isCrossBranchManual
          ? {
              isLintasCabang: true,
              cabangAsal: sourceCabang,
              cabangPembuat: creatorCabang,
            }
          : {}),
      },
    };
  };

  const hasCurrentManualInput = Boolean(
    manualForm.noFaktur.trim() || Number(manualForm.jumlahManual) > 0
  );

  const handleStageManualRow = () => {
    const { item, error } = buildManualItemFromForm();
    if (error || !item) {
      setErrorMsg(error || 'Lengkapi data faktur manual terlebih dahulu.');
      return;
    }

    setStagedManualItems((prev) => [...prev, item]);
    // Keep header context (Divisi, Tgl TT, No TT, No Rekap, Nama Toko, Area) for fast multi-faktur entry
    setManualForm((prev) => ({
      ...prev,
      noFaktur: '',
      jumlahManual: '',
      keterangan: '',
    }));
    setErrorMsg('');
  };

  const handleUpdateStagedManualStore = (id: string, nextStore: string) => {
    setStagedManualItems((prev) =>
      prev.map((row) => (row.id === id ? { ...row, namaToko: nextStore } : row))
    );
  };

  const handleRemoveStagedManual = (id: string) => {
    setStagedManualItems((prev) => prev.filter((row) => row.id !== id));
  };

  const stagedManualTotal = useMemo(
    () => stagedManualItems.reduce((sum, item) => sum + (Number(item.jumlahManual) || 0), 0),
    [stagedManualItems]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    if (activeTab === 'manual') {
      const itemsToSave: TandaTerimaItem[] = stagedManualItems.map((row) => ({
        ...row,
        namaToko: row.namaToko.trim() || '-',
      }));

      // If user filled the form directly without clicking "+ Tambah ke Daftar", include it automatically
      if (hasCurrentManualInput || itemsToSave.length === 0) {
        const { item, error } = buildManualItemFromForm();
        if (error || !item) {
          setErrorMsg(error || 'Lengkapi seluruh field wajib terlebih dahulu.');
          return;
        }
        itemsToSave.push(item);
      }

      const emptyStoreRow = itemsToSave.find((row) => !row.namaToko || row.namaToko === '-');
      if (emptyStoreRow) {
        setErrorMsg(`Nama Toko untuk faktur ${emptyStoreRow.noFaktur} wajib diisi.`);
        return;
      }

      onSave(itemsToSave);
      onClose();
      return;
    }

    // Tab 1: Dari Data Penjualan
    if (!tglTandaTerima) {
      setErrorMsg('Tanggal Tanda Terima wajib diisi.');
      return;
    }

    const trimmedNoTT = noTandaTerima.trim();
    if (!trimmedNoTT) {
      setErrorMsg('No Tanda Terima wajib diisi.');
      return;
    }

    if (pullMode === 'REKAP' && !selectedNoRekap) {
      setErrorMsg('Pilih No Rekap terlebih dahulu untuk menarik data faktur.');
      return;
    }

    if (pullMode === 'FAKTUR' && matchingInvoices.length === 0) {
      setErrorMsg('Cari dan pilih minimal satu No Faktur (SI...) terlebih dahulu.');
      return;
    }

    const checkedInvoices = matchingInvoices.filter((inv) => getDraft(inv).checked);
    if (checkedInvoices.length === 0) {
      setErrorMsg('Pilih minimal satu faktur dengan mencentang kotak Checklist pada tabel di bawah.');
      return;
    }

    // Validate each checked invoice (soft-warning only if cumulative TT exceeds jumlahFaktur — never hard-block)
    for (const inv of checkedInvoices) {
      const d = getDraft(inv);
      const manualAmount = Math.max(0, Math.round(Number(d.jumlahManual) || 0));
      const resolvedStore = d.namaToko.trim();

      if (!resolvedStore) {
        setErrorMsg(`Nama Toko penerima untuk faktur ${inv.noFaktur} tidak boleh kosong.`);
        return;
      }
      if (manualAmount <= 0) {
        setErrorMsg(`Jumlah Manual untuk faktur ${inv.noFaktur} harus lebih besar dari 0.`);
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const actorName = session?.namaLengkap?.trim() || session?.username?.trim() || 'Admin';

    const created: TandaTerimaItem[] = checkedInvoices.map((inv) => {
      const d = getDraft(inv);
      const originalStore = inv.namaToko.trim();
      const targetStore = d.namaToko.trim() || originalStore;
      const manualAmount = Math.max(0, Math.round(Number(d.jumlahManual) || 0));
      const projectedSisa = getProjectedSisa(inv, manualAmount);
      const effectiveSelesai = projectedSisa <= 0 && manualAmount > 0 && d.isConfirmedSelesai;

      const sourceCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
      const isCrossBranch =
        allowedOperationalBranches.length === 1 &&
        !allowedOperationalBranches.includes(sourceCabang);

      return {
        id: generateId('tt'),
        tglTandaTerima,
        divisi: inv.divisi,
        noTandaTerima: trimmedNoTT,
        tglFaktur: inv.tglFaktur,
        noRekap: inv.noRekap,
        noFaktur: inv.noFaktur,
        namaToko: targetStore,
        namaTokoAsli: originalStore,
        area: inv.area || '-',
        jumlahFaktur: inv.jumlah,
        jumlahManual: manualAmount,
        keterangan: d.keterangan.trim(),
        jenisTT: pullMode,
        penjualanId: inv.id,
        source: 'penjualan',
        isConfirmedSelesai: effectiveSelesai,
        isConfirmedTT: effectiveSelesai,
        isTTLocked: effectiveSelesai,
        status: effectiveSelesai ? TT_STATUS_FINAL_SIAP_KIRIM : TT_STATUS_AKTIF,
        cabang: isCrossBranch ? creatorCabang : sourceCabang,
        ...(isCrossBranch
          ? {
              isLintasCabang: true,
              cabangAsal: sourceCabang,
              cabangPembuat: creatorCabang,
            }
          : {}),
        ...(effectiveSelesai
          ? {
              confirmedSelesaiAt: nowIso,
              confirmedSelesaiBy: actorName,
            }
          : {}),
      };
    });

    onSave(created);
    onClose();
  };

  if (!open) return null;

  const canSubmit =
    activeTab === 'penjualan'
      ? selectedSummary.count > 0
      : stagedManualItems.length > 0 || hasCurrentManualInput;

  const manualSubmitCount =
    stagedManualItems.length + (hasCurrentManualInput ? 1 : 0);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-tanda-terima-title"
    >
      {/* Backdrop */}
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      {/* Right Slide-Over Drawer */}
      <div className="w-[94vw] sm:w-[92vw] max-w-6xl bg-white h-full border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="drawer-tanda-terima-title" className="text-base font-bold text-slate-900">
              Form ADD Tanda Terima
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {activeTab === 'penjualan'
                ? pullMode === 'FAKTUR'
                  ? 'Mode Tanda Terima Faktur · Cari dan tarik 1 atau beberapa No Faktur (SI...) langsung tanpa lewat No Rekap'
                  : 'Mode Tanda Terima Rekap · Tarik seluruh daftar faktur dari No Rekap (PL... / RSC...) sekaligus'
                : 'Catat Tanda Terima / Nota Manual secara mandiri tanpa data Penjualan (saldo awal)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form ADD"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Selector Tabs */}
        <div className="px-5 pt-3 bg-white border-b border-slate-200 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('penjualan');
              setErrorMsg('');
              setApplyFeedback('');
            }}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'penjualan'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            Dari Data Penjualan
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('manual');
              setErrorMsg('');
              setApplyFeedback('');
            }}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'manual'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            Input Manual (Tanpa Data Penjualan)
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <datalist id="tt-known-stores">
            {knownStoreNames.map((store) => (
              <option key={store} value={store} />
            ))}
          </datalist>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <BackgroundSyncBanner
              show={hasBackgroundUpdate}
              onReload={handleManualReloadFormSources}
              onDismiss={markSynced}
            />

            {errorMsg && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
                {errorMsg}
              </div>
            )}

            {applyFeedback && (
              <div className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  {applyFeedback}
                </span>
                <button
                  type="button"
                  onClick={() => setApplyFeedback('')}
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                  aria-label="Tutup pesan"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {activeTab === 'penjualan' ? (
              <>
                {/* Pemilih Mode Penarikan: Tanda Terima Faktur vs Tanda Terima Rekap */}
                <div className="border border-slate-200 rounded-md p-3 bg-white">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Jenis Penarikan Tanda Terima</p>
                      <p className="text-[11px] text-slate-500">
                        Pilih penarikan per No Faktur satuan/pecahan atau tarik sekaligus per No Rekap.
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-1.5 bg-slate-100 p-1 rounded-md border border-slate-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSwitchPullMode('FAKTUR')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                          pullMode === 'FAKTUR'
                            ? 'bg-blue-700 text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        Tanda Terima Faktur
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchPullMode('REKAP')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                          pullMode === 'REKAP'
                            ? 'bg-blue-700 text-white shadow-2xs'
                            : 'text-slate-700 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        Tanda Terima Rekap
                      </button>
                    </div>
                  </div>
                </div>

                {/* Header Form 2 Kolom: No Tanda Terima, Tanggal, No Faktur / No Rekap, Nama Toko (Editable!) */}
                <div className="border border-slate-200 rounded-md p-4 bg-slate-50/40">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3">
                    {/* No Tanda Terima */}
                    <div>
                      <label
                        htmlFor="tt-nomor"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        No Tanda Terima <span className="text-red-600">*</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="tt-nomor"
                          type="text"
                          value={noTandaTerima}
                          onChange={(e) => {
                            setNoTandaTerima(e.target.value);
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="Contoh: TT-261203-001"
                          className="flex-1 min-w-0 px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={handleRegenerateNoTT}
                          title="Generate nomor urut otomatis"
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Auto
                        </button>
                      </div>
                    </div>

                    {/* Tanggal Tanda Terima */}
                    <div>
                      <label
                        htmlFor="tt-tanggal"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Tgl Tanda Terima <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="tt-tanggal"
                        type="date"
                        value={tglTandaTerima}
                        onChange={(e) => setTglTandaTerima(e.target.value)}
                        aria-label="Tanggal Tanda Terima"
                        title="Tanggal Tanda Terima"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* Dynamic Picker: No Faktur (mode FAKTUR) vs No Rekap (mode REKAP) */}
                    {pullMode === 'FAKTUR' ? (
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                          <label
                            htmlFor="tt-no-faktur-picker"
                            className="block text-xs font-semibold text-slate-800"
                          >
                            Ketik atau pilih No Faktur (SI...) <span className="text-red-600">*</span>
                          </label>
                          {canToggleCrossBranch && (
                            <label
                              title="Centang untuk menampilkan faktur aktif dari kedua cabang (Poso PS maupun Morowali MW)"
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer select-none transition-colors ${
                                allowCrossBranch
                                  ? 'border-violet-300 bg-violet-50 text-violet-900'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={allowCrossBranch}
                                onChange={(e) => setAllowCrossBranch(e.target.checked)}
                                className="w-3.5 h-3.5 rounded border-slate-400 accent-violet-700 cursor-pointer"
                              />
                              <ArrowLeftRight className="w-3 h-3 text-violet-700 shrink-0" />
                              <span>Tarik Faktur Lintas Cabang (PS / MW)</span>
                              {!allowCrossBranch && crossBranchInvoiceCount > 0 && (
                                <span className="text-[10px] font-mono text-violet-700">
                                  (+{crossBranchInvoiceCount} {otherBranchCode})
                                </span>
                              )}
                            </label>
                          )}
                        </div>
                        <SearchableSelect
                          id="tt-no-faktur-picker"
                          label=""
                          placeholder="Ketik atau pilih No Faktur (SI...) untuk ditambahkan..."
                          value={fakturPickerValue}
                          options={noFakturOptions}
                          onChange={handlePickDirectFaktur}
                          emptyText="Tidak ada No Faktur aktif (faktur Selesai disembunyikan otomatis)"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Klik 1 atau beberapa No Faktur untuk menambahkannya ke tabel di bawah.
                          {canToggleCrossBranch && allowCrossBranch
                            ? ' Menampilkan faktur aktif dari cabang PS & MW.'
                            : ''}
                        </p>
                      </div>
                    ) : (
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                          <label
                            htmlFor="tt-no-rekap"
                            className="block text-xs font-semibold text-slate-800"
                          >
                            Ketik atau pilih No Rekap (PL... / RSC...) <span className="text-red-600">*</span>
                          </label>
                          {canToggleCrossBranch && (
                            <label
                              title="Centang untuk menampilkan faktur & No Rekap aktif dari kedua cabang (Poso PS maupun Morowali MW)"
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer select-none transition-colors ${
                                allowCrossBranch
                                  ? 'border-violet-300 bg-violet-50 text-violet-900'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={allowCrossBranch}
                                onChange={(e) => setAllowCrossBranch(e.target.checked)}
                                className="w-3.5 h-3.5 rounded border-slate-400 accent-violet-700 cursor-pointer"
                              />
                              <ArrowLeftRight className="w-3 h-3 text-violet-700 shrink-0" />
                              <span>Tarik Faktur Lintas Cabang (PS / MW)</span>
                              {!allowCrossBranch && crossBranchInvoiceCount > 0 && (
                                <span className="text-[10px] font-mono text-violet-700">
                                  (+{crossBranchInvoiceCount} {otherBranchCode})
                                </span>
                              )}
                            </label>
                          )}
                        </div>
                        <SearchableSelect
                          id="tt-no-rekap"
                          label=""
                          placeholder="Ketik atau pilih No Rekap (PL... / RSC...) dari Penjualan..."
                          value={selectedNoRekap}
                          options={noRekapOptions}
                          onChange={handleSelectNoRekap}
                          emptyText="Tidak ada No Rekap yang tersedia (faktur Selesai disembunyikan)"
                        />
                      </div>
                    )}

                    {/* Nama Toko (Penerima Tanda Terima — Bebas Diedit + Autocomplete!) */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label
                          htmlFor="tt-nama-toko"
                          className="block text-xs font-semibold text-slate-800"
                        >
                          Nama Toko <span className="text-slate-500 font-normal">(Penerima TT · bisa diubah)</span>
                        </label>
                      </div>

                      <div className="space-y-1.5">
                        <FreeTextAutocompleteInput
                          id="tt-nama-toko"
                          value={headerNamaToko}
                          options={knownStoreNames}
                          onChange={(val) => {
                            setHeaderNamaToko(val);
                            setApplyFeedback('');
                          }}
                          placeholder="Ketik atau pilih Nama Toko tujuan Tanda Terima..."
                          ariaLabel="Nama Toko Penerima Tanda Terima"
                        />

                        {matchingInvoices.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500">
                              Bisa ketik nama toko baru atau pilih dari saran.
                            </span>
                            <button
                              type="button"
                              onClick={handleApplyHeaderStoreToAllRows}
                              disabled={!headerNamaToko.trim()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed border border-blue-200 rounded transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <ArrowDownToLine className="w-3 h-3" />
                              Terapkan ke semua faktur di bawah
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Tabel Checklist Faktur (dengan kolom Nama Toko editable + Status Selesai per baris) */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-semibold text-slate-800">
                        Daftar Faktur{' '}
                        {pullMode === 'REKAP' && selectedNoRekap
                          ? `· Rekap ${selectedNoRekap}`
                          : pullMode === 'FAKTUR'
                            ? '· Penarikan Satuan / Pecahan'
                            : ''}{' '}
                        ({matchingInvoices.length})
                      </span>

                      {pullMode === 'REKAP' && selectedNoRekap && storesInRekap.length > 1 && (
                        <select
                          value={selectedTokoFilter}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedTokoFilter(val);
                            if (val) setHeaderNamaToko(val);
                          }}
                          aria-label="Filter toko asal pada No Rekap"
                          className="px-2 py-1 text-xs text-slate-800 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          <option value="">
                            Filter toko asal rekap: Semua ({storesInRekap.length} toko)
                          </option>
                          {storesInRekap.map((store) => (
                            <option key={store} value={store}>
                              Toko asal: {store}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {pullMode === 'REKAP' && matchingInvoices.length > 0 && (
                        <button
                          type="button"
                          onClick={handleCentangSelesaiSemua}
                          disabled={eligibleSelesaiInvoices.length === 0}
                          title="Centang Selesai sekaligus untuk seluruh faktur yang Sisa Alokasinya sudah Rp 0"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                            allEligibleSelesaiChecked
                              ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                          }`}
                        >
                          <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                          {allEligibleSelesaiChecked
                            ? `Batal Centang Selesai Semua (${eligibleSelesaiInvoices.length})`
                            : `Centang Selesai Semua (${eligibleSelesaiInvoices.length})`}
                        </button>
                      )}

                      {matchingInvoices.length > 0 && (
                        <span className="text-slate-500 tabular-nums">
                          {selectedSummary.count} dipilih · {selectedSummary.selesaiCount} Selesai
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="border border-slate-300 rounded-md overflow-auto max-h-[52vh] bg-white">
                    <table className="w-full text-xs border-collapse min-w-[1080px]">
                      <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                        <tr>
                          <th className="px-2.5 py-2.5 text-center border-r border-slate-200 w-16 whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={allChecked}
                                ref={(el) => {
                                  if (el) el.indeterminate = someChecked;
                                }}
                                disabled={matchingInvoices.length === 0}
                                onChange={handleToggleAll}
                                aria-label="Pilih semua faktur"
                                className="w-3.5 h-3.5 accent-blue-700 cursor-pointer disabled:cursor-not-allowed"
                              />
                              <span className="font-semibold">Pilih</span>
                            </div>
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-40">
                            No Faktur
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap min-w-[200px]">
                            Nama Toko (Tanda Terima)
                          </th>
                          <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 whitespace-nowrap w-28">
                            Jumlah Faktur
                          </th>
                          <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 whitespace-nowrap w-32">
                            Jumlah Manual
                          </th>
                          <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 whitespace-nowrap min-w-[145px]">
                            Sisa Alokasi
                          </th>
                          <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-200 whitespace-nowrap w-36">
                            Status Selesai
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap w-40">
                            Keterangan
                          </th>
                          {pullMode === 'FAKTUR' && (
                            <th className="px-2 py-2.5 text-center font-semibold border-l border-slate-200 w-12">
                              Hapus
                            </th>
                          )}
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-200">
                        {pullMode === 'REKAP' && !selectedNoRekap ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                              <p className="font-medium text-slate-700 mb-0.5">
                                Pilih No Rekap terlebih dahulu
                              </p>
                              <p className="text-xs text-slate-500">
                                Seluruh faktur aktif pada No Rekap tersebut akan ditarik otomatis,
                                lalu Anda dapat mengatur nominal dan mencentang Status Selesai.
                              </p>
                            </td>
                          </tr>
                        ) : pullMode === 'FAKTUR' && matchingInvoices.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                              <p className="font-medium text-slate-700 mb-0.5">
                                Belum ada No Faktur yang dipilih
                              </p>
                              <p className="text-xs text-slate-500">
                                Ketik atau pilih 1 atau beberapa <strong>No Faktur (SI...)</strong>{' '}
                                pada kolom pencarian di atas untuk menarik faktur satuan/pecahan
                                langsung tanpa harus memilih No Rekap.
                              </p>
                            </td>
                          </tr>
                        ) : matchingInvoices.length === 0 ? (
                          <tr>
                            <td
                              colSpan={pullMode === 'FAKTUR' ? 9 : 8}
                              className="px-4 py-10 text-center text-slate-500"
                            >
                              <p className="font-medium text-slate-700 mb-0.5">
                                Tidak ada faktur tersedia pada No Rekap ini
                              </p>
                              <p className="text-xs text-slate-500">
                                Seluruh faktur pada No Rekap tersebut sudah berstatus Selesai.
                              </p>
                            </td>
                          </tr>
                        ) : (
                          matchingInvoices.map((inv) => {
                            const draft = getDraft(inv);
                            const fakturVal = Math.max(0, Number(inv.jumlah) || 0);
                            const allocatedBefore = getAllocatedManual(inv);
                            const sisaNominal = getSisaNominal(inv);
                            const projectedTotalTT = allocatedBefore + draft.jumlahManual;
                            const projectedSisa = Math.max(0, fakturVal - projectedTotalTT);
                            const excessOverFaktur = Math.max(0, projectedTotalTT - fakturVal);
                            const isExceedingFaktur = excessOverFaktur > 0;
                            const canMarkSelesai = projectedSisa <= 0 && draft.jumlahManual > 0;
                            const isStoreOverridden =
                              draft.namaToko.trim().toLowerCase() !==
                              inv.namaToko.trim().toLowerCase();

                            return (
                              <tr
                                key={inv.id}
                                className={
                                  draft.checked
                                    ? 'bg-blue-50/50'
                                    : 'bg-white hover:bg-slate-50'
                                }
                              >
                                <td className="px-2.5 py-2 text-center border-r border-slate-200">
                                  <input
                                    type="checkbox"
                                    checked={draft.checked}
                                    onChange={(e) =>
                                      updateDraft(inv, { checked: e.target.checked })
                                    }
                                    aria-label={`Pilih faktur ${inv.noFaktur}`}
                                    className="w-4 h-4 accent-blue-700 cursor-pointer"
                                  />
                                </td>

                                <td className="px-3 py-2 border-r border-slate-200">
                                  <div className="font-mono font-semibold text-slate-900 whitespace-nowrap">
                                    {inv.noFaktur}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[180px]">
                                    {inv.divisi} · {formatDateDDMMYYYY(inv.tglFaktur)}
                                  </div>
                                  {pullMode === 'FAKTUR' && inv.noRekap && inv.noRekap !== '-' && (
                                    <div className="text-[10px] font-mono text-slate-400">
                                      Rekap: {inv.noRekap}
                                    </div>
                                  )}
                                  {(() => {
                                    const invCab = resolveRecordCabang({
                                      posoMw: inv.posoMw,
                                      divisi: inv.divisi,
                                    });
                                    const isCrossRow =
                                      allowedOperationalBranches.length === 1 &&
                                      !allowedOperationalBranches.includes(invCab);
                                    if (!isCrossRow) return null;
                                    return (
                                      <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-[10px] font-semibold text-violet-800 whitespace-nowrap">
                                        <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                                        Lintas Cabang (Faktur {invCab})
                                      </div>
                                    );
                                  })()}
                                  {allocatedBefore > 0 && sisaNominal === 0 && (
                                    <div className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-semibold text-blue-800">
                                      Dalam TT (Sisa Alokasi 0)
                                    </div>
                                  )}
                                </td>

                                {/* Nama Toko Editable per baris */}
                                <td className="px-2 py-1.5 border-r border-slate-200">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      list="tt-known-stores"
                                      value={draft.namaToko}
                                      onChange={(e) =>
                                        updateDraft(inv, {
                                          namaToko: e.target.value,
                                          checked: true,
                                        })
                                      }
                                      placeholder="Nama Toko penerima..."
                                      aria-label={`Nama Toko untuk faktur ${inv.noFaktur}`}
                                      className={`w-full px-2 py-1.5 text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 ${
                                        isStoreOverridden
                                          ? 'border-blue-400 bg-blue-50/30 font-medium focus:ring-blue-600'
                                          : 'border-slate-300 focus:ring-blue-600'
                                      }`}
                                    />
                                    {isStoreOverridden && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateDraft(inv, { namaToko: inv.namaToko.trim() })
                                        }
                                        title={`Kembalikan ke nama faktur awal (${inv.namaToko})`}
                                        aria-label="Kembalikan nama toko awal"
                                        className="p-1 text-slate-400 hover:text-slate-700 rounded shrink-0 cursor-pointer"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {isStoreOverridden && (
                                    <div className="text-[10px] text-amber-700 mt-0.5 truncate max-w-[220px]">
                                      Faktur awal: {inv.namaToko}
                                    </div>
                                  )}
                                </td>

                                <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                                  <div className="text-slate-800">{formatNominal(inv.jumlah)}</div>
                                  {allocatedBefore > 0 && (
                                    <div className="text-[11px] font-medium text-blue-700 mt-0.5">
                                      Sudah TT: {formatNominal(allocatedBefore)}
                                    </div>
                                  )}
                                </td>

                                <td className="px-2 py-1.5 border-r border-slate-200">
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.jumlahManual}
                                    onWheel={(e) => e.currentTarget.blur()}
                                    onChange={(e) =>
                                      updateDraft(inv, {
                                        jumlahManual: Math.max(0, Number(e.target.value) || 0),
                                        checked: true,
                                      })
                                    }
                                    aria-label={`Jumlah Manual untuk ${inv.noFaktur}`}
                                    className={`w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                      isExceedingFaktur
                                        ? 'border-amber-400 bg-amber-50/30 focus:ring-amber-500'
                                        : 'border-slate-300 focus:ring-blue-600'
                                    }`}
                                  />
                                </td>

                                <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                                  <div
                                    className={`font-medium ${
                                      isExceedingFaktur
                                        ? 'text-slate-600'
                                        : projectedSisa > 0
                                          ? 'text-blue-700'
                                          : 'text-emerald-700'
                                    }`}
                                  >
                                    {formatNominal(projectedSisa)}
                                  </div>
                                  {isExceedingFaktur && (
                                    <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-900">
                                      <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                      +Rp {formatNominal(excessOverFaktur)}
                                    </div>
                                  )}
                                </td>

                                {/* Status Selesai Toggle Column */}
                                <td className="px-2.5 py-2 text-center border-r border-slate-200 whitespace-nowrap">
                                  <label
                                    title={
                                      canMarkSelesai
                                        ? 'Centang Selesai untuk menandai Final TT / Siap Kirim (tetap muncul di antrean Delivery)'
                                        : 'Sisa Alokasi masih > Rp 0, status otomatis Belum Selesai'
                                    }
                                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-semibold select-none transition-colors ${
                                      !canMarkSelesai
                                        ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                                        : draft.isConfirmedSelesai
                                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800 cursor-pointer'
                                          : 'bg-amber-50/70 border-amber-300 text-amber-900 hover:bg-amber-100/70 cursor-pointer'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!canMarkSelesai}
                                      checked={canMarkSelesai && draft.isConfirmedSelesai}
                                      onChange={(e) =>
                                        updateDraft(inv, {
                                          isConfirmedSelesai: e.target.checked,
                                          checked: true,
                                        })
                                      }
                                      aria-label={`Status Selesai untuk ${inv.noFaktur}`}
                                      className="w-3.5 h-3.5 accent-emerald-700 cursor-pointer disabled:cursor-not-allowed"
                                    />
                                    {canMarkSelesai && draft.isConfirmedSelesai ? (
                                      <span className="inline-flex items-center gap-0.5">
                                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                                        Selesai
                                      </span>
                                    ) : (
                                      <span>Belum Selesai</span>
                                    )}
                                  </label>
                                </td>

                                <td className="px-2 py-1.5">
                                  <input
                                    type="text"
                                    value={draft.keterangan}
                                    onChange={(e) =>
                                      updateDraft(inv, {
                                        keterangan: e.target.value,
                                        checked: true,
                                      })
                                    }
                                    placeholder="Parsial, potong retur..."
                                    aria-label={`Keterangan untuk ${inv.noFaktur}`}
                                    className="w-full px-2 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                                  />
                                </td>

                                {pullMode === 'FAKTUR' && (
                                  <td className="px-2 py-2 text-center border-l border-slate-200">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveStagedFaktur(inv.id)}
                                      title={`Hapus ${inv.noFaktur} dari daftar`}
                                      aria-label={`Hapus ${inv.noFaktur} dari daftar`}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              /* TAB 2: Input Manual (Tanpa Data Penjualan) */
              <div className="space-y-4">
                <div className="border border-slate-200 rounded-md p-4 bg-slate-50/40 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {/* 1. Divisi (dari Master Setup) */}
                    <div>
                      <label
                        htmlFor="ttm-divisi"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Divisi <span className="text-red-600">*</span>
                      </label>
                      <select
                        id="ttm-divisi"
                        value={manualForm.divisi}
                        onChange={(e) => {
                          setManualForm((prev) => ({ ...prev, divisi: e.target.value }));
                          if (errorMsg) setErrorMsg('');
                        }}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      >
                        <option value="">-- Pilih Divisi --</option>
                        {masterDivisi.map((div) => (
                          <option key={div} value={div}>
                            {div}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* 2. Tgl Tanda Terima */}
                    <div>
                      <label
                        htmlFor="ttm-tgl-tt"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Tgl Tanda Terima <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="ttm-tgl-tt"
                        type="date"
                        value={manualForm.tglTandaTerima}
                        onChange={(e) => {
                          setManualForm((prev) => ({ ...prev, tglTandaTerima: e.target.value }));
                          if (errorMsg) setErrorMsg('');
                        }}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 3. No Tanda Terima */}
                    <div>
                      <label
                        htmlFor="ttm-no-tt"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        No Tanda Terima <span className="text-red-600">*</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="ttm-no-tt"
                          type="text"
                          value={manualForm.noTandaTerima}
                          onChange={(e) => {
                            setManualForm((prev) => ({ ...prev, noTandaTerima: e.target.value }));
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="Contoh: TT-261201-001"
                          className="flex-1 min-w-0 px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={handleRegenerateManualNoTT}
                          title="Generate nomor urut otomatis"
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Auto
                        </button>
                      </div>
                    </div>

                    {/* 4. Tgl Faktur (Opsional) */}
                    <div>
                      <label
                        htmlFor="ttm-tgl-faktur"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Tgl Faktur <span className="text-slate-400 font-normal">(opsional)</span>
                      </label>
                      <input
                        id="ttm-tgl-faktur"
                        type="date"
                        value={manualForm.tglFaktur}
                        onChange={(e) =>
                          setManualForm((prev) => ({ ...prev, tglFaktur: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 5. No Rekap */}
                    <div>
                      <label
                        htmlFor="ttm-no-rekap"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        No Rekap <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="ttm-no-rekap"
                        type="text"
                        value={manualForm.noRekap}
                        onChange={(e) => {
                          setManualForm((prev) => ({ ...prev, noRekap: e.target.value }));
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="Contoh: PL-001"
                        className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 6. No Faktur */}
                    <div>
                      <label
                        htmlFor="ttm-no-faktur"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        No Faktur <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="ttm-no-faktur"
                        type="text"
                        value={manualForm.noFaktur}
                        onChange={(e) => {
                          setManualForm((prev) => ({ ...prev, noFaktur: e.target.value }));
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="Contoh: FJ-OLD-001"
                        className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 7. Nama Toko (Free text + Autocomplete!) */}
                    <div>
                      <label
                        htmlFor="ttm-nama-toko"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Nama Toko <span className="text-red-600">*</span>
                      </label>
                      <div className="space-y-1.5">
                        <FreeTextAutocompleteInput
                          id="ttm-nama-toko"
                          value={manualForm.namaToko}
                          options={knownStoreNames}
                          onChange={(val) => {
                            setManualForm((prev) => ({ ...prev, namaToko: val }));
                            if (errorMsg) setErrorMsg('');
                          }}
                          placeholder="Ketik atau pilih Nama Toko / Outlet"
                          ariaLabel="Nama Toko Manual"
                        />
                        {stagedManualItems.length > 0 && manualForm.namaToko.trim() && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleApplyManualStoreToStaged}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                            >
                              <ArrowDownToLine className="w-3 h-3" />
                              Terapkan ke semua faktur di bawah
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 8. Area */}
                    <div>
                      <label
                        htmlFor="ttm-area"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Area
                      </label>
                      <input
                        id="ttm-area"
                        type="text"
                        value={manualForm.area}
                        onChange={(e) =>
                          setManualForm((prev) => ({ ...prev, area: e.target.value }))
                        }
                        placeholder="Contoh: Poso Kota, Bungku"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 9. Jumlah Manual */}
                    <div>
                      <label
                        htmlFor="ttm-jumlah-manual"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Jumlah Manual <span className="text-red-600">*</span>
                      </label>
                      <input
                        id="ttm-jumlah-manual"
                        type="number"
                        min={0}
                        value={manualForm.jumlahManual}
                        onWheel={(e) => e.currentTarget.blur()}
                        onChange={(e) => {
                          setManualForm((prev) => ({ ...prev, jumlahManual: e.target.value }));
                          if (errorMsg) setErrorMsg('');
                        }}
                        placeholder="0"
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>

                    {/* 10. Keterangan */}
                    <div>
                      <label
                        htmlFor="ttm-keterangan"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Keterangan
                      </label>
                      <input
                        id="ttm-keterangan"
                        type="text"
                        value={manualForm.keterangan}
                        onChange={(e) =>
                          setManualForm((prev) => ({ ...prev, keterangan: e.target.value }))
                        }
                        placeholder="Contoh: Saldo awal tanda terima lama"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="pt-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Untuk memasukkan beberapa faktur dalam satu No Tanda Terima, klik tombol di kanan.
                    </span>
                    <button
                      type="button"
                      onClick={handleStageManualRow}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Tambah ke Daftar
                    </button>
                  </div>
                </div>

                {/* Daftar Sementara untuk Multi-Faktur Manual */}
                {stagedManualItems.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        Daftar Faktur Manual Siap Simpan ({stagedManualItems.length} Faktur)
                      </span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        Total: Rp {formatNominal(stagedManualTotal)}
                      </span>
                    </div>

                    <div className="border border-slate-300 rounded-md overflow-auto max-h-[45vh] bg-white">
                      <table className="w-full text-xs border-collapse min-w-[700px]">
                        <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                          <tr>
                            <th className="px-2.5 py-2 text-left font-semibold border-r border-slate-200">
                              No TT / Divisi
                            </th>
                            <th className="px-2.5 py-2 text-left font-semibold border-r border-slate-200">
                              No Rekap / Faktur
                            </th>
                            <th className="px-2.5 py-2 text-left font-semibold border-r border-slate-200 min-w-[200px]">
                              Nama Toko / Area
                            </th>
                            <th className="px-2.5 py-2 text-right font-semibold border-r border-slate-200">
                              Jumlah Manual
                            </th>
                            <th className="px-2 py-2 text-center font-semibold w-12">Hapus</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {stagedManualItems.map((item) => (
                            <tr key={item.id} className="bg-white hover:bg-slate-50">
                              <td className="px-2.5 py-2 border-r border-slate-200">
                                <div className="font-mono font-semibold text-slate-900">
                                  {item.noTandaTerima}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {item.divisi} · {formatDateDDMMYYYY(item.tglTandaTerima)}
                                </div>
                              </td>
                              <td className="px-2.5 py-2 border-r border-slate-200 font-mono">
                                <div className="font-medium text-slate-900">{item.noFaktur}</div>
                                <div className="text-[11px] text-slate-500">Rekap: {item.noRekap}</div>
                              </td>
                              <td className="px-2 py-1.5 border-r border-slate-200">
                                <input
                                  type="text"
                                  list="tt-known-stores"
                                  value={item.namaToko}
                                  onChange={(e) =>
                                    handleUpdateStagedManualStore(item.id, e.target.value)
                                  }
                                  aria-label={`Edit Nama Toko untuk ${item.noFaktur}`}
                                  className="w-full px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                />
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {item.area || '-'}
                                  {item.namaTokoAsli &&
                                    item.namaTokoAsli.toLowerCase() !==
                                      item.namaToko.trim().toLowerCase() && (
                                      <span className="ml-1.5 text-amber-700">
                                        · Faktur awal: {item.namaTokoAsli}
                                      </span>
                                    )}
                                </div>
                              </td>
                              <td className="px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatNominal(item.jumlahManual)}
                              </td>
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveStagedManual(item.id)}
                                  aria-label={`Hapus ${item.noFaktur}`}
                                  className="inline-flex items-center justify-center w-6 h-6 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Drawer Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 space-y-3">
            {activeTab === 'penjualan' && selectedSummary.count > 0 && (
              <div className="space-y-2 pb-2.5 border-b border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 tabular-nums">
                  <span className="font-semibold text-slate-900">
                    Ringkasan Terpilih ({selectedSummary.count} Faktur ·{' '}
                    <span className="text-emerald-700">{selectedSummary.selesaiCount} Selesai</span>
                    {selectedSummary.count - selectedSummary.selesaiCount > 0 && (
                      <span className="text-amber-700">
                        , {selectedSummary.count - selectedSummary.selesaiCount} Belum Selesai
                      </span>
                    )}
                    )
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono">
                    <span>Sisa Awal: {formatNominal(selectedSummary.totalFaktur)}</span>
                    <span aria-hidden="true" className="text-slate-300">|</span>
                    <span>Manual: {formatNominal(selectedSummary.totalManual)}</span>
                    <span aria-hidden="true" className="text-slate-300">|</span>
                    <span className="text-slate-700">
                      Sisa Alokasi: {formatNominal(selectedSummary.totalSisaAfter)}
                    </span>
                  </div>
                </div>
                {selectedSummary.excessCount > 0 && (
                  <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                    <span>
                      <strong>
                        Melebihi Nilai Faktur (+Rp {formatNominal(selectedSummary.totalExcess)})
                      </strong>{' '}
                      pada {selectedSummary.excessCount} faktur. Anda tetap dapat menyimpan data ini
                      (misalnya selisih harga normal/diskon atau barang bonus).
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {activeTab === 'manual' && manualSubmitCount > 1
                  ? `Simpan Tanda Terima (${manualSubmitCount})`
                  : 'Simpan Tanda Terima'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
