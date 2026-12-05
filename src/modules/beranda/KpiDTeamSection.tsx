import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  FileSpreadsheet,
  Info,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { DTeamKpiRow } from '../../types/kpiDTeam';
import { exportKpiDTeamToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { buildKpiDTeamSummary } from '../../utils/kpiDTeam';

interface KpiDTeamSectionProps {
  refreshTick: number;
  onFollowUpPending: (noFaktur: string) => void;
  onNotify: (msg: string) => void;
}

function getCurrentMonthRange(): { startDate: string; endDate: string } {
  const today = getTodayISO();
  const [year, month] = today.split('-');
  return {
    startDate: `${year}-${month}-01`,
    endDate: today,
  };
}

function getSuccessColorClasses(pct: number | null): {
  text: string;
  bar: string;
} {
  if (pct === null) {
    return { text: 'text-slate-400', bar: 'bg-slate-300' };
  }
  if (pct >= 90) {
    return { text: 'text-emerald-700', bar: 'bg-emerald-600' };
  }
  if (pct >= 75) {
    return { text: 'text-amber-700', bar: 'bg-amber-500' };
  }
  return { text: 'text-red-700', bar: 'bg-red-600' };
}

export function KpiDTeamSection({
  refreshTick,
  onFollowUpPending,
  onNotify,
}: KpiDTeamSectionProps) {
  const [masterDivisi] = useState<string[]>(() => loadMasterDivisi());
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [selectedDivisi, setSelectedDivisi] = useState<string>('');
  const [detailTeam, setDetailTeam] = useState<DTeamKpiRow | null>(null);

  const currentMonthRange = useMemo(() => getCurrentMonthRange(), []);
  const isThisMonthActive =
    startDate === currentMonthRange.startDate && endDate === currentMonthRange.endDate;
  const isAllPeriodActive = !startDate && !endDate;

  const summary = useMemo(
    () =>
      buildKpiDTeamSummary({
        startDate,
        endDate,
        divisi: selectedDivisi,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startDate, endDate, selectedDivisi, refreshTick]
  );

  useEffect(() => {
    if (!detailTeam) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailTeam(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [detailTeam]);

  const handleSetThisMonth = () => {
    setStartDate(currentMonthRange.startDate);
    setEndDate(currentMonthRange.endDate);
  };

  const handleSetAllPeriods = () => {
    setStartDate('');
    setEndDate('');
  };

  const handleExport = () => {
    if (summary.rows.length === 0) return;
    exportKpiDTeamToExcel(summary, {
      startDate,
      endDate,
      divisi: selectedDivisi,
    });
    onNotify(`KPI Performa ${summary.totalDTeam} D Team berhasil diexport ke Excel.`);
  };

  const overallColors = getSuccessColorClasses(summary.overallPersenSuksesNota);

  return (
    <div className="space-y-5">
      {/* 1. Filter Periode & Divisi + Export */}
      <section
        aria-label="Filter KPI Performa D Team"
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-blue-700 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                KPI Performa Pengantaran (D Team)
              </h3>
              <p className="text-xs text-slate-500">
                Pengukuran objektif Sukses vs Pending per D Team — faktur Retur ditampilkan netral
                dan dikeluarkan dari pembagi % Sukses.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExport}
            disabled={summary.rows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export
          </button>
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {/* Filter Rentang Tgl Muat */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 whitespace-nowrap">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Tgl Muat:
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Tanggal Awal Tgl Muat"
                className="px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              <span className="text-xs font-medium text-slate-500">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="Tanggal Akhir Tgl Muat"
                className="px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />

              {/* Tombol Cepat Periode */}
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 border border-slate-200 rounded-md">
                <button
                  type="button"
                  onClick={handleSetThisMonth}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    isThisMonthActive
                      ? 'bg-white text-blue-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Bulan Ini
                </button>
                <button
                  type="button"
                  onClick={handleSetAllPeriods}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    isAllPeriodActive
                      ? 'bg-white text-blue-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Semua Periode
                </button>
              </div>
            </div>

            {/* Filter Divisi */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="kpi-dteam-divisi"
                className="text-xs font-semibold text-slate-800 whitespace-nowrap"
              >
                Divisi:
              </label>
              <select
                id="kpi-dteam-divisi"
                value={selectedDivisi}
                onChange={(e) => setSelectedDivisi(e.target.value)}
                className="px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Divisi</option>
                {masterDivisi.map((div) => (
                  <option key={div} value={div}>
                    {div}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>
              Rumus: Sukses / (Sukses + Pending) · Kode warna:{' '}
              <strong className="text-emerald-700">&ge;90%</strong> ·{' '}
              <strong className="text-amber-700">75–89%</strong> ·{' '}
              <strong className="text-red-700">&lt;75%</strong>
            </span>
          </div>
        </div>
      </section>

      {/* 2. 4 Ringkasan KPI Agregat D Team */}
      <section
        aria-label="Ringkasan Agregat D Team"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5"
      >
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              D Team Aktif &amp; Total Rit
            </span>
            <Truck className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono tabular-nums text-slate-900">
            {summary.totalDTeam}{' '}
            <span className="text-xs font-sans font-semibold text-slate-500">D Team</span>
          </div>
          <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
            {summary.totalRit} Rit · {summary.totalFakturCount} Faktur (Rp{' '}
            {formatNominal(summary.totalFakturNominal)})
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Rata-rata % Sukses Antar
            </span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className={`mt-2 text-xl font-bold font-mono tabular-nums ${overallColors.text}`}>
            {summary.overallPersenSuksesNota !== null
              ? `${summary.overallPersenSuksesNota.toFixed(1)}%`
              : '-'}
            <span className="ml-1.5 text-xs font-sans font-medium text-slate-500">Nota</span>
          </div>
          <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
            Nominal:{' '}
            {summary.overallPersenSuksesNominal !== null
              ? `${summary.overallPersenSuksesNominal.toFixed(1)}%`
              : '-'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Total Sukses Antar
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {summary.totalSuksesCount}{' '}
            <span className="text-xs font-sans font-semibold text-slate-500">Faktur</span>
          </div>
          <div className="text-xs font-mono tabular-nums font-semibold text-emerald-800 mt-0.5">
            Rp {formatNominal(summary.totalSuksesNominal)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Pending (Kendala) · Retur Netral
            </span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono tabular-nums text-amber-700">
            {summary.totalPendingCount}{' '}
            <span className="text-xs font-sans font-semibold text-slate-500">Pending</span>
          </div>
          <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
            Pending Rp {formatNominal(summary.totalPendingNominal)} · Retur:{' '}
            {summary.totalReturCount} faktur
          </div>
        </div>
      </section>

      {/* 3. Tabel Peringkat & Rincian Performa D Team */}
      <section
        aria-label="Tabel Peringkat Performa D Team"
        className="bg-white border border-slate-300 rounded-lg overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[1160px]">
            <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
              <tr className="font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[160px]">
                  D Team
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                  Total Rit
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Total Faktur
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Sukses Antar
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Pending (Kendala)
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Retur (Netral)
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-24">
                  Belum Setor
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-48">
                  % Sukses
                </th>
                <th className="px-3 py-2.5 text-center border-r border-slate-200 whitespace-nowrap w-36">
                  Rata-rata Hari Setor
                </th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap w-24">Aksi</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {summary.rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-14 text-center text-slate-500">
                    <Truck className="w-7 h-7 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-800">
                      Belum ada data pengantaran D Team pada periode dan divisi ini.
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Pastikan data muatan sudah tercatat di menu <strong>Delivery</strong> atau
                      klik <strong>Semua Periode</strong>.
                    </p>
                  </td>
                </tr>
              ) : (
                summary.rows.map((row, idx) => {
                  const pctColors = getSuccessColorClasses(row.persenSuksesNota);
                  const barWidth =
                    row.persenSuksesNota !== null
                      ? Math.max(0, Math.min(100, row.persenSuksesNota))
                      : 0;
                  const isSlowSetor = row.avgHariSetor !== null && row.avgHariSetor > 6;

                  return (
                    <tr
                      key={row.dTeam}
                      className={`${
                        idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                      } hover:bg-blue-50/35 transition-colors`}
                    >
                      {/* 1. D Team + Rank */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-slate-100 border border-slate-200 text-[11px] font-mono font-bold text-slate-600 shrink-0">
                            #{idx + 1}
                          </span>
                          <span className="font-semibold text-slate-900">{row.dTeam}</span>
                        </div>
                      </td>

                      {/* 2. Total Rit */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-800">
                        {row.totalRit}
                      </td>

                      {/* 3. Total Faktur (lembar & nominal) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {row.totalFakturCount}{' '}
                          <span className="font-sans text-[11px] font-normal text-slate-500">
                            lbr
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Rp {formatNominal(row.totalFakturNominal)}
                        </div>
                      </td>

                      {/* 4. Sukses Antar (hijau) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                        <div
                          className={`font-semibold ${
                            row.suksesCount > 0 ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {row.suksesCount}{' '}
                          <span className="font-sans text-[11px] font-normal">lbr</span>
                        </div>
                        <div
                          className={`text-[11px] ${
                            row.suksesNominal > 0 ? 'text-emerald-800' : 'text-slate-400'
                          }`}
                        >
                          Rp {formatNominal(row.suksesNominal)}
                        </div>
                      </td>

                      {/* 5. Pending (Kendala — kuning/oranye) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                        <div
                          className={`font-semibold ${
                            row.pendingCount > 0 ? 'text-amber-700' : 'text-slate-400'
                          }`}
                        >
                          {row.pendingCount}{' '}
                          <span className="font-sans text-[11px] font-normal">lbr</span>
                        </div>
                        <div
                          className={`text-[11px] ${
                            row.pendingNominal > 0 ? 'text-amber-800' : 'text-slate-400'
                          }`}
                        >
                          Rp {formatNominal(row.pendingNominal)}
                        </div>
                      </td>

                      {/* 6. Retur (Netral — abu/biru) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums">
                        <div
                          className={`font-medium ${
                            row.returCount > 0 ? 'text-sky-700' : 'text-slate-400'
                          }`}
                        >
                          {row.returCount}{' '}
                          <span className="font-sans text-[11px] font-normal">lbr</span>
                        </div>
                        <div
                          className={`text-[11px] ${
                            row.returNominal > 0 ? 'text-slate-600' : 'text-slate-400'
                          }`}
                        >
                          Rp {formatNominal(row.returNominal)}
                        </div>
                      </td>

                      {/* 7. Belum Setor */}
                      <td
                        className={`px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                          row.belumSetorCount > 0
                            ? 'text-slate-900 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {row.belumSetorCount}{' '}
                        <span className="font-sans text-[11px] font-normal text-slate-500">
                          lbr
                        </span>
                      </td>

                      {/* 8. % Sukses (mini progress bar + Nota & Nominal %) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        {row.persenSuksesNota === null ? (
                          <span className="text-xs font-mono text-slate-400">-</span>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`text-xs font-mono tabular-nums font-bold ${pctColors.text}`}
                              >
                                {row.persenSuksesNota.toFixed(1)}%
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                                Nom:{' '}
                                {row.persenSuksesNominal !== null
                                  ? `${row.persenSuksesNominal.toFixed(1)}%`
                                  : '-'}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${pctColors.bar}`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 9. Rata-rata Hari Setor */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-center whitespace-nowrap font-mono tabular-nums">
                        {row.avgHariSetor === null ? (
                          <span className="text-slate-400">-</span>
                        ) : isSlowSetor ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 text-xs font-bold">
                            {row.avgHariSetor.toFixed(1)} Hari
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-slate-800">
                            {row.avgHariSetor.toFixed(1)} Hari
                          </span>
                        )}
                      </td>

                      {/* 10. Aksi (Detail Pending D Team) */}
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailTeam(row)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded border transition-colors cursor-pointer ${
                            row.pendingCount > 0
                              ? 'text-amber-900 bg-amber-50 hover:bg-amber-100 border-amber-300'
                              : 'text-slate-700 bg-white hover:bg-slate-100 border-slate-300'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Baris Total / Rata-rata */}
            {summary.rows.length > 0 && (
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Total / Rata-rata ({summary.totalDTeam} D Team)
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                    {summary.totalRit}
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                    <div>{summary.totalFakturCount} lbr</div>
                    <div className="text-[11px] font-semibold text-slate-600">
                      Rp {formatNominal(summary.totalFakturNominal)}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums text-emerald-700">
                    <div>{summary.totalSuksesCount} lbr</div>
                    <div className="text-[11px]">Rp {formatNominal(summary.totalSuksesNominal)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums text-amber-700">
                    <div>{summary.totalPendingCount} lbr</div>
                    <div className="text-[11px]">Rp {formatNominal(summary.totalPendingNominal)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums text-sky-700">
                    <div>{summary.totalReturCount} lbr</div>
                    <div className="text-[11px]">Rp {formatNominal(summary.totalReturNominal)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                    {summary.totalBelumSetorCount} lbr
                  </td>
                  <td className="px-3 py-2.5 border-r border-slate-200 font-mono tabular-nums">
                    <span className={overallColors.text}>
                      {summary.overallPersenSuksesNota !== null
                        ? `${summary.overallPersenSuksesNota.toFixed(1)}%`
                        : '-'}
                    </span>
                    {summary.overallPersenSuksesNominal !== null && (
                      <span className="ml-1.5 text-[11px] font-normal text-slate-600">
                        (Nom: {summary.overallPersenSuksesNominal.toFixed(1)}%)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center border-r border-slate-200 font-mono tabular-nums">
                    {summary.overallAvgHariSetor !== null ? (
                      <span
                        className={
                          summary.overallAvgHariSetor > 6 ? 'text-red-700' : 'text-slate-900'
                        }
                      >
                        {summary.overallAvgHariSetor.toFixed(1)} Hari
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="px-3 py-2.5" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* Modal Detail Faktur Pending D Team */}
      {detailTeam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dteam-pending-detail-title"
        >
          <div className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3
                  id="dteam-pending-detail-title"
                  className="text-base font-bold text-slate-900 truncate"
                >
                  Detail Faktur Pending — {detailTeam.dTeam}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {detailTeam.pendingCount} faktur pending (Rp{' '}
                  {formatNominal(detailTeam.pendingNominal)})
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  Sukses Antar: {detailTeam.suksesCount} faktur
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  % Sukses Nota:{' '}
                  {detailTeam.persenSuksesNota !== null
                    ? `${detailTeam.persenSuksesNota.toFixed(1)}%`
                    : '-'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailTeam(null)}
                aria-label="Tutup detail pending D Team"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-5">
              {detailTeam.pendingDetails.length === 0 ? (
                <div className="py-12 text-center border border-emerald-200 bg-emerald-50/40 rounded-md">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-emerald-900">
                    Tidak ada faktur Pending untuk {detailTeam.dTeam}.
                  </p>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    Seluruh pengantaran yang sudah disetor tercatat tanpa kendala pending.
                  </p>
                </div>
              ) : (
                <div className="border border-slate-300 rounded-md overflow-auto">
                  <table className="w-full text-xs border-collapse min-w-[920px]">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-300">
                      <tr className="font-semibold">
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          Tgl Muat
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          Tgl Setor
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          PIC / Rit
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          Divisi
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          No Faktur
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                          Nama Toko
                        </th>
                        <th className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap">
                          Nominal Pending
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap min-w-[180px]">
                          Ket Pending
                        </th>
                        <th className="px-3 py-2 text-center whitespace-nowrap w-28">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-[13px]">
                      {detailTeam.pendingDetails.map((item, idx) => (
                        <tr
                          key={item.deliveryId}
                          className={idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                        >
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {item.tglMuat ? formatDateDDMMYYYY(item.tglMuat) : '-'}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {item.tglSetor ? formatDateDDMMYYYY(item.tglSetor) : '-'}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            <span className="font-medium">{item.pic}</span>
                            <span className="ml-1 text-[11px] text-slate-500">({item.rit})</span>
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {item.divisi}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono font-semibold text-slate-900">
                            {item.noFaktur}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 text-slate-900">
                            {item.namaToko}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-amber-800">
                            {formatNominal(item.nominalPending)}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 text-slate-700">
                            {item.ketPending || '-'}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setDetailTeam(null);
                                onFollowUpPending(item.noFaktur);
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                            >
                              Tindak Lanjuti
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setDetailTeam(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
