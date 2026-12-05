import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Gauge,
  HardDrive,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import { FIREBASE_CONFIG_STORAGE_KEY } from '../../firebase';
import { LAST_SYNC_AT_STORAGE_KEY, SYNCED_SKPPF_KEYS } from '../../services/firestoreSync';

interface FirebaseSyncPanelProps {
  onNotify: (msg: string) => void;
  onDatabaseChanged?: () => void;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Belum tercatat';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

export function FirebaseSyncPanel({ onNotify, onDatabaseChanged }: FirebaseSyncPanelProps) {
  const {
    projectId,
    authDomain,
    storageBucket,
    collectionName,
    user,
    syncState,
    isSyncingManual,
    signInWithGoogle,
    signOutUser,
    pushAllToCloud,
    pullDeltaFromCloud,
    resetCacheAndFullPullFromCloud,
    resetFirebaseConfig,
  } = useFirebase();

  const [actionError, setActionError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [confirmFullReset, setConfirmFullReset] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);

  const { quota } = syncState;
  const isAuthenticated = Boolean(user);

  const recommendedRulesSnippet = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /${collectionName}/{docId} {
      allow read, write: if request.auth != null && request.auth.token.email_verified == true;
    }
  }
}`;

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(recommendedRulesSnippet);
      setCopiedRules(true);
      window.setTimeout(() => setCopiedRules(false), 2500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handlePushAll = async () => {
    setActionError(null);
    try {
      const result = await pushAllToCloud({ forceAll: false });
      if (result.failedKeys.length > 0) {
        setActionError(
          `Sebagian data gagal diunggah (${result.failedKeys.length} modul). Pastikan Firestore Rules untuk koleksi "${collectionName}" di proyek ${projectId} mengizinkan tulis atau masuk dengan akun Google.`
        );
      } else if (result.writesPerformed === 0) {
        onNotify(
          `Seluruh ${result.uploadedCount} modul lokal sudah identik dengan Cloud (0 penulisan baru).`
        );
      } else {
        onNotify(
          `Sinkronisasi selesai: ${result.writesPerformed} paket/dokumen berubah diunggah ke ${projectId}/${collectionName}.`
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mengunggah data lokal ke Firestore.'
      );
    }
  };

  const handlePullDelta = async () => {
    setActionError(null);
    try {
      const result = await pullDeltaFromCloud();
      if (result.updatedKeys.length > 0) {
        onDatabaseChanged?.();
      }
      onNotify(
        result.pulledDocs === 0
          ? 'Tidak ada perubahan baru di server (0 dokumen ditarik).'
          : `Delta Sync selesai: ${result.pulledDocs} dokumen baru ditarik, ${result.updatedKeys.length} modul diperbarui.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Gagal menarik perubahan baru dari koleksi "${collectionName}".`
      );
    }
  };

  const handleResetCacheAndFullPull = async () => {
    setActionError(null);
    setConfirmFullReset(false);
    try {
      const result = await resetCacheAndFullPullFromCloud();
      onDatabaseChanged?.();
      onNotify(
        `Reset cache selesai: ${result.pulledDocs} dokumen paket ditarik penuh dari ${projectId}/${collectionName} (${result.updatedKeys.length} modul diperbarui).`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Gagal melakukan tarik ulang penuh dari proyek ${projectId}.`
      );
    }
  };

  const handleResetConfig = () => {
    setActionError(null);
    resetFirebaseConfig();
    onNotify(`Konfigurasi Firebase di localStorage disinkronkan ke proyek ${projectId}.`);
  };

  const handleSignIn = async () => {
    setActionError(null);
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      onNotify('Berhasil masuk dengan akun Google untuk sinkronisasi Firebase.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setActionError(null);
    setAuthBusy(true);
    try {
      await signOutUser();
      onNotify('Berhasil keluar dari akun Google.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal keluar dari akun Google.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Widget Pemantau Penghematan Kuota Sesi Ini */}
      <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Gauge className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              Pemantau Penghematan Kuota Firestore (Delta Sync &amp; Chunking)
            </h3>
          </div>
          <span className="text-xs font-mono text-slate-500">
            Watermark ({LAST_SYNC_AT_STORAGE_KEY}): {formatSyncTimestamp(quota.lastSyncAt)}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="p-3.5 rounded-md bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-sm font-bold text-emerald-950 tabular-nums">
              Sesi Ini: {quota.serverReads.toLocaleString('id-ID')} Dokumen Dibaca dari Server
              <span aria-hidden="true" className="mx-2 text-emerald-400">
                |
              </span>
              {quota.serverWrites.toLocaleString('id-ID')} Dokumen Ditulis
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 tabular-nums">
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              <span>
                {quota.localCacheModulesLoaded} modul ({quota.localCacheRecordsLoaded.toLocaleString('id-ID')} baris) dari Cache Lokal
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Dibaca dari Server (Sesi Ini)</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {quota.serverReads.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-normal text-slate-500">dokumen</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Delta query hanya menarik perubahan baru
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Ditulis ke Server (Sesi Ini)</div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {quota.serverWrites.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-normal text-slate-500">dokumen</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Smart Dirty-Chunk + Debounce 1,5 detik
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Dimuat dari Cache Lokal</div>
              <div className="text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
                {quota.localCacheModulesLoaded}{' '}
                <span className="text-xs font-normal text-slate-500">
                  modul · {quota.cachedChunkCount} paket
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                0 server reads saat buka / refresh halaman
              </div>
            </div>
          </div>

          {/* Tombol Reset Cache & Tarik Ulang Penuh */}
          <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              Gunakan <strong>Reset Cache &amp; Tarik Ulang Penuh</strong> hanya jika Anda ingin
              mengunduh ulang seluruh dokumen paket dari awal (menghapus watermark{' '}
              <span className="font-mono">{LAST_SYNC_AT_STORAGE_KEY}</span>).
            </p>

            {confirmFullReset ? (
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-semibold text-amber-800">Tarik ulang semua data?</span>
                <button
                  type="button"
                  disabled={isSyncingManual}
                  onClick={handleResetCacheAndFullPull}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
                >
                  Ya, Tarik Penuh
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmFullReset(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isSyncingManual || !isAuthenticated}
                onClick={() => setConfirmFullReset(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed border border-amber-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Cache &amp; Tarik Ulang Penuh
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 2. Konfigurasi Proyek Firebase Aktif */}
      <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-4 h-4 text-blue-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              Konfigurasi Cloud Firestore
            </h3>
          </div>

          <button
            type="button"
            onClick={handleResetConfig}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            Reset ke {projectId}
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Project ID Aktif</div>
              <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">{projectId}</div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Auth Domain</div>
              <div className="text-sm font-semibold font-mono text-slate-800 mt-0.5 truncate">
                {authDomain}
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Storage Bucket</div>
              <div className="text-sm font-semibold font-mono text-slate-800 mt-0.5 truncate">
                {storageBucket}
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Koleksi Firestore</div>
              <div className="text-sm font-bold font-mono text-slate-900 mt-0.5">
                {collectionName}
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Kunci Pengaturan Lokal</div>
              <div className="text-sm font-semibold font-mono text-slate-800 mt-0.5 truncate">
                {FIREBASE_CONFIG_STORAGE_KEY}
              </div>
            </div>

            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Strategi Paket Data</div>
              <div className="text-sm font-semibold text-slate-800 mt-0.5">
                Maks 250 baris / ~200 KB ({SYNCED_SKPPF_KEYS.length} modul)
              </div>
            </div>
          </div>

          {!isAuthenticated && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-md bg-blue-50 border border-blue-200 text-blue-950">
              <div className="text-xs leading-relaxed">
                <p className="font-semibold">Masuk dengan Google untuk Mengaktifkan Sinkronisasi Cloud</p>
                <p className="mt-0.5 text-blue-900">
                  Saat ini aplikasi berjalan lancar menggunakan cache lokal. Klik tombol masuk agar
                  Delta Sync real-time ke koleksi <span className="font-mono font-semibold">{collectionName}</span>{' '}
                  di proyek <span className="font-mono font-semibold">{projectId}</span> aktif tanpa
                  error izin akses.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSignIn}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                {authBusy ? 'Membuka Login...' : 'Masuk dengan Google'}
              </button>
            </div>
          )}

          {(syncState.errorMessage || actionError) && (
            <div className="p-3.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <p className="font-semibold">Perlu Perhatian Sinkronisasi Cloud</p>
                  <p className="mt-0.5">{actionError ?? syncState.errorMessage}</p>
                </div>
              </div>

              {syncState.status === 'permission-denied' && (
                <div className="pl-6 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-amber-950">
                      Contoh Firestore Rules untuk proyek {projectId} (Firebase Console &rarr; Firestore &rarr; Rules):
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRules}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded cursor-pointer"
                    >
                      {copiedRules ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedRules ? 'Disalin' : 'Salin Rules'}
                    </button>
                  </div>
                  <pre className="p-2.5 rounded bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    {recommendedRulesSnippet}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 3. Aksi Sinkronisasi Manual Hemat Kuota */}
      <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
          <RefreshCw className="w-4 h-4 text-slate-600 shrink-0" />
          <h3 className="text-sm font-bold text-slate-900">Sinkronisasi Data Antar Komputer</h3>
        </div>

        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-md p-4 flex flex-col justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Unggah Perubahan Lokal ke Cloud
              </h4>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Hanya mengunggah paket/chunk yang benar-benar berubah (Smart Dirty-Chunk Write) ke
                koleksi <span className="font-mono">{collectionName}</span> di proyek{' '}
                <span className="font-mono">{projectId}</span>. Paket lama yang sama tidak ditulis
                ulang.
              </p>
            </div>

            <button
              type="button"
              disabled={isSyncingManual || !isAuthenticated}
              onClick={handlePushAll}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              <CloudUpload className="w-4 h-4" />
              {isSyncingManual ? 'Memproses...' : 'Unggah Perubahan Lokal ke Cloud'}
            </button>
          </div>

          <div className="border border-slate-200 rounded-md p-4 flex flex-col justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Tarik Perubahan Baru (Delta Sync)
              </h4>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Hanya memeriksa dan mengunduh dokumen yang lebih baru dari watermark{' '}
                <span className="font-mono">{LAST_SYNC_AT_STORAGE_KEY}</span> tanpa menarik ulang
                data historis lama.
              </p>
            </div>

            <button
              type="button"
              disabled={isSyncingManual || !isAuthenticated}
              onClick={handlePullDelta}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <CloudDownload className="w-4 h-4 text-blue-700" />
              {isSyncingManual ? 'Memproses...' : 'Tarik Perubahan Baru dari Cloud'}
            </button>
          </div>
        </div>
      </section>

      {/* 4. Akun Firebase Authentication (Opsional jika Rules membutuhkan login) */}
      <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
          <ShieldCheck className="w-4 h-4 text-slate-600 shrink-0" />
          <h3 className="text-sm font-bold text-slate-900">
            Autentikasi Akun Google (Opsional)
          </h3>
        </div>

        <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            {user ? (
              <div className="flex items-center gap-2.5">
                <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {user.displayName || user.email || 'Pengguna Terautentikasi'}
                  </p>
                  {user.email && (
                    <p className="text-xs text-slate-500 truncate">{user.email}</p>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-600 leading-relaxed">
                Jika Firestore Security Rules proyek{' '}
                <span className="font-mono font-semibold text-slate-800">{projectId}</span>{' '}
                mensyaratkan pengguna login (<span className="font-mono">request.auth != null</span>
                ), masuk menggunakan akun Google di sini.
              </p>
            )}
          </div>

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSignOut}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-slate-500" />
                Keluar Akun
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSignIn}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {authBusy ? 'Membuka Login...' : 'Masuk dengan Google'}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
