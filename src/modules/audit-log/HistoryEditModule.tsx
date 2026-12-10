import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Download,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { useAuth } from '../../context/AuthContext';
import { fetchAuditLogs, purgeOldAuditLogs } from '../../services/auditLogService';
import {
  AUDIT_LOG_ACTIONS,
  AUDIT_LOG_MODULES,
  AuditLogAction,
  AuditLogRecord,
} from '../../types/auditLog';
import { exportAuditLogsToExcel } from '../../utils/excelAuditLogs';
import { formatDateTimeID } from '../../utils/format';

function toLocalIsoDate(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function renderActionBadge(aksi: AuditLogAction) {
  switch (aksi) {
    case 'EDIT':
      return (
        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
          EDIT
        </span>
      );
    case 'TAMBAH':
      return (
        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
          TAMBAH
        </span>
      );
    case 'IMPORT':
      return (
        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded">
          IMPORT
        </span>
      );
    case 'HAPUS':
      return (
        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded">
          HAPUS
        </span>
      );
    case 'TUTUP_BUKU':
      return (
        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded whitespace-nowrap">
          TUTUP BUKU
        </span>
      );
  }
}

export function HistoryEditModule() {
  const { isAdministrator } = useAuth();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedUser, setSelectedUser] = useState('');
  const [selectedModul, setSelectedModul] = useState('');
  const [selectedAksi, setSelectedAksi] = useState<'' | AuditLogAction>('');
  const [searchQuery, setSearchQuery] = useState('');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(25);

  // Purge > 90 days confirmation modal
  const [showPurgeModal, setShowPurgeModal] = useState(false);
  const [purging, setPurging] = useState(false);

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 4200);
  };

  const loadLogs = useCallback(async () => {
    if (!isAdministrator) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchAuditLogs(1000);
      setLogs(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Gagal memuat data History Edit.');
    } finally {
      setLoading(false);
    }
  }, [isAdministrator]);

  useEffect(() => {
    if (!isAdministrator) return;
    void loadLogs();
  }, [isAdministrator, loadLogs]);

  // Unique users & modules for dropdown filters
  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    logs.forEach((log) => {
      const uname = log.username.trim();
      if (!uname || uname === '-') return;
      const key = uname.toLowerCase();
      if (!map.has(key)) {
        const display =
          log.namaLengkap && log.namaLengkap.toLowerCase() !== uname.toLowerCase()
            ? `${log.namaLengkap} (@${uname})`
            : uname;
        map.set(key, display);
      }
    });
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'id'));
  }, [logs]);

  const moduleOptions = useMemo(() => {
    const set = new Set<string>(AUDIT_LOG_MODULES);
    logs.forEach((log) => {
      if (log.modul && log.modul !== '-') {
        set.add(log.modul);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\./g, '');

    return logs.filter((log) => {
      if (startDate || endDate) {
        const localDate = toLocalIsoDate(log.timestamp);
        if (!localDate) return false;
        if (startDate && localDate < startDate) return false;
        if (endDate && localDate > endDate) return false;
      }

      if (selectedUser && log.username.trim().toLowerCase() !== selectedUser) {
        return false;
      }

      if (
        selectedModul &&
        log.modul.trim().toLowerCase() !== selectedModul.trim().toLowerCase()
      ) {
        return false;
      }

      if (selectedAksi && log.aksi !== selectedAksi) {
        return false;
      }

      if (q) {
        const haystack = [
          log.referensi,
          log.ringkasanPerubahan,
          log.namaLengkap,
          log.username,
          log.modul,
          log.aksi,
          log.sumberAplikasi,
        ]
          .join(' ')
          .toLowerCase();

        const matchesText = haystack.includes(q);
        const matchesNormalizedNum =
          qDigits.length >= 3 &&
          /^\d+$/.test(qDigits) &&
          haystack.replace(/\./g, '').includes(qDigits);

        if (!matchesText && !matchesNormalizedNum) return false;
      }

      return true;
    });
  }, [logs, startDate, endDate, selectedUser, selectedModul, selectedAksi, searchQuery]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [startDate, endDate, selectedUser, selectedModul, selectedAksi, searchQuery]);

  const summary = useMemo(() => {
    let editCount = 0;
    let addImportCount = 0;
    let deleteCount = 0;
    filteredLogs.forEach((l) => {
      if (l.aksi === 'EDIT') editCount += 1;
      else if (l.aksi === 'HAPUS') deleteCount += 1;
      else addImportCount += 1;
    });
    return {
      total: filteredLogs.length,
      editCount,
      addImportCount,
      deleteCount,
    };
  }, [filteredLogs]);

  const paginatedLogs = useMemo(
    () => paginateItems(filteredLogs, currentPage, pageSize),
    [filteredLogs, currentPage, pageSize]
  );

  const hasActiveFilter = Boolean(
    startDate || endDate || selectedUser || selectedModul || selectedAksi || searchQuery.trim()
  );

  const handleResetFilters = () => {
    setStartDate('');
    setEndDate('');
    setSelectedUser('');
    setSelectedModul('');
    setSelectedAksi('');
    setSearchQuery('');
  };

  const handleExportExcel = () => {
    if (!isAdministrator || filteredLogs.length === 0) return;
    const selectedUserLabel =
      userOptions.find((u) => u.value === selectedUser)?.label || selectedUser;
    exportAuditLogsToExcel(filteredLogs, {
      startDate,
      endDate,
      user: selectedUserLabel,
      modul: selectedModul,
      aksi: selectedAksi,
      search: searchQuery.trim(),
    });
    triggerNotice(`${filteredLogs.length} baris History Edit berhasil diexport ke Excel.`);
  };

  const handleConfirmPurgeOldLogs = async () => {
    if (!isAdministrator || purging) return;
    setPurging(true);
    setLoadError(null);
    try {
      const { deletedCount } = await purgeOldAuditLogs(90);
      setShowPurgeModal(false);
      await loadLogs();
      triggerNotice(
        deletedCount > 0
          ? `Berhasil membersihkan ${deletedCount} catatan log audit yang lebih lama dari 90 hari.`
          : 'Tidak ada catatan log audit yang lebih lama dari 90 hari.'
      );
    } catch (err) {
      setShowPurgeModal(false);
      setLoadError(
        err instanceof Error ? err.message : 'Gagal membersihkan log lama di Firebase.'
      );
    } finally {
      setPurging(false);
    }
  };

  // Hard block for non-Administrator roles
  if (!isAdministrator) {
    return null;
  }

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* Header Judul & Aksi Utama */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              History Edit (Audit Log)
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded">
              <ShieldCheck className="w-3 h-3" />
              Khusus Administrator
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Rekam jejak otomatis perubahan data di koleksi <span className="font-mono">skppf_audit_logs</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            {filteredLogs.length} dari {logs.length} log ditampilkan
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-4 h-4 shrink-0" />
              {notice}
            </span>
          )}

          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredLogs.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>

          <button
            type="button"
            onClick={() => setShowPurgeModal(true)}
            disabled={loading || purging}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 disabled:opacity-50 border border-red-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Bersihkan Log Lama (&gt; 90 Hari)
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-4">
        {/* Ringkasan Angka */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
          <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-[11px] font-medium text-slate-500">Total Log Ditampilkan</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {summary.total.toLocaleString('id-ID')}
            </div>
          </div>
          <div className="px-3.5 py-2.5 bg-amber-50/50 border border-amber-200 rounded-md">
            <div className="text-[11px] font-medium text-amber-800">Aktivitas EDIT</div>
            <div className="text-lg font-bold text-amber-900 tabular-nums mt-0.5">
              {summary.editCount.toLocaleString('id-ID')}
            </div>
          </div>
          <div className="px-3.5 py-2.5 bg-emerald-50/50 border border-emerald-200 rounded-md">
            <div className="text-[11px] font-medium text-emerald-800">TAMBAH &amp; IMPORT</div>
            <div className="text-lg font-bold text-emerald-900 tabular-nums mt-0.5">
              {summary.addImportCount.toLocaleString('id-ID')}
            </div>
          </div>
          <div className="px-3.5 py-2.5 bg-red-50/50 border border-red-200 rounded-md">
            <div className="text-[11px] font-medium text-red-700">Aktivitas HAPUS</div>
            <div className="text-lg font-bold text-red-800 tabular-nums mt-0.5">
              {summary.deleteCount.toLocaleString('id-ID')}
            </div>
          </div>
        </div>

        {/* Bilah Filter & Pencarian Cepat */}
        <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-md space-y-3 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
            {/* Rentang Tanggal */}
            <div className="sm:col-span-2 xl:col-span-2 flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-slate-700">Rentang Tanggal</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  aria-label="Tanggal mulai audit log"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs font-medium text-slate-500 shrink-0">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  aria-label="Tanggal akhir audit log"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Filter Nama User */}
            <div className="flex flex-col gap-1">
              <label htmlFor="audit-filter-user" className="text-[11px] font-semibold text-slate-700">
                Nama User
              </label>
              <select
                id="audit-filter-user"
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua User</option>
                {userOptions.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter Modul */}
            <div className="flex flex-col gap-1">
              <label htmlFor="audit-filter-modul" className="text-[11px] font-semibold text-slate-700">
                Modul
              </label>
              <select
                id="audit-filter-modul"
                value={selectedModul}
                onChange={(e) => setSelectedModul(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Modul</option>
                {moduleOptions.map((mod) => (
                  <option key={mod} value={mod}>
                    {mod}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter Jenis Aksi */}
            <div className="flex flex-col gap-1">
              <label htmlFor="audit-filter-aksi" className="text-[11px] font-semibold text-slate-700">
                Jenis Aksi
              </label>
              <select
                id="audit-filter-aksi"
                value={selectedAksi}
                onChange={(e) => setSelectedAksi(e.target.value as '' | AuditLogAction)}
                className="w-full px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Aksi</option>
                {AUDIT_LOG_ACTIONS.map((aksi) => (
                  <option key={aksi} value={aksi}>
                    {aksi}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Pencarian Cepat & Reset */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari cepat berdasarkan No Faktur, Nama Toko, nominal, user, atau detail perubahan..."
                aria-label="Cari riwayat audit log"
                className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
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

            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                Reset Filter
              </button>
            )}
          </div>
        </div>

        {/* Error Alert */}
        {loadError && (
          <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Tabel Kronologis Audit Log */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-xs border-collapse min-w-[1100px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  Waktu
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-48">
                  User &amp; Role
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  Modul
                </th>
                <th className="px-3 py-2.5 text-center border-r border-slate-200 whitespace-nowrap w-24">
                  Aksi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-52">
                  Referensi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 min-w-[320px]">
                  Ringkasan Perubahan
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap w-28">
                  Sumber
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center text-slate-500">
                    <div className="inline-flex items-center gap-2 text-sm font-medium text-slate-600">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                      Memuat riwayat perubahan dari Firebase...
                    </div>
                  </td>
                </tr>
              ) : paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-14 text-center text-slate-500">
                    <div className="mx-auto w-10 h-10 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 mb-3">
                      <History className="w-5 h-5" />
                    </div>
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {logs.length === 0
                        ? 'Belum ada catatan History Edit.'
                        : 'Tidak ada log audit yang cocok dengan filter aktif.'}
                    </p>
                    <p className="text-xs text-slate-500 max-w-lg mx-auto">
                      {logs.length === 0
                        ? 'Setiap perubahan data (Edit, Tambah, Import, atau Hapus) yang disimpan oleh Administrator maupun Admin Staf akan tercatat otomatis di sini.'
                        : 'Ubah rentang tanggal, pilihan user, modul, aksi, atau kata kunci pencarian.'}
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((log, idx) => {
                  const diffSegments = log.ringkasanPerubahan
                    .split('; ')
                    .map((s) => s.trim())
                    .filter(Boolean);

                  return (
                    <tr
                      key={log.id}
                      className={`${
                        idx % 2 === 1
                          ? 'bg-slate-50/50 hover:bg-blue-50/35'
                          : 'bg-white hover:bg-blue-50/35'
                      } transition-colors align-top`}
                    >
                      {/* 1. Waktu */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-xs text-slate-700">
                        {formatDateTimeID(log.timestamp)}
                      </td>

                      {/* 2. User & Role */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 text-xs">
                          {log.namaLengkap}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] font-mono text-slate-500">
                            @{log.username}
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                              log.role === 'Administrator'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {log.role === 'Administrator' ? (
                              <ShieldCheck className="w-2.5 h-2.5" />
                            ) : (
                              <UserCog className="w-2.5 h-2.5" />
                            )}
                            {log.role}
                          </span>
                        </div>
                      </td>

                      {/* 3. Modul */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-800 border border-slate-200 rounded">
                          {log.modul}
                        </span>
                      </td>

                      {/* 4. Aksi */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-center whitespace-nowrap">
                        {renderActionBadge(log.aksi)}
                      </td>

                      {/* 5. Referensi */}
                      <td className="px-3 py-2.5 border-r border-slate-200 font-mono text-xs font-medium text-slate-900 break-words">
                        {log.referensi}
                      </td>

                      {/* 6. Ringkasan Perubahan */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-xs text-slate-800 leading-relaxed">
                        {diffSegments.length > 1 ? (
                          <ul className="space-y-0.5">
                            {diffSegments.map((seg, segIdx) => (
                              <li key={segIdx} className="break-words">
                                {seg}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="break-words">{log.ringkasanPerubahan}</span>
                        )}
                      </td>

                      {/* 7. Sumber */}
                      <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-600">
                        {log.sumberAplikasi}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <TablePagination
          totalItems={filteredLogs.length}
          currentPage={currentPage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Modal Konfirmasi Bersihkan Log Lama (> 90 Hari) */}
      {showPurgeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-audit-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex items-start gap-3 px-5 py-4 border-b border-slate-200 bg-red-50/70">
              <div className="w-9 h-9 rounded-md bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="purge-audit-title" className="text-base font-bold text-slate-900">
                  Bersihkan Log Lama (&gt; 90 Hari)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Tindakan permanen pada koleksi <span className="font-mono">skppf_audit_logs</span>
                </p>
              </div>
            </div>

            <div className="p-5 text-sm text-slate-700 leading-relaxed space-y-2">
              <p>
                Seluruh catatan History Edit yang berusia lebih dari <strong>90 hari</strong> akan
                dihapus permanen dari Firebase untuk menjaga ruang penyimpanan tetap ringan.
              </p>
              <p className="text-xs text-slate-500">
                Disarankan melakukan <strong>Export Excel</strong> terlebih dahulu jika Anda ingin
                menyimpan arsip audit jangka panjang.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                disabled={purging}
                onClick={() => setShowPurgeModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={purging}
                onClick={() => void handleConfirmPurgeOldLogs()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md cursor-pointer"
              >
                {purging ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Membersihkan...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Ya, Bersihkan Log &gt; 90 Hari
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
