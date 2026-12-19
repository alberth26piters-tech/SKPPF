import { FormEvent, useCallback, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileSpreadsheet,
  Info,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { executeVerifiedModuleImport } from '../../data/importHistoryStorage';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { appStorageGetRaw, appStorageSetRaw } from '../../services/appStorage';
import { recordAuditLog } from '../../services/auditLogService';
import { notifySkppfStorageChange } from '../../services/firestoreSync';
import { FakturPendingStatusRecord } from '../../types/fakturPending';
import { ImportMode } from '../../types/importHistory';
import { isBranchInAllowedList, resolveRecordCabang } from '../../utils/branchAccess';
import { exportReturFullToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { RETUR_FULL_STORAGE_KEY } from '../../utils/laporanLK';
import {
  applyReturFullSideEffects,
  buildReturFullCandidates,
  getReturFullSourceLabel,
  ReturFullCandidate,
  ReturFullRecord,
  ReturFullSourceType,
  revertReturFullSideEffects,
} from '../../utils/returFullSync';
import { downloadReturFullTemplate, ImportReturFullModal } from './ImportReturFullModal';

export type { ReturFullRecord } from '../../utils/returFullSync';

type CandidateFilterTab = 'all' | 'list_kredit' | 'faktur_pending' | 'penjualan';

function loadReturFullList(): ReturFullRecord[] {
  try {
    const raw = appStorageGetRaw(RETUR_FULL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry: unknown, idx: number): ReturFullRecord | null => {
        if (typeof entry === 'string') {
          return {
            id: `rf_${idx}`,
            tglRetur: '',
            divisi: '-',
            noRekap: '-',
            noFaktur: entry,
            namaToko: '-',
            area: '-',
            jumlah: 0,
            keterangan: '',
          };
        }
        if (!entry || typeof entry !== 'object') return null;
        const r = entry as Record<string, unknown>;
        const noFaktur = String(r.noFaktur ?? '').trim();
        if (!noFaktur) return null;

        const rawSumber = String(r.sumberAsal ?? '').trim();
        const sumberAsal: ReturFullSourceType | undefined =
          rawSumber === 'penjualan' ||
          rawSumber === 'faktur_pending' ||
          rawSumber === 'list_kredit' ||
          rawSumber === 'manual'
            ? rawSumber
            : undefined;

        return {
          id: String(r.id ?? `rf_${idx}_${noFaktur}`),
          penjualanId: r.penjualanId ? String(r.penjualanId) : undefined,
          tglRetur: String(r.tglRetur ?? '').trim(),
          divisi: String(r.divisi ?? '').trim() || '-',
          noRekap: String(r.noRekap ?? '').trim() || '-',
          noFaktur,
          namaToko: String(r.namaToko ?? '').trim() || '-',
          area: String(r.area ?? '').trim() || '-',
          jumlah: Math.max(0, Number(r.jumlah) || 0),
          keterangan: String(r.keterangan ?? '').trim(),
          import_batch_id: r.import_batch_id ? String(r.import_batch_id).trim() : undefined,
          sumberAsal,
          sisaSebelumRetur:
            typeof r.sisaSebelumRetur === 'number' ? r.sisaSebelumRetur : undefined,
          nilaiFakturAwal:
            typeof r.nilaiFakturAwal === 'number' ? r.nilaiFakturAwal : undefined,
          previousPenjualanStatus:
            typeof r.previousPenjualanStatus === 'string' ? r.previousPenjualanStatus : undefined,
          settledSetoranDeliveryId: r.settledSetoranDeliveryId
            ? String(r.settledSetoranDeliveryId)
            : undefined,
          previousPendingAmount:
            typeof r.previousPendingAmount === 'number' ? r.previousPendingAmount : undefined,
          previousReturAmount:
            typeof r.previousReturAmount === 'number' ? r.previousReturAmount : undefined,
          previousKetPending:
            typeof r.previousKetPending === 'string' ? r.previousKetPending : undefined,
          settledPendingKey: r.settledPendingKey ? String(r.settledPendingKey) : undefined,
          createdPendingStatusOverride:
            typeof r.createdPendingStatusOverride === 'boolean'
              ? r.createdPendingStatusOverride
              : undefined,
          previousPendingStatusRecord:
            r.previousPendingStatusRecord === null
              ? null
              : r.previousPendingStatusRecord && typeof r.previousPendingStatusRecord === 'object'
                ? (r.previousPendingStatusRecord as FakturPendingStatusRecord)
                : undefined,
          linkedSetoranPenagihanId: r.linkedSetoranPenagihanId
            ? String(r.linkedSetoranPenagihanId)
            : undefined,
          linkedCreditDeliveryId: r.linkedCreditDeliveryId
            ? String(r.linkedCreditDeliveryId)
            : undefined,
        };
      })
      .filter((item): item is ReturFullRecord => item !== null);
  } catch {
    return [];
  }
}

function saveReturFullList(items: ReturFullRecord[]): void {
  try {
    appStorageSetRaw(RETUR_FULL_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(RETUR_FULL_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors
  }
}

function formatCandidateOptionLabel(c: ReturFullCandidate): string {
  const nominalText = formatNominal(c.sisaSaldo);
  if (c.sumberAsal === 'list_kredit') {
    return `${c.noFaktur} · ${c.namaToko} [Kredit - Sisa Rp ${nominalText}]`;
  }
  if (c.sumberAsal === 'faktur_pending') {
    return `${c.noFaktur} · ${c.namaToko} [Pending - Sisa Rp ${nominalText}]`;
  }
  if (c.sumberBadge === 'Delivery') {
    return `${c.noFaktur} · ${c.namaToko} [Delivery - Sisa Rp ${nominalText}]`;
  }
  return `${c.noFaktur} · ${c.namaToko} [Gudang / Penjualan - Rp ${nominalText}]`;
}

function getSourceBadgeClasses(sumber?: ReturFullSourceType): string {
  switch (sumber) {
    case 'list_kredit':
      return 'bg-purple-50 text-purple-800 border-purple-200';
    case 'faktur_pending':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'penjualan':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'manual':
      return 'bg-slate-100 text-slate-700 border-slate-300';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function ReturFullModule() {
  const { canEditOperational, canDeleteData, allowedOperationalBranches } = useAuth();
  const [returList, setReturList] = useState<ReturFullRecord[]>(() => loadReturFullList());
  const [masterDivisi, setMasterDivisi] = useState(() => loadMasterDivisi());
  const [syncVersion, setSyncVersion] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<CandidateFilterTab>('all');
  const [tglRetur, setTglRetur] = useState(() => getTodayISO());
  const [selectedCandidateKey, setSelectedCandidateKey] = useState('');
  const [manualDivisi, setManualDivisi] = useState(() => masterDivisi[0] ?? '');
  const [manualNoRekap, setManualNoRekap] = useState('');
  const [manualNoFaktur, setManualNoFaktur] = useState('');
  const [manualNamaToko, setManualNamaToko] = useState('');
  const [manualArea, setManualArea] = useState('');
  const [manualJumlah, setManualJumlah] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [inputMode, setInputMode] = useState<'sistem' | 'manual'>('sistem');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const handleCloudSync = useCallback(() => {
    setReturList(loadReturFullList());
    setMasterDivisi(loadMasterDivisi());
    setSyncVersion((v) => v + 1);
  }, []);

  const hasFormDraft = Boolean(
    selectedCandidateKey ||
      manualNoRekap.trim() ||
      manualNoFaktur.trim() ||
      manualNamaToko.trim() ||
      manualArea.trim() ||
      manualJumlah.trim() ||
      keterangan.trim()
  );

  const { hasBackgroundUpdate, clearBackgroundUpdate } = useBackgroundSync({
    isLocked: showImportModal || hasFormDraft,
    onSilentRefresh: handleCloudSync,
  });

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const posoMwByFaktur = useMemo(() => {
    const map = new Map<string, string>();
    loadPenjualanFromStorage().forEach((p) => {
      const key = (p.noFaktur || '').trim().toLowerCase();
      if (key && p.posoMw) map.set(key, p.posoMw);
    });
    loadDeliveryFromStorage().forEach((d) => {
      const key = (d.noFaktur || '').trim().toLowerCase();
      if (key && d.posoMw) map.set(key, d.posoMw);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncVersion]);

  const existingFakturSet = useMemo(
    () => new Set(returList.map((r) => r.noFaktur.trim().toLowerCase())),
    [returList]
  );

  // Gabungkan kandidat aktif dari 3 sumber: List Kredit + Faktur Pending + Gudang / Penjualan / Delivery
  const allCandidates = useMemo(() => {
    const raw = buildReturFullCandidates(existingFakturSet);
    if (allowedOperationalBranches.length >= 2) return raw;
    return raw.filter((cand) => {
      const cabang = resolveRecordCabang({
        posoMw: posoMwByFaktur.get((cand.noFaktur || '').trim().toLowerCase()),
        divisi: cand.divisi,
      });
      return isBranchInAllowedList(cabang, allowedOperationalBranches);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingFakturSet, syncVersion, allowedOperationalBranches, posoMwByFaktur]);

  const sourceCounts = useMemo(() => {
    let kredit = 0;
    let pending = 0;
    let penjualan = 0;
    allCandidates.forEach((c) => {
      if (c.sumberAsal === 'list_kredit') kredit += 1;
      else if (c.sumberAsal === 'faktur_pending') pending += 1;
      else penjualan += 1;
    });
    return {
      all: allCandidates.length,
      list_kredit: kredit,
      faktur_pending: pending,
      penjualan,
    };
  }, [allCandidates]);

  const filteredCandidates = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    return allCandidates.filter((cand) => {
      if (sourceFilter !== 'all' && cand.sumberAsal !== sourceFilter) return false;
      if (!q) return true;
      return (
        cand.noFaktur.toLowerCase().includes(q) ||
        cand.noRekap.toLowerCase().includes(q) ||
        cand.namaToko.toLowerCase().includes(q) ||
        cand.divisi.toLowerCase().includes(q) ||
        cand.sumberBadge.toLowerCase().includes(q)
      );
    });
  }, [allCandidates, sourceFilter, invoiceSearch]);

  const selectedCandidate = useMemo(
    () => allCandidates.find((c) => c.candidateKey === selectedCandidateKey) ?? null,
    [allCandidates, selectedCandidateKey]
  );

  const scopedReturList = useMemo(() => {
    if (allowedOperationalBranches.length >= 2) return returList;
    return returList.filter((r) => {
      const cabang = resolveRecordCabang({
        posoMw: posoMwByFaktur.get((r.noFaktur || '').trim().toLowerCase()),
        divisi: r.divisi,
      });
      return isBranchInAllowedList(cabang, allowedOperationalBranches);
    });
  }, [returList, allowedOperationalBranches, posoMwByFaktur]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scopedReturList;
    return scopedReturList.filter(
      (r) =>
        r.noFaktur.toLowerCase().includes(q) ||
        r.noRekap.toLowerCase().includes(q) ||
        r.namaToko.toLowerCase().includes(q) ||
        r.divisi.toLowerCase().includes(q) ||
        r.keterangan.toLowerCase().includes(q) ||
        getReturFullSourceLabel(r.sumberAsal).toLowerCase().includes(q)
    );
  }, [scopedReturList, searchQuery]);

  const totalNominal = useMemo(
    () => filteredList.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0),
    [filteredList]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (inputMode === 'sistem') {
      if (!selectedCandidate) {
        setError('Pilih faktur aktif (Gudang / Faktur Pending / List Kredit) terlebih dahulu.');
        return;
      }
      if (existingFakturSet.has(selectedCandidate.noFaktur.trim().toLowerCase())) {
        setError(`Faktur ${selectedCandidate.noFaktur} sudah tercatat di Retur Full.`);
        return;
      }

      const baseItem: ReturFullRecord = {
        id: `rf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        penjualanId: selectedCandidate.penjualanId,
        tglRetur: tglRetur || getTodayISO(),
        divisi: selectedCandidate.divisi || '-',
        noRekap: selectedCandidate.noRekap || '-',
        noFaktur: selectedCandidate.noFaktur,
        namaToko: selectedCandidate.namaToko || '-',
        area: selectedCandidate.area || '-',
        jumlah: selectedCandidate.sisaSaldo,
        keterangan: keterangan.trim(),
        sumberAsal: selectedCandidate.sumberAsal,
        sisaSebelumRetur: selectedCandidate.sisaSaldo,
        nilaiFakturAwal: selectedCandidate.nilaiFakturAwal,
      };

      const { record: syncedItem, syncNotes } = applyReturFullSideEffects(
        baseItem,
        selectedCandidate
      );

      const freshList = loadReturFullList();
      const nextList = [syncedItem, ...freshList.filter((item) => item.id !== syncedItem.id)];
      setReturList(nextList);
      saveReturFullList(nextList);
      setSyncVersion((v) => v + 1);
      clearBackgroundUpdate();

      const syncSummary = syncNotes.length > 0 ? ` · Sinkron: ${syncNotes.join('; ')}` : '';
      void recordAuditLog({
        modul: 'Retur',
        aksi: 'TAMBAH',
        referensi: `${syncedItem.noFaktur} (${syncedItem.namaToko})`,
        ringkasanPerubahan: `Asal: ${getReturFullSourceLabel(syncedItem.sumberAsal)}; Tgl Retur: ${formatDateDDMMYYYY(syncedItem.tglRetur)}; Divisi: ${syncedItem.divisi}; Jumlah: ${formatNominal(syncedItem.jumlah)}${syncedItem.keterangan ? `; Ket: ${syncedItem.keterangan}` : ''}${syncSummary}`,
      });

      setSelectedCandidateKey('');
      setKeterangan('');
      triggerNotice(
        `Faktur ${syncedItem.noFaktur} dicatat sebagai Retur Full${syncNotes.length > 0 ? ` (${syncNotes.join(', ')})` : ''}.`
      );
      return;
    }

    const noFaktur = manualNoFaktur.trim();
    if (!noFaktur) {
      setError('No Faktur wajib diisi.');
      return;
    }
    if (existingFakturSet.has(noFaktur.toLowerCase())) {
      setError(`Faktur ${noFaktur} sudah tercatat di Retur Full.`);
      return;
    }

    const baseManualItem: ReturFullRecord = {
      id: `rf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tglRetur: tglRetur || getTodayISO(),
      divisi: manualDivisi.trim() || '-',
      noRekap: manualNoRekap.trim() || '-',
      noFaktur,
      namaToko: manualNamaToko.trim() || '-',
      area: manualArea.trim() || '-',
      jumlah: Math.max(0, Number(manualJumlah.replace(/[^0-9]/g, '')) || 0),
      keterangan: keterangan.trim(),
      sumberAsal: 'manual',
    };

    // Jika faktur manual ternyata cocok dengan Penjualan / Pending / Kredit di sistem, ikut sinkronkan
    const { record: syncedManualItem, syncNotes } = applyReturFullSideEffects(baseManualItem);

    const freshList = loadReturFullList();
    const nextList = [
      syncedManualItem,
      ...freshList.filter((item) => item.id !== syncedManualItem.id),
    ];
    setReturList(nextList);
    saveReturFullList(nextList);
    setSyncVersion((v) => v + 1);
    clearBackgroundUpdate();

    const syncSummary = syncNotes.length > 0 ? ` · Sinkron: ${syncNotes.join('; ')}` : '';
    void recordAuditLog({
      modul: 'Retur',
      aksi: 'TAMBAH',
      referensi: `${syncedManualItem.noFaktur} (${syncedManualItem.namaToko})`,
      ringkasanPerubahan: `Input manual · Tgl Retur: ${formatDateDDMMYYYY(syncedManualItem.tglRetur)}; Divisi: ${syncedManualItem.divisi}; Jumlah: ${formatNominal(syncedManualItem.jumlah)}${syncedManualItem.keterangan ? `; Ket: ${syncedManualItem.keterangan}` : ''}${syncSummary}`,
    });
    setManualNoRekap('');
    setManualNoFaktur('');
    setManualNamaToko('');
    setManualArea('');
    setManualJumlah('');
    setKeterangan('');
    triggerNotice(
      `Faktur ${noFaktur} dicatat sebagai Retur Full${syncNotes.length > 0 ? ` (${syncNotes.join(', ')})` : ''}.`
    );
  };

  const handleDelete = (id: string) => {
    if (!canDeleteData) return;
    const freshList = loadReturFullList();
    const target = freshList.find((item) => item.id === id) ?? returList.find((item) => item.id === id);
    const nextList = freshList.filter((item) => item.id !== id);
    setReturList(nextList);
    saveReturFullList(nextList);

    let revertNotes: string[] = [];
    if (target) {
      revertNotes = revertReturFullSideEffects(target);
      void recordAuditLog({
        modul: 'Retur',
        aksi: 'HAPUS',
        referensi: `${target.noFaktur} (${target.namaToko})`,
        ringkasanPerubahan: `Retur Full dihapus (Asal: ${getReturFullSourceLabel(target.sumberAsal)}; Tgl Retur: ${formatDateDDMMYYYY(target.tglRetur)}; Divisi: ${target.divisi}; Jumlah: ${formatNominal(target.jumlah)})${revertNotes.length > 0 ? ` · Pemulihan: ${revertNotes.join('; ')}` : ''}`,
      });
    }
    setSyncVersion((v) => v + 1);
    triggerNotice(
      revertNotes.length > 0
        ? `Data Retur Full dihapus (${revertNotes.join(', ')}).`
        : 'Data Retur Full dihapus.'
    );
  };

  const handleImportReturFull = async (
    imported: ReturFullRecord[],
    mode: ImportMode,
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount: number,
    onProgress?: (msg: string) => void
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    const latestRetur = loadReturFullList();

    // Jika mode replace, pulihkan terlebih dahulu efek samping data Retur Full lama
    if (mode === 'replace') {
      latestRetur.forEach((oldItem) => {
        revertReturFullSideEffects(oldItem);
      });
    }

    const syncedImported = imported.map((rec) => {
      const { record } = applyReturFullSideEffects(rec);
      return record;
    });

    const res = await executeVerifiedModuleImport<ReturFullRecord>({
      modul: 'Retur Full',
      fileName,
      importedItems: syncedImported,
      mode,
      currentTargetItems: latestRetur,
      storageKey: RETUR_FULL_STORAGE_KEY,
      targetStorageKey: RETUR_FULL_STORAGE_KEY,
      prepend: true,
      onProgress,
    });

    if (!res.ok) {
      return {
        ok: false,
        errorMessage:
          res.errorMessage || 'Gagal menyimpan & memverifikasi import Retur Full ke Firebase.',
      };
    }

    setReturList(res.updatedTargetItems);
    setSyncVersion((v) => v + 1);

    const totalImported = res.taggedItems.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
    if (res.taggedItems.length > 0 || mode === 'replace') {
      void recordAuditLog({
        modul: 'Retur',
        aksi: 'IMPORT',
        referensi: `${res.batchId} · ${fileName}`,
        ringkasanPerubahan: `Import ${res.taggedItems.length} baris Retur Full (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(totalImported)})`,
      });
    }

    const notes: string[] = [];
    if (res.verifiedFromServer) {
      notes.push(`terverifikasi ${res.verifiedCount}/${res.expectedCount} di server`);
    }
    if (skippedDuplicates > 0) notes.push(`${skippedDuplicates} duplikat dilewati`);
    if (addedDivisiCount > 0) notes.push(`+${addedDivisiCount} divisi baru`);
    const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    triggerNotice(
      `${res.taggedItems.length} data Retur Full berhasil diimport (${res.batchId})${suffix}.`
    );
    return { ok: true };
  };

  const handleExportExcel = () => {
    exportReturFullToExcel(filteredList, { searchQuery });
    triggerNotice(`${filteredList.length} baris Retur Full berhasil diekspor ke Excel (.xlsx).`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Retur Full</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredList.length} faktur retur penuh
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Rp {formatNominal(totalNominal)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredList.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel
          </button>

          {canEditOperational && (
            <>
              <button
                type="button"
                onClick={downloadReturFullTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                Template Excel
              </button>

              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left: Table */}
        <div className="flex-1 min-w-0 flex flex-col p-4 sm:p-5 space-y-3 border-b lg:border-b-0 lg:border-r border-slate-200">
          <div className="relative w-full sm:w-80 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari No Faktur, Toko, Divisi, Asal..."
              className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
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

          <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
            <table className="w-full text-xs border-collapse min-w-[820px]">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                <tr className="font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Tgl Retur
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    No Rekap
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    No Faktur & Asal
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Nama Toko
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                    Jumlah
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Keterangan
                  </th>
                  {canDeleteData && (
                    <th className="px-3 py-2.5 text-center whitespace-nowrap w-20">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-[13px]">
                {filteredList.length === 0 ? (
                  <tr>
                    <td colSpan={canDeleteData ? 8 : 7} className="px-6 py-12 text-center text-slate-500">
                      <RotateCcw className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                      <p className="text-sm font-medium text-slate-700">
                        Belum ada faktur Retur Full.
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Faktur dari Gudang/Penjualan, Faktur Pending, maupun List Kredit dapat ditarik di sini dan saldonya otomatis ditutup.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredList.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                    >
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {row.tglRetur ? formatDateDDMMYYYY(row.tglRetur) : '-'}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {row.divisi}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono text-slate-700">
                        {row.noRekap}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">{row.noFaktur}</div>
                        <span
                          className={`mt-0.5 inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getSourceBadgeClasses(
                            row.sumberAsal
                          )}`}
                        >
                          {getReturFullSourceLabel(row.sumberAsal)}
                        </span>
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-slate-900">
                        {row.namaToko}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        <div>{formatNominal(row.jumlah)}</div>
                        {row.nilaiFakturAwal &&
                          row.nilaiFakturAwal > 0 &&
                          row.nilaiFakturAwal !== row.jumlah && (
                            <div className="text-[10px] font-normal text-slate-400">
                              Faktur Awal: {formatNominal(row.nilaiFakturAwal)}
                            </div>
                          )}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-slate-700">
                        {row.keterangan || '-'}
                      </td>
                      {canDeleteData && (
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleDelete(row.id)}
                            title="Hapus retur full & pulihkan saldo asal"
                            className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Form ADD Retur Full (Administrator & Admin Staf) */}
        {canEditOperational && (
          <aside className="w-full lg:w-[380px] shrink-0 bg-slate-50/70 p-4 sm:p-5 overflow-y-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Catat Faktur Retur Full</h3>

            <BackgroundSyncBanner
              visible={hasBackgroundUpdate}
              onReload={() => {
                handleCloudSync();
                clearBackgroundUpdate();
              }}
              onDismiss={clearBackgroundUpdate}
              className="mb-3"
            />

            <div className="inline-flex w-full p-1 bg-slate-200/70 rounded-md mb-4">
              <button
                type="button"
                onClick={() => {
                  setInputMode('sistem');
                  setError('');
                }}
                className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  inputMode === 'sistem'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tarik Faktur Aktif
              </button>
              <button
                type="button"
                onClick={() => {
                  setInputMode('manual');
                  setError('');
                }}
                className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  inputMode === 'manual'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Input Manual
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tgl Retur</label>
                <input
                  type="date"
                  value={tglRetur}
                  onChange={(e) => setTglRetur(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {inputMode === 'sistem' ? (
                <>
                  {/* Filter Sumber 3-in-1 */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Filter Sumber Faktur (Saldo &gt; 0)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'all', label: `Semua (${sourceCounts.all})` },
                          { id: 'list_kredit', label: `List Kredit (${sourceCounts.list_kredit})` },
                          {
                            id: 'faktur_pending',
                            label: `Pending (${sourceCounts.faktur_pending})`,
                          },
                          { id: 'penjualan', label: `Gudang/Jual (${sourceCounts.penjualan})` },
                        ] as { id: CandidateFilterTab; label: string }[]
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSourceFilter(tab.id)}
                          className={`px-2 py-1 text-[11px] font-semibold rounded border text-left transition-colors cursor-pointer truncate ${
                            sourceFilter === tab.id
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Cari Faktur (Gudang / Pending / Kredit)
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={invoiceSearch}
                        onChange={(e) => setInvoiceSearch(e.target.value)}
                        placeholder="Ketik No Faktur, Nama Toko, Rekap..."
                        className="w-full pl-3 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      {invoiceSearch && (
                        <button
                          type="button"
                          onClick={() => setInvoiceSearch('')}
                          aria-label="Hapus pencarian faktur"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Pilih Faktur Aktif
                      </label>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {filteredCandidates.length} tersedia
                      </span>
                    </div>
                    <select
                      value={selectedCandidateKey}
                      onChange={(e) => setSelectedCandidateKey(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="">-- Pilih Faktur (Kredit / Pending / Gudang) --</option>
                      {filteredCandidates.slice(0, 200).map((cand) => (
                        <option key={cand.candidateKey} value={cand.candidateKey}>
                          {formatCandidateOptionLabel(cand)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Preview Faktur Terpilih & Info Sinkronisasi Otomatis */}
                  {selectedCandidate && (
                    <div className="rounded-md border border-blue-200 bg-blue-50/70 p-3 space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-slate-900">
                            {selectedCandidate.noFaktur}
                          </div>
                          <div className="text-slate-700 font-medium truncate">
                            {selectedCandidate.namaToko}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 ${getSourceBadgeClasses(
                            selectedCandidate.sumberAsal
                          )}`}
                        >
                          {selectedCandidate.sumberBadge}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-blue-200/80 text-[11px]">
                        <div>
                          <span className="text-slate-500">Divisi / Rekap:</span>
                          <div className="font-medium text-slate-800 truncate">
                            {selectedCandidate.divisi} · {selectedCandidate.noRekap}
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500">Sisa Saldo Retur:</span>
                          <div className="font-mono font-bold text-blue-900 tabular-nums">
                            Rp {formatNominal(selectedCandidate.sisaSaldo)}
                          </div>
                        </div>
                      </div>

                      {selectedCandidate.nilaiFakturAwal !== selectedCandidate.sisaSaldo && (
                        <div className="text-[11px] text-slate-600 flex justify-between">
                          <span>Nilai Faktur Awal:</span>
                          <span className="font-mono tabular-nums">
                            Rp {formatNominal(selectedCandidate.nilaiFakturAwal)}
                          </span>
                        </div>
                      )}

                      <div className="flex items-start gap-1.5 pt-1 text-[11px] text-blue-900 leading-snug">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-blue-700" />
                        <span>
                          {selectedCandidate.sumberAsal === 'list_kredit'
                            ? 'Otomatis memotong sisa saldo List Kredit menjadi Rp 0 (Lunas Retur Full) & memperbarui status Penjualan.'
                            : selectedCandidate.sumberAsal === 'faktur_pending'
                              ? 'Otomatis menutup saldo Faktur Pending menjadi Rp 0 (Selesai / Retur Full) & memperbarui status Penjualan.'
                              : 'Otomatis memperbarui status faktur di Penjualan menjadi Retur Full.'}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Divisi</label>
                    <select
                      value={manualDivisi}
                      onChange={(e) => setManualDivisi(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {masterDivisi.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        No Rekap
                      </label>
                      <input
                        type="text"
                        value={manualNoRekap}
                        onChange={(e) => setManualNoRekap(e.target.value)}
                        placeholder="PL001"
                        className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        No Faktur *
                      </label>
                      <input
                        type="text"
                        value={manualNoFaktur}
                        onChange={(e) => setManualNoFaktur(e.target.value)}
                        placeholder="No Faktur"
                        className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nama Toko
                    </label>
                    <input
                      type="text"
                      value={manualNamaToko}
                      onChange={(e) => setManualNamaToko(e.target.value)}
                      placeholder="Nama Toko"
                      className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Area</label>
                      <input
                        type="text"
                        value={manualArea}
                        onChange={(e) => setManualArea(e.target.value)}
                        placeholder="Area"
                        className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Jumlah (Rp)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={manualJumlah}
                        onChange={(e) => setManualJumlah(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="0"
                        className="w-full px-3 py-1.5 text-sm text-right font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
                <input
                  type="text"
                  value={keterangan}
                  onChange={(e) => setKeterangan(e.target.value)}
                  placeholder="Alasan retur penuh..."
                  className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {error && <p className="text-xs font-medium text-red-600">{error}</p>}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Simpan Retur Full
              </button>
            </form>
          </aside>
        )}
      </div>

      {canEditOperational && showImportModal && (
        <ImportReturFullModal
          existingItems={returList}
          onClose={() => setShowImportModal(false)}
          onImport={handleImportReturFull}
        />
      )}
    </div>
  );
}
