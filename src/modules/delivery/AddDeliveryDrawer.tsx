import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, FileClock, Plus, Save, Search, Trash2, Truck, X } from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { loadFakturPendingStatusMap } from '../../data/fakturPendingStorage';
import { CabangWilayah, loadMasterDivisi } from '../../data/masterDataStorage';
import { loadOpeningPendingItems, OpeningPendingItem } from '../../data/openingBalanceStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import {
  DeliveryItem,
  DeliveryMode,
  isKanvasParentDelivery,
  RIT_SUGGESTIONS,
} from '../../types/delivery';
import { FakturPendingStatusRecord } from '../../types/fakturPending';
import { PenjualanItem, WILAYAH_OPTIONS } from '../../types/penjualan';
import { SetoranPengantaranItem } from '../../types/setoranPengantaran';
import { TandaTerimaItem } from '../../types/tandaTerima';
import {
  buildDeliveryAvailabilityContext,
  DELIVERY_IN_PROGRESS_LABEL,
  DELIVERY_RELOAD_IN_PROGRESS_LABEL,
  loadReturFullLookup,
  makeTTFakturKey,
  normSyncKey,
  PendingDeliveryCandidate,
  ReturFullLookup,
} from '../../utils/deliveryPendingSync';
import {
  cabangToPosoMwLabel,
  inferCabangFromDivisi,
  inferStrictDivisiCabang,
  isBranchInAllowedList,
  normalizeCabangWilayah,
  resolveRecordCabang,
} from '../../utils/branchAccess';
import { generateFakturMenyusulCode } from '../../utils/fakturMenyusulSync';
import { formatNominal, generateId, getTodayISO } from '../../utils/format';
import { getLinkedPenjualanForKanvas, normalizeKanvasCode } from '../../utils/kanvasSync';
import { buildInvoiceAllocationMap } from '../../utils/partialInvoice';

interface AddDeliveryDrawerProps {
  open: boolean;
  existingItems: DeliveryItem[];
  onClose: () => void;
  onSave: (newItems: DeliveryItem[]) => void;
}

type SuggestionType = 'pending' | 'tanda_terima' | 'rekap' | 'faktur';
type SearchScopeFilter = 'all' | 'pending';

interface StagedDeliveryRow {
  tempId: string;
  posoMw: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  tglFaktur: string;
  jumlah: number;
  keterangan: string;
  penjualanId?: string;
  noTandaTerima?: string;
  tandaTerimaId?: string;
  reloadedFromDeliveryId?: string;
  isPendingReload?: boolean;
  isSaldoAwal?: boolean;
  cabang?: CabangWilayah;
  isLintasCabang?: boolean;
  cabangAsal?: CabangWilayah;
}

interface StagedFakturMenyusulRow {
  tempId: string;
  posoMw: string;
  divisi: string;
  namaToko: string;
  area: string;
  noSuratJalan: string;
  ketBarangDikirim: string;
  estimasiNilai: number;
}

interface SearchSuggestion {
  key: string;
  type: SuggestionType;
  primaryLabel: string;
  secondaryInfo: string;
  totalNominal: number;
  rows: Omit<StagedDeliveryRow, 'tempId'>[];
  matchText: string;
  exactCode: string;
  isSaldoAwal?: boolean;
}

interface InlineFeedback {
  tone: 'success' | 'warning' | 'error';
  message: string;
}

export function AddDeliveryDrawer({
  open,
  existingItems,
  onClose,
  onSave,
}: AddDeliveryDrawerProps) {
  const { homebaseCabang, allowedOperationalBranches } = useAuth();
  const defaultPosoMw =
    allowedOperationalBranches.length === 1
      ? cabangToPosoMwLabel(allowedOperationalBranches[0])
      : homebaseCabang === 'MW'
        ? 'MW'
        : 'Poso';
  const allowedWilayahOptions = useMemo(() => {
    if (allowedOperationalBranches.length >= 2) return [...WILAYAH_OPTIONS];
    return allowedOperationalBranches.map((c) => cabangToPosoMwLabel(c));
  }, [allowedOperationalBranches]);

  const [snapshotDeliveries, setSnapshotDeliveries] = useState<DeliveryItem[]>(() => existingItems);
  const [penjualanList, setPenjualanList] = useState<PenjualanItem[]>([]);
  const [tandaTerimaList, setTandaTerimaList] = useState<TandaTerimaItem[]>([]);
  const [setoranList, setSetoranList] = useState<SetoranPengantaranItem[]>([]);
  const [openingPendingList, setOpeningPendingList] = useState<OpeningPendingItem[]>([]);
  const [pendingStatusMap, setPendingStatusMap] = useState<
    Record<string, FakturPendingStatusRecord>
  >({});
  const [returFull, setReturFull] = useState<ReturFullLookup>(() => ({
    byFaktur: new Set(),
    byPenjualanId: new Set(),
  }));
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());

  // Mode: 'reguler' (tarik faktur) vs 'kanvas' (1 baris induk lintas hari)
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('reguler');
  const [searchScope, setSearchScope] = useState<SearchScopeFilter>('all');

  // Header Muatan fields
  const [tglMuat, setTglMuat] = useState<string>(getTodayISO());
  const [rit, setRit] = useState<string>('Rit 1');
  const [pic, setPic] = useState<string>('');
  const [dTeam, setDTeam] = useState<string>('');

  // Kanvas-only fields
  const [kanvasCode, setKanvasCode] = useState<string>('');
  const [kanvasDivisi, setKanvasDivisi] = useState<string>('');
  const [kanvasPosoMw, setKanvasPosoMw] = useState<string>(defaultPosoMw);
  const [kanvasNilaiAwalStr, setKanvasNilaiAwalStr] = useState<string>('');
  const [kanvasKeterangan, setKanvasKeterangan] = useState<string>('');

  // Kirim Dulu (Faktur Menyusul) staging form & rows
  const [fmPosoMw, setFmPosoMw] = useState<string>(defaultPosoMw);
  const [fmDivisi, setFmDivisi] = useState<string>('');
  const [fmNamaToko, setFmNamaToko] = useState<string>('');
  const [fmArea, setFmArea] = useState<string>('');
  const [fmNoSuratJalan, setFmNoSuratJalan] = useState<string>('');
  const [fmKetBarangDikirim, setFmKetBarangDikirim] = useState<string>('');
  const [fmEstimasiNilaiStr, setFmEstimasiNilaiStr] = useState<string>('0');
  const [fmStagedRows, setFmStagedRows] = useState<StagedFakturMenyusulRow[]>([]);

  // Multi-source search & autocomplete state (Reguler mode)
  const [searchText, setSearchText] = useState<string>('');
  const [selectedSuggestion, setSelectedSuggestion] = useState<SearchSuggestion | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(0);

  // Temporary load list (staging table for Reguler mode)
  const [stagedRows, setStagedRows] = useState<StagedDeliveryRow[]>([]);
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const [formError, setFormError] = useState<string>('');

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: open,
    onBackgroundRefresh: () => {},
  });

  const refreshSourcesOnly = () => {
    setSnapshotDeliveries(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setTandaTerimaList(loadTandaTerimaFromStorage());
    setSetoranList(loadSetoranPengantaranFromStorage());
    setOpeningPendingList(loadOpeningPendingItems());
    setPendingStatusMap(loadFakturPendingStatusMap());
    setReturFull(loadReturFullLookup());
    setMasterDivisi(loadMasterDivisi());
    markSynced();
  };

  // Load fresh Penjualan, Tanda Terima, Setoran, Opening Pending, Retur Full & Master Divisi each time drawer opens
  useEffect(() => {
    if (!open) return;
    const divs = loadMasterDivisi();
    setSnapshotDeliveries(loadDeliveryFromStorage());
    setPenjualanList(loadPenjualanFromStorage());
    setTandaTerimaList(loadTandaTerimaFromStorage());
    setSetoranList(loadSetoranPengantaranFromStorage());
    setOpeningPendingList(loadOpeningPendingItems());
    setPendingStatusMap(loadFakturPendingStatusMap());
    setReturFull(loadReturFullLookup());
    setMasterDivisi(divs);
    setDeliveryMode('reguler');
    setSearchScope('all');
    setTglMuat(getTodayISO());
    setRit('Rit 1');
    setPic('');
    setDTeam('');
    setKanvasCode('');
    setKanvasDivisi(divs[0] ?? '');
    setKanvasPosoMw(defaultPosoMw);
    setKanvasNilaiAwalStr('');
    setKanvasKeterangan('');
    setFmPosoMw(defaultPosoMw);
    setFmDivisi(divs[0] ?? '');
    setFmNamaToko('');
    setFmArea('');
    setFmNoSuratJalan('');
    setFmKetBarangDikirim('');
    setFmEstimasiNilaiStr('0');
    setFmStagedRows([]);
    setSearchText('');
    setSelectedSuggestion(null);
    setDropdownOpen(false);
    setHighlightedIdx(0);
    setStagedRows([]);
    setFeedback(null);
    setFormError('');
    markSynced();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, markSynced]);

  // Existing Kanvas codes to avoid duplicate active parent entries
  const existingKanvasCodeSet = useMemo(() => {
    const set = new Set<string>();
    existingItems.forEach((item) => {
      if (isKanvasParentDelivery(item)) {
        const norm = normalizeKanvasCode(item.noRekap);
        if (norm) set.add(norm);
      }
    });
    return set;
  }, [existingItems]);

  // Live preview of Penjualan invoices already matching typed Kanvas code
  const matchedKanvasInvoices = useMemo(() => {
    if (deliveryMode !== 'kanvas') return [];
    const trimmed = kanvasCode.trim();
    if (!trimmed) return [];
    return getLinkedPenjualanForKanvas({ noRekap: trimmed }, penjualanList);
  }, [deliveryMode, kanvasCode, penjualanList]);

  const matchedKanvasTotal = useMemo(
    () => matchedKanvasInvoices.reduce((sum, inv) => sum + (Number(inv.jumlah) || 0), 0),
    [matchedKanvasInvoices]
  );

  const parsedKanvasNilaiAwal = Number(kanvasNilaiAwalStr.replace(/[^0-9]/g, '')) || 0;

  const handleSwitchMode = (nextMode: DeliveryMode) => {
    setDeliveryMode(nextMode);
    setFormError('');
    setFeedback(null);
    if (nextMode === 'kanvas' && rit === 'Rit 1') {
      setRit('Kanvas');
    } else if (nextMode !== 'kanvas' && rit === 'Kanvas') {
      setRit('Rit 1');
    }
  };

  const handleAddFmStagedRow = () => {
    const cleanToko = fmNamaToko.trim();
    if (!cleanToko) {
      setFeedback({ tone: 'error', message: 'Nama Toko wajib diisi sebagai patokan pencocokan faktur.' });
      return;
    }
    if (!fmDivisi.trim()) {
      setFeedback({ tone: 'error', message: 'Divisi wajib dipilih terlebih dahulu.' });
      return;
    }
    const parsedEst = Number(fmEstimasiNilaiStr.replace(/[^0-9]/g, '')) || 0;
    const newRow: StagedFakturMenyusulRow = {
      tempId: generateId('fm'),
      posoMw: fmPosoMw || 'Poso',
      divisi: fmDivisi.trim(),
      namaToko: cleanToko,
      area: fmArea.trim() || '-',
      noSuratJalan: fmNoSuratJalan.trim(),
      ketBarangDikirim: fmKetBarangDikirim.trim(),
      estimasiNilai: parsedEst,
    };
    setFmStagedRows((prev) => [...prev, newRow]);
    setFmNamaToko('');
    setFmArea('');
    setFmNoSuratJalan('');
    setFmKetBarangDikirim('');
    setFmEstimasiNilaiStr('0');
    setFormError('');
    setFeedback({
      tone: 'success',
      message: `Pengiriman ke "${cleanToko}" ditambahkan ke daftar sementara Kirim Dulu.`,
    });
  };

  const handleRemoveFmStagedRow = (tempId: string) => {
    setFmStagedRows((prev) => prev.filter((r) => r.tempId !== tempId));
  };

  const totalFmEstimasi = useMemo(
    () => fmStagedRows.reduce((sum, r) => sum + (Number(r.estimasiNilai) || 0), 0),
    [fmStagedRows]
  );

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Autocomplete suggestions for PIC & D Team from existing delivery history
  const picSuggestions = useMemo(() => {
    const set = new Set<string>();
    existingItems.forEach((item) => {
      if (item.pic && item.pic !== '-') set.add(item.pic.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [existingItems]);

  const dTeamSuggestions = useMemo(() => {
    const set = new Set<string>();
    existingItems.forEach((item) => {
      if (item.dTeam && item.dTeam !== '-') set.add(item.dTeam.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [existingItems]);

  // Fast lookup map of Penjualan by id and normalized noFaktur
  const penjualanLookup = useMemo(() => {
    const byId = new Map<string, PenjualanItem>();
    const byFaktur = new Map<string, PenjualanItem>();
    penjualanList.forEach((inv) => {
      byId.set(inv.id, inv);
      if (inv.noFaktur && inv.noFaktur !== '-') {
        byFaktur.set(inv.noFaktur.trim().toLowerCase(), inv);
      }
    });
    return { byId, byFaktur };
  }, [penjualanList]);

  // Allocation map: tracks how much of each Penjualan invoice is already in Tanda Terima
  const allocationMap = useMemo(
    () => buildInvoiceAllocationMap(penjualanList, tandaTerimaList),
    [penjualanList, tandaTerimaList]
  );

  // Strict availability context: blocks active/settled/retur invoices & opens all Pending (incl. Saldo Awal)
  const availability = useMemo(
    () =>
      buildDeliveryAvailabilityContext({
        deliveries: snapshotDeliveries,
        setoranList,
        penjualanList,
        tandaTerimaList,
        openingPendingList,
        pendingStatusMap,
        returFull,
      }),
    [
      snapshotDeliveries,
      setoranList,
      penjualanList,
      tandaTerimaList,
      openingPendingList,
      pendingStatusMap,
      returFull,
    ]
  );

  // Build unified multi-source autocomplete index:
  // Pending (incl. Saldo Awal) + Tanda Terima (eligible only) + No Rekap (eligible + pending) + No Faktur satuan
  const allSuggestions = useMemo<SearchSuggestion[]>(() => {
    const results: SearchSuggestion[] = [];

    const pendingToStagedRow = (
      cand: PendingDeliveryCandidate
    ): Omit<StagedDeliveryRow, 'tempId'> => ({
      posoMw: cand.posoMw || '-',
      divisi: cand.divisi || '-',
      noRekap: cand.noRekap || '-',
      noFaktur: cand.noFaktur,
      namaToko: cand.namaToko || '-',
      area: cand.area || '-',
      tglFaktur: cand.tglFaktur || getTodayISO(),
      jumlah: cand.pendingNominal,
      keterangan: DELIVERY_RELOAD_IN_PROGRESS_LABEL,
      penjualanId: cand.penjualanId,
      noTandaTerima: cand.noTandaTerima,
      tandaTerimaId: cand.tandaTerimaId,
      reloadedFromDeliveryId: cand.sourceDeliveryId,
      isPendingReload: true,
      isSaldoAwal: cand.isSaldoAwal,
    });

    // 0. Category Pending: Semua Faktur Pending siap muat ulang (Setoran Pengantaran + Saldo Awal Delivery + Saldo Awal Pending)
    const restrictBranch = allowedOperationalBranches.length < 2;
    const isRowAllowedByBranch = (posoMw?: string, divisi?: string, cabang?: 'PS' | 'MW') => {
      if (!restrictBranch) return true;
      return isBranchInAllowedList(
        resolveRecordCabang({ cabang, posoMw, divisi }),
        allowedOperationalBranches
      );
    };

    availability.pendingCandidates.forEach((cand) => {
      if (!isRowAllowedByBranch(cand.posoMw, cand.divisi)) return;
      const divisi = cand.divisi || '-';
      const noRekap = cand.noRekap || '-';
      const primaryLabel = `${divisi} - ${noRekap} - ${cand.noFaktur}`;
      const infoParts: string[] = [cand.namaToko || '-'];
      if (cand.isSaldoAwal) infoParts.push('Saldo Awal');
      infoParts.push('Sisa Pending');
      if (cand.ketPending) infoParts.push(cand.ketPending);

      results.push({
        key: cand.key,
        type: 'pending',
        primaryLabel,
        secondaryInfo: infoParts.join(' · '),
        totalNominal: cand.pendingNominal,
        rows: [pendingToStagedRow(cand)],
        exactCode: cand.noFaktur.toLowerCase(),
        isSaldoAwal: cand.isSaldoAwal,
        matchText: [
          'pending muat ulang',
          cand.isSaldoAwal ? 'saldo awal' : '',
          divisi,
          noRekap,
          cand.noFaktur,
          cand.namaToko,
          cand.area,
          cand.ketPending,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      });
    });

    // 1. Category A: Nomor Tanda Terima (Final TT / Siap Kirim & Aktif tetap muncul sampai item TT ini sendiri dimuat/selesai)
    const ttGroups = new Map<string, TandaTerimaItem[]>();
    tandaTerimaList.forEach((tt) => {
      const linkedP =
        (tt.penjualanId ? penjualanLookup.byId.get(tt.penjualanId) : undefined) ??
        penjualanLookup.byFaktur.get(normSyncKey(tt.noFaktur));
      const branchPosoMw = tt.isLintasCabang && tt.cabang ? undefined : linkedP?.posoMw;
      if (!isRowAllowedByBranch(branchPosoMw, tt.divisi || linkedP?.divisi, tt.cabang)) {
        return;
      }
      const key = tt.noTandaTerima.trim();
      if (!key || key === '-') return;
      if (!ttGroups.has(key)) {
        ttGroups.set(key, []);
      }
      ttGroups.get(key)!.push(tt);
    });

    ttGroups.forEach((groupItems, noTT) => {
      const eligibleRows: Omit<StagedDeliveryRow, 'tempId'>[] = [];
      let pendingInsideCount = 0;

      groupItems.forEach((tt) => {
        const normF = normSyncKey(tt.noFaktur);
        if (!normF) return;

        // Skip Retur Full (NOTE: Final TT / Siap Kirim, isTTLocked, maupun saldo manual > faktur TIDAK memblokir antrean Delivery!)
        if (
          (tt.penjualanId && availability.returFull.byPenjualanId.has(tt.penjualanId)) ||
          availability.returFull.byFaktur.has(normF)
        ) {
          return;
        }

        // Cek apakah item TT ini sedang berstatus Pending siap muat ulang
        const pendingTT = availability.pendingByTandaTerimaId.get(tt.id);
        if (pendingTT) {
          pendingInsideCount += 1;
          eligibleRows.push(pendingToStagedRow(pendingTT));
          return;
        }

        // Skip HANYA jika item TT spesifik ini sendiri (berdasarkan tandaTerimaId atau kunci noTT::noFaktur) sudah dimuat / selesai
        const ttFKey = makeTTFakturKey(noTT, tt.noFaktur);
        if (
          availability.blockedTandaTerimaIds.has(tt.id) ||
          (ttFKey && availability.blockedTandaTerimaFakturKeys.has(ttFKey))
        ) {
          return;
        }

        const linkedPenjualan =
          (tt.penjualanId ? penjualanLookup.byId.get(tt.penjualanId) : undefined) ??
          penjualanLookup.byFaktur.get(normF);

        const resolvedJumlah = Math.max(0, Number(tt.jumlahManual) || 0);
        if (resolvedJumlah <= 0) return;

        const ttArea = tt.area?.trim();
        const resolvedArea =
          (ttArea && ttArea !== '-' ? ttArea : undefined) ?? linkedPenjualan?.area ?? '-';
        const resolvedTglFaktur =
          tt.tglFaktur?.trim() || linkedPenjualan?.tglFaktur || tt.tglTandaTerima;

        const ttPosoMw =
          tt.isLintasCabang && tt.cabang
            ? cabangToPosoMwLabel(tt.cabang)
            : linkedPenjualan?.posoMw?.trim() ||
              (tt.cabang ? cabangToPosoMwLabel(tt.cabang) : '-');

        eligibleRows.push({
          posoMw: ttPosoMw,
          divisi: tt.divisi?.trim() || linkedPenjualan?.divisi || '-',
          noRekap: tt.noRekap?.trim() || linkedPenjualan?.noRekap || '-',
          noFaktur: tt.noFaktur,
          namaToko: tt.namaToko?.trim() || linkedPenjualan?.namaToko || '-',
          area: resolvedArea,
          tglFaktur: resolvedTglFaktur,
          jumlah: resolvedJumlah,
          keterangan: tt.keterangan?.trim() || DELIVERY_IN_PROGRESS_LABEL,
          penjualanId: tt.penjualanId ?? linkedPenjualan?.id,
          noTandaTerima: noTT,
          tandaTerimaId: tt.id,
          cabang: tt.cabang,
          ...(tt.isLintasCabang
            ? {
                isLintasCabang: true,
                cabangAsal: tt.cabangAsal,
              }
            : {}),
        });
      });

      // Jika seluruh faktur dalam Tanda Terima sudah terkirim / sedang dalam pengantaran, sembunyikan total!
      if (eligibleRows.length === 0) return;

      const uniqueDivisi = Array.from(
        new Set(eligibleRows.map((r) => r.divisi.trim()).filter((d) => d && d !== '-'))
      );
      const uniqueStores = Array.from(
        new Set(eligibleRows.map((r) => r.namaToko.trim()).filter((s) => s && s !== '-'))
      );
      const totalNominal = eligibleRows.reduce((sum, r) => sum + r.jumlah, 0);
      const divisiText = uniqueDivisi.join(', ') || '-';
      const isSubset = eligibleRows.length < groupItems.length;
      const countLabel = isSubset
        ? `${eligibleRows.length} Faktur tersisa`
        : `${eligibleRows.length} Faktur`;
      const primaryLabel = `TANDA TERIMA: ${divisiText} - ${noTT} (${countLabel})`;
      const storePreview =
        uniqueStores.slice(0, 2).join(', ') + (uniqueStores.length > 2 ? ', ...' : '');
      const extraTags: string[] = [];
      if (groupItems.every((tt) => tt.isConfirmedSelesai || tt.isTTLocked || tt.status === 'Final TT / Siap Kirim' || tt.status === 'Selesai')) {
        extraTags.push('Final TT / Siap Kirim');
      }
      if (isSubset) {
        extraTags.push(`${groupItems.length - eligibleRows.length} sudah dimuat/selesai`);
      }
      if (pendingInsideCount > 0) {
        extraTags.push(`${pendingInsideCount} Pending`);
      }

      results.push({
        key: `tt:${noTT}`,
        type: 'tanda_terima',
        primaryLabel,
        secondaryInfo:
          extraTags.length > 0 ? `${storePreview} · ${extraTags.join(' · ')}` : storePreview,
        totalNominal,
        rows: eligibleRows,
        exactCode: noTT.toLowerCase(),
        matchText: [
          noTT,
          divisiText,
          ...eligibleRows.map((r) => `${r.noRekap} ${r.noFaktur} ${r.namaToko} ${r.area}`),
        ]
          .join(' ')
          .toLowerCase(),
      });
    });

    // 2. Category B: Nomor Rekap (gabungkan Penjualan belum dimuat + Faktur Pending pada No Rekap yang sama)
    interface RekapBucket {
      noRekapDisplay: string;
      totalKnownInvoices: number;
      rows: Omit<StagedDeliveryRow, 'tempId'>[];
      seenFakturs: Set<string>;
      hasPartialTT: boolean;
      pendingCount: number;
    }

    const rekapBuckets = new Map<string, RekapBucket>();
    const ensureBucket = (rawRekap: string): RekapBucket | null => {
      const clean = rawRekap.trim();
      const rk = normSyncKey(clean);
      if (!rk) return null;
      let bucket = rekapBuckets.get(rk);
      if (!bucket) {
        bucket = {
          noRekapDisplay: clean,
          totalKnownInvoices: 0,
          rows: [],
          seenFakturs: new Set(),
          hasPartialTT: false,
          pendingCount: 0,
        };
        rekapBuckets.set(rk, bucket);
      }
      return bucket;
    };

    // Pass 1: Penjualan invoices grouped by No Rekap
    penjualanList.forEach((inv) => {
      if (!isRowAllowedByBranch(inv.posoMw, inv.divisi)) return;
      const bucket = ensureBucket(inv.noRekap);
      if (!bucket) return;
      const normF = normSyncKey(inv.noFaktur);
      if (!normF) return;

      bucket.totalKnownInvoices += 1;

      // Skip Retur Full
      if (
        availability.returFull.byPenjualanId.has(inv.id) ||
        availability.returFull.byFaktur.has(normF)
      ) {
        return;
      }
      // Skip jika sedang dalam pengantaran aktif atau sudah pernah dimuat/selesai/pending
      if (
        availability.blockedActiveFakturs.has(normF) ||
        availability.blockedFreshPenjualanFakturs.has(normF)
      ) {
        return;
      }

      const alloc = allocationMap.get(inv.id);
      const sisaNominal = alloc ? alloc.sisaNominal : Math.max(0, Number(inv.jumlah) || 0);
      if (sisaNominal <= 0) return;

      if (alloc && alloc.allocatedManual > 0) {
        bucket.hasPartialTT = true;
      }

      bucket.seenFakturs.add(normF);
      bucket.rows.push({
        posoMw: inv.posoMw?.trim() || '-',
        divisi: inv.divisi || '-',
        noRekap: inv.noRekap || '-',
        noFaktur: inv.noFaktur,
        namaToko: inv.namaToko || '-',
        area: inv.area || '-',
        tglFaktur: inv.tglFaktur,
        jumlah: sisaNominal,
        keterangan: DELIVERY_IN_PROGRESS_LABEL,
        penjualanId: inv.id,
      });
    });

    // Pass 2: Merge eligible Pending candidates (termasuk Saldo Awal Delivery!) yang memiliki No Rekap
    availability.pendingCandidates.forEach((cand) => {
      if (!isRowAllowedByBranch(cand.posoMw, cand.divisi)) return;
      const bucket = ensureBucket(cand.noRekap);
      if (!bucket) return;
      const normF = normSyncKey(cand.noFaktur);
      if (!normF || bucket.seenFakturs.has(normF)) return;

      bucket.seenFakturs.add(normF);
      if (cand.isSaldoAwal) {
        bucket.totalKnownInvoices += 1;
      }
      bucket.pendingCount += 1;
      bucket.rows.push(pendingToStagedRow(cand));
    });

    rekapBuckets.forEach((bucket) => {
      // Jika seluruh faktur pada No Rekap ini sudah dimuat / selesai, sembunyikan total!
      if (bucket.rows.length === 0) return;

      const uniqueDivisi = Array.from(
        new Set(bucket.rows.map((r) => r.divisi.trim()).filter((d) => d && d !== '-'))
      );
      const uniqueStores = Array.from(
        new Set(bucket.rows.map((r) => r.namaToko.trim()).filter((s) => s && s !== '-'))
      );

      const totalNominal = bucket.rows.reduce((sum, r) => sum + r.jumlah, 0);
      const divisiText = uniqueDivisi.join(', ') || '-';
      const isSubset = bucket.rows.length < bucket.totalKnownInvoices;
      const countLabel = isSubset
        ? `${bucket.rows.length} Faktur tersisa`
        : `${bucket.rows.length} Faktur`;
      const primaryLabel = `REKAP: ${divisiText} - ${bucket.noRekapDisplay} (${countLabel})`;
      const storePreview =
        uniqueStores.slice(0, 2).join(', ') + (uniqueStores.length > 2 ? ', ...' : '');
      const extraTags: string[] = [];
      if (bucket.pendingCount > 0) extraTags.push(`${bucket.pendingCount} Pending`);
      if (bucket.hasPartialTT) extraTags.push('Sisa belum TT');
      if (isSubset) {
        extraTags.push(`${bucket.totalKnownInvoices - bucket.rows.length} sudah terkirim/dimuat`);
      }

      results.push({
        key: `rekap:${bucket.noRekapDisplay}`,
        type: 'rekap',
        primaryLabel,
        secondaryInfo:
          extraTags.length > 0 ? `${storePreview} · ${extraTags.join(' · ')}` : storePreview,
        totalNominal,
        rows: bucket.rows,
        exactCode: bucket.noRekapDisplay.toLowerCase(),
        matchText: [
          bucket.noRekapDisplay,
          divisiText,
          bucket.pendingCount > 0 ? 'pending' : '',
          ...bucket.rows.map((r) => `${r.noFaktur} ${r.namaToko} ${r.area}`),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      });
    });

    // 3. Category C: Nomor Faktur satuan (hanya Penjualan belum dimuat & bukan Retur/Selesai/Dalam Pengantaran/Pending)
    penjualanList.forEach((inv) => {
      if (!isRowAllowedByBranch(inv.posoMw, inv.divisi)) return;
      const noFaktur = inv.noFaktur.trim();
      const normF = normSyncKey(noFaktur);
      if (!normF) return;

      if (
        availability.returFull.byPenjualanId.has(inv.id) ||
        availability.returFull.byFaktur.has(normF) ||
        availability.blockedActiveFakturs.has(normF) ||
        availability.blockedFreshPenjualanFakturs.has(normF)
      ) {
        return;
      }

      const alloc = allocationMap.get(inv.id);
      const sisaNominal = alloc ? alloc.sisaNominal : Math.max(0, Number(inv.jumlah) || 0);
      if (sisaNominal <= 0) return;

      const isPartial = Boolean(alloc && alloc.allocatedManual > 0);
      const divisi = inv.divisi.trim() || '-';
      const noRekap = inv.noRekap.trim() || '-';
      const primaryLabel = `${divisi} - ${noRekap} - ${noFaktur}`;

      results.push({
        key: `faktur:${inv.id}`,
        type: 'faktur',
        primaryLabel,
        secondaryInfo: isPartial
          ? `${inv.namaToko || '-'} · Sisa belum TT (dari Rp ${formatNominal(inv.jumlah)})`
          : inv.namaToko || '-',
        totalNominal: sisaNominal,
        rows: [
          {
            posoMw: inv.posoMw?.trim() || '-',
            divisi,
            noRekap,
            noFaktur,
            namaToko: inv.namaToko || '-',
            area: inv.area || '-',
            tglFaktur: inv.tglFaktur,
            jumlah: sisaNominal,
            keterangan: DELIVERY_IN_PROGRESS_LABEL,
            penjualanId: inv.id,
          },
        ],
        exactCode: noFaktur.toLowerCase(),
        matchText: `${divisi} ${noRekap} ${noFaktur} ${inv.namaToko} ${inv.area}`.toLowerCase(),
      });
    });

    return results;
  }, [
    penjualanList,
    tandaTerimaList,
    penjualanLookup,
    allocationMap,
    availability,
    allowedOperationalBranches,
  ]);

  // Filter suggestions based on searchScope & searchText
  const filteredSuggestions = useMemo(() => {
    const scoped =
      searchScope === 'pending'
        ? allSuggestions.filter((s) => s.type === 'pending')
        : allSuggestions;

    const q = searchText.trim().toLowerCase();
    if (!q) {
      return scoped.slice(0, 30);
    }

    const matched = scoped.filter(
      (s) => s.primaryLabel.toLowerCase().includes(q) || s.matchText.includes(q)
    );

    // Prioritize exact code match first, then Pending -> Tanda Terima -> Rekap -> Faktur
    return matched
      .sort((a, b) => {
        const aExact = a.exactCode === q || a.primaryLabel.toLowerCase() === q ? 0 : 1;
        const bExact = b.exactCode === q || b.primaryLabel.toLowerCase() === q ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;

        const order: Record<SuggestionType, number> = {
          pending: 0,
          tanda_terima: 1,
          rekap: 2,
          faktur: 3,
        };
        return order[a.type] - order[b.type];
      })
      .slice(0, 35);
  }, [allSuggestions, searchText, searchScope]);

  // Reset highlighted index when results change
  useEffect(() => {
    setHighlightedIdx(0);
  }, [searchText]);

  const getStagedRowKey = (row: Pick<StagedDeliveryRow, 'noFaktur' | 'tandaTerimaId'>): string =>
    row.tandaTerimaId ? `tt:${row.tandaTerimaId}` : `rem:${row.noFaktur.trim().toLowerCase()}`;

  const stagedRowKeySet = useMemo(
    () => new Set(stagedRows.map((row) => getStagedRowKey(row))),
    [stagedRows]
  );

  const showFeedback = (tone: InlineFeedback['tone'], message: string) => {
    setFeedback({ tone, message });
  };

  // Add candidate suggestion rows into stagedRows with duplicate prevention per TT item / remainder
  const commitSuggestion = (suggestion: SearchSuggestion) => {
    const existingSet = new Set(stagedRows.map((r) => getStagedRowKey(r)));
    const toAdd: StagedDeliveryRow[] = [];
    const duplicateFakturs: string[] = [];

    suggestion.rows.forEach((candidate) => {
      const rowKey = getStagedRowKey(candidate);
      if (existingSet.has(rowKey)) {
        duplicateFakturs.push(candidate.noFaktur);
      } else {
        existingSet.add(rowKey);
        toAdd.push({
          ...candidate,
          tempId: generateId('stg'),
        });
      }
    });

    if (toAdd.length === 0) {
      const dupLabel =
        duplicateFakturs.length === 1
          ? `Faktur ${duplicateFakturs[0]} sudah ada di daftar muatan.`
          : `Semua faktur (${duplicateFakturs.length}) dari pilihan ini sudah ada di daftar muatan.`;
      showFeedback('warning', dupLabel);
    } else if (duplicateFakturs.length > 0) {
      setStagedRows((prev) => [...prev, ...toAdd]);
      showFeedback(
        'warning',
        `${toAdd.length} faktur ditambahkan, ${duplicateFakturs.length} faktur dilewati karena sudah ada di daftar.`
      );
    } else {
      setStagedRows((prev) => [...prev, ...toAdd]);
      const sourceText =
        suggestion.type === 'pending'
          ? 'Faktur Pending (Muat Ulang)'
          : suggestion.type === 'tanda_terima'
            ? 'Tanda Terima'
            : suggestion.type === 'rekap'
              ? 'No Rekap'
              : 'Faktur';
      showFeedback(
        'success',
        `${toAdd.length} faktur dari ${sourceText} berhasil ditambahkan ke daftar muatan.`
      );
    }

    setSearchText('');
    setSelectedSuggestion(null);
    setDropdownOpen(false);
    setFormError('');
    searchInputRef.current?.focus();
  };

  const handleSelectSuggestion = (suggestion: SearchSuggestion) => {
    setSelectedSuggestion(suggestion);
    setSearchText(suggestion.primaryLabel);
    setDropdownOpen(false);
    setFeedback(null);
    searchInputRef.current?.focus();
  };

  const handleAddButtonClick = () => {
    if (selectedSuggestion) {
      commitSuggestion(selectedSuggestion);
      return;
    }

    const q = searchText.trim().toLowerCase();
    if (!q) {
      showFeedback(
        'error',
        'Ketik atau pilih No Tanda Terima, No Rekap, Faktur Pending, atau No Faktur terlebih dahulu.'
      );
      searchInputRef.current?.focus();
      return;
    }

    const exactMatch =
      filteredSuggestions.find(
        (s) => s.exactCode === q || s.primaryLabel.toLowerCase() === q
      ) ?? filteredSuggestions[highlightedIdx] ?? filteredSuggestions[0];

    if (!exactMatch) {
      const blockedReason = availability.blockedActiveFakturs.has(q)
        ? `Faktur "${searchText.trim()}" sedang Dalam Pengantaran pada muatan lain sehingga tidak dapat dimuat ulang.`
        : availability.blockedSettledFakturs.has(q)
          ? `Faktur "${searchText.trim()}" sudah selesai terkirim / lunas / Retur Full sehingga disembunyikan dari daftar muat.`
          : `Data "${searchText.trim()}" tidak ditemukan atau seluruh fakturnya sudah terkirim / sedang dalam pengantaran.`;
      showFeedback('error', blockedReason);
      return;
    }

    commitSuggestion(exactMatch);
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
      } else if (filteredSuggestions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredSuggestions.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (dropdownOpen && filteredSuggestions.length > 0) {
        setHighlightedIdx((prev) =>
          prev <= 0 ? filteredSuggestions.length - 1 : prev - 1
        );
      }
      return;
    }

    if (e.key === 'Escape') {
      setDropdownOpen(false);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedSuggestion) {
        commitSuggestion(selectedSuggestion);
      } else if (dropdownOpen && filteredSuggestions[highlightedIdx]) {
        commitSuggestion(filteredSuggestions[highlightedIdx]);
      } else {
        handleAddButtonClick();
      }
    }
  };

  const handleRemoveStagedRow = (tempId: string) => {
    setStagedRows((prev) => prev.filter((row) => row.tempId !== tempId));
  };

  const totalStagedJumlah = useMemo(
    () => stagedRows.reduce((sum, row) => sum + (Number(row.jumlah) || 0), 0),
    [stagedRows]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    if (!tglMuat) {
      setFormError('Tgl Muat wajib diisi.');
      return;
    }
    if (!rit.trim()) {
      setFormError('Rit wajib diisi (contoh: Rit 1 atau Kanvas).');
      return;
    }
    if (!pic.trim()) {
      setFormError('PIC (Penanggung Jawab / Driver / Sales) wajib diisi.');
      return;
    }

    if (deliveryMode === 'kanvas') {
      const cleanedCode = kanvasCode.trim();
      if (!cleanedCode) {
        setFormError('Kode / No Rekap Kanvas wajib diisi (contoh: KANVAS-001).');
        return;
      }
      if (existingKanvasCodeSet.has(normalizeKanvasCode(cleanedCode))) {
        setFormError(
          `Kode Kanvas "${cleanedCode}" sudah terdaftar di Delivery. Gunakan kode baru atau kelola muatan yang sudah ada.`
        );
        return;
      }
      if (!kanvasDivisi.trim()) {
        setFormError('Divisi wajib dipilih untuk muatan Kanvas.');
        return;
      }

      const resolvedKanvasCabang: CabangWilayah =
        inferStrictDivisiCabang(kanvasDivisi) ??
        normalizeCabangWilayah(kanvasPosoMw) ??
        inferCabangFromDivisi(kanvasDivisi) ??
        (allowedOperationalBranches.length === 1 ? allowedOperationalBranches[0] : 'MW');

      const parentEntry: DeliveryItem = {
        id: generateId('dlv_kvs'),
        tipePengantaran: 'kanvas',
        is_kanvas: true,
        cabang: resolvedKanvasCabang,
        posoMw: cabangToPosoMwLabel(resolvedKanvasCabang),
        tglMuat,
        rit: rit.trim() || 'Kanvas',
        tglFaktur: tglMuat,
        pic: pic.trim(),
        dTeam: dTeam.trim() || '-',
        divisi: kanvasDivisi.trim(),
        noRekap: cleanedCode,
        noFaktur: 'KANVAS (Induk)',
        namaToko: 'Muatan Kanvas Lintas Hari',
        area: '-',
        jumlah: parsedKanvasNilaiAwal,
        keterangan: kanvasKeterangan.trim() || 'Muatan Kanvas Lintas Hari',
      };

      onSave([parentEntry]);
      onClose();
      return;
    }

    if (deliveryMode === 'faktur_menyusul') {
      let rowsToSave = [...fmStagedRows];
      if (rowsToSave.length === 0 && fmNamaToko.trim()) {
        if (!fmDivisi.trim()) {
          setFormError('Divisi wajib dipilih untuk pengiriman Kirim Dulu.');
          return;
        }
        rowsToSave = [
          {
            tempId: generateId('fm'),
            posoMw: fmPosoMw || 'Poso',
            divisi: fmDivisi.trim(),
            namaToko: fmNamaToko.trim(),
            area: fmArea.trim() || '-',
            noSuratJalan: fmNoSuratJalan.trim(),
            ketBarangDikirim: fmKetBarangDikirim.trim(),
            estimasiNilai: Number(fmEstimasiNilaiStr.replace(/[^0-9]/g, '')) || 0,
          },
        ];
      }

      if (rowsToSave.length === 0) {
        setFormError(
          'Tambahkan minimal satu toko pengiriman ke Daftar Muatan Sementara (Kirim Dulu) terlebih dahulu.'
        );
        return;
      }

      const createdFm: DeliveryItem[] = rowsToSave.map((row, idx) => {
        const sj = row.noSuratJalan.trim();
        const barang = row.ketBarangDikirim.trim();
        const keterangan =
          sj && barang
            ? `SJ: ${sj} (${barang})`
            : sj
              ? `SJ: ${sj}`
              : barang
                ? `Barang: ${barang}`
                : 'Faktur Menyusul';

        return {
          id: generateId('dlv_fm'),
          tipePengantaran: 'faktur_menyusul',
          is_faktur_menyusul: true,
          isFakturMenyusul: true,
          noSuratJalanAwal: sj || undefined,
          ketBarangDikirim: barang || undefined,
          posoMw: row.posoMw || 'Poso',
          divisi: row.divisi,
          tglMuat,
          rit: rit.trim(),
          tglFaktur: tglMuat,
          pic: pic.trim(),
          dTeam: dTeam.trim() || '-',
          noRekap: 'MENYUSUL',
          noFaktur: generateFakturMenyusulCode(idx),
          namaToko: row.namaToko,
          area: row.area || '-',
          jumlah: row.estimasiNilai,
          keterangan,
        };
      });

      onSave(createdFm);
      onClose();
      return;
    }

    if (stagedRows.length === 0) {
      setFormError('Tambahkan minimal satu faktur ke daftar muatan sementara terlebih dahulu.');
      return;
    }

    const created: DeliveryItem[] = stagedRows.map((row) => ({
      id: generateId('dlv'),
      tipePengantaran: 'reguler',
      posoMw: row.posoMw && row.posoMw !== '-' ? row.posoMw : defaultPosoMw,
      tglMuat,
      rit: rit.trim(),
      tglFaktur: row.tglFaktur,
      pic: pic.trim(),
      dTeam: dTeam.trim() || '-',
      noRekap: row.noRekap,
      noFaktur: row.noFaktur,
      namaToko: row.namaToko,
      area: row.area,
      jumlah: row.jumlah,
      keterangan:
        row.keterangan?.trim() ||
        (row.isPendingReload ? DELIVERY_RELOAD_IN_PROGRESS_LABEL : DELIVERY_IN_PROGRESS_LABEL),
      divisi: row.divisi,
      penjualanId: row.penjualanId,
      noTandaTerima: row.noTandaTerima,
      tandaTerimaId: row.tandaTerimaId,
      reloadedFromDeliveryId: row.reloadedFromDeliveryId,
      ...(row.cabang ? { cabang: row.cabang } : {}),
      ...(row.isLintasCabang ? { isLintasCabang: true } : {}),
      ...(row.cabangAsal ? { cabangAsal: row.cabangAsal } : {}),
    }));

    onSave(created);
    onClose();
  };

  if (!open) return null;

  const renderCategoryTag = (type: SuggestionType, isSaldoAwal?: boolean) => {
    switch (type) {
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1 shrink-0">
            <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase rounded bg-amber-100 text-amber-900 border border-amber-300">
              Pending
            </span>
            {isSaldoAwal && (
              <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold tracking-wide rounded bg-orange-50 text-orange-800 border border-orange-200">
                Saldo Awal
              </span>
            )}
          </span>
        );
      case 'tanda_terima':
        return (
          <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase rounded bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
            Tanda Terima
          </span>
        );
      case 'rekap':
        return (
          <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase rounded bg-blue-50 text-blue-800 border border-blue-200 shrink-0">
            Rekap
          </span>
        );
      case 'faktur':
        return (
          <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
            Faktur
          </span>
        );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-delivery-title"
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      <div className="w-[92vw] sm:w-[90vw] max-w-6xl bg-white h-full border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="drawer-delivery-title" className="text-base font-bold text-slate-900">
              Form Add Delivery
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Cari berdasarkan No Tanda Terima, No Rekap, atau No Faktur satuan untuk dimasukkan ke muatan
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form Add Delivery"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <datalist id="delivery-rit-options">
            {RIT_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <datalist id="delivery-pic-options">
            {picSuggestions.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          <datalist id="delivery-dteam-options">
            {dTeamSuggestions.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Switch Mode Pengantaran: Reguler vs Kanvas vs Kirim Dulu (Faktur Menyusul) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 bg-slate-100 border border-slate-200 rounded-md">
              <button
                type="button"
                onClick={() => handleSwitchMode('reguler')}
                className={`px-3 py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  deliveryMode === 'reguler'
                    ? 'bg-white text-blue-800 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Reguler (Dari Penjualan / Tanda Terima)
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('kanvas')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  deliveryMode === 'kanvas'
                    ? 'bg-white text-indigo-800 shadow-xs border border-indigo-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                Kanvas (Muat Tanpa Faktur Awal)
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('faktur_menyusul')}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  deliveryMode === 'faktur_menyusul'
                    ? 'bg-white text-amber-800 shadow-xs border border-amber-300'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileClock className="w-3.5 h-3.5" />
                Kirim Dulu (Faktur Menyusul)
              </button>
            </div>

            <BackgroundSyncBanner
              visible={hasBackgroundUpdate}
              onReload={refreshSourcesOnly}
              onDismiss={markSynced}
              message="Ada pembaruan data baru dari perangkat lain di latar belakang. Daftar muatan sementara Anda tetap aman."
            />

            {formError && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
                {formError}
              </div>
            )}

            {/* Input Header Muatan — Grid 2 Kolom Sejajar (Ringkas Secara Vertikal) */}
            <div className="border border-slate-200 rounded-md p-4 bg-slate-50/40">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3">
                {deliveryMode === 'kanvas' && (
                  <div>
                    <label
                      htmlFor="dlv-kanvas-code"
                      className="block text-xs font-semibold text-indigo-900 mb-1"
                    >
                      Kode / No Rekap Kanvas <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="dlv-kanvas-code"
                      type="text"
                      value={kanvasCode}
                      onChange={(e) => {
                        setKanvasCode(e.target.value);
                        if (formError) setFormError('');
                      }}
                      placeholder="Contoh: KANVAS-001"
                      className="w-full px-3 py-2 text-sm font-mono font-semibold text-slate-900 bg-white border border-indigo-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-indigo-600"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Faktur harian di menu Penjualan dengan <strong>No Rekap</strong> ini otomatis tertaut ke muatan kanvas ini.
                    </p>
                  </div>
                )}

                {/* Tgl Muat */}
                <div>
                  <label
                    htmlFor="dlv-tgl-muat"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Tgl Muat <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="dlv-tgl-muat"
                    type="date"
                    value={tglMuat}
                    onChange={(e) => {
                      setTglMuat(e.target.value);
                      if (formError) setFormError('');
                    }}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* Divisi & Poso/MW (Khusus Kanvas) */}
                {deliveryMode === 'kanvas' && (
                  <>
                    <div>
                      <label
                        htmlFor="dlv-kanvas-divisi"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Divisi <span className="text-red-600">*</span>
                      </label>
                      <select
                        id="dlv-kanvas-divisi"
                        value={kanvasDivisi}
                        onChange={(e) => {
                          const nextDiv = e.target.value;
                          setKanvasDivisi(nextDiv);
                          const inferred = inferCabangFromDivisi(nextDiv);
                          if (inferred) {
                            const label = cabangToPosoMwLabel(inferred);
                            if (allowedWilayahOptions.includes(label)) {
                              setKanvasPosoMw(label);
                            }
                          }
                          if (formError) setFormError('');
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

                    <div>
                      <label
                        htmlFor="dlv-kanvas-poso"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Poso/MW <span className="text-red-600">*</span>
                      </label>
                      <select
                        id="dlv-kanvas-poso"
                        value={kanvasPosoMw}
                        onChange={(e) => setKanvasPosoMw(e.target.value)}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      >
                        {allowedWilayahOptions.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {/* Rit */}
                <div>
                  <label
                    htmlFor="dlv-rit"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Rit <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="dlv-rit"
                    type="text"
                    list="delivery-rit-options"
                    value={rit}
                    onChange={(e) => {
                      setRit(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="Contoh: Rit 1, Rit 2"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* PIC */}
                <div>
                  <label
                    htmlFor="dlv-pic"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    PIC <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="dlv-pic"
                    type="text"
                    list="delivery-pic-options"
                    value={pic}
                    onChange={(e) => {
                      setPic(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="Nama Penanggung Jawab / Driver / Sales"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* D Team */}
                <div>
                  <label
                    htmlFor="dlv-dteam"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    D Team
                  </label>
                  <input
                    id="dlv-dteam"
                    type="text"
                    list="delivery-dteam-options"
                    value={dTeam}
                    onChange={(e) => setDTeam(e.target.value)}
                    placeholder="Nama Tim Delivery / Helper"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {deliveryMode === 'kanvas' && (
                  <>
                    {/* Estimasi / Nilai Muatan Awal (Opsional) */}
                    <div>
                      <label
                        htmlFor="dlv-kanvas-nilai"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Estimasi / Nilai Muatan Awal (Rp)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="dlv-kanvas-nilai"
                          type="text"
                          inputMode="numeric"
                          value={kanvasNilaiAwalStr}
                          onChange={(e) => setKanvasNilaiAwalStr(e.target.value)}
                          placeholder="Opsional (boleh 0)"
                          className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        />
                        {parsedKanvasNilaiAwal > 0 && (
                          <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            Rp {formatNominal(parsedKanvasNilaiAwal)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Keterangan (Opsional) */}
                    <div className="md:col-span-2">
                      <label
                        htmlFor="dlv-kanvas-ket"
                        className="block text-xs font-semibold text-slate-800 mb-1"
                      >
                        Keterangan
                      </label>
                      <input
                        id="dlv-kanvas-ket"
                        type="text"
                        value={kanvasKeterangan}
                        onChange={(e) => setKanvasKeterangan(e.target.value)}
                        placeholder="Contoh: Kanvas Area Morowali 3 Hari (opsional)"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            {deliveryMode === 'kanvas' ? (
              <div className="space-y-3">
                <div
                  className={`px-4 py-3.5 rounded-md border text-xs leading-relaxed ${
                    matchedKanvasInvoices.length > 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-indigo-50/70 border-indigo-200 text-indigo-950'
                  }`}
                >
                  {matchedKanvasInvoices.length > 0 ? (
                    <div className="space-y-1">
                      <div className="font-semibold flex items-center gap-1.5">
                        <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                        Ditemukan {matchedKanvasInvoices.length} faktur di Penjualan dengan No Rekap{' '}
                        <span className="font-mono">{kanvasCode.trim()}</span>
                      </div>
                      <p className="tabular-nums">
                        Total nominal faktur tertaut saat ini:{' '}
                        <strong className="font-mono">Rp {formatNominal(matchedKanvasTotal)}</strong>.
                        Faktur tambahan hari berikutnya (via Penjualan maupun langsung di Setoran Pengantaran) akan otomatis terakumulasi.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="font-semibold">
                        Alur Penjualan Kanvas Terpadu (1 Baris Induk)
                      </div>
                      <p>
                        Cukup buat <strong>1 baris induk</strong> di Delivery tanpa faktur awal.
                        Saat kanvas berjalan atau kembali, rincian faktur dengan kode{' '}
                        <span className="font-mono font-semibold">
                          {kanvasCode.trim() || 'KANVAS-001'}
                        </span>{' '}
                        dapat diinput/diimport langsung di panel <strong>Setoran Pengantaran</strong> maupun
                        diimport harian di menu <strong>Penjualan</strong> — keduanya otomatis sinkron lintas hari.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ) : deliveryMode === 'faktur_menyusul' ? (
              <div className="space-y-4">
                {/* Input Baris Kirim Dulu (Surat Jalan / Faktur Menyusul) */}
                <div className="border border-amber-200 bg-amber-50/40 rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                        <FileClock className="w-4 h-4 text-amber-700" />
                        Tambah Tujuan Pengiriman (Surat Jalan / Faktur Menyusul)
                      </h4>
                      <p className="text-[11px] text-amber-800/90 mt-0.5">
                        Barang dikirim dulu dengan status <strong>MENYUSUL</strong>. Saat faktur resmi terbit di Penjualan, sistem akan mencocokkan otomatis berdasarkan <strong>Nama Toko &amp; Divisi</strong> (mendukung 1 Kirim → N Faktur maupun N Kirim → 1 Faktur).
                      </p>
                    </div>
                  </div>

                  {/* Baris 1 (3 Kolom): Poso/MW | Divisi * | Nama Toko * */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Poso/MW
                      </label>
                      <select
                        value={fmPosoMw}
                        onChange={(e) => setFmPosoMw(e.target.value)}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        {allowedWilayahOptions.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Divisi <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={fmDivisi}
                        onChange={(e) => setFmDivisi(e.target.value)}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        <option value="">-- Pilih Divisi --</option>
                        {masterDivisi.map((div) => (
                          <option key={div} value={div}>
                            {div}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Nama Toko <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={fmNamaToko}
                        onChange={(e) => {
                          setFmNamaToko(e.target.value);
                          if (feedback) setFeedback(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddFmStagedRow();
                          }
                        }}
                        placeholder="Contoh: Toko Sinar Jaya"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-amber-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  </div>

                  {/* Baris 2 (4 Kolom): Area | No Surat Jalan | Jumlah / Ket. Barang Dikirim | Estimasi Nilai + Tambah */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-2">
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Area (Opsional)
                      </label>
                      <input
                        type="text"
                        value={fmArea}
                        onChange={(e) => setFmArea(e.target.value)}
                        placeholder="Poso Kota / Tentena"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>

                    <div className="lg:col-span-3">
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        No Surat Jalan
                      </label>
                      <input
                        type="text"
                        value={fmNoSuratJalan}
                        onChange={(e) => setFmNoSuratJalan(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddFmStagedRow();
                          }
                        }}
                        placeholder="Contoh: SJ-M-26019-26203/1"
                        className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>

                    <div className="lg:col-span-4">
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Jumlah / Ket. Barang Dikirim
                      </label>
                      <input
                        type="text"
                        value={fmKetBarangDikirim}
                        onChange={(e) => setFmKetBarangDikirim(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddFmStagedRow();
                          }
                        }}
                        placeholder="Misal: 50 Dos / 120 Koli / Rincian item..."
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-amber-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>

                    <div className="lg:col-span-3">
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Estimasi Nilai (Rp)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={fmEstimasiNilaiStr}
                          onChange={(e) => setFmEstimasiNilaiStr(e.target.value)}
                          placeholder="0"
                          className="w-full min-w-0 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                        <button
                          type="button"
                          onClick={handleAddFmStagedRow}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          Tambah
                        </button>
                      </div>
                    </div>
                  </div>

                  {feedback && (
                    <div
                      className={`flex items-center gap-1.5 text-xs font-medium ${
                        feedback.tone === 'success'
                          ? 'text-emerald-700'
                          : feedback.tone === 'warning'
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {feedback.tone === 'success' ? (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{feedback.message}</span>
                    </div>
                  )}
                </div>

                {/* Tabel Daftar Muatan Sementara (Kirim Dulu) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      Daftar Muatan Sementara — Kirim Dulu ({fmStagedRows.length} Pengiriman)
                    </span>
                    {fmStagedRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFmStagedRows([])}
                        className="text-xs font-medium text-slate-500 hover:text-red-700 transition-colors cursor-pointer"
                      >
                        Kosongkan Daftar
                      </button>
                    )}
                  </div>

                  <div className="border border-slate-300 rounded-md overflow-auto max-h-[45vh] bg-white">
                    <table className="w-full text-xs border-collapse min-w-[980px]">
                      <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                        <tr>
                          <th className="px-2.5 py-2.5 text-center font-semibold border-r border-slate-200 w-11">
                            No
                          </th>
                          <th className="px-2.5 py-2.5 text-left font-semibold border-r border-slate-200 w-24">
                            Poso/MW
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 w-28">
                            Divisi
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 w-28">
                            Status / Rekap
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 min-w-[160px]">
                            Nama Toko
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 w-28">
                            Area
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 w-44">
                            No Surat Jalan
                          </th>
                          <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 min-w-[180px]">
                            Jumlah / Ket. Barang
                          </th>
                          <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 w-32">
                            Estimasi Nilai
                          </th>
                          <th className="px-2 py-2.5 text-center font-semibold w-14">
                            Hapus
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {fmStagedRows.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                              <p className="font-medium text-slate-700 mb-0.5">
                                Belum ada tujuan pengiriman di daftar sementara
                              </p>
                              <p className="text-xs text-slate-500">
                                Isi <strong>Nama Toko</strong>, <strong>Divisi</strong>,{' '}
                                <strong>No Surat Jalan</strong>, dan{' '}
                                <strong>Jumlah / Ket. Barang Dikirim</strong> di atas lalu klik{' '}
                                <strong>+ Tambah</strong>.
                              </p>
                            </td>
                          </tr>
                        ) : (
                          fmStagedRows.map((row, idx) => (
                            <tr
                              key={row.tempId}
                              className={`${
                                idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                              } hover:bg-amber-50/40 transition-colors`}
                            >
                              <td className="px-2.5 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="px-2.5 py-2 border-r border-slate-200 font-medium text-slate-700">
                                {row.posoMw}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 text-slate-800">
                                {row.divisi}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200">
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded bg-amber-100 text-amber-800 border border-amber-300">
                                  MENYUSUL
                                </span>
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-900">
                                {row.namaToko}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 text-slate-700">
                                {row.area}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 font-mono text-slate-700">
                                {row.noSuratJalan || '-'}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 text-slate-800 font-medium">
                                {row.ketBarangDikirim || '-'}
                              </td>
                              <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums font-semibold text-slate-900">
                                {formatNominal(row.estimasiNilai)}
                              </td>
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFmStagedRow(row.tempId)}
                                  title="Hapus baris"
                                  className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                        <tr>
                          <td colSpan={8} className="px-3 py-2.5 text-right border-r border-slate-200">
                            Total Estimasi ({fmStagedRows.length} Pengiriman)
                          </td>
                          <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                            {formatNominal(totalFmEstimasi)}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              <>
            {/* 1. Input Pencarian Multi-Sumber ("No Rekap/Faktur/Pending") + Tombol ADD */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="dlv-multi-search"
                  className="block text-xs font-semibold text-slate-800"
                >
                  No Rekap / No Faktur / Tanda Terima / Faktur Pending
                </label>

                <div className="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-md p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchScope('all');
                      setDropdownOpen(true);
                      searchInputRef.current?.focus();
                    }}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                      searchScope === 'all'
                        ? 'bg-white text-blue-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Semua Siap Muat ({allSuggestions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchScope('pending');
                      setDropdownOpen(true);
                      searchInputRef.current?.focus();
                    }}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                      searchScope === 'pending'
                        ? 'bg-amber-100 text-amber-900 shadow-xs'
                        : 'text-amber-800 hover:bg-amber-50'
                    }`}
                  >
                    Faktur Pending ({availability.pendingCandidates.length})
                  </button>
                </div>
              </div>

              <div ref={searchContainerRef} className="relative">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      id="dlv-multi-search"
                      type="text"
                      value={searchText}
                      onFocus={() => setDropdownOpen(true)}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setSelectedSuggestion(null);
                        setDropdownOpen(true);
                        if (feedback) setFeedback(null);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      autoComplete="off"
                      placeholder={
                        searchScope === 'pending'
                          ? 'Cari Faktur Pending / Saldo Awal Delivery (No Faktur, Toko, Rekap)...'
                          : 'Ketik No Tanda Terima, No Rekap, Faktur Pending, atau No Faktur...'
                      }
                      className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                    />
                    {searchText && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchText('');
                          setSelectedSuggestion(null);
                          setDropdownOpen(true);
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Hapus pencarian No Rekap/Faktur"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddButtonClick}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    ADD
                  </button>
                </div>

                {/* 2. Autocomplete Dropdown with Category Badges & Exact Formats */}
                {dropdownOpen && (
                  <div className="absolute z-30 mt-1 w-full bg-white border border-slate-300 rounded-md shadow-xl max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {filteredSuggestions.length === 0 ? (
                      <div className="px-3.5 py-4 text-xs text-slate-500 text-center">
                        {searchScope === 'pending'
                          ? 'Tidak ada Faktur Pending / Saldo Awal yang siap dimuat ulang.'
                          : 'Tidak ditemukan faktur yang siap dimuat (faktur yang sudah terkirim / sedang dalam pengantaran otomatis disembunyikan).'}
                      </div>
                    ) : (
                      filteredSuggestions.map((item, idx) => {
                        const isHighlighted = idx === highlightedIdx;
                        const allAlreadyStaged = item.rows.every((r) =>
                          stagedRowKeySet.has(getStagedRowKey(r))
                        );

                        return (
                          <button
                            key={item.key}
                            type="button"
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => handleSelectSuggestion(item)}
                            className={`w-full text-left px-3 py-2.5 transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                              isHighlighted ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                {renderCategoryTag(item.type, item.isSaldoAwal)}
                                <span className="text-xs font-mono font-semibold text-slate-900 break-all">
                                  {item.primaryLabel}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {item.secondaryInfo}
                                {allAlreadyStaged && (
                                  <span className="ml-2 text-amber-700 font-medium">
                                    · Sudah di daftar muatan
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span className="text-xs font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                                Rp {formatNominal(item.totalNominal)}
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Feedback / Duplicate prevention notice */}
              {feedback && (
                <div
                  className={`flex items-center gap-1.5 text-xs font-medium ${
                    feedback.tone === 'success'
                      ? 'text-emerald-700'
                      : feedback.tone === 'warning'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {feedback.tone === 'success' ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{feedback.message}</span>
                </div>
              )}
            </div>

            {/* 4. Tabel Daftar Muatan Sementara */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">
                  Daftar Muatan Sementara ({stagedRows.length} Faktur)
                </span>
                {stagedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setStagedRows([])}
                    className="text-xs font-medium text-slate-500 hover:text-red-700 transition-colors cursor-pointer"
                  >
                    Kosongkan Daftar
                  </button>
                )}
              </div>

              <div className="border border-slate-300 rounded-md overflow-auto max-h-[55vh] bg-white">
                <table className="w-full text-xs border-collapse min-w-[960px]">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 border-b border-slate-300">
                    <tr>
                      <th className="px-2.5 py-2.5 text-center font-semibold border-r border-slate-200 whitespace-nowrap w-11">
                        No
                      </th>
                      <th className="px-2.5 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-24">
                        Poso/MW
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-28">
                        Divisi
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-36">
                        No Tanda Terima
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-32">
                        No Rekap
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-36">
                        No Faktur
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap min-w-[180px]">
                        Nama Toko
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold border-r border-slate-200 whitespace-nowrap w-32">
                        Area
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold border-r border-slate-200 whitespace-nowrap w-32">
                        Jumlah
                      </th>
                      <th className="px-2 py-2.5 text-center font-semibold whitespace-nowrap w-14">
                        Hapus
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200">
                    {stagedRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-12 text-center text-slate-500">
                          <p className="font-medium text-slate-700 mb-0.5">
                            Daftar muatan sementara masih kosong
                          </p>
                          <p className="text-xs text-slate-500">
                            Cari No Tanda Terima, No Rekap, atau No Faktur pada kolom di atas lalu tekan Enter atau klik ADD.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      stagedRows.map((row, idx) => (
                        <tr
                          key={row.tempId}
                          className={`${
                            idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                          } hover:bg-blue-50/35 transition-colors`}
                        >
                          {/* 1. No */}
                          <td className="px-2.5 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {idx + 1}
                          </td>

                          {/* 2. Poso/MW */}
                          <td className="px-2.5 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700 font-medium">
                            {row.posoMw || '-'}
                          </td>

                          {/* 3. Divisi */}
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.divisi}
                          </td>

                          {/* 4. No Tanda Terima */}
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums">
                            {row.noTandaTerima ? (
                              <span className="inline-block px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded">
                                {row.noTandaTerima}
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>

                          {/* 5. No Rekap */}
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {row.noRekap}
                          </td>

                          {/* 6. No Faktur */}
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            <div className="flex items-center gap-1.5">
                              <span>{row.noFaktur}</span>
                              {row.isPendingReload && (
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-bold uppercase rounded bg-amber-100 text-amber-900 border border-amber-300">
                                  Pending
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 7. Nama Toko */}
                          <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                            {row.namaToko}
                          </td>

                          {/* 8. Area */}
                          <td className="px-3 py-2 border-r border-slate-200 text-slate-700 whitespace-nowrap">
                            {row.area || '-'}
                          </td>

                          {/* 9. Jumlah */}
                          <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {formatNominal(row.jumlah)}
                          </td>

                          {/* 10. Hapus */}
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveStagedRow(row.tempId)}
                              aria-label={`Hapus faktur ${row.noFaktur} dari muatan`}
                              title="Hapus baris"
                              className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>

                  <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td colSpan={8} className="px-3 py-2.5 text-right border-r border-slate-200">
                        Total ({stagedRows.length} Faktur)
                      </td>
                      <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                        {formatNominal(totalStagedJumlah)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
              </>
            )}
          </div>

          {/* Drawer Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={
                deliveryMode === 'reguler'
                  ? stagedRows.length === 0
                  : deliveryMode === 'kanvas'
                    ? !kanvasCode.trim()
                    : fmStagedRows.length === 0 && !fmNamaToko.trim()
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {deliveryMode === 'kanvas'
                ? 'Simpan Muatan Kanvas'
                : deliveryMode === 'faktur_menyusul'
                  ? `Simpan Kirim Dulu (${fmStagedRows.length || (fmNamaToko.trim() ? 1 : 0)})`
                  : `Simpan Delivery (${stagedRows.length})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
