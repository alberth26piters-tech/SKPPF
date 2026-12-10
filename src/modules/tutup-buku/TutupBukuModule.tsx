import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileCheck2,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  getSafePage,
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import {
  analyzeTutupBukuPreview,
  executeTutupBukuPeriode,
  getDefaultTutupBukuDates,
  loadTutupBukuMetadata,
} from '../../services/tutupBukuService';
import {
  TutupBukuExecutionResult,
  TutupBukuMetadata,
  TutupBukuPreviewResult,
  TutupBukuProgressState,
} from '../../types/tutupBuku';
import { formatStorageSize } from '../../utils/backupRestore';
import { formatDateDDMMYYYY, formatDateTimeID, formatNominal } from '../../utils/format';

type PreviewTab = 'saldo-awal' | 'delivery-gabungan';

const INITIAL_PROGRESS: TutupBukuProgressState = {
  stage: 'idle',
  message: '',
  currentBatch: 0,
  totalBatches: 0,
  percent: 0,
};

export function TutupBukuModule() {
  const { session, isAdministrator } = useAuth();
  const defaults = useMemo(() => getDefaultTutupBukuDates(), []);

  const [closingDate, setClosingDate] = useState(defaults.closingDate);
  const [newPeriodStartDate, setNewPeriodStartDate] = useState(defaults.newPeriodStartDate);
  const [refreshTick, setRefreshTick] = useState(0);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lastMeta, setLastMeta] = useState<TutupBukuMetadata | null>(() => loadTutupBukuMetadata());

  // Inspection tabs state
  const [activeTab, setActiveTab] = useState<PreviewTab>('saldo-awal');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoicePage, setInvoicePage] = useState(1);
  const [invoicePageSize, setInvoicePageSize] = useState<PageSizeOption>(25);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const [deliveryPageSize, setDeliveryPageSize] = useState<PageSizeOption>(25);

  // Confirmation & execution state
  const [confirmText, setConfirmText] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<TutupBukuProgressState>(INITIAL_PROGRESS);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [executionResult, setExecutionResult] = useState<TutupBukuExecutionResult | null>(null);

  // Monitor online / offline status in real time
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Block accidental tab close or refresh while Tutup Buku batches are running
  useEffect(() => {
    if (!isRunning) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = 'Proses Tutup Buku sedang berjalan. Jangan tutup halaman ini.';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isRunning]);

  const isValidDateRange = Boolean(
    closingDate && newPeriodStartDate && newPeriodStartDate > closingDate
  );

  const preview: TutupBukuPreviewResult = useMemo(() => {
    void refreshTick;
    return analyzeTutupBukuPreview(closingDate, newPeriodStartDate);
  }, [closingDate, newPeriodStartDate, refreshTick]);

  const filteredActiveInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return preview.activeInvoices;
    return preview.activeInvoices.filter(
      (item) =>
        item.noFaktur.toLowerCase().includes(q) ||
        item.namaToko.toLowerCase().includes(q) ||
        item.divisi.toLowerCase().includes(q) ||
        item.statusLabel.toLowerCase().includes(q)
    );
  }, [preview.activeInvoices, invoiceSearch]);

  const invoiceSafePage = getSafePage(
    invoicePage,
    filteredActiveInvoices.length,
    invoicePageSize
  );
  const invoiceStartIndex =
    invoicePageSize === 'all' ? 0 : (invoiceSafePage - 1) * invoicePageSize;

  const pagedActiveInvoices = useMemo(
    () => paginateItems(filteredActiveInvoices, invoiceSafePage, invoicePageSize),
    [filteredActiveInvoices, invoiceSafePage, invoicePageSize]
  );

  const deliverySafePage = getSafePage(
    deliveryPage,
    preview.filteredDeliveryManifests.length,
    deliveryPageSize
  );

  const pagedFilteredDeliveries = useMemo(
    () => paginateItems(preview.filteredDeliveryManifests, deliverySafePage, deliveryPageSize),
    [preview.filteredDeliveryManifests, deliverySafePage, deliveryPageSize]
  );

  useEffect(() => {
    setInvoicePage(1);
  }, [invoiceSearch, closingDate, newPeriodStartDate, refreshTick]);

  useEffect(() => {
    setDeliveryPage(1);
  }, [closingDate, newPeriodStartDate, refreshTick]);

  const handleRecalculate = useCallback(() => {
    setErrorMessage(null);
    setLastMeta(loadTutupBukuMetadata());
    setRefreshTick((t) => t + 1);
  }, []);

  const canExecute =
    isAdministrator &&
    isOnline &&
    isValidDateRange &&
    confirmText.trim() === 'TUTUP BUKU' &&
    !isRunning;

  const handleExecuteTutupBuku = async () => {
    if (!canExecute) return;
    setErrorMessage(null);
    setExecutionResult(null);
    setIsRunning(true);
    setProgress({
      stage: 'verifying-connection',
      message: 'Memulai validasi Tutup Buku Periode Kontrol Faktur...',
      currentBatch: 0,
      totalBatches: 0,
      percent: 3,
    });

    try {
      const result = await executeTutupBukuPeriode({
        closingDate,
        newPeriodStartDate,
        confirmationText: confirmText,
        actor: session,
        onProgress: (nextState) => {
          setProgress(nextState);
        },
      });
      setExecutionResult(result);
      setLastMeta(result.metadata);
      setConfirmText('');
      setRefreshTick((t) => t + 1);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Terjadi kendala saat menjalankan Tutup Buku. Data tidak diubah.';
      setErrorMessage(msg);
      setProgress({
        stage: 'error',
        message: msg,
        currentBatch: 0,
        totalBatches: 0,
        percent: 0,
      });
    } finally {
      setIsRunning(false);
    }
  };

  // Hard UI guard: strictly hidden for non-Administrator roles
  if (!isAdministrator) {
    return null;
  }

  return (
    <div className="flex flex-col flex-1 min-h-full bg-slate-50/40">
      {/* Header Bar */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
            <Archive className="w-5 h-5 text-indigo-700" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
                Tutup Buku Periode Kontrol Faktur
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                <Lock className="w-3 h-3" />
                Khusus Administrator
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Pembersihan faktur lunas & pemindahan saldo awal faktur belum lunas dengan perlindungan
              penuh rantai history. Tidak mengubah data kas, master data, akun user, atau History Edit.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {isOnline ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md">
              <Wifi className="w-3.5 h-3.5" />
              Online · Siap Eksekusi
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-red-50 text-red-700 border border-red-200 rounded-md">
              <WifiOff className="w-3.5 h-3.5" />
              Offline · Eksekusi Dikunci
            </span>
          )}

          <button
            type="button"
            onClick={handleRecalculate}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Hitung Ulang Pratinjau
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="p-4 sm:p-6 space-y-5 flex-1">
        {/* Offline Warning Banner */}
        {!isOnline && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800">
            <WifiOff className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold text-red-900">
                Koneksi Internet Terputus — Tutup Buku Dinonaktifkan Sementara
              </p>
              <p className="mt-0.5">
                Tutup Buku wajib dijalankan saat perangkat terhubung ke internet aktif untuk
                mencegah konflik sinkronisasi cache offline di Firebase.
              </p>
            </div>
          </div>
        )}

        {/* Execution Success Summary Banner */}
        {executionResult && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-300 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-emerald-950">
                  Tutup Buku Periode Kontrol Faktur Berhasil Diselesaikan
                </h3>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Backup wajib telah diunduh dan seluruh perubahan telah tersinkronisasi aman ke
                  Firebase ({executionResult.totalFirestoreBatches} batch /{' '}
                  {executionResult.totalFirestoreOps} paket dokumen) serta tercatat di History Edit.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              <div className="bg-white/90 border border-emerald-200 rounded-md px-3 py-2">
                <p className="text-[11px] font-medium text-slate-500">Backup Wajib Diunduh</p>
                <p className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                  {executionResult.backupFileName}
                </p>
                <p className="text-[11px] text-emerald-700">
                  {formatStorageSize(executionResult.backupBytes)} · Terverifikasi
                </p>
              </div>
              <div className="bg-white/90 border border-emerald-200 rounded-md px-3 py-2">
                <p className="text-[11px] font-medium text-slate-500">Faktur Lunas Dibersihkan</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  {executionResult.settledFakturDeleted} Faktur
                </p>
                <p className="text-[11px] text-slate-600">
                  {executionResult.totalDocsDeleted} dokumen lunas dihapus
                </p>
              </div>
              <div className="bg-white/90 border border-emerald-200 rounded-md px-3 py-2">
                <p className="text-[11px] font-medium text-slate-500">Delivery Gabungan Disaring</p>
                <p className="text-sm font-bold text-slate-900 mt-0.5">
                  {executionResult.deliveryManifestsFiltered} Manifest
                </p>
                <p className="text-[11px] text-slate-600">
                  {executionResult.deliveryManifestsFullDeleted} manifest lunas dihapus penuh
                </p>
              </div>
              <div className="bg-white/90 border border-emerald-200 rounded-md px-3 py-2">
                <p className="text-[11px] font-medium text-slate-500">Saldo Awal Dipertahankan</p>
                <p className="text-sm font-bold text-emerald-800 mt-0.5">
                  {executionResult.saldoAwalFakturCount} Faktur
                </p>
                <p className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                  Rp {formatNominal(executionResult.saldoAwalNominal)}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Last Executed Metadata Info */}
        {lastMeta && !executionResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>
                Tutup Buku Terakhir:{' '}
                <strong className="text-slate-900">
                  s/d {formatDateDDMMYYYY(lastMeta.lastClosingDate)}
                </strong>{' '}
                ({lastMeta.lastPeriodTagLabel}) oleh{' '}
                <strong className="text-slate-900">{lastMeta.lastExecutedBy}</strong> pada{' '}
                {formatDateTimeID(lastMeta.lastExecutedAt)}
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              {lastMeta.lastSettledFakturDeleted} lunas dihapus · {lastMeta.lastSaldoAwalFakturCount}{' '}
              saldo awal (Rp {formatNominal(lastMeta.lastSaldoAwalNominal)})
            </span>
          </div>
        )}

        {/* Period Date Selector Card */}
        <section className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                1. Pilih Batas Periode Tutup Buku
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Hanya faktur yang sudah 100% Lunas / Retur Full pada atau sebelum tanggal akhir
                periode yang akan dibersihkan.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
              Penanda Saldo Awal: <strong>{preview.periodTagLabel}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3.5">
            <div>
              <label
                htmlFor="tb-closing-date"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Tanggal Akhir Periode Tutup Buku (Cut-Off)
              </label>
              <input
                id="tb-closing-date"
                type="date"
                value={closingDate}
                disabled={isRunning}
                onChange={(e) => {
                  setClosingDate(e.target.value);
                  setErrorMessage(null);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Faktur lunas bertanggal &le; {closingDate ? formatDateDDMMYYYY(closingDate) : '-'}{' '}
                akan dibersihkan. Transaksi setelah tanggal ini tetap utuh.
              </p>
            </div>

            <div>
              <label
                htmlFor="tb-new-period-date"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Tanggal Mulai Periode Baru
              </label>
              <input
                id="tb-new-period-date"
                type="date"
                value={newPeriodStartDate}
                disabled={isRunning}
                onChange={(e) => {
                  setNewPeriodStartDate(e.target.value);
                  setErrorMessage(null);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Digunakan untuk penamaan label saldo awal periode berjalan (contoh:{' '}
                {preview.periodTagLabel}).
              </p>
            </div>
          </div>

          {!isValidDateRange && (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                Tanggal Mulai Periode Baru harus lebih besar daripada Tanggal Akhir Periode Tutup
                Buku.
              </span>
            </div>
          )}
        </section>

        {/* Preview Summary Cards (Pure Invoice Balance Control — No Cash Balance) */}
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Card 1: Saldo Awal Periode Baru (Dipertahankan) */}
          <div className="bg-white border border-emerald-200 rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <h3 className="text-sm font-semibold text-emerald-950">
                  Saldo Awal Periode Baru (Dipertahankan)
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded">
                Rantai History Utuh
              </span>
            </div>

            <div className="p-4 space-y-4 flex-1 flex flex-col justify-between">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-md bg-emerald-50/50 border border-emerald-100">
                  <p className="text-[11px] font-medium text-slate-600">
                    Faktur Belum Lunas / Aktif
                  </p>
                  <p className="text-2xl font-bold text-emerald-900 tabular-nums mt-0.5">
                    {preview.activeUnpaidFakturCount}
                    <span className="text-xs font-medium text-slate-600 ml-1.5">faktur</span>
                  </p>
                </div>
                <div className="p-3 rounded-md bg-emerald-50/50 border border-emerald-100">
                  <p className="text-[11px] font-medium text-slate-600">
                    Total Sisa Tagihan Saldo Awal
                  </p>
                  <p className="text-xl font-bold text-emerald-900 tabular-nums mt-0.5">
                    Rp {formatNominal(preview.totalSisaTagihanSaldoAwal)}
                  </p>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-2">
                  Dokumen Rantai History Saldo Awal Dipertahankan
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Penjualan</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.penjualan}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Delivery</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.delivery}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Tanda Terima</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.tandaTerima}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Set. Antar</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.setoranPengantaran}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Set. Tagih</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.setoranPenagihan}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Pending/Kredit Awal</p>
                    <p className="text-sm font-bold text-slate-800 tabular-nums">
                      {preview.saldoAwalHistoryCounts.pendingAwal +
                        preview.saldoAwalHistoryCounts.kreditAwal}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-slate-100 text-xs text-slate-600">
                {preview.futurePeriodFakturCount > 0 && (
                  <p className="text-blue-700 font-medium">
                    + {preview.futurePeriodFakturCount} faktur baru bertanggal &gt;{' '}
                    {formatDateDDMMYYYY(closingDate)} ikut dipertahankan utuh (tidak diubah).
                  </p>
                )}
                <p className="text-[11px] text-emerald-800 font-medium">
                  Seluruh History Edit (Audit Log), Penerimaan Lainnya, Pengeluaran Kas, Master
                  Divisi/Kas, dan Akun User tetap 100% aman tidak tersentuh.
                </p>
              </div>
            </div>
          </div>

          {/* Card 2: Faktur Sudah Lunas Penuh (Akan Dibersihkan) */}
          <div className="bg-white border border-amber-200 rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-amber-700 shrink-0" />
                <h3 className="text-sm font-semibold text-amber-950">
                  Faktur Sudah Lunas Penuh (Akan Dibersihkan)
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-amber-800 bg-white border border-amber-200 px-2 py-0.5 rounded">
                &le; {closingDate ? formatDateDDMMYYYY(closingDate) : '-'}
              </span>
            </div>

            <div className="p-4 space-y-4 flex-1 flex flex-col justify-between">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-md bg-amber-50/50 border border-amber-100">
                  <p className="text-[11px] font-medium text-slate-600">
                    Faktur Lunas / Retur Full
                  </p>
                  <p className="text-2xl font-bold text-amber-900 tabular-nums mt-0.5">
                    {preview.settledFakturCount}
                    <span className="text-xs font-medium text-slate-600 ml-1.5">faktur</span>
                  </p>
                </div>
                <div className="p-3 rounded-md bg-amber-50/50 border border-amber-100">
                  <p className="text-[11px] font-medium text-slate-600">
                    Total Dokumen Akan Dihapus
                  </p>
                  <p className="text-2xl font-bold text-amber-900 tabular-nums mt-0.5">
                    {preview.totalDeletedDocs}
                    <span className="text-xs font-medium text-slate-600 ml-1.5">dokumen</span>
                  </p>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide mb-2">
                  Rincian Dokumen Lunas Dihapus Per Modul
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Penjualan</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.penjualan}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Delivery</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.delivery}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Tanda Terima</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.tandaTerima}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Set. Antar</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.setoranPengantaran}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Set. Tagih</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.setoranPenagihan}
                    </p>
                  </div>
                  <div className="p-2 rounded bg-slate-50 border border-slate-200">
                    <p className="text-[10px] text-slate-500">Retur / Awal</p>
                    <p className="text-sm font-bold text-amber-900 tabular-nums">
                      {preview.deletedCounts.retur +
                        preview.deletedCounts.pendingAwal +
                        preview.deletedCounts.kreditAwal}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-red-50/60 border border-red-100">
                  <span className="text-slate-600">Delivery Dihapus Penuh</span>
                  <strong className="text-red-800 tabular-nums">
                    {preview.deliveryManifestsFullDeleted}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-blue-50/70 border border-blue-200">
                  <span className="text-blue-900 font-medium">Delivery Gabungan Disaring</span>
                  <strong className="text-blue-900 tabular-nums">
                    {preview.deliveryManifestsFiltered}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded bg-emerald-50/60 border border-emerald-100">
                  <span className="text-slate-600">Delivery Utuh</span>
                  <strong className="text-emerald-800 tabular-nums">
                    {preview.deliveryManifestsKeptIntact}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Preview Inspection Tabs: Active Saldo Awal Invoices & Filtered Combined Delivery Manifests */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('saldo-awal')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  activeTab === 'saldo-awal'
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Faktur Saldo Awal Dipertahankan ({preview.activeInvoices.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('delivery-gabungan')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                  activeTab === 'delivery-gabungan'
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                Delivery Gabungan Disaring ({preview.filteredDeliveryManifests.length})
              </button>
            </div>

            {activeTab === 'saldo-awal' && (
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  placeholder="Cari No Faktur / Toko / Status..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}
          </div>

          {activeTab === 'saldo-awal' ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="px-3 py-2.5 text-left font-semibold w-10">No</th>
                      <th className="px-3 py-2.5 text-left font-semibold">No Faktur</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Divisi</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Tgl Faktur</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Nama Toko</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Status Aktif</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Sisa Tagihan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedActiveInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          {preview.activeInvoices.length === 0
                            ? 'Tidak ada faktur belum lunas pada periode yang dipilih.'
                            : 'Tidak ada faktur yang cocok dengan kata kunci pencarian.'}
                        </td>
                      </tr>
                    ) : (
                      pagedActiveInvoices.map((inv, idx) => (
                        <tr key={inv.noFaktur} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 text-slate-500 tabular-nums">
                            {invoiceStartIndex + idx + 1}
                          </td>
                          <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span>{inv.noFaktur}</span>
                              {inv.hasSplitTandaTerima && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                                  Split TT · Rantai Utuh
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                            {inv.divisi}
                          </td>
                          <td className="px-3 py-2 text-slate-600 whitespace-nowrap tabular-nums">
                            {inv.tglFaktur ? formatDateDDMMYYYY(inv.tglFaktur) : '-'}
                          </td>
                          <td className="px-3 py-2 text-slate-800">{inv.namaToko}</td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded">
                              {inv.statusLabel}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            Rp {formatNominal(inv.sisaTagihan)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {filteredActiveInvoices.length > 0 && (
                <div className="px-4 pb-3">
                  <TablePagination
                    totalItems={filteredActiveInvoices.length}
                    currentPage={invoiceSafePage}
                    pageSize={invoicePageSize}
                    onPageChange={setInvoicePage}
                    onPageSizeChange={(size) => {
                      setInvoicePageSize(size);
                      setInvoicePage(1);
                    }}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div className="px-4 py-2.5 bg-blue-50/50 border-b border-blue-100 text-xs text-blue-900">
                Manifest Delivery di bawah memuat gabungan faktur yang sudah lunas dan belum lunas.
                Saat Tutup Buku dijalankan, hanya faktur yang sudah lunas yang disaring keluar;
                header muatan (Tgl Muat, PIC, D Team, Rit, Divisi) dan faktur belum lunas tetap
                dipertahankan utuh.
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="px-3 py-2.5 text-left font-semibold">Tgl Muat</th>
                      <th className="px-3 py-2.5 text-left font-semibold">PIC / D Team / Rit</th>
                      <th className="px-3 py-2.5 text-left font-semibold">Divisi</th>
                      <th className="px-3 py-2.5 text-left font-semibold">
                        Dipertahankan (Belum Lunas)
                      </th>
                      <th className="px-3 py-2.5 text-left font-semibold">
                        Disaring Keluar (Sudah Lunas)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedFilteredDeliveries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Tidak ada manifest Delivery gabungan yang perlu disaring pada periode ini.
                        </td>
                      </tr>
                    ) : (
                      pagedFilteredDeliveries.map((m) => (
                        <tr key={m.manifestKey} className="hover:bg-slate-50/70 align-top">
                          <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap tabular-nums">
                            {m.tglMuat ? formatDateDDMMYYYY(m.tglMuat) : '-'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{m.pic}</div>
                            <div className="text-[11px] text-slate-500">
                              {m.dTeam} · {m.rit}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                            {m.divisi}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-emerald-800 mb-1">
                              {m.keptRowsCount} faktur dipertahankan:
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {m.keptFakturs.slice(0, 12).map((f) => (
                                <span
                                  key={f}
                                  className="px-1.5 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                                >
                                  {f}
                                </span>
                              ))}
                              {m.keptFakturs.length > 12 && (
                                <span className="text-[11px] text-slate-500">
                                  +{m.keptFakturs.length - 12} lainnya
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-red-700 mb-1">
                              {m.deletedRowsCount} faktur lunas dihapus:
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {m.deletedFakturs.slice(0, 12).map((f) => (
                                <span
                                  key={f}
                                  className="px-1.5 py-0.5 text-[11px] font-medium bg-red-50 text-red-700 border border-red-200 rounded line-through"
                                >
                                  {f}
                                </span>
                              ))}
                              {m.deletedFakturs.length > 12 && (
                                <span className="text-[11px] text-slate-500">
                                  +{m.deletedFakturs.length - 12} lainnya
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {preview.filteredDeliveryManifests.length > 0 && (
                <div className="px-4 pb-3">
                  <TablePagination
                    totalItems={preview.filteredDeliveryManifests.length}
                    currentPage={deliverySafePage}
                    pageSize={deliveryPageSize}
                    onPageChange={setDeliveryPage}
                    onPageSizeChange={(size) => {
                      setDeliveryPageSize(size);
                      setDeliveryPage(1);
                    }}
                  />
                </div>
              )}
            </>
          )}
        </section>

        {/* Execution & 3-Stage Safeguard Panel */}
        <section className="bg-white border border-red-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-red-50/70 border-b border-red-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
            <h3 className="text-sm font-semibold text-red-950">
              2. Konfirmasi & Eksekusi Tutup Buku (3 Tahap Anti-Crash)
            </h3>
          </div>

          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <Download className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  Tahap 1 · Backup Wajib (.json)
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  Otomatis mengunduh & memverifikasi file{' '}
                  <strong className="text-slate-800">
                    Backup_Tutup_Buku_Faktur_{closingDate || 'YYYY-MM-DD'}.json
                  </strong>
                  . Jika verifikasi gagal atau kosong, proses batal otomatis.
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <FileCheck2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Tahap 2 · Tandai Saldo Awal
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  {preview.activeUnpaidFakturCount} faktur belum lunas beserta rantai history-nya
                  ditandai <strong className="text-slate-800">{preview.periodTagLabel}</strong>{' '}
                  secara otomatis.
                </p>
              </div>

              <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <Database className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Tahap 3 · Batch Aman Firestore
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  Menghapus {preview.totalDeletedDocs} dokumen lunas & menyaring Delivery gabungan
                  dalam batch bertahap (maks. 350 op/batch, jeda 500ms, merge aman).
                </p>
              </div>
            </div>

            {errorMessage && (
              <div className="flex items-start gap-2.5 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2 border-t border-slate-100">
              <div className="flex-1 max-w-md">
                <label
                  htmlFor="tb-confirm-input"
                  className="block text-xs font-semibold text-slate-800 mb-1.5"
                >
                  Ketik tepat <code className="px-1.5 py-0.5 bg-red-50 text-red-800 border border-red-200 rounded font-mono">TUTUP BUKU</code> untuk mengonfirmasi:
                </label>
                <input
                  id="tb-confirm-input"
                  type="text"
                  value={confirmText}
                  disabled={isRunning || !isOnline}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="Ketik TUTUP BUKU"
                  autoComplete="off"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 disabled:bg-slate-100"
                />
              </div>

              <button
                type="button"
                onClick={handleExecuteTutupBuku}
                disabled={!canExecute}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md shadow-sm transition-colors"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Memproses Tutup Buku...
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" />
                    Jalankan Tutup Buku Periode
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Blocking Progress Modal Overlay During Execution */}
      {isRunning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tb-progress-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 text-indigo-700 animate-spin" />
              </div>
              <div>
                <h3 id="tb-progress-title" className="text-sm font-bold text-slate-900">
                  Menjalankan Tutup Buku Periode Faktur
                </h3>
                <p className="text-xs text-slate-500">
                  Jangan tutup atau muat ulang browser sampai selesai.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>{progress.message || 'Memproses...'}</span>
                <span className="tabular-nums text-indigo-700">{progress.percent}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                />
              </div>
              {progress.totalBatches > 0 && (
                <p className="text-[11px] text-slate-500 text-right tabular-nums">
                  Batch Firestore: {progress.currentBatch} / {progress.totalBatches}
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
              <div
                className={`px-2 py-1.5 rounded border text-center font-medium ${
                  progress.percent >= 18
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                1. Backup Wajib
              </div>
              <div
                className={`px-2 py-1.5 rounded border text-center font-medium ${
                  progress.percent >= 32
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                2. Saldo Awal
              </div>
              <div
                className={`px-2 py-1.5 rounded border text-center font-medium ${
                  progress.percent >= 40
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
                }`}
              >
                3. Batch Sync
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
