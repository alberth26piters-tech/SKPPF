import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  ExternalLink,
  HardDrive,
  Layers,
  RefreshCw,
} from 'lucide-react';
import {
  CapacityLevel,
  CLOSING_ROWS_THRESHOLD,
  CLOSING_STORAGE_THRESHOLD_PCT,
  computeFirebaseUsageSnapshot,
  FIREBASE_CONSOLE_USAGE_URL,
  FIREBASE_USAGE_EVENT_NAME,
  FirebaseUsageSnapshot,
  formatStorageSize,
  getCapacityLevel,
  SPARK_DAILY_DELETES_LIMIT,
  SPARK_DAILY_READS_LIMIT,
  SPARK_DAILY_WRITES_LIMIT,
} from '../../services/firebaseUsageTracker';
import { CLOUD_SYNC_EVENT_NAME } from '../../services/firestoreSync';
import { formatDateDDMMYYYY } from '../../utils/format';

interface FirebaseUsageCardProps {
  onOpenTutupBuku?: () => void;
  canOpenTutupBuku?: boolean;
  onNotify?: (msg: string) => void;
}

function getLevelStyles(level: CapacityLevel): {
  bar: string;
  text: string;
  label: string;
} {
  if (level === 'critical') {
    return {
      bar: 'bg-red-600',
      text: 'text-red-700',
      label: 'Kritis (> 80%)',
    };
  }
  if (level === 'warning') {
    return {
      bar: 'bg-amber-500',
      text: 'text-amber-700',
      label: 'Waspada (60%–80%)',
    };
  }
  return {
    bar: 'bg-emerald-600',
    text: 'text-emerald-700',
    label: 'Aman (< 60%)',
  };
}

function formatTimeHHMMSS(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatPercentText(percent: number): string {
  if (percent <= 0) return '0%';
  if (percent < 0.1) return '< 0,1%';
  return `${percent.toLocaleString('id-ID', {
    minimumFractionDigits: percent < 10 ? 1 : 0,
    maximumFractionDigits: 1,
  })}%`;
}

function formatMBText(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  return `${mb.toLocaleString('id-ID', {
    minimumFractionDigits: mb < 10 ? 2 : 1,
    maximumFractionDigits: 2,
  })} MB`;
}

export function FirebaseUsageCard({
  onOpenTutupBuku,
  canOpenTutupBuku = false,
  onNotify,
}: FirebaseUsageCardProps) {
  const [snapshot, setSnapshot] = useState<FirebaseUsageSnapshot>(() =>
    computeFirebaseUsageSnapshot()
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  const recalcSnapshot = useCallback((showNotice = false) => {
    setIsRefreshing(true);
    const next = computeFirebaseUsageSnapshot();
    setSnapshot(next);
    window.setTimeout(() => {
      setIsRefreshing(false);
    }, 220);
    if (showNotice) {
      onNotify?.(
        `Status kapasitas Firebase diperbarui: ${formatMBText(next.storageUsedMB)} (${next.totalRows.toLocaleString('id-ID')} baris tersimpan).`
      );
    }
  }, [onNotify]);

  useEffect(() => {
    const handleLiveUpdate = () => {
      setSnapshot(computeFirebaseUsageSnapshot());
    };
    window.addEventListener(FIREBASE_USAGE_EVENT_NAME, handleLiveUpdate);
    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleLiveUpdate);
    return () => {
      window.removeEventListener(FIREBASE_USAGE_EVENT_NAME, handleLiveUpdate);
      window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleLiveUpdate);
    };
  }, []);

  const storageLevel = getCapacityLevel(snapshot.storagePercent);
  const storageStyle = getLevelStyles(storageLevel);

  const rowsLevel = getCapacityLevel(snapshot.rowsThresholdPercent);
  const rowsStyle = getLevelStyles(rowsLevel);

  const readsLevel = getCapacityLevel(snapshot.readsPercent);
  const readsStyle = getLevelStyles(readsLevel);

  const writesLevel = getCapacityLevel(snapshot.writesPercent);
  const writesStyle = getLevelStyles(writesLevel);

  const deletesLevel = getCapacityLevel(snapshot.deletesPercent);
  const deletesStyle = getLevelStyles(deletesLevel);

  const dailyOpsPeakLevel: CapacityLevel =
    readsLevel === 'critical' || writesLevel === 'critical' || deletesLevel === 'critical'
      ? 'critical'
      : readsLevel === 'warning' || writesLevel === 'warning' || deletesLevel === 'warning'
        ? 'warning'
        : 'safe';
  const dailyOpsPeakStyle = getLevelStyles(dailyOpsPeakLevel);

  const isCriticalClosing =
    snapshot.storagePercent > 80 || snapshot.rowsThresholdPercent > 80;

  return (
    <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
      {/* Header Kartu */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 bg-slate-50 border-b border-slate-200">
        <div className="flex items-start gap-2.5 min-w-0">
          <Database className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 leading-snug">
              Status Penggunaan Firebase (Paket Spark — 1 GB)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Proyek <span className="font-mono font-medium text-slate-700">skppf-18448</span> ·
              Database <span className="font-mono font-medium text-slate-700">(default)</span> ·
              Terakhir dihitung {formatTimeHHMMSS(snapshot.calculatedAt)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => recalcSnapshot(true)}
            disabled={isRefreshing}
            title="Hitung ulang kapasitas dari cache lokal tanpa menambah beban server reads"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-700 ${isRefreshing ? 'animate-spin' : ''}`} />
            Hitung Ulang Status
          </button>

          <a
            href={FIREBASE_CONSOLE_USAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            Cek di Firebase Console
          </a>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-5">
        {/* 2 Indikator Atas: Storage & Total Baris */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Indikator 1: Penyimpanan Terpakai (Storage) */}
          <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <HardDrive className="w-4 h-4 text-slate-600 shrink-0" />
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Penyimpanan Terpakai (Storage)
                </span>
              </div>
              <span className={`text-xs font-bold tabular-nums shrink-0 ${storageStyle.text}`}>
                {formatPercentText(snapshot.storagePercent)} · {storageStyle.label}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                {formatMBText(snapshot.storageUsedMB)}{' '}
                <span className="text-xs font-medium text-slate-500">
                  / 1,00 GB (1.024 MB)
                </span>
              </div>
            </div>

            <div
              className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden"
              role="progressbar"
              aria-label="Persentase penyimpanan Firebase terpakai"
              aria-valuenow={Math.round(snapshot.storagePercent)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${storageStyle.bar}`}
                style={{
                  width: `${
                    snapshot.storagePercent > 0 ? Math.max(1.5, snapshot.storagePercent) : 0
                  }%`,
                }}
              />
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed tabular-nums">
              Ukuran data JSON aktif {formatStorageSize(snapshot.rawJsonBytes)} + estimasi overhead
              metadata &amp; indeks Firestore (~35%). Batas anjuran Tutup Buku:{' '}
              <strong className="text-slate-700">{CLOSING_STORAGE_THRESHOLD_PCT}%</strong>.
            </p>
          </div>

          {/* Indikator 2: Total Baris / Dokumen Tersimpan */}
          <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-slate-600 shrink-0" />
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Total Baris / Dokumen Tersimpan
                </span>
              </div>
              <span className={`text-xs font-bold tabular-nums shrink-0 ${rowsStyle.text}`}>
                {formatPercentText(snapshot.rowsThresholdPercent)} · {rowsStyle.label}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <div className="text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                {snapshot.totalRows.toLocaleString('id-ID')} Baris Tersimpan{' '}
                <span className="text-xs font-medium text-slate-500">
                  / ambang {CLOSING_ROWS_THRESHOLD.toLocaleString('id-ID')} baris
                </span>
              </div>
            </div>

            <div
              className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden"
              role="progressbar"
              aria-label="Persentase jumlah baris terhadap ambang Tutup Buku"
              aria-valuenow={Math.round(snapshot.rowsThresholdPercent)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${rowsStyle.bar}`}
                style={{
                  width: `${
                    snapshot.rowsThresholdPercent > 0
                      ? Math.max(1.5, snapshot.rowsThresholdPercent)
                      : 0
                  }%`,
                }}
              />
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Total akumulasi baris aktif di seluruh modul utama SKPPF (dihitung dari cache lokal
              dengan <strong>0 server reads</strong>).
            </p>
          </div>
        </div>

        {/* Rincian Jumlah Baris per Modul */}
        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800">
              Rincian Baris &amp; Estimasi Ukuran per Modul
            </span>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {snapshot.moduleBreakdowns.length} kategori modul
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-200">
            {snapshot.moduleBreakdowns.map((mod) => (
              <div
                key={mod.id}
                className="bg-white px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 truncate">{mod.label}</div>
                  {mod.note && (
                    <div className="text-[11px] text-slate-500 truncate">{mod.note}</div>
                  )}
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-xs font-bold text-slate-900">
                    {mod.rowCount.toLocaleString('id-ID')}{' '}
                    <span className="font-normal text-slate-500">baris</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatStorageSize(mod.estimatedBytes)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Indikator 3 & 4: Pelacak Operasi Harian (Reads, Writes, Deletes) */}
        <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-slate-600 shrink-0" />
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                Pelacak Operasi Harian (Reads, Writes, Deletes)
              </span>
            </div>
            <span className={`text-xs font-semibold tabular-nums ${dailyOpsPeakStyle.text}`}>
              Tanggal {formatDateDDMMYYYY(snapshot.dailyOps.date)} · Reset otomatis 00:00
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* Reads */}
            <div className="p-3 rounded-md bg-white border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Reads</span>
                <span className={`text-xs font-bold tabular-nums ${readsStyle.text}`}>
                  {formatPercentText(snapshot.readsPercent)}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 tabular-nums">
                {snapshot.dailyOps.reads.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {SPARK_DAILY_READS_LIMIT.toLocaleString('id-ID')} per hari
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${readsStyle.bar}`}
                  style={{
                    width: `${
                      snapshot.readsPercent > 0 ? Math.max(1.5, snapshot.readsPercent) : 0
                    }%`,
                  }}
                />
              </div>
            </div>

            {/* Writes */}
            <div className="p-3 rounded-md bg-white border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Writes</span>
                <span className={`text-xs font-bold tabular-nums ${writesStyle.text}`}>
                  {formatPercentText(snapshot.writesPercent)}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 tabular-nums">
                {snapshot.dailyOps.writes.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {SPARK_DAILY_WRITES_LIMIT.toLocaleString('id-ID')} per hari
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${writesStyle.bar}`}
                  style={{
                    width: `${
                      snapshot.writesPercent > 0 ? Math.max(1.5, snapshot.writesPercent) : 0
                    }%`,
                  }}
                />
              </div>
            </div>

            {/* Deletes */}
            <div className="p-3 rounded-md bg-white border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Deletes</span>
                <span className={`text-xs font-bold tabular-nums ${deletesStyle.text}`}>
                  {formatPercentText(snapshot.deletesPercent)}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 tabular-nums">
                {snapshot.dailyOps.deletes.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {SPARK_DAILY_DELETES_LIMIT.toLocaleString('id-ID')} per hari
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${deletesStyle.bar}`}
                  style={{
                    width: `${
                      snapshot.deletesPercent > 0 ? Math.max(1.5, snapshot.deletesPercent) : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Angka di atas adalah pelacak aktivitas operasi harian dari sisi aplikasi pada perangkat
            ini (reset otomatis setiap pergantian hari pukul 00:00). Untuk melihat kuota resmi
            gabungan seluruh perangkat langsung dari server Google, klik{' '}
            <a
              href={FIREBASE_CONSOLE_USAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2"
            >
              Cek di Firebase Console
            </a>
            .
          </p>
        </div>

        {/* Kotak Rekomendasi Otomatis Waktu Tutup Buku (Closing) */}
        {snapshot.needsClosing ? (
          <div
            className={`p-4 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isCriticalClosing
                ? 'bg-red-50 border-red-200 text-red-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  isCriticalClosing ? 'text-red-600' : 'text-amber-600'
                }`}
              />
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-bold uppercase tracking-wide">
                  Rekomendasi Tutup Buku — Mendekati Batas Kapasitas
                </div>
                <p className="text-xs leading-relaxed">
                  Disarankan segera melakukan <strong>Tutup Buku (Closing)</strong> untuk
                  membersihkan faktur yang sudah lunas/selesai agar penyimpanan tetap ringan dan
                  kuota Reads harian hemat.
                </p>
                {snapshot.closingReasons.length > 0 && (
                  <ul className="text-[11px] list-disc pl-4 space-y-0.5 opacity-90">
                    {snapshot.closingReasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {canOpenTutupBuku && onOpenTutupBuku && (
              <button
                type="button"
                onClick={onOpenTutupBuku}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isCriticalClosing
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-amber-700 hover:bg-amber-800'
                }`}
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                Buka Tutup Buku
              </button>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-md bg-emerald-50/80 border border-emerald-200 text-emerald-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <span className="font-bold">Status Aman:</span> Kapasitas penyimpanan dan jumlah
                baris masih longgar. Belum perlu Tutup Buku mendesak.
              </div>
            </div>

            {canOpenTutupBuku && onOpenTutupBuku && (
              <button
                type="button"
                onClick={onOpenTutupBuku}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-100/70 border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                Menu Tutup Buku
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
