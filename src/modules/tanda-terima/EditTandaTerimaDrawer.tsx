import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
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
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { FreeTextAutocompleteInput } from '../../components/FreeTextAutocompleteInput';
import { useAuth } from '../../context/AuthContext';
import { CabangWilayah } from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import {
  loadAllKnownStoreNames,
  loadTandaTerimaFromStorage,
  saveTandaTerimaToStorage,
  syncTandaTerimaStoreNamesToDownstream,
} from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { diffAndLogRecordList, recordAuditLog } from '../../services/auditLogService';
import {
  buildTTLockedInvoiceLookup,
  isInvoiceTTLocked,
  recalculatePenjualanForTandaTerimaChanges,
  syncTandaTerimaSelesaiFlagsToParents,
  TandaTerimaFakturSelesaiDecision,
} from '../../services/konfirmasiSelesaiService';
import { AuditFieldDef } from '../../types/auditLog';
import { isPenjualanTTLocked, PenjualanItem } from '../../types/penjualan';
import {
  detectTandaTerimaJenis,
  isTandaTerimaConfirmedSelesai,
  JenisTandaTerima,
  TandaTerimaItem,
  TT_STATUS_AKTIF,
  TT_STATUS_FINAL_SIAP_KIRIM,
} from '../../types/tandaTerima';
import { isBranchInAllowedList, resolveRecordCabang } from '../../utils/branchAccess';
import { formatDateDDMMYYYY, formatNominal, generateId } from '../../utils/format';
import { normInvoiceKey } from '../../utils/partialInvoice';
import { SearchableSelect, SelectOption } from './SearchableSelect';

interface EditTandaTerimaDrawerProps {
  open: boolean;
  targetNoTandaTerima: string | null;
  allItems: TandaTerimaItem[];
  onClose: () => void;
  onSaved: (result: { updatedList: TandaTerimaItem[]; summaryMessage: string }) => void;
}

interface EditableTTRow {
  id: string;
  isNew: boolean;
  divisi: string;
  tglFaktur: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  namaTokoAsli?: string;
  area: string;
  jumlahFaktur: number;
  jumlahManual: number;
  keterangan: string;
  penjualanId?: string;
  source?: 'penjualan' | 'manual' | 'import';
  isConfirmedSelesai: boolean;
  confirmedSelesaiAt?: string;
  confirmedSelesaiBy?: string;
  cabang?: CabangWilayah;
  isLintasCabang?: boolean;
  cabangAsal?: CabangWilayah;
  cabangPembuat?: CabangWilayah;
  originalRow?: TandaTerimaItem;
}

const EDIT_TT_AUDIT_FIELDS: AuditFieldDef<TandaTerimaItem>[] = [
  { key: 'tglTandaTerima', label: 'Tgl Tanda Terima', type: 'date' },
  { key: 'noTandaTerima', label: 'No Tanda Terima', type: 'text' },
  { key: 'jenisTT', label: 'Jenis TT', type: 'text' },
  { key: 'noRekap', label: 'No Rekap', type: 'text' },
  { key: 'noFaktur', label: 'No Faktur', type: 'text' },
  { key: 'namaToko', label: 'Nama Toko', type: 'text' },
  { key: 'jumlahManual', label: 'Jumlah Manual', type: 'currency' },
  { key: 'status', label: 'Status Selesai', type: 'text' },
  { key: 'keterangan', label: 'Keterangan', type: 'text' },
];

export function EditTandaTerimaDrawer({
  open,
  targetNoTandaTerima,
  allItems,
  onClose,
  onSaved,
}: EditTandaTerimaDrawerProps) {
  const {
    session,
    canDeleteData,
    allowedOperationalBranches,
    homebaseCabang,
    canCrossBranchSetoran,
  } = useAuth();
  const canToggleCrossBranch = Boolean(canCrossBranchSetoran);
  const creatorCabang: CabangWilayah =
    homebaseCabang !== 'ALL'
      ? homebaseCabang
      : allowedOperationalBranches[0] ?? 'PS';

  const [penjualanList, setPenjualanList] = useState<PenjualanItem[]>([]);
  const [snapshotAllTT, setSnapshotAllTT] = useState<TandaTerimaItem[]>(() => allItems);
  const [knownStoreNames, setKnownStoreNames] = useState<string[]>([]);

  const [mode, setMode] = useState<JenisTandaTerima>('REKAP');
  const [detectedInitialMode, setDetectedInitialMode] = useState<JenisTandaTerima>('REKAP');
  const [allowCrossBranch, setAllowCrossBranch] = useState<boolean>(
    allowedOperationalBranches.length >= 2
  );
  const [noTandaTerima, setNoTandaTerima] = useState<string>('');
  const [tglTandaTerima, setTglTandaTerima] = useState<string>('');
  const [headerNamaToko, setHeaderNamaToko] = useState<string>('');
  const [draftRows, setDraftRows] = useState<EditableTTRow[]>([]);
  const [originalGroupRows, setOriginalGroupRows] = useState<TandaTerimaItem[]>([]);

  const [addFakturPickerValue, setAddFakturPickerValue] = useState<string>('');
  const [addRekapPickerValue, setAddRekapPickerValue] = useState<string>('');
  const [feedbackMsg, setFeedbackMsg] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: open,
    onBackgroundRefresh: () => {},
  });

  const loadSnapshotForTarget = useCallback(
    (targetNo: string) => {
      const latestPenjualan = loadPenjualanFromStorage();
      const latestAllTT = loadTandaTerimaFromStorage();
      setPenjualanList(latestPenjualan);
      setSnapshotAllTT(latestAllTT);
      setKnownStoreNames(loadAllKnownStoreNames());

      const targetKey = normInvoiceKey(targetNo);
      const matchingRows = latestAllTT.filter(
        (row) => normInvoiceKey(row.noTandaTerima) === targetKey
      );

      const penjualanById = new Map<string, PenjualanItem>();
      const penjualanByFaktur = new Map<string, PenjualanItem>();
      latestPenjualan.forEach((inv) => {
        penjualanById.set(inv.id, inv);
        const fk = normInvoiceKey(inv.noFaktur);
        if (fk && fk !== '-' && !penjualanByFaktur.has(fk)) {
          penjualanByFaktur.set(fk, inv);
        }
      });

      const detected = detectTandaTerimaJenis(matchingRows);
      setDetectedInitialMode(detected);
      setMode(detected);
      setOriginalGroupRows(matchingRows);
      setNoTandaTerima(matchingRows[0]?.noTandaTerima ?? targetNo);
      setTglTandaTerima(matchingRows[0]?.tglTandaTerima ?? '');
      setHeaderNamaToko(matchingRows[0]?.namaToko ?? '');

      const initialDrafts: EditableTTRow[] = matchingRows.map((row) => {
        const fk = normInvoiceKey(row.noFaktur);
        const parent =
          (row.penjualanId ? penjualanById.get(row.penjualanId) : undefined) ??
          (fk ? penjualanByFaktur.get(fk) : undefined);
        const effectiveConfirmed =
          isTandaTerimaConfirmedSelesai(row) ||
          (parent ? isPenjualanTTLocked(parent) : false);

        return {
          id: row.id,
          isNew: false,
          divisi: row.divisi || parent?.divisi || '-',
          tglFaktur: row.tglFaktur || parent?.tglFaktur || '',
          noRekap: row.noRekap || parent?.noRekap || '-',
          noFaktur: row.noFaktur,
          namaToko: row.namaToko,
          namaTokoAsli: row.namaTokoAsli || parent?.namaToko,
          area: row.area || parent?.area || '-',
          jumlahFaktur: parent
            ? Math.max(0, Number(parent.jumlah) || 0)
            : Math.max(0, Number(row.jumlahFaktur) || 0),
          jumlahManual: Math.max(0, Number(row.jumlahManual) || 0),
          keterangan: row.keterangan || '',
          penjualanId: row.penjualanId || parent?.id,
          source: row.source,
          isConfirmedSelesai: effectiveConfirmed,
          confirmedSelesaiAt: row.confirmedSelesaiAt || parent?.confirmedSelesaiAt,
          confirmedSelesaiBy: row.confirmedSelesaiBy || parent?.confirmedSelesaiBy,
          cabang: row.cabang,
          isLintasCabang: row.isLintasCabang,
          cabangAsal: row.cabangAsal,
          cabangPembuat: row.cabangPembuat,
          originalRow: row,
        };
      });

      setAllowCrossBranch(
        allowedOperationalBranches.length >= 2 || matchingRows.some((r) => r.isLintasCabang)
      );
      setDraftRows(initialDrafts);
      setAddFakturPickerValue('');
      setAddRekapPickerValue('');
      setFeedbackMsg('');
      setErrorMsg('');
      markSynced();
    },
    [markSynced]
  );

  // Load rows ONCE when drawer opens or target changes — NEVER reset draft on background cloud sync!
  useEffect(() => {
    if (!open || !targetNoTandaTerima) return;
    loadSnapshotForTarget(targetNoTandaTerima);
  }, [open, targetNoTandaTerima, loadSnapshotForTarget]);

  const handleManualReloadCandidates = () => {
    setPenjualanList(loadPenjualanFromStorage());
    setSnapshotAllTT(loadTandaTerimaFromStorage());
    setKnownStoreNames(loadAllKnownStoreNames());
    markSynced();
    setFeedbackMsg('Daftar faktur susulan & referensi berhasil dimuat ulang tanpa menghapus draft.');
  };

  // All TT items OUTSIDE the currently edited group (used to calculate accurate cumulative allocation)
  const otherTandaTerimaItems = useMemo(() => {
    const originalIdSet = new Set(originalGroupRows.map((r) => r.id));
    return snapshotAllTT.filter((item) => !originalIdSet.has(item.id));
  }, [snapshotAllTT, originalGroupRows]);

  // Sum of manual amounts from OTHER TTs keyed by penjualanId & normalized noFaktur
  const otherManualByKey = useMemo(() => {
    const byPid = new Map<string, number>();
    const byFk = new Map<string, number>();
    otherTandaTerimaItems.forEach((tt) => {
      const amt = Math.max(0, Number(tt.jumlahManual) || 0);
      if (tt.penjualanId) {
        byPid.set(tt.penjualanId, (byPid.get(tt.penjualanId) ?? 0) + amt);
      }
      const fk = normInvoiceKey(tt.noFaktur);
      if (fk && fk !== '-') {
        byFk.set(fk, (byFk.get(fk) ?? 0) + amt);
      }
    });
    return { byPid, byFk };
  }, [otherTandaTerimaItems]);

  // Sum of manual amounts WITHIN current draftRows keyed by normalized noFaktur (in case same invoice appears twice)
  const draftManualTotalByFaktur = useMemo(() => {
    const map = new Map<string, number>();
    draftRows.forEach((row) => {
      const fk = normInvoiceKey(row.noFaktur);
      if (!fk || fk === '-') return;
      map.set(fk, (map.get(fk) ?? 0) + Math.max(0, Number(row.jumlahManual) || 0));
    });
    return map;
  }, [draftRows]);

  const getOtherTTAllocated = (row: Pick<EditableTTRow, 'penjualanId' | 'noFaktur'>): number => {
    const fk = normInvoiceKey(row.noFaktur);
    if (fk && fk !== '-' && otherManualByKey.byFk.has(fk)) {
      return otherManualByKey.byFk.get(fk) ?? 0;
    }
    if (row.penjualanId && otherManualByKey.byPid.has(row.penjualanId)) {
      return otherManualByKey.byPid.get(row.penjualanId) ?? 0;
    }
    return 0;
  };

  const getRowMetrics = (row: EditableTTRow) => {
    const fakturVal = Math.max(0, Number(row.jumlahFaktur) || 0);
    const otherAllocated = getOtherTTAllocated(row);
    const fk = normInvoiceKey(row.noFaktur);
    const currentGroupTotal =
      fk && fk !== '-'
        ? (draftManualTotalByFaktur.get(fk) ?? row.jumlahManual)
        : row.jumlahManual;
    const projectedTotalTT = otherAllocated + currentGroupTotal;
    const projectedSisa = Math.max(0, fakturVal - projectedTotalTT);
    const excessOverFaktur = Math.max(0, projectedTotalTT - fakturVal);
    const canMarkSelesai = row.jumlahManual > 0 && projectedSisa <= 0;

    return {
      fakturVal,
      otherAllocated,
      projectedTotalTT,
      projectedSisa,
      excessOverFaktur,
      canMarkSelesai,
    };
  };

  // Build TT-only locked invoice lookup (`isTTLocked: true`) when adding follow-up invoices
  const lockedLookup = useMemo(
    () =>
      buildTTLockedInvoiceLookup({
        penjualanList,
        tandaTerimaList: snapshotAllTT,
      }),
    [penjualanList, snapshotAllTT]
  );

  // Keys already present inside current draftRows
  const existingDraftKeys = useMemo(() => {
    const pids = new Set<string>();
    const fks = new Set<string>();
    draftRows.forEach((row) => {
      if (row.penjualanId) pids.add(row.penjualanId);
      const fk = normInvoiceKey(row.noFaktur);
      if (fk && fk !== '-') fks.add(fk);
    });
    return { pids, fks };
  }, [draftRows]);

  // Invoices eligible to be added as follow-up rows (NOT TT-locked, NOT already in this TT, within branch scope unless cross-branch enabled)
  const addableInvoices = useMemo(() => {
    const allowAllBranches = allowCrossBranch && canCrossBranchSetoran;
    return penjualanList.filter((inv) => {
      if (!allowAllBranches) {
        const invCabang = resolveRecordCabang({
          posoMw: inv.posoMw,
          divisi: inv.divisi,
        });
        if (allowedOperationalBranches.length >= 2) {
          if (invCabang !== creatorCabang) return false;
        } else if (!isBranchInAllowedList(invCabang, allowedOperationalBranches)) {
          return false;
        }
      }
      if (isInvoiceTTLocked(inv, lockedLookup)) return false;
      if (existingDraftKeys.pids.has(inv.id)) return false;
      const fk = normInvoiceKey(inv.noFaktur);
      if (fk && fk !== '-' && existingDraftKeys.fks.has(fk)) return false;
      return true;
    });
  }, [
    penjualanList,
    lockedLookup,
    existingDraftKeys,
    allowedOperationalBranches,
    allowCrossBranch,
    canCrossBranchSetoran,
    creatorCabang,
  ]);

  const getAvailableSisaForPenjualan = (inv: PenjualanItem): number => {
    const fk = normInvoiceKey(inv.noFaktur);
    const used =
      (fk && fk !== '-' ? otherManualByKey.byFk.get(fk) : undefined) ??
      otherManualByKey.byPid.get(inv.id) ??
      0;
    return Math.max(0, (Number(inv.jumlah) || 0) - used);
  };

  // Picker options for FAKTUR mode
  const addFakturOptions: SelectOption[] = useMemo(() => {
    return addableInvoices.map((inv) => {
      const sisa = getAvailableSisaForPenjualan(inv);
      const invCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
      const isCross =
        allowedOperationalBranches.length === 1 &&
        !allowedOperationalBranches.includes(invCabang);
      return {
        value: inv.id,
        label: `${inv.noFaktur} — ${inv.namaToko}${isCross ? ` [Faktur ${invCabang}]` : ''}`,
        sublabel: `${inv.divisi} · Sisa Rp ${formatNominal(sisa)}${isCross ? ` · Lintas Cabang (${invCabang})` : ''}`,
      };
    });
  }, [addableInvoices, otherManualByKey, allowedOperationalBranches]);

  // Picker options for REKAP mode
  const addRekapOptions: SelectOption[] = useMemo(() => {
    const map = new Map<string, { count: number; stores: string[]; crossOrigin?: CabangWilayah }>();
    addableInvoices.forEach((inv) => {
      const key = inv.noRekap?.trim() || '-';
      if (!map.has(key)) map.set(key, { count: 0, stores: [] });
      const entry = map.get(key)!;
      entry.count += 1;
      const s = inv.namaToko.trim();
      if (s && !entry.stores.includes(s)) entry.stores.push(s);
      if (allowedOperationalBranches.length === 1) {
        const invCab = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
        if (!allowedOperationalBranches.includes(invCab)) {
          entry.crossOrigin = invCab;
        }
      }
    });
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id'))
      .map(([noRekap, info]) => ({
        value: noRekap,
        label: noRekap,
        sublabel: `${info.stores.length === 1 ? info.stores[0] : `${info.stores.length} toko`} · +${info.count} faktur tersisa${info.crossOrigin ? ` · [Faktur ${info.crossOrigin}]` : ''}`,
      }));
  }, [addableInvoices, allowedOperationalBranches]);

  const handleToggleMode = () => {
    const nextMode: JenisTandaTerima = mode === 'REKAP' ? 'FAKTUR' : 'REKAP';
    setMode(nextMode);
    setAddFakturPickerValue('');
    setAddRekapPickerValue('');
    setFeedbackMsg(
      `Mode diubah ke ${nextMode === 'REKAP' ? 'Tanda Terima Rekap' : 'Tanda Terima Faktur'}.`
    );
  };

  const handleAddSingleFaktur = (penjualanId: string) => {
    if (!penjualanId) return;
    const inv = addableInvoices.find((i) => i.id === penjualanId);
    setAddFakturPickerValue('');
    if (!inv) return;

    const sisa = getAvailableSisaForPenjualan(inv);
    const defaultStore = headerNamaToko.trim() || inv.namaToko.trim();
    const sourceCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
    const isCrossBranch =
      allowedOperationalBranches.length === 1 &&
      !allowedOperationalBranches.includes(sourceCabang);

    setDraftRows((prev) => [
      ...prev,
      {
        id: generateId('tt'),
        isNew: true,
        divisi: inv.divisi || '-',
        tglFaktur: inv.tglFaktur || '',
        noRekap: inv.noRekap || '-',
        noFaktur: inv.noFaktur,
        namaToko: defaultStore,
        namaTokoAsli: inv.namaToko.trim(),
        area: inv.area || '-',
        jumlahFaktur: Math.max(0, Number(inv.jumlah) || 0),
        jumlahManual: sisa > 0 ? sisa : Math.max(0, Number(inv.jumlah) || 0),
        keterangan: '',
        penjualanId: inv.id,
        source: 'penjualan',
        isConfirmedSelesai: false,
        cabang: isCrossBranch ? creatorCabang : sourceCabang,
        ...(isCrossBranch
          ? {
              isLintasCabang: true,
              cabangAsal: sourceCabang,
              cabangPembuat: creatorCabang,
            }
          : {}),
      },
    ]);
    setFeedbackMsg(`Faktur susulan ${inv.noFaktur} (${inv.namaToko}) ditambahkan ke daftar.`);
    setErrorMsg('');
  };

  const handleAddFromRekap = (noRekap: string) => {
    if (!noRekap) return;
    const matching = addableInvoices.filter(
      (inv) => (inv.noRekap?.trim() || '-') === noRekap
    );
    setAddRekapPickerValue('');
    if (matching.length === 0) {
      setFeedbackMsg(`Tidak ada faktur aktif tersisa pada No Rekap ${noRekap}.`);
      return;
    }

    const defaultStore = headerNamaToko.trim();
    const additions: EditableTTRow[] = matching.map((inv) => {
      const sisa = getAvailableSisaForPenjualan(inv);
      const sourceCabang = resolveRecordCabang({ posoMw: inv.posoMw, divisi: inv.divisi });
      const isCrossBranch =
        allowedOperationalBranches.length === 1 &&
        !allowedOperationalBranches.includes(sourceCabang);
      return {
        id: generateId('tt'),
        isNew: true,
        divisi: inv.divisi || '-',
        tglFaktur: inv.tglFaktur || '',
        noRekap: inv.noRekap || '-',
        noFaktur: inv.noFaktur,
        namaToko: defaultStore || inv.namaToko.trim(),
        namaTokoAsli: inv.namaToko.trim(),
        area: inv.area || '-',
        jumlahFaktur: Math.max(0, Number(inv.jumlah) || 0),
        jumlahManual: sisa > 0 ? sisa : Math.max(0, Number(inv.jumlah) || 0),
        keterangan: '',
        penjualanId: inv.id,
        source: 'penjualan',
        isConfirmedSelesai: false,
        cabang: isCrossBranch ? creatorCabang : sourceCabang,
        ...(isCrossBranch
          ? {
              isLintasCabang: true,
              cabangAsal: sourceCabang,
              cabangPembuat: creatorCabang,
            }
          : {}),
      };
    });

    setDraftRows((prev) => [...prev, ...additions]);
    setFeedbackMsg(`${additions.length} faktur dari No Rekap ${noRekap} ditambahkan ke daftar.`);
    setErrorMsg('');
  };

  const handleApplyHeaderStore = () => {
    const target = headerNamaToko.trim();
    if (!target || draftRows.length === 0) return;
    setDraftRows((prev) => prev.map((r) => ({ ...r, namaToko: target })));
    setFeedbackMsg(`Nama toko "${target}" diterapkan ke seluruh ${draftRows.length} faktur.`);
  };

  const handleUpdateRow = (id: string, patch: Partial<EditableTTRow>) => {
    setDraftRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const merged = { ...row, ...patch };
        // If jumlahManual changed and projected Sisa Alokasi becomes > 0, reset Status Selesai to Belum Selesai
        if (patch.jumlahManual !== undefined) {
          const otherAllocated = getOtherTTAllocated(merged);
          const fk = normInvoiceKey(merged.noFaktur);
          const otherSameDraft = prev.reduce((sum, r) => {
            if (r.id === id) return sum;
            return normInvoiceKey(r.noFaktur) === fk ? sum + Math.max(0, r.jumlahManual) : sum;
          }, 0);
          const projectedSisa = Math.max(
            0,
            merged.jumlahFaktur - (otherAllocated + otherSameDraft + merged.jumlahManual)
          );
          if (projectedSisa > 0 || merged.jumlahManual <= 0) {
            merged.isConfirmedSelesai = false;
          }
        }
        return merged;
      })
    );
    if (errorMsg) setErrorMsg('');
  };

  const handleRemoveRow = (id: string) => {
    setDraftRows((prev) => prev.filter((r) => r.id !== id));
    if (errorMsg) setErrorMsg('');
  };

  // Eligible rows for "Centang Selesai Semua" in REKAP mode
  const eligibleSelesaiRows = useMemo(
    () => draftRows.filter((row) => getRowMetrics(row).canMarkSelesai),
    [draftRows, otherManualByKey, draftManualTotalByFaktur]
  );

  const allEligibleSelesaiChecked =
    eligibleSelesaiRows.length > 0 &&
    eligibleSelesaiRows.every((row) => row.isConfirmedSelesai);

  const handleCentangSelesaiSemua = () => {
    if (eligibleSelesaiRows.length === 0) return;
    const nextVal = !allEligibleSelesaiChecked;
    const eligibleIds = new Set(eligibleSelesaiRows.map((r) => r.id));
    setDraftRows((prev) =>
      prev.map((row) =>
        eligibleIds.has(row.id) ? { ...row, isConfirmedSelesai: nextVal } : row
      )
    );
    setFeedbackMsg(
      nextVal
        ? `${eligibleSelesaiRows.length} faktur dengan Sisa Alokasi Rp 0 dicentang Selesai.`
        : `Centang Selesai dibatalkan untuk ${eligibleSelesaiRows.length} faktur.`
    );
  };

  const summary = useMemo(() => {
    let totalFaktur = 0;
    let totalManual = 0;
    let selesaiCount = 0;
    let excessCount = 0;
    let totalExcess = 0;

    draftRows.forEach((row) => {
      const m = getRowMetrics(row);
      totalFaktur += m.fakturVal;
      totalManual += Math.max(0, Number(row.jumlahManual) || 0);
      if (m.canMarkSelesai && row.isConfirmedSelesai) {
        selesaiCount += 1;
      }
      if (m.excessOverFaktur > 0) {
        excessCount += 1;
        totalExcess += m.excessOverFaktur;
      }
    });

    return {
      totalRows: draftRows.length,
      totalFaktur,
      totalManual,
      selesaiCount,
      belumSelesaiCount: draftRows.length - selesaiCount,
      excessCount,
      totalExcess,
    };
  }, [draftRows, otherManualByKey, draftManualTotalByFaktur]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    const trimmedNoTT = noTandaTerima.trim();
    if (!trimmedNoTT) {
      setErrorMsg('No Tanda Terima wajib diisi.');
      return;
    }
    if (!tglTandaTerima.trim()) {
      setErrorMsg('Tgl Tanda Terima wajib diisi.');
      return;
    }
    if (draftRows.length === 0) {
      setErrorMsg('Minimal harus ada 1 faktur pada Tanda Terima ini.');
      return;
    }

    for (const row of draftRows) {
      if (!row.namaToko.trim()) {
        setErrorMsg(`Nama Toko untuk faktur ${row.noFaktur} tidak boleh kosong.`);
        return;
      }
      const amt = Math.max(0, Math.round(Number(row.jumlahManual) || 0));
      if (amt <= 0) {
        setErrorMsg(`Jumlah Manual untuk faktur ${row.noFaktur} harus lebih besar dari 0.`);
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const actorName = session?.namaLengkap?.trim() || session?.username?.trim() || 'Admin';

    const finalizedGroupRows: TandaTerimaItem[] = draftRows.map((row) => {
      const m = getRowMetrics(row);
      const manualAmount = Math.max(0, Math.round(Number(row.jumlahManual) || 0));
      const effectiveSelesai = m.canMarkSelesai && row.isConfirmedSelesai;
      const base = row.originalRow;

      return {
        ...(base ? base : {}),
        id: row.id,
        tglTandaTerima: tglTandaTerima.trim(),
        divisi: row.divisi.trim() || '-',
        noTandaTerima: trimmedNoTT,
        tglFaktur: row.tglFaktur,
        noRekap: row.noRekap.trim() || '-',
        noFaktur: row.noFaktur.trim(),
        namaToko: row.namaToko.trim(),
        namaTokoAsli: row.namaTokoAsli,
        area: row.area || '-',
        jumlahFaktur: row.jumlahFaktur,
        jumlahManual: manualAmount,
        keterangan: row.keterangan.trim(),
        jenisTT: mode,
        penjualanId: row.penjualanId,
        source: row.source ?? 'penjualan',
        isConfirmedSelesai: effectiveSelesai,
        isConfirmedTT: effectiveSelesai,
        isTTLocked: effectiveSelesai,
        status: effectiveSelesai ? TT_STATUS_FINAL_SIAP_KIRIM : TT_STATUS_AKTIF,
        confirmedSelesaiAt: effectiveSelesai
          ? row.confirmedSelesaiAt || nowIso
          : undefined,
        confirmedSelesaiBy: effectiveSelesai
          ? row.confirmedSelesaiBy || actorName
          : undefined,
        cabang:
          row.cabang ??
          base?.cabang ??
          resolveRecordCabang({
            divisi: row.divisi,
            fallback: homebaseCabang === 'MW' ? 'MW' : 'PS',
          }),
        ...(row.isLintasCabang || base?.isLintasCabang
          ? {
              isLintasCabang: true,
              cabangAsal: row.cabangAsal ?? base?.cabangAsal,
              cabangPembuat: row.cabangPembuat ?? base?.cabangPembuat ?? creatorCabang,
            }
          : {}),
      };
    });

    // Build next complete skppf_tanda_terima array merged safely against latest storage
    const latestAllFromStorage = loadTandaTerimaFromStorage();
    const originalIdSet = new Set(originalGroupRows.map((r) => r.id));
    const finalizedById = new Map<string, TandaTerimaItem>();
    finalizedGroupRows.forEach((r) => finalizedById.set(r.id, r));

    const updatedExisting: TandaTerimaItem[] = [];
    const insertedIds = new Set<string>();

    latestAllFromStorage.forEach((item) => {
      if (!originalIdSet.has(item.id)) {
        updatedExisting.push(item);
        return;
      }
      const updated = finalizedById.get(item.id);
      if (updated) {
        updatedExisting.push(updated);
        insertedIds.add(updated.id);
      }
    });

    // Prepend any newly added follow-up rows to the front (or alongside the group)
    const newlyAddedRows = finalizedGroupRows.filter((r) => !insertedIds.has(r.id));
    const nextFullList = [...newlyAddedRows, ...updatedExisting];

    // 1. Persist Tanda Terima & sync store names downstream
    saveTandaTerimaToStorage(nextFullList);
    syncTandaTerimaStoreNamesToDownstream(finalizedGroupRows, originalGroupRows);

    // 2. Sync per-invoice Status Selesai decisions to parent skppf_penjualan & sibling TT rows
    const decisions: TandaTerimaFakturSelesaiDecision[] = finalizedGroupRows.map((row) => ({
      penjualanId: row.penjualanId,
      noFaktur: row.noFaktur,
      confirmed: isTandaTerimaConfirmedSelesai(row),
    }));

    const { updatedTandaTerimaList: afterDecisionTT, confirmedFakturs, unconfirmedFakturs } =
      syncTandaTerimaSelesaiFlagsToParents({
        decisions,
        noTandaTerima: trimmedNoTT,
        actor: session,
        currentTandaTerimaList: nextFullList,
        logAudit: false,
      });

    // 2b. Recalculate clamped balance & status for ALL affected invoices (both kept AND removed rows!)
    const allAffectedIds = new Set<string>();
    const allAffectedFakturs = new Set<string>();
    [...originalGroupRows, ...finalizedGroupRows].forEach((r) => {
      if (r.penjualanId) allAffectedIds.add(r.penjualanId);
      if (r.noFaktur && r.noFaktur.trim() && r.noFaktur.trim() !== '-') {
        allAffectedFakturs.add(r.noFaktur.trim());
      }
    });

    const recalcRes = recalculatePenjualanForTandaTerimaChanges({
      targetPenjualanIds: Array.from(allAffectedIds),
      targetFakturs: Array.from(allAffectedFakturs),
      currentTandaTerimaList: afterDecisionTT,
      actor: session,
      logAudit: false,
      reason: `Edit Tanda Terima ${trimmedNoTT}`,
    });
    const updatedTandaTerimaList = recalcRes.updatedTandaTerimaList;

    // 3. Record detailed audit logs to skppf_audit_logs
    diffAndLogRecordList({
      modul: 'Tanda Terima',
      beforeItems: originalGroupRows,
      afterItems: finalizedGroupRows,
      getId: (r) => r.id,
      getReferensi: (r) => `${r.noTandaTerima} / ${r.noFaktur} (${r.namaToko})`,
      fields: EDIT_TT_AUDIT_FIELDS,
      formatDeletedSummary: (r) =>
        `Faktur dihapus dari ${r.noTandaTerima} (Manual: ${formatNominal(r.jumlahManual)})`,
    });

    if (newlyAddedRows.length > 0 || confirmedFakturs.length > 0 || unconfirmedFakturs.length > 0) {
      const notes: string[] = [];
      if (newlyAddedRows.length > 0) {
        notes.push(
          `Tambah ${newlyAddedRows.length} faktur susulan (${newlyAddedRows.map((r) => r.noFaktur).join(', ')})`
        );
      }
      if (confirmedFakturs.length > 0) {
        notes.push(`Dicentang Selesai: ${confirmedFakturs.join(', ')}`);
      }
      if (unconfirmedFakturs.length > 0) {
        notes.push(`Dikembalikan Belum Selesai: ${unconfirmedFakturs.join(', ')}`);
      }
      void recordAuditLog({
        modul: 'Tanda Terima',
        aksi: 'EDIT',
        referensi: `${trimmedNoTT} (${mode === 'REKAP' ? 'Rekap' : 'Faktur'})`,
        ringkasanPerubahan: notes.join(' | '),
      });
    }

    const statusTail =
      summary.belumSelesaiCount === 0
        ? `Seluruh ${summary.totalRows} faktur telah Selesai & dikunci.`
        : `${summary.selesaiCount} dari ${summary.totalRows} faktur Selesai (${summary.belumSelesaiCount} masih Belum Selesai).`;

    onSaved({
      updatedList: updatedTandaTerimaList,
      summaryMessage: `Perubahan Tanda Terima ${trimmedNoTT} disimpan. ${statusTail}`,
    });
    onClose();
  };

  if (!open || !targetNoTandaTerima) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-edit-tanda-terima-title"
    >
      {/* Backdrop */}
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      {/* Right Slide-Over Drawer */}
      <div className="w-[95vw] sm:w-[93vw] max-w-6xl bg-white h-full border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0 gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="drawer-edit-tanda-terima-title"
                className="text-base font-bold text-slate-900"
              >
                Form Edit Tanda Terima
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold border ${
                  mode === 'REKAP'
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-sky-50 text-sky-800 border-sky-200'
                }`}
              >
                {mode === 'REKAP' ? (
                  <>
                    <Layers className="w-3 h-3 shrink-0" />
                    Tanda Terima Rekap
                  </>
                ) : (
                  <>
                    <FileText className="w-3 h-3 shrink-0" />
                    Tanda Terima Faktur
                  </>
                )}
              </span>
              <span className="text-xs font-mono font-semibold text-slate-600">
                {targetNoTandaTerima}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Edit seluruh rincian faktur dalam Tanda Terima ini, tambahkan faktur susulan, atau
              centang <strong>Status Selesai</strong> per faktur.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form Edit Tanda Terima"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <datalist id="edit-tt-known-stores">
            {knownStoreNames.map((store) => (
              <option key={store} value={store} />
            ))}
          </datalist>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <BackgroundSyncBanner
              visible={hasBackgroundUpdate}
              onReload={handleManualReloadCandidates}
              onDismiss={markSynced}
              message="Ada pembaruan data baru dari perangkat lain di latar belakang. Draft edit Tanda Terima Anda tetap aman."
            />

            {errorMsg && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
                {errorMsg}
              </div>
            )}

            {feedbackMsg && (
              <div className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  {feedbackMsg}
                </span>
                <button
                  type="button"
                  onClick={() => setFeedbackMsg('')}
                  aria-label="Tutup pesan"
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Mode Info & Manual Toggle: Ganti Mode (Rekap / Faktur) */}
            <div className="border border-slate-200 rounded-md p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs">
                <p className="font-bold text-slate-900">
                  Mode Dokumen:{' '}
                  <span className={mode === 'REKAP' ? 'text-indigo-700' : 'text-sky-700'}>
                    {mode === 'REKAP' ? 'Tanda Terima Rekap' : 'Tanda Terima Faktur'}
                  </span>
                  {mode === detectedInitialMode && (
                    <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                      (Terdeteksi otomatis)
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {mode === 'REKAP'
                    ? 'Mendukung tombol Centang Selesai Semua & penambahan faktur susulan per No Rekap.'
                    : 'Mendukung penambahan faktur susulan satuan/pecahan langsung lewat No Faktur (SI...).'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleToggleMode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                Ganti Mode ({mode === 'REKAP' ? 'ke Faktur' : 'ke Rekap'})
              </button>
            </div>

            {/* Header Info + Follow-Up Invoice Picker */}
            <div className="border border-slate-200 rounded-md p-4 bg-slate-50/50 space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                {/* No Tanda Terima */}
                <div>
                  <label
                    htmlFor="edit-tt-no"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    No Tanda Terima <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="edit-tt-no"
                    type="text"
                    value={noTandaTerima}
                    onChange={(e) => {
                      setNoTandaTerima(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* Tgl Tanda Terima */}
                <div>
                  <label
                    htmlFor="edit-tt-tgl"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Tgl Tanda Terima <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="edit-tt-tgl"
                    type="date"
                    value={tglTandaTerima}
                    onChange={(e) => {
                      setTglTandaTerima(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* Nama Toko Penerima Header */}
                <div>
                  <label
                    htmlFor="edit-tt-header-toko"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Nama Toko Penerima
                  </label>
                  <div className="space-y-1">
                    <FreeTextAutocompleteInput
                      id="edit-tt-header-toko"
                      value={headerNamaToko}
                      options={knownStoreNames}
                      onChange={setHeaderNamaToko}
                      placeholder="Ubah nama toko penerima..."
                      ariaLabel="Nama Toko Penerima"
                    />
                    {draftRows.length > 0 && headerNamaToko.trim() && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleApplyHeaderStore}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                        >
                          <ArrowDownToLine className="w-3 h-3" />
                          Terapkan ke semua ({draftRows.length})
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Tambah Faktur Susulan (berdasarkan Mode aktif) */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Plus className="w-3.5 h-3.5 text-blue-700" />
                    {mode === 'FAKTUR'
                      ? 'Tambah Faktur Susulan (Cari No Faktur SI...)'
                      : 'Tambah Faktur Susulan dari No Rekap (PL... / RSC...)'}
                  </div>
                  {canToggleCrossBranch && (
                    <label
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-semibold cursor-pointer select-none transition-colors ${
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
                      Tarik Faktur Lintas Cabang (PS / MW)
                    </label>
                  )}
                </div>
                {mode === 'FAKTUR' ? (
                  <SearchableSelect
                    id="edit-tt-add-faktur"
                    label=""
                    placeholder="Ketik atau pilih No Faktur (SI...) untuk ditambahkan ke Tanda Terima ini..."
                    value={addFakturPickerValue}
                    options={addFakturOptions}
                    onChange={handleAddSingleFaktur}
                    emptyText="Tidak ada No Faktur aktif tambahan yang tersedia"
                  />
                ) : (
                  <SearchableSelect
                    id="edit-tt-add-rekap"
                    label=""
                    placeholder="Ketik atau pilih No Rekap untuk menarik faktur susulan yang belum masuk..."
                    value={addRekapPickerValue}
                    options={addRekapOptions}
                    onChange={handleAddFromRekap}
                    emptyText="Tidak ada No Rekap dengan faktur aktif tersisa"
                  />
                )}
              </div>
            </div>

            {/* Tabel Rincian Seluruh Faktur dalam Tanda Terima */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  Daftar Seluruh Faktur dalam {noTandaTerima || targetNoTandaTerima} ({draftRows.length}{' '}
                  Faktur)
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  {mode === 'REKAP' && draftRows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCentangSelesaiSemua}
                      disabled={eligibleSelesaiRows.length === 0}
                      title="Centang Selesai sekaligus untuk seluruh faktur yang Sisa Alokasinya sudah Rp 0"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        allEligibleSelesaiChecked
                          ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                      {allEligibleSelesaiChecked
                        ? `Batal Centang Selesai Semua (${eligibleSelesaiRows.length})`
                        : `Centang Selesai Semua (${eligibleSelesaiRows.length})`}
                    </button>
                  )}

                  <span className="text-slate-600 tabular-nums">
                    <strong className="text-emerald-700">{summary.selesaiCount}</strong> Selesai ·{' '}
                    <strong className="text-amber-700">{summary.belumSelesaiCount}</strong> Belum
                    Selesai
                  </span>
                </div>
              </div>

              <div className="border border-slate-300 rounded-md overflow-auto max-h-[50vh] bg-white">
                <table className="w-full text-xs border-collapse min-w-[1060px]">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-44">
                        No Faktur &amp; Rekap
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
                      <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 whitespace-nowrap min-w-[140px]">
                        Sisa Alokasi
                      </th>
                      <th className="px-3 py-2.5 text-center font-semibold border-r border-slate-200 whitespace-nowrap w-36">
                        Status Selesai
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold whitespace-nowrap w-40">
                        Keterangan
                      </th>
                      <th className="px-2 py-2.5 text-center font-semibold border-l border-slate-200 w-12">
                        Hapus
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200">
                    {draftRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                          Belum ada faktur di daftar. Tambahkan faktur melalui kolom pencarian di
                          atas.
                        </td>
                      </tr>
                    ) : (
                      draftRows.map((row) => {
                        const m = getRowMetrics(row);
                        const isExceeding = m.excessOverFaktur > 0;
                        const isStoreOverridden =
                          Boolean(row.namaTokoAsli) &&
                          row.namaToko.trim().toLowerCase() !==
                            (row.namaTokoAsli || '').trim().toLowerCase();
                        const canRemove = row.isNew || canDeleteData;

                        return (
                          <tr
                            key={row.id}
                            className={
                              m.canMarkSelesai && row.isConfirmedSelesai
                                ? 'bg-emerald-50/30 hover:bg-emerald-50/60'
                                : 'bg-white hover:bg-slate-50'
                            }
                          >
                            {/* No Faktur & Info */}
                            <td className="px-3 py-2 border-r border-slate-200">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-semibold text-slate-900 whitespace-nowrap">
                                  {row.noFaktur}
                                </span>
                                {row.isNew && (
                                  <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                                    Baru
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[180px]">
                                {row.divisi}
                                {row.tglFaktur ? ` · ${formatDateDDMMYYYY(row.tglFaktur)}` : ''}
                              </div>
                              {row.noRekap && row.noRekap !== '-' && (
                                <div className="text-[10px] font-mono text-slate-400">
                                  Rekap: {row.noRekap}
                                </div>
                              )}
                              {row.isLintasCabang && (
                                <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-[10px] font-semibold text-violet-800 whitespace-nowrap">
                                  <ArrowLeftRight className="w-2.5 h-2.5 shrink-0" />
                                  Lintas Cabang (Faktur {row.cabangAsal || (creatorCabang === 'PS' ? 'MW' : 'PS')})
                                </div>
                              )}
                            </td>

                            {/* Nama Toko Editable */}
                            <td className="px-2 py-1.5 border-r border-slate-200">
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  list="edit-tt-known-stores"
                                  value={row.namaToko}
                                  onChange={(e) =>
                                    handleUpdateRow(row.id, { namaToko: e.target.value })
                                  }
                                  aria-label={`Nama Toko untuk ${row.noFaktur}`}
                                  className={`w-full px-2 py-1.5 text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 ${
                                    isStoreOverridden
                                      ? 'border-blue-400 bg-blue-50/30 font-medium focus:ring-blue-600'
                                      : 'border-slate-300 focus:ring-blue-600'
                                  }`}
                                />
                                {isStoreOverridden && row.namaTokoAsli && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateRow(row.id, { namaToko: row.namaTokoAsli! })
                                    }
                                    title={`Kembalikan ke nama faktur awal (${row.namaTokoAsli})`}
                                    className="p-1 text-slate-400 hover:text-slate-700 rounded shrink-0 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              {isStoreOverridden && row.namaTokoAsli && (
                                <div className="text-[10px] text-amber-700 mt-0.5 truncate max-w-[210px]">
                                  Faktur awal: {row.namaTokoAsli}
                                </div>
                              )}
                            </td>

                            {/* Jumlah Faktur */}
                            <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                              <div className="text-slate-800">{formatNominal(m.fakturVal)}</div>
                              {m.otherAllocated > 0 && (
                                <div className="text-[10px] font-medium text-blue-700 mt-0.5">
                                  TT Lain: {formatNominal(m.otherAllocated)}
                                </div>
                              )}
                            </td>

                            {/* Jumlah Manual */}
                            <td className="px-2 py-1.5 border-r border-slate-200">
                              <input
                                type="number"
                                min={0}
                                value={row.jumlahManual}
                                onWheel={(e) => e.currentTarget.blur()}
                                onChange={(e) =>
                                  handleUpdateRow(row.id, {
                                    jumlahManual: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                aria-label={`Jumlah Manual untuk ${row.noFaktur}`}
                                className={`w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                  isExceeding
                                    ? 'border-amber-400 bg-amber-50/30 focus:ring-amber-500'
                                    : 'border-slate-300 focus:ring-blue-600'
                                }`}
                              />
                            </td>

                            {/* Sisa Alokasi */}
                            <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                              <div
                                className={`font-medium ${
                                  isExceeding
                                    ? 'text-slate-600'
                                    : m.projectedSisa > 0
                                      ? 'text-blue-700'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {formatNominal(m.projectedSisa)}
                              </div>
                              {isExceeding && (
                                <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amber-900">
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                  +Rp {formatNominal(m.excessOverFaktur)}
                                </div>
                              )}
                            </td>

                            {/* Status Selesai */}
                            <td className="px-2.5 py-2 text-center border-r border-slate-200 whitespace-nowrap">
                              <label
                                title={
                                  m.canMarkSelesai
                                    ? 'Centang Selesai untuk mengunci nomor faktur, atau hapus centang untuk membuka kembali'
                                    : 'Sisa Alokasi masih > Rp 0 (status otomatis Belum Selesai)'
                                }
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-semibold select-none transition-colors ${
                                  !m.canMarkSelesai
                                    ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                                    : row.isConfirmedSelesai
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 cursor-pointer'
                                      : 'bg-amber-50/70 border-amber-300 text-amber-900 hover:bg-amber-100/70 cursor-pointer'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={!m.canMarkSelesai}
                                  checked={m.canMarkSelesai && row.isConfirmedSelesai}
                                  onChange={(e) =>
                                    handleUpdateRow(row.id, {
                                      isConfirmedSelesai: e.target.checked,
                                    })
                                  }
                                  aria-label={`Status Selesai untuk ${row.noFaktur}`}
                                  className="w-3.5 h-3.5 accent-emerald-700 cursor-pointer disabled:cursor-not-allowed"
                                />
                                {m.canMarkSelesai && row.isConfirmedSelesai ? (
                                  <span className="inline-flex items-center gap-0.5">
                                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                                    Selesai
                                  </span>
                                ) : (
                                  <span>Belum Selesai</span>
                                )}
                              </label>
                            </td>

                            {/* Keterangan */}
                            <td className="px-2 py-1.5">
                              <input
                                type="text"
                                value={row.keterangan}
                                onChange={(e) =>
                                  handleUpdateRow(row.id, { keterangan: e.target.value })
                                }
                                placeholder="Catatan..."
                                aria-label={`Keterangan untuk ${row.noFaktur}`}
                                className="w-full px-2 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                            </td>

                            {/* Hapus */}
                            <td className="px-2 py-2 text-center border-l border-slate-200">
                              {canRemove ? (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveRow(row.id)}
                                  title={`Hapus faktur ${row.noFaktur} dari Tanda Terima ini`}
                                  aria-label={`Hapus faktur ${row.noFaktur}`}
                                  className="inline-flex items-center justify-center w-6 h-6 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <span
                                  className="text-[10px] text-slate-300"
                                  title="Hanya Administrator yang dapat menghapus baris tersimpan"
                                >
                                  —
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 tabular-nums pb-2 border-b border-slate-200">
              <span className="font-semibold text-slate-900">
                Total {summary.totalRows} Faktur ·{' '}
                <span className="text-emerald-700">{summary.selesaiCount} Selesai</span>
                {summary.belumSelesaiCount > 0 && (
                  <span className="text-amber-700">
                    , {summary.belumSelesaiCount} Belum Selesai
                  </span>
                )}
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span>Faktur: Rp {formatNominal(summary.totalFaktur)}</span>
                <span aria-hidden="true" className="text-slate-300">|</span>
                <span className="font-bold text-slate-900">
                  Manual: Rp {formatNominal(summary.totalManual)}
                </span>
              </div>
            </div>

            {summary.excessCount > 0 && (
              <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  <strong>
                    Melebihi Nilai Faktur (+Rp {formatNominal(summary.totalExcess)})
                  </strong>{' '}
                  pada {summary.excessCount} faktur. Tetap diperbolehkan untuk disimpan.
                </span>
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
                disabled={draftRows.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Simpan Perubahan Tanda Terima
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
