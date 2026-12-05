import { useMemo, useState } from 'react';
import { Check, FileSpreadsheet, RotateCcw, Search, X } from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { exportLaporanLKToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import {
  buildLaporanLKRows,
  LAPORAN_LK_STATUS_OPTIONS,
  LaporanLKRow,
  LaporanLKStatus,
} from '../../utils/laporanLK';

function getStatusBadgeClass(status: LaporanLKStatus): string {
  switch (status) {
    case 'Retur Full':
      return 'bg-rose-900/10 text-rose-900 border-rose-300 font-semibold';
    case 'Lunas By Setoran Penagihan':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold';
    case 'Lunas By Setoran Pengantaran':
      return 'bg-green-50 text-green-800 border-green-300 font-semibold';
    case 'Pending':
      return 'bg-red-50 text-red-700 border-red-300 font-semibold';
    case 'Kredit':
      return 'bg-amber-50 text-amber-800 border-amber-300 font-semibold';
    case 'Dalam Pengantaran (Delivery)':
      return 'bg-sky-50 text-sky-800 border-sky-300 font-medium';
    case 'Gudang':
      return 'bg-slate-100 text-slate-700 border-slate-300 font-medium';
  }
}

export function LaporanLKModule() {
  const [allRows, setAllRows] = useState<LaporanLKRow[]>(() => buildLaporanLKRows());
  const [masterDivisi, setMasterDivisi] = useState<string[]>(() => loadMasterDivisi());

  const divisiOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const pushUnique = (val: string) => {
      const trimmed = val.trim();
      if (!trimmed || trimmed === '-') return;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        list.push(trimmed);
      }
    };
    masterDivisi.forEach(pushUnique);
    allRows.forEach((r) => {
      r.divisi.split(',').forEach(pushUnique);
    });
    return list;
  }, [masterDivisi, allRows]);

  // Filter Inputs
  const [selectedPosoMw, setSelectedPosoMw] = useState<string>('');
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [noFakturQuery, setNoFakturQuery] = useState<string>('');
  const [noRekapQuery, setNoRekapQuery] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');

  const posoMwOptions = useMemo(() => {
    const seen = new Set<string>(['poso', 'mw']);
    const list: string[] = ['Poso', 'MW'];
    allRows.forEach((r) => {
      r.posoMw.split(',').forEach((val) => {
        const trimmed = val.trim();
        if (!trimmed || trimmed === '-') return;
        const lower = trimmed.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          list.push(trimmed);
        }
      });
    });
    return list;
  }, [allRows]);

  // Pagination (default 10 rows per page)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  // Inline confirmation notice
  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3200);
  };

  const filteredRows = useMemo(() => {
    const fakturQ = noFakturQuery.trim().toLowerCase();
    const rekapQ = noRekapQuery.trim().toLowerCase();

    return allRows.filter((row) => {
      if (selectedPosoMw) {
        const target = selectedPosoMw.trim().toLowerCase();
        const rowRegions = row.posoMw
          .split(',')
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean);
        if (!rowRegions.includes(target)) return false;
      }
      if (selectedDivisi) {
        const target = selectedDivisi.trim().toLowerCase();
        const rowDivisions = row.divisi
          .split(',')
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean);
        if (!rowDivisions.includes(target)) return false;
      }
      const effectiveDate = row.tglFaktur || row.tglTandaTerima;
      if (startDate && (!effectiveDate || effectiveDate < startDate)) return false;
      if (endDate && (!effectiveDate || effectiveDate > endDate)) return false;
      if (fakturQ) {
        const matchesDisplay = row.noFaktur.toLowerCase().includes(fakturQ);
        const matchesMember = row.memberFakturs.some((f) => f.toLowerCase().includes(fakturQ));
        const matchesTT = row.noTandaTerima.toLowerCase().includes(fakturQ);
        if (!matchesDisplay && !matchesMember && !matchesTT) return false;
      }
      if (rekapQ && !row.noRekap.toLowerCase().includes(rekapQ)) return false;
      if (selectedStatus && row.status !== selectedStatus) return false;
      return true;
    });
  }, [
    allRows,
    selectedPosoMw,
    selectedDivisi,
    startDate,
    endDate,
    noFakturQuery,
    noRekapQuery,
    selectedStatus,
  ]);

  const totalJumlah = useMemo(
    () => filteredRows.reduce((sum, row) => sum + (Number(row.jumlah) || 0), 0),
    [filteredRows]
  );

  const paginatedRows = useMemo(
    () => paginateItems(filteredRows, currentPage, pageSize),
    [filteredRows, currentPage, pageSize]
  );

  const hasActiveFilter = Boolean(
    selectedPosoMw ||
      selectedDivisi ||
      startDate ||
      endDate ||
      noFakturQuery.trim() ||
      noRekapQuery.trim() ||
      selectedStatus
  );

  const handleSearch = () => {
    // Re-sync live status across all SKPPF localStorage sources on Search
    setMasterDivisi(loadMasterDivisi());
    const refreshed = buildLaporanLKRows();
    setAllRows(refreshed);
    setCurrentPage(1);
    triggerNotice('Data status Laporan LK berhasil diperbarui.');
  };

  const handleReset = () => {
    setSelectedPosoMw('');
    setSelectedDivisi('');
    setStartDate('');
    setEndDate('');
    setNoFakturQuery('');
    setNoRekapQuery('');
    setSelectedStatus('');
    setMasterDivisi(loadMasterDivisi());
    setAllRows(buildLaporanLKRows());
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    if (filteredRows.length === 0) return;
    exportLaporanLKToExcel(filteredRows, {
      posoMw: selectedPosoMw,
      divisi: selectedDivisi,
      startDate,
      endDate,
      noFaktur: noFakturQuery,
      noRekap: noRekapQuery,
      status: selectedStatus,
    });
    triggerNotice(`${filteredRows.length} data Laporan LK berhasil diexport ke Excel.`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* 1. Judul & Header Halaman + Tombol Export di kanan atas */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Laporan LK</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredRows.length} dari {allRows.length} faktur ditampilkan
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Nominal Rp {formatNominal(totalJumlah)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5">
        {/* 2. Form Filter Pencarian (4 baris berurutan ke bawah + filter cepat Status di kanan) */}
        <div className="border border-slate-200 rounded-md bg-slate-50/50 p-4 shrink-0">
          <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
            {/* 4 Baris Filter Utama */}
            <div className="flex-1 max-w-2xl space-y-2.5">
              {/* 1. Divisi */}
              <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
                <label
                  htmlFor="lk-ctrl-divisi"
                  className="sm:col-span-3 text-xs font-semibold text-slate-800"
                >
                  Divisi
                </label>
                <div className="sm:col-span-9">
                  <select
                    id="lk-ctrl-divisi"
                    value={selectedDivisi}
                    onChange={(e) => {
                      setSelectedDivisi(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  >
                    <option value="">Semua Divisi</option>
                    {divisiOptions.map((div) => (
                      <option key={div} value={div}>
                        {div}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 2. Tgl Faktur (Tanggal Awal sd Tanggal Akhir) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
                <label
                  htmlFor="lk-ctrl-tgl-start"
                  className="sm:col-span-3 text-xs font-semibold text-slate-800"
                >
                  Tgl Faktur
                </label>
                <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                  <input
                    id="lk-ctrl-tgl-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    aria-label="Tanggal Awal Faktur"
                    className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  <span className="text-xs font-medium text-slate-500 whitespace-nowrap">sd</span>
                  <input
                    id="lk-ctrl-tgl-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => {
                      setEndDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    aria-label="Tanggal Akhir Faktur"
                    className="px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>

              {/* 3. No Faktur */}
              <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
                <label
                  htmlFor="lk-ctrl-no-faktur"
                  className="sm:col-span-3 text-xs font-semibold text-slate-800"
                >
                  No Faktur
                </label>
                <div className="sm:col-span-9">
                  <div className="relative w-full sm:w-72">
                    <input
                      id="lk-ctrl-no-faktur"
                      type="text"
                      value={noFakturQuery}
                      onChange={(e) => {
                        setNoFakturQuery(e.target.value);
                        setCurrentPage(1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSearch();
                        }
                      }}
                      placeholder="Cari nomor faktur..."
                      className="w-full pl-3 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    {noFakturQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setNoFakturQuery('');
                          setCurrentPage(1);
                        }}
                        aria-label="Hapus pencarian No Faktur"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 4. No Rekap */}
              <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
                <label
                  htmlFor="lk-ctrl-no-rekap"
                  className="sm:col-span-3 text-xs font-semibold text-slate-800"
                >
                  No Rekap
                </label>
                <div className="sm:col-span-9">
                  <div className="relative w-full sm:w-72">
                    <input
                      id="lk-ctrl-no-rekap"
                      type="text"
                      value={noRekapQuery}
                      onChange={(e) => {
                        setNoRekapQuery(e.target.value);
                        setCurrentPage(1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSearch();
                        }
                      }}
                      placeholder="Cari nomor rekap..."
                      className="w-full pl-3 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    {noRekapQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setNoRekapQuery('');
                          setCurrentPage(1);
                        }}
                        aria-label="Hapus pencarian No Rekap"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Sisi Kanan: Filter Poso/MW, Status Faktur + Tombol Search & Reset */}
            <div className="xl:w-80 xl:border-l xl:border-slate-200 xl:pl-5 space-y-2.5 shrink-0">
              <div className="space-y-1">
                <label
                  htmlFor="lk-ctrl-posomw"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Poso/MW
                </label>
                <select
                  id="lk-ctrl-posomw"
                  value={selectedPosoMw}
                  onChange={(e) => {
                    setSelectedPosoMw(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua Wilayah</option>
                  {posoMwOptions.map((wilayah) => (
                    <option key={wilayah} value={wilayah}>
                      {wilayah}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="lk-ctrl-status"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Status Faktur
                </label>
                <select
                  id="lk-ctrl-status"
                  value={selectedStatus}
                  onChange={(e) => {
                    setSelectedStatus(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua Status</option>
                  {LAPORAN_LK_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSearch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  Search
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  disabled={!hasActiveFilter}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 4. Tabel Laporan LK (11 Kolom persis berurutan dimulai dari Poso/MW) */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-sm border-collapse min-w-[1380px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-24">
                  Poso/MW
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                  Tgl Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Tgl Tanda Terima
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  No Tanda Terima
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  No Rekap
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[180px]">
                  Nama Toko
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Area
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                  Jumlah
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap w-56">
                  Status
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-6 py-14 text-center text-slate-500">
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada faktur yang sesuai dengan filter pencarian.'
                        : 'Belum ada data faktur pada modul Penjualan maupun Tanda Terima.'}
                    </p>
                    <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
                      {hasActiveFilter
                        ? 'Ubah kriteria Poso/MW, Divisi, periode Tgl Faktur, No Faktur, No Rekap, atau Status untuk melihat data lainnya.'
                        : 'Tambahkan atau import data di menu Penjualan atau Tanda Terima terlebih dahulu agar statusnya dapat dipantau di Laporan LK.'}
                    </p>
                    {hasActiveFilter && (
                      <button
                        type="button"
                        onClick={handleReset}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Filter
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => (
                  <tr
                    key={row.id}
                    className={`${
                      idx % 2 === 1
                        ? 'bg-slate-50/50 hover:bg-blue-50/40'
                        : 'bg-white hover:bg-blue-50/40'
                    } transition-colors`}
                  >
                    {/* 1. Poso/MW */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-medium text-slate-800">
                      {row.posoMw || '-'}
                    </td>

                    {/* 2. Divisi */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                      {row.divisi}
                    </td>

                    {/* 3. Tgl Faktur */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {row.tglFaktur ? formatDateDDMMYYYY(row.tglFaktur) : '-'}
                    </td>

                    {/* 3. Tgl Tanda Terima */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-600">
                      {row.tglTandaTerima ? formatDateDDMMYYYY(row.tglTandaTerima) : '-'}
                    </td>

                    {/* 4. No Tanda Terima */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {row.noTandaTerima || '-'}
                    </td>

                    {/* 5. No Rekap */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {row.noRekap}
                    </td>

                    {/* 6. No Faktur */}
                    <td
                      className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-medium text-slate-900"
                      title={
                        row.memberFakturs.length > 1
                          ? `Faktur tergabung (${row.memberFakturs.length}): ${row.memberFakturs.join(', ')}`
                          : undefined
                      }
                    >
                      <span>{row.noFaktur}</span>
                      {row.isPartialRemainder && (
                        <span className="ml-1.5 text-[10px] font-sans font-semibold text-amber-700">
                          (Sisa)
                        </span>
                      )}
                    </td>

                    {/* 7. Nama Toko */}
                    <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                      {row.namaToko}
                    </td>

                    {/* 8. Area */}
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                      {row.area}
                    </td>

                    {/* 9. Jumlah */}
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                      {formatNominal(row.jumlah)}
                    </td>

                    {/* 10. Status */}
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] rounded border whitespace-nowrap ${getStatusBadgeClass(row.status)}`}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {/* Baris Total Akumulasi Seluruh Hasil Filter */}
            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300 font-bold text-slate-900">
              <tr className="text-xs sm:text-sm">
                <td colSpan={9} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total ({filteredRows.length} Faktur)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                  {formatNominal(totalJumlah)}
                </td>
                <td className="px-3 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* 5. Kontrol Pagination (default 10 data) */}
        <TablePagination
          totalItems={filteredRows.length}
          currentPage={currentPage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
        />
      </div>
    </div>
  );
}
