import { ChangeEvent, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Database,
  Download,
  FileJson,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  collectLiveSkppfData,
  computeModuleStats,
  downloadFullBackup,
  estimateSkppfStorageBytes,
  executeRestoreBackup,
  formatBackupDateTime,
  formatStorageSize,
  getBackupReminderStatus,
  getLastBackupTimestamp,
  ParsedBackupValidation,
  parseAndValidateBackupFile,
  resetAllDatabaseData,
  RestoreMode,
} from '../../utils/backupRestore';

interface BackupRestorePanelProps {
  onNotify: (message: string) => void;
  onDatabaseChanged: () => void;
}

export function BackupRestorePanel({
  onNotify,
  onDatabaseChanged,
}: BackupRestorePanelProps) {
  const { canDeleteData } = useAuth();
  const [refreshTick, setRefreshTick] = useState(0);
  const [lastBackupIso, setLastBackupIso] = useState<string | null>(() =>
    getLastBackupTimestamp()
  );

  // Restore state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [restorePreview, setRestorePreview] = useState<ParsedBackupValidation | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('replace');
  const [showRestoreConfirmModal, setShowRestoreConfirmModal] = useState(false);
  const [isReloading, setIsReloading] = useState(false);

  // Reset database state
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetMasterToo, setResetMasterToo] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);

  const liveSnapshot = useMemo(() => {
    void refreshTick;
    const data = collectLiveSkppfData();
    const { stats, totalRecords } = computeModuleStats(data);
    const bytes = estimateSkppfStorageBytes();
    return { stats, totalRecords, bytes };
  }, [refreshTick]);

  const reminder = useMemo(() => getBackupReminderStatus(lastBackupIso), [lastBackupIso]);

  const liveCountById = useMemo(() => {
    const map = new Map<string, number>();
    liveSnapshot.stats.forEach((s) => map.set(s.id, s.count));
    return map;
  }, [liveSnapshot.stats]);

  const handleRefreshStats = () => {
    setRefreshTick((t) => t + 1);
    setLastBackupIso(getLastBackupTimestamp());
  };

  if (!canDeleteData) {
    return null;
  }

  const handleDownloadBackup = () => {
    const result = downloadFullBackup();
    setLastBackupIso(result.backupDate);
    setRefreshTick((t) => t + 1);
    onNotify(
      `Backup berhasil diunduh (${result.fileName} · ${result.totalRecords} total rekaman).`
    );
  };

  const handlePickFileClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so selecting the same filename again still triggers onChange
    e.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.json')) {
      setRestorePreview({
        valid: false,
        fileName: file.name,
        error: 'Ekstensi file harus .json. Pilih file hasil Download Backup Data SKPPF.',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const validation = parseAndValidateBackupFile(content, file.name);
      setRestorePreview(validation);
      setRestoreMode('replace');
    };
    reader.onerror = () => {
      setRestorePreview({
        valid: false,
        fileName: file.name,
        error: 'Gagal membaca file dari perangkat. Silakan coba pilih ulang file backup.',
      });
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmRestore = () => {
    if (!restorePreview?.valid || !restorePreview.payload) return;

    const result = executeRestoreBackup(restorePreview.payload, restoreMode);
    setShowRestoreConfirmModal(false);
    setRestorePreview(null);
    setRefreshTick((t) => t + 1);
    onDatabaseChanged();

    const modeLabel =
      result.mode === 'replace' ? 'Timpa Semua Data (Full Replace)' : 'Gabungkan Data Baru (Merge)';
    onNotify(
      `Restore selesai (${modeLabel}). Memuat ulang aplikasi agar seluruh laporan membaca data terbaru...`
    );

    setIsReloading(true);
    window.setTimeout(() => {
      window.location.reload();
    }, 900);
  };

  const handleConfirmResetDatabase = () => {
    resetAllDatabaseData({ resetMasterAndCompany: resetMasterToo });
    setShowResetConfirmModal(false);
    setResetConfirmText('');
    setRefreshTick((t) => t + 1);
    onDatabaseChanged();
    onNotify('Database berhasil dikosongkan. Memuat ulang aplikasi...');

    setIsReloading(true);
    window.setTimeout(() => {
      window.location.reload();
    }, 900);
  };

  const canClickReset = resetConfirmText.trim() === 'RESET' && !isReloading;

  return (
    <div className="space-y-6">
      {/* Banner Pengingat Backup Berkala (> 3 hari atau belum pernah backup) */}
      {reminder.isOverdue && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm leading-relaxed">
              <p className="font-semibold text-amber-900">
                {reminder.daysSince === null
                  ? 'Belum pernah dilakukan Backup data lokal.'
                  : `Terakhir Backup sudah ${reminder.daysSince} hari yang lalu.`}
              </p>
              <p className="text-amber-800 mt-0.5">
                Disarankan melakukan Backup data berkala untuk mencegah kehilangan data apabila
                cache browser dibersihkan.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadBackup}
            disabled={isReloading}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-200/80 hover:bg-amber-300/80 border border-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Backup Sekarang
          </button>
        </div>
      )}

      {/* 1. Ringkasan Status Database Lokal */}
      <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Database className="w-4 h-4 text-slate-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Ringkasan Status Database Lokal
              </h3>
              <p className="text-[11px] text-slate-500">
                Jumlah data tersimpan secara real-time di browser (localStorage)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-md text-slate-700 font-mono tabular-nums">
              <HardDrive className="w-3.5 h-3.5 text-slate-500" />
              <span>{liveSnapshot.totalRecords.toLocaleString('id-ID')} rekaman</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>{formatStorageSize(liveSnapshot.bytes)}</span>
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-md text-slate-700">
              <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="text-slate-500">Terakhir Backup:</span>
              <span
                className={`font-semibold tabular-nums ${
                  reminder.isOverdue ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {lastBackupIso ? formatBackupDateTime(lastBackupIso) : 'Belum pernah'}
              </span>
            </div>

            <button
              type="button"
              onClick={handleRefreshStats}
              title="Muat ulang hitungan data"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {liveSnapshot.stats.map((item) => (
            <div
              key={item.id}
              className="px-3.5 py-2.5 border border-slate-200 rounded-md bg-slate-50/40 flex flex-col justify-between gap-1"
            >
              <span className="text-xs font-medium text-slate-600 truncate" title={item.label}>
                {item.label}
              </span>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {item.count.toLocaleString('id-ID')}
                </span>
                <span className="text-[11px] text-slate-500 truncate">
                  {item.detail ?? 'baris'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2 & 3. Panel Backup & Restore Side-by-Side / Stacked */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* 2. Fitur Backup Data (Export Full Database .json) */}
        <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
          <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
            <Download className="w-4 h-4 text-blue-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              Backup Data (Export Full Database .json)
            </h3>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Unduh seluruh data operasional aplikasi SKPPF (Penjualan, Retur Full, Tanda Terima,
              Delivery, Setoran Pengantaran &amp; Penagihan, Faktur Pending, List Kredit, Kas
              Masuk/Keluar, Master Setup, dan Catatan Audit) ke dalam satu file cadangan{' '}
              <span className="font-mono font-medium text-slate-800">.json</span> yang terstruktur.
            </p>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>Format Nama File</span>
                <span className="font-mono font-semibold text-slate-800">
                  Backup_SKPPF_YYYY-MM-DD_HH-mm.json
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Total Rekaman Siap Dicadangkan</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {liveSnapshot.totalRecords.toLocaleString('id-ID')} rekaman
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Terakhir Backup</span>
                <span className="font-mono font-medium text-slate-800 tabular-nums">
                  {lastBackupIso ? formatBackupDateTime(lastBackupIso) : 'Belum pernah'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={isReloading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download Backup Data (.json)
            </button>
          </div>
        </section>

        {/* 3. Fitur Restore Data (Pulihkan dari File .json) */}
        <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
          <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
            <Upload className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              Restore Data (Pulihkan dari File .json)
            </h3>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Pulihkan seluruh database dari file backup{' '}
              <span className="font-mono font-medium text-slate-800">.json</span> sebelumnya. File
              akan divalidasi dan ditampilkan pratinjau isinya terlebih dahulu sebelum data diubah.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handlePickFileClick}
                disabled={isReloading}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors cursor-pointer"
              >
                <FileJson className="w-4 h-4" />
                Pilih File Backup (.json)
              </button>

              {restorePreview && (
                <button
                  type="button"
                  onClick={() => setRestorePreview(null)}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-600 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Tutup Pratinjau
                </button>
              )}
            </div>

            {/* Pesan Error Validasi File */}
            {restorePreview && !restorePreview.valid && (
              <div className="p-3.5 bg-red-50 border border-red-300 rounded-md flex items-start gap-2.5 text-xs text-red-800">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-red-900">
                    File Backup Ditolak{restorePreview.fileName ? ` (${restorePreview.fileName})` : ''}
                  </p>
                  <p className="mt-0.5 leading-relaxed">{restorePreview.error}</p>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Pratinjau Isi File Backup & Opsi Mode Pemulihan */}
      {restorePreview?.valid && restorePreview.payload && restorePreview.moduleStats && (
        <section className="border-2 border-blue-300 rounded-lg bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-blue-50 border-b border-blue-200">
            <div className="flex items-center gap-2">
              <Check className="w-4 h-4 text-blue-700 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">
                Pratinjau File Backup Valid — {restorePreview.fileName}
              </h3>
            </div>
            <span className="text-xs font-mono tabular-nums text-blue-900 font-semibold">
              Tanggal Backup: {formatBackupDateTime(restorePreview.payload.backup_date)} ·{' '}
              {(restorePreview.totalRecords ?? 0).toLocaleString('id-ID')} rekaman
            </span>
          </div>

          <div className="p-4 sm:p-5 space-y-5">
            {/* Ringkasan Isi File Backup vs Database Saat Ini */}
            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2.5">
                Perbandingan Jumlah Data di File Backup vs Database Saat Ini (Perusahaan:{' '}
                <span className="text-slate-900">{restorePreview.payload.company_name}</span>)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {restorePreview.moduleStats.map((mod) => {
                  const currentCount = liveCountById.get(mod.id) ?? 0;
                  return (
                    <div
                      key={mod.id}
                      className="px-3 py-2 border border-slate-200 rounded-md bg-slate-50/60"
                    >
                      <div className="text-[11px] font-medium text-slate-600 truncate">
                        {mod.label}
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="text-sm font-bold font-mono tabular-nums text-blue-800">
                          {mod.count.toLocaleString('id-ID')}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          Saat ini: {currentCount.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pilihan 2 Mode Pemulihan */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-800">Pilih Mode Pemulihan Data:</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-md border cursor-pointer transition-colors ${
                    restoreMode === 'replace'
                      ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600'
                      : 'border-slate-300 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="restore-mode"
                    value="replace"
                    checked={restoreMode === 'replace'}
                    onChange={() => setRestoreMode('replace')}
                    className="mt-0.5 accent-blue-700"
                  />
                  <div className="space-y-0.5">
                    <div className="text-sm font-bold text-slate-900">
                      Timpa Semua Data (Full Replace)
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Menghapus data saat ini dan menggantinya sepenuhnya dengan data dari file
                      backup. Cocok saat pindah komputer atau memulihkan data yang terhapus.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-md border cursor-pointer transition-colors ${
                    restoreMode === 'merge'
                      ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600'
                      : 'border-slate-300 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="restore-mode"
                    value="merge"
                    checked={restoreMode === 'merge'}
                    onChange={() => setRestoreMode('merge')}
                    className="mt-0.5 accent-blue-700"
                  />
                  <div className="space-y-0.5">
                    <div className="text-sm font-bold text-slate-900">
                      Gabungkan Data Baru (Merge)
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Menambahkan data dari file backup yang belum ada tanpa menghapus transaksi
                      baru yang sudah diinput hari ini.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => setShowRestoreConfirmModal(true)}
                disabled={isReloading}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Proses Restore Data
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 4. Reset / Hapus Semua Data (Pengaman Ketat) */}
      <section className="border border-red-200 rounded-lg bg-white overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 bg-red-50/80 border-b border-red-200">
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
          <h3 className="text-sm font-bold text-red-900">
            Reset Database (Kosongkan Data Uji Coba / Mulai Saldo Awal Baru)
          </h3>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Gunakan fitur ini jika Anda ingin mengosongkan seluruh data transaksi uji coba/simulasi
            sebelum memasukkan data operasional dan Saldo Awal yang sebenarnya. Pastikan Anda sudah
            melakukan <strong>Backup Data</strong> terlebih dahulu jika masih membutuhkan data saat
            ini.
          </p>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={resetMasterToo}
              onChange={(e) => setResetMasterToo(e.target.checked)}
              className="rounded border-slate-300 accent-red-700"
            />
            <span>
              Ikut kembalikan <strong>Master Divisi, Master Kas &amp; Nama Perusahaan</strong> ke
              pengaturan default
            </span>
          </label>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
            <div className="flex-1 max-w-xs">
              <label htmlFor="reset-confirm-input" className="sr-only">
                Ketik RESET untuk konfirmasi
              </label>
              <input
                id="reset-confirm-input"
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder='Ketik "RESET" untuk mengaktifkan tombol'
                autoComplete="off"
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-red-300 rounded-md placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowResetConfirmModal(true)}
              disabled={!canClickReset}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Reset Database (Kosongkan Data)
            </button>
          </div>
        </div>
      </section>

      {/* Dialog Konfirmasi Keamanan: Restore Data */}
      {showRestoreConfirmModal && restorePreview?.valid && restorePreview.payload && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-confirm-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <h4 id="restore-confirm-title" className="text-sm font-bold text-slate-900">
                Konfirmasi Pemulihan Data
              </h4>
              <button
                type="button"
                onClick={() => setShowRestoreConfirmModal(false)}
                aria-label="Tutup dialog"
                className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                Apakah Anda yakin ingin memulihkan data ini?
              </p>
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div>
                  <span className="text-slate-500">File:</span>{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {restorePreview.fileName}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Tanggal Backup:</span>{' '}
                  <span className="font-mono text-slate-800">
                    {formatBackupDateTime(restorePreview.payload.backup_date)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Mode Pemulihan:</span>{' '}
                  <span className="font-semibold text-blue-800">
                    {restoreMode === 'replace'
                      ? 'Timpa Semua Data (Full Replace)'
                      : 'Gabungkan Data Baru (Merge)'}
                  </span>
                </div>
              </div>
              {restoreMode === 'replace' && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5 leading-relaxed">
                  Perhatian: Mode <strong>Full Replace</strong> akan menghapus seluruh data saat ini
                  dan menggantinya dengan isi file backup. Setelah selesai, aplikasi akan dimuat
                  ulang otomatis.
                </p>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRestoreConfirmModal(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Ya, Pulihkan Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dialog Konfirmasi Keamanan: Reset Database */}
      {showResetConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-confirm-title"
        >
          <div className="bg-white border border-red-300 rounded-lg shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
              <h4 id="reset-confirm-title" className="text-sm font-bold text-red-900">
                Konfirmasi Kosongkan Database
              </h4>
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                aria-label="Tutup dialog"
                className="p-1 text-red-700 hover:text-red-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                Tindakan ini akan mengosongkan seluruh transaksi SKPPF secara permanen.
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Seluruh data Penjualan, Retur Full, Tanda Terima, Delivery, Setoran Pengantaran,
                Setoran Penagihan, Faktur Pending, List Kredit, Penerimaan Lainnya, Pengeluaran,
                dan Catatan Audit akan dikosongkan.
                {resetMasterToo
                  ? ' Master Divisi, Master Kas, dan Nama Perusahaan juga akan dikembalikan ke default.'
                  : ' Master Divisi, Master Kas, dan Nama Perusahaan tetap dipertahankan.'}
              </p>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmResetDatabase}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Ya, Kosongkan Sekarang
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
