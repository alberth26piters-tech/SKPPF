import { useMemo, useState } from 'react';
import { Calendar, Download, Printer, RefreshCw } from 'lucide-react';
import {
  loadPenerimaanLainnyaFromStorage,
  loadPengeluaranFromStorage,
} from '../../data/kasTransaksiStorage';
import { loadMasterKas } from '../../data/masterDataStorage';
import { loadSetoranPenagihanFromStorage } from '../../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { PenerimaanLainnyaItem, PengeluaranItem } from '../../types/kasTransaksi';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { SetoranPenagihanItem } from '../../types/setoranPenagihan';
import { SetoranPengantaranItem } from '../../types/setoranPengantaran';
import { exportLaporanSetoranKasToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import {
  computeLaporanSetoranKas,
  findLatestTransactionDate,
} from '../../utils/laporanSetoranKas';

type DetailTabKey = 'pengantaran' | 'penagihan' | 'penerimaan-lainnya' | 'pengeluaran';

export function LaporanSetoranKasModule() {
  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [setoranPengantaran, setSetoranPengantaran] = useState<SetoranPengantaranItem[]>(() =>
    loadSetoranPengantaranFromStorage()
  );
  const [setoranPenagihan, setSetoranPenagihan] = useState<SetoranPenagihanItem[]>(() =>
    loadSetoranPenagihanFromStorage()
  );
  const [penerimaanLainnya, setPenerimaanLainnya] = useState<PenerimaanLainnyaItem[]>(() =>
    loadPenerimaanLainnyaFromStorage()
  );
  const [pengeluaranList, setPengeluaranList] = useState<PengeluaranItem[]>(() =>
    loadPengeluaranFromStorage()
  );

  // Filter Utama (2 baris berurutan): Kas (default Semua Kas) & Tgl Setor (default hari ini)
  const [selectedKas, setSelectedKas] = useState<string>('');
  const [tglSetor, setTglSetor] = useState<string>(() => getTodayISO());
  const [activeTab, setActiveTab] = useState<DetailTabKey>('pengantaran');

  const companyName = useMemo(() => {
    try {
      const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
      return saved && saved.trim() ? saved.trim() : DEFAULT_COMPANY_NAME;
    } catch {
      return DEFAULT_COMPANY_NAME;
    }
  }, []);

  // Merge master Kas from Setup with any Kas strings present in saved transactions
  const kasOptions = useMemo(() => {
    const seenLower = new Set<string>();
    const merged: string[] = [];

    const addOption = (val: string) => {
      const trimmed = val.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        merged.push(trimmed);
      }
    };

    masterKas.forEach(addOption);
    setoranPengantaran.forEach((r) => addOption(r.kas || ''));
    setoranPenagihan.forEach((r) => addOption(r.kas || ''));
    penerimaanLainnya.forEach((r) => addOption(r.kas || ''));
    pengeluaranList.forEach((r) => addOption(r.kas || ''));

    return merged;
  }, [masterKas, setoranPengantaran, setoranPenagihan, penerimaanLainnya, pengeluaranList]);

  // Real-time automatic recalculation whenever filters or storage data change
  const summary = useMemo(
    () =>
      computeLaporanSetoranKas({
        kas: selectedKas,
        tglSetor,
        setoranPengantaran,
        setoranPenagihan,
        penerimaanLainnya,
        pengeluaranList,
      }),
    [
      selectedKas,
      tglSetor,
      setoranPengantaran,
      setoranPenagihan,
      penerimaanLainnya,
      pengeluaranList,
    ]
  );

  const totalTransactionCount =
    summary.pengantaranRows.length +
    summary.penagihanRows.length +
    summary.penerimaanLainnyaRows.length +
    summary.pengeluaranRows.length;

  const latestAvailableDate = useMemo(
    () =>
      findLatestTransactionDate({
        kas: selectedKas,
        setoranPengantaran,
        setoranPenagihan,
        penerimaanLainnya,
        pengeluaranList,
      }),
    [selectedKas, setoranPengantaran, setoranPenagihan, penerimaanLainnya, pengeluaranList]
  );

  const handleRefreshData = () => {
    setMasterKas(loadMasterKas());
    setSetoranPengantaran(loadSetoranPengantaranFromStorage());
    setSetoranPenagihan(loadSetoranPenagihanFromStorage());
    setPenerimaanLainnya(loadPenerimaanLainnyaFromStorage());
    setPengeluaranList(loadPengeluaranFromStorage());
  };

  const handleExportExcel = () => {
    exportLaporanSetoranKasToExcel(summary, {
      kas: selectedKas,
      tglSetor,
    });
  };

  const handlePrint = () => {
    window.print();
  };

  const kasDisplayLabel = selectedKas || 'Semua Kas';
  const tglDisplayLabel = tglSetor ? formatDateDDMMYYYY(tglSetor) : 'Semua Tanggal';

  const summaryComponents = [
    {
      key: 'penj-tunai',
      label: 'PENJ. TUNAI',
      amount: summary.penjTunai,
      targetTab: 'pengantaran' as DetailTabKey,
    },
    {
      key: 'piutang',
      label: 'PIUTANG',
      amount: summary.piutang,
      targetTab:
        summary.penagihanRows.length === 0 && summary.penerimaanLainnyaRows.length > 0
          ? ('penerimaan-lainnya' as DetailTabKey)
          : ('penagihan' as DetailTabKey),
    },
    {
      key: 'transfer',
      label: 'TRANSFER',
      amount: summary.transfer,
      targetTab:
        summary.pengantaranTransfer > 0
          ? ('pengantaran' as DetailTabKey)
          : summary.penagihanTransfer > 0
            ? ('penagihan' as DetailTabKey)
            : summary.penerimaanLainnyaTransfer > 0
              ? ('penerimaan-lainnya' as DetailTabKey)
              : ('pengantaran' as DetailTabKey),
    },
    {
      key: 'pengeluaran',
      label: 'PENGELUARAN',
      amount: summary.pengeluaran,
      targetTab: 'pengeluaran' as DetailTabKey,
    },
    {
      key: 'cek',
      label: 'CEK',
      amount: summary.cek,
      targetTab:
        summary.pengantaranCek > 0
          ? ('pengantaran' as DetailTabKey)
          : summary.penagihanCek > 0
            ? ('penagihan' as DetailTabKey)
            : summary.penerimaanLainnyaCek > 0
              ? ('penerimaan-lainnya' as DetailTabKey)
              : ('pengantaran' as DetailTabKey),
    },
  ];

  const tabs: { key: DetailTabKey; label: string; count: number }[] = [
    { key: 'pengantaran', label: 'Setoran Pengantaran', count: summary.pengantaranRows.length },
    { key: 'penagihan', label: 'Setoran Penagihan', count: summary.penagihanRows.length },
    {
      key: 'penerimaan-lainnya',
      label: 'Penerimaan Lainnya',
      count: summary.penerimaanLainnyaRows.length,
    },
    { key: 'pengeluaran', label: 'Pengeluaran', count: summary.pengeluaranRows.length },
  ];

  return (
    <div className="flex flex-col h-full">
      {/* 1. Judul & Header Halaman (Screen) */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Laporan Setoran Kas</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Pos Kas: {kasDisplayLabel}
            <span aria-hidden="true" className="mx-1.5">
              ·
            </span>
            Tgl Setor: {tglDisplayLabel}
            <span aria-hidden="true" className="mx-1.5">
              ·
            </span>
            {totalTransactionCount} transaksi pendukung
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Print-only Header (Bukti Setoran Kas Harian) */}
      <div className="hidden print:block px-2 pb-4 border-b-2 border-slate-800 mb-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-base font-bold text-slate-900">{companyName}</div>
            <div className="text-sm font-bold text-slate-800 mt-0.5">
              BUKTI REKAPITULASI SETORAN KAS HARIAN (SKPPF)
            </div>
          </div>
          <div className="text-right text-xs text-slate-700 tabular-nums space-y-0.5">
            <div>
              Pos Kas: <strong className="text-slate-900">{kasDisplayLabel}</strong>
            </div>
            <div>
              Tgl Setor: <strong className="text-slate-900">{tglDisplayLabel}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-5 print:p-0 print:overflow-visible print:space-y-6">
        {/* 2. Filter Utama (2 baris berurutan + tombol Tampilkan) */}
        <section className="border border-slate-200 rounded-md bg-slate-50/50 p-4 no-print">
          <div className="max-w-xl space-y-2.5">
            {/* Baris 1: Kas */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsk-kas"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Kas
              </label>
              <div className="sm:col-span-9">
                <select
                  id="lsk-kas"
                  value={selectedKas}
                  onChange={(e) => setSelectedKas(e.target.value)}
                  className="w-full sm:w-72 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                >
                  <option value="">Semua Kas</option>
                  {kasOptions.map((kasItem) => (
                    <option key={kasItem} value={kasItem}>
                      {kasItem}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Baris 2: Tgl Setor */}
            <div className="grid grid-cols-1 sm:grid-cols-12 sm:items-center gap-1.5 sm:gap-3">
              <label
                htmlFor="lsk-tgl-setor"
                className="sm:col-span-3 text-xs font-semibold text-slate-800"
              >
                Tgl Setor
              </label>
              <div className="sm:col-span-9 flex flex-wrap items-center gap-2">
                <input
                  id="lsk-tgl-setor"
                  type="date"
                  value={tglSetor}
                  onChange={(e) => setTglSetor(e.target.value)}
                  className="w-full sm:w-52 px-2.5 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />

                <button
                  type="button"
                  onClick={handleRefreshData}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tampilkan
                </button>
              </div>
            </div>

            {/* Subtle shortcut when selected date has no records yet */}
            {totalTransactionCount === 0 && latestAvailableDate && latestAvailableDate !== tglSetor && (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-3 pt-0.5">
                <div className="sm:col-span-3" />
                <div className="sm:col-span-9 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>Belum ada transaksi pada {tglDisplayLabel}.</span>
                  <button
                    type="button"
                    onClick={() => setTglSetor(latestAvailableDate)}
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-900 underline underline-offset-2 whitespace-nowrap cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Buka tanggal terakhir ({formatDateDDMMYYYY(latestAvailableDate)})
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 3. Ringkasan Rekapitulasi Setoran Kas (5 Baris Komponen + Baris Total Netto) */}
        <section className="max-w-xl print:max-w-none border border-slate-300 rounded-md bg-white overflow-hidden print:border-slate-400">
          <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:bg-slate-100">
            <h3 className="text-sm font-bold text-slate-900">
              Rekapitulasi Setoran Kas — {kasDisplayLabel}
            </h3>
            <span className="text-xs text-slate-600 font-mono tabular-nums">
              {tglDisplayLabel}
            </span>
          </div>

          <div className="divide-y divide-slate-200">
            {summaryComponents.map((row) => (
              <div
                key={row.key}
                onClick={() => setActiveTab(row.targetTab)}
                className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/80 transition-colors cursor-pointer print:cursor-default print:py-2.5"
              >
                <span className="text-sm font-bold text-slate-900 tracking-tight">
                  {row.label}
                </span>

                <div className="text-right font-mono tabular-nums text-sm sm:text-base font-semibold text-slate-900 whitespace-nowrap shrink-0">
                  {formatNominal(row.amount)}
                </div>
              </div>
            ))}

            {/* Baris Akhir: Total (Netto Setoran Kas) */}
            <div className="px-4 sm:px-5 py-4 bg-slate-100/90 border-t-2 border-slate-300 flex items-center justify-between gap-4 print:bg-slate-100">
              <span className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                Total
              </span>

              <div
                className={`text-right font-mono tabular-nums text-xl sm:text-2xl font-bold whitespace-nowrap shrink-0 ${
                  summary.totalNetto < 0 ? 'text-red-700' : 'text-slate-950'
                }`}
              >
                {formatNominal(summary.totalNetto)}
              </div>
            </div>
          </div>
        </section>

        {/* Print-only Signature Block for Bukti Setoran Kas Harian */}
        <section className="hidden print:grid grid-cols-3 gap-8 pt-6 text-center text-xs text-slate-800">
          <div>
            <div className="font-semibold">Disetorkan Oleh,</div>
            <div className="h-16" />
            <div className="border-t border-slate-500 pt-1 mx-4">( ................................ )</div>
          </div>
          <div>
            <div className="font-semibold">Diterima Oleh (Kasir),</div>
            <div className="h-16" />
            <div className="border-t border-slate-500 pt-1 mx-4">( ................................ )</div>
          </div>
          <div>
            <div className="font-semibold">Mengetahui,</div>
            <div className="h-16" />
            <div className="border-t border-slate-500 pt-1 mx-4">( ................................ )</div>
          </div>
        </section>

        {/* 4. Detail Rincian Transaksi Pendukung (Tab Rincian untuk Audit & Rekonsiliasi) */}
        <section className="border border-slate-300 rounded-md bg-white overflow-hidden print:border-slate-400">
          {/* Header & Segmented Tab Bar */}
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Rincian Transaksi Pendukung
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Daftar faktur & transaksi pembentuk nominal Setoran Kas pada {kasDisplayLabel} ({tglDisplayLabel})
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab 1: Setoran Pengantaran (Shown when active OR in print if non-empty) */}
          <div
            className={
              activeTab === 'pengantaran'
                ? 'block'
                : summary.pengantaranRows.length > 0
                  ? 'hidden print:block print:border-t print:border-slate-300'
                  : 'hidden'
            }
          >
            <div className="hidden print:block px-3 py-2 bg-slate-100 text-xs font-bold text-slate-900 border-b border-slate-300">
              Rincian Setoran Pengantaran ({summary.pengantaranRows.length} transaksi)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[880px] print:min-w-0">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="text-xs font-semibold">
                    <th className="px-3 py-2.5 text-center border-r border-slate-200 w-10">No</th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Divisi
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      PIC
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      No Rekap
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      No Faktur
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Nama Toko
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Kas
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Tunai
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Transfer
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Cek
                    </th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">
                      Tunai + Transfer
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[13px]">
                  {summary.pengantaranRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-6 py-10 text-center text-slate-500">
                        Tidak ada transaksi Tunai, Transfer, atau Cek dari{' '}
                        <strong>Setoran Pengantaran</strong> untuk{' '}
                        <strong>{kasDisplayLabel}</strong> pada tanggal{' '}
                        <strong>{tglDisplayLabel}</strong>.
                      </td>
                    </tr>
                  ) : (
                    summary.pengantaranRows.map((row, idx) => {
                      const tunai = Number(row.tunai) || 0;
                      const transfer = Number(row.transfer) || 0;
                      const cek = Number(row.cek) || 0;
                      return (
                        <tr
                          key={row.id || row.deliveryId || idx}
                          className={
                            idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/35'
                              : 'bg-white hover:bg-blue-50/35'
                          }
                        >
                          <td className="px-3 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.divisi}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.pic}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {row.noRekap}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono font-medium text-slate-900">
                            {row.noFaktur}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                            {row.namaToko}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                            {row.kas || '-'}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(tunai)}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(transfer)}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(cek)}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(tunai + transfer)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900 text-xs sm:text-[13px]">
                  <tr>
                    <td colSpan={7} className="px-3 py-2.5 text-right border-r border-slate-200">
                      Total Setoran Pengantaran ({summary.pengantaranRows.length} Faktur)
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.pengantaranTunai)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.pengantaranTransfer)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.pengantaranCek)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penjTunai)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Tab 2: Setoran Penagihan */}
          <div
            className={
              activeTab === 'penagihan'
                ? 'block'
                : summary.penagihanRows.length > 0
                  ? 'hidden print:block print:border-t print:border-slate-300'
                  : 'hidden'
            }
          >
            <div className="hidden print:block px-3 py-2 bg-slate-100 text-xs font-bold text-slate-900 border-b border-slate-300">
              Rincian Setoran Penagihan ({summary.penagihanRows.length} transaksi)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[820px] print:min-w-0">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="text-xs font-semibold">
                    <th className="px-3 py-2.5 text-center border-r border-slate-200 w-10">No</th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Divisi
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      PIC
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      No Faktur
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Nama Toko
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Kas
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Tunai
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Transfer
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                      Cek
                    </th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">
                      Tunai + Transfer
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[13px]">
                  {summary.penagihanRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-6 py-10 text-center text-slate-500">
                        Tidak ada transaksi Tunai, Transfer, atau Cek dari{' '}
                        <strong>Setoran Penagihan</strong> untuk{' '}
                        <strong>{kasDisplayLabel}</strong> pada tanggal{' '}
                        <strong>{tglDisplayLabel}</strong>.
                      </td>
                    </tr>
                  ) : (
                    summary.penagihanRows.map((row, idx) => {
                      const tunai = Number(row.tunai) || 0;
                      const transfer = Number(row.transfer) || 0;
                      const cek = Number(row.cek) || 0;
                      return (
                        <tr
                          key={row.id || idx}
                          className={
                            idx % 2 === 1
                              ? 'bg-slate-50/50 hover:bg-blue-50/35'
                              : 'bg-white hover:bg-blue-50/35'
                          }
                        >
                          <td className="px-3 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.divisi}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                            {row.pic}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono font-medium text-slate-900">
                            {row.noFaktur}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                            {row.namaToko}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                            {row.kas || '-'}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(tunai)}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(transfer)}
                          </td>
                          <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                            {formatNominal(cek)}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(tunai + transfer)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900 text-xs sm:text-[13px]">
                  <tr>
                    <td colSpan={6} className="px-3 py-2.5 text-right border-r border-slate-200">
                      Total Setoran Penagihan ({summary.penagihanRows.length} Faktur)
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penagihanTunai)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penagihanTransfer)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penagihanCek)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penagihanTunai + summary.penagihanTransfer)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Tab 3: Penerimaan Lainnya */}
          <div
            className={
              activeTab === 'penerimaan-lainnya'
                ? 'block'
                : summary.penerimaanLainnyaRows.length > 0
                  ? 'hidden print:block print:border-t print:border-slate-300'
                  : 'hidden'
            }
          >
            <div className="hidden print:block px-3 py-2 bg-slate-100 text-xs font-bold text-slate-900 border-b border-slate-300">
              Rincian Penerimaan Lainnya ({summary.penerimaanLainnyaRows.length} transaksi)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[720px] print:min-w-0">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="text-xs font-semibold">
                    <th className="px-3 py-2.5 text-center border-r border-slate-200 w-10">No</th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      Tgl Setor
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200">
                      Keterangan
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Tunai
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Transfer
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Cek
                    </th>
                    <th className="px-3 py-2.5 text-left whitespace-nowrap w-24">
                      Kas
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[13px]">
                  {summary.penerimaanLainnyaRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                        Belum ada data transaksi dari modul <strong>Penerimaan Lainnya</strong> untuk{' '}
                        <strong>{kasDisplayLabel}</strong> pada tanggal{' '}
                        <strong>{tglDisplayLabel}</strong>.
                      </td>
                    </tr>
                  ) : (
                    summary.penerimaanLainnyaRows.map((row, idx) => (
                      <tr
                        key={row.id || idx}
                        className={
                          idx % 2 === 1
                            ? 'bg-slate-50/50 hover:bg-blue-50/35'
                            : 'bg-white hover:bg-blue-50/35'
                        }
                      >
                        <td className="px-3 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {formatDateDDMMYYYY(row.tglSetor)}
                        </td>
                        <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                          {row.keterangan || '-'}
                        </td>
                        <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                          {formatNominal(row.tunai)}
                        </td>
                        <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                          {formatNominal(row.transfer)}
                        </td>
                        <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-900">
                          {formatNominal(row.cek)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                          {row.kas || '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900 text-xs sm:text-[13px]">
                  <tr>
                    <td colSpan={3} className="px-3 py-2.5 text-right border-r border-slate-200">
                      Total Penerimaan Lainnya ({summary.penerimaanLainnyaRows.length} Transaksi)
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penerimaanLainnyaTunai)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penerimaanLainnyaTransfer)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(summary.penerimaanLainnyaCek)}
                    </td>
                    <td className="px-3 py-2.5" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Tab 4: Pengeluaran */}
          <div
            className={
              activeTab === 'pengeluaran'
                ? 'block'
                : summary.pengeluaranRows.length > 0
                  ? 'hidden print:block print:border-t print:border-slate-300'
                  : 'hidden'
            }
          >
            <div className="hidden print:block px-3 py-2 bg-slate-100 text-xs font-bold text-slate-900 border-b border-slate-300">
              Rincian Pengeluaran ({summary.pengeluaranRows.length} transaksi)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse min-w-[600px] print:min-w-0">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="text-xs font-semibold">
                    <th className="px-3 py-2.5 text-center border-r border-slate-200 w-10">No</th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                      Tgl Setor
                    </th>
                    <th className="px-3 py-2.5 text-left border-r border-slate-200">
                      Keterangan
                    </th>
                    <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-40">
                      Jumlah
                    </th>
                    <th className="px-3 py-2.5 text-left whitespace-nowrap w-24">
                      Kas
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[13px]">
                  {summary.pengeluaranRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                        Belum ada data transaksi dari modul <strong>Pengeluaran</strong> untuk{' '}
                        <strong>{kasDisplayLabel}</strong> pada tanggal{' '}
                        <strong>{tglDisplayLabel}</strong>.
                      </td>
                    </tr>
                  ) : (
                    summary.pengeluaranRows.map((row, idx) => (
                      <tr
                        key={row.id || idx}
                        className={
                          idx % 2 === 1
                            ? 'bg-slate-50/50 hover:bg-blue-50/35'
                            : 'bg-white hover:bg-blue-50/35'
                        }
                      >
                        <td className="px-3 py-2 text-center border-r border-slate-200 font-mono tabular-nums text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {formatDateDDMMYYYY(row.tglSetor)}
                        </td>
                        <td className="px-3 py-2 border-r border-slate-200 font-medium text-slate-900">
                          {row.keterangan || '-'}
                        </td>
                        <td className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-semibold text-red-700">
                          {formatNominal(row.jumlah)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                          {row.kas || '-'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900 text-xs sm:text-[13px]">
                  <tr>
                    <td colSpan={3} className="px-3 py-2.5 text-right border-r border-slate-200">
                      Total Pengeluaran ({summary.pengeluaranRows.length} Transaksi)
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap text-red-700">
                      {formatNominal(summary.pengeluaran)}
                    </td>
                    <td className="px-3 py-2.5" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
