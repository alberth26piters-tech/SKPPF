import { useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Award,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  LayoutDashboard,
  RefreshCw,
  ShieldAlert,
  Truck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadCutoffAuditDate, saveCutoffAuditDate } from '../../data/auditStorage';
import { MenuKey } from '../../types/navigation';
import { buildBerandaSummary } from '../../utils/berandaAudit';
import { exportOverdueDeliveryToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { AuditNomorModal } from './AuditNomorModal';
import { KonfirmasiSelesaiPanel } from './KonfirmasiSelesaiPanel';
import { KpiDTeamSection } from './KpiDTeamSection';

type BerandaTab = 'monitoring' | 'kpi-dteam';

interface BerandaModuleProps {
  onNavigateMenu: (menu: MenuKey) => void;
  onFollowUpPending: (noFaktur: string) => void;
  onProcessSetoranDelivery: (groupKey: string) => void;
}

export function BerandaModule({
  onNavigateMenu,
  onFollowUpPending,
  onProcessSetoranDelivery,
}: BerandaModuleProps) {
  const { canEditOperational } = useAuth();
  const [activeTab, setActiveTab] = useState<BerandaTab>('monitoring');
  const [cutoffDate, setCutoffDate] = useState<string>(() => loadCutoffAuditDate());
  const [refreshTick, setRefreshTick] = useState(0);
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [highlightPendingPanel, setHighlightPendingPanel] = useState(false);
  const [highlightDeliveryPanel, setHighlightDeliveryPanel] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const pendingPanelRef = useRef<HTMLElement>(null);
  const deliveryPanelRef = useRef<HTMLElement>(null);

  const summary = useMemo(
    () => buildBerandaSummary(cutoffDate),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cutoffDate, refreshTick]
  );

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  const handleCutoffChange = (nextIso: string) => {
    if (!canEditOperational) return;
    setCutoffDate(nextIso);
    saveCutoffAuditDate(nextIso);
    triggerNotice(
      nextIso
        ? `Cutoff audit nomor urut diubah ke ${formatDateDDMMYYYY(nextIso)}.`
        : 'Cutoff audit dikosongkan (seluruh data Penjualan diperiksa).'
    );
  };

  const handleRefresh = () => {
    setRefreshTick((t) => t + 1);
    triggerNotice('Data monitoring Beranda diperbarui.');
  };

  const handleScrollToPendingOverdue = () => {
    pendingPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHighlightPendingPanel(true);
    window.setTimeout(() => setHighlightPendingPanel(false), 1600);
  };

  const handleScrollToDeliveryOverdue = () => {
    deliveryPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHighlightDeliveryPanel(true);
    window.setTimeout(() => setHighlightDeliveryPanel(false), 1600);
  };

  const handleExportOverdueDelivery = () => {
    if (summary.overdueDeliveryItems.length === 0) return;
    exportOverdueDeliveryToExcel(summary.overdueDeliveryItems);
    triggerNotice(
      `${summary.overdueDeliveryItems.length} data Pengantaran Belum Setoran > 6 Hari berhasil diexport.`
    );
  };

  const activeGapsPreview = useMemo(
    () => summary.auditGaps.filter((g) => g.statusAudit === 'Perlu Dicek'),
    [summary.auditGaps]
  );

  const overdueDeliveryTotals = useMemo(() => {
    return summary.overdueDeliveryItems.reduce(
      (acc, item) => {
        acc.totalMuatan += item.totalMuatan;
        acc.sudahDisetor += item.sudahDisetor;
        acc.sisaBelumSetor += item.sisaBelumSetor;
        return acc;
      },
      { totalMuatan: 0, sudahDisetor: 0, sisaBelumSetor: 0 }
    );
  }, [summary.overdueDeliveryItems]);

  const hasOverdue = summary.overduePendingCount > 0;
  const hasOverdueDelivery = summary.overdueDeliveryCount > 0;
  const hasActiveGaps = summary.activeGapCount > 0;

  return (
    <div className="flex flex-col h-full">
      {/* Header Bar + Quick Cutoff Setting */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0 bg-white">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Beranda</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Pusat Monitoring Faktur Pending, Piutang Kredit &amp; Audit Nomor Urut
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {notice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {notice}
            </span>
          )}

          {/* Quick Cutoff Audit Date Control */}
          <div className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md">
            <CalendarCheck className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <label
              htmlFor="beranda-cutoff-date"
              className="text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              Cutoff Audit:
            </label>
            {canEditOperational ? (
              <>
                <input
                  id="beranda-cutoff-date"
                  type="date"
                  value={cutoffDate}
                  onChange={(e) => handleCutoffChange(e.target.value)}
                  title="Tgl Mulai Audit Nomor Urut (Cutoff Saldo Awal)"
                  className="text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded px-2 py-0.5 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {cutoffDate && (
                  <button
                    type="button"
                    onClick={() => handleCutoffChange('')}
                    title="Kosongkan tanggal cutoff"
                    aria-label="Kosongkan tanggal cutoff"
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            ) : (
              <span className="text-xs font-mono font-semibold text-slate-800 px-1">
                {cutoffDate ? formatDateDDMMYYYY(cutoffDate) : 'Semua Data'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            Refresh
          </button>
        </div>
      </div>

      {/* Tab Bar Beranda: Monitoring & Peringatan | KPI D Team */}
      <div className="px-5 sm:px-6 border-b border-slate-200 bg-slate-50/70 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('monitoring')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'monitoring'
              ? 'border-blue-700 text-blue-800 bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          Monitoring &amp; Peringatan
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('kpi-dteam')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'kpi-dteam'
              ? 'border-blue-700 text-blue-800 bg-white'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
          }`}
        >
          <Award className="w-4 h-4" />
          KPI D Team
        </button>
      </div>

      {/* Main Scrollable Dashboard Content */}
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6 bg-slate-50/40">
        {activeTab === 'kpi-dteam' ? (
          <KpiDTeamSection
            refreshTick={refreshTick}
            onFollowUpPending={onFollowUpPending}
            onNotify={triggerNotice}
          />
        ) : (
          <>
        {/* A. 5 Executive KPI Cards */}
        <section
          aria-label="Ringkasan Indikator Utama"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-3.5"
        >
          {/* KPI 1: Total Faktur Masih Pending */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                Total Faktur Masih Pending
              </span>
              <div className="w-8 h-8 rounded-md bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Clock className="w-4 h-4" />
              </div>
            </div>

            <div className="mt-3">
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
                {summary.totalPendingCount}{' '}
                <span className="text-sm font-semibold text-slate-500 font-sans">Faktur</span>
              </div>
              <div className="text-xs font-mono tabular-nums font-semibold text-slate-700 mt-1">
                Rp {formatNominal(summary.totalPendingNominal)}
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">Status Masih Pending</span>
              <button
                type="button"
                onClick={() => onNavigateMenu('faktur-pending')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                Buka
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* KPI 2: Peringatan Pending > 30 Hari (Kritis) */}
          <div
            className={`rounded-lg p-4 flex flex-col justify-between border ${
              hasOverdue
                ? 'bg-red-50/55 border-red-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span
                className={`text-xs font-semibold uppercase tracking-wide ${
                  hasOverdue ? 'text-red-800' : 'text-slate-600'
                }`}
              >
                Peringatan Pending &gt; 30 Hari
              </span>
              <div
                className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                  hasOverdue
                    ? 'bg-red-100 border-red-300 text-red-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}
              >
                {hasOverdue ? (
                  <AlertOctagon className="w-4 h-4" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </div>
            </div>

            <div className="mt-3">
              <div
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                  hasOverdue ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {summary.overduePendingCount}{' '}
                <span
                  className={`text-sm font-semibold font-sans ${
                    hasOverdue ? 'text-red-600' : 'text-slate-500'
                  }`}
                >
                  Faktur
                </span>
              </div>
              <div
                className={`text-xs font-mono tabular-nums font-semibold mt-1 ${
                  hasOverdue ? 'text-red-800' : 'text-slate-600'
                }`}
              >
                Rp {formatNominal(summary.overduePendingNominal)}
              </div>
            </div>

            <div
              className={`mt-3 pt-2.5 border-t flex items-center justify-between ${
                hasOverdue ? 'border-red-200' : 'border-slate-100'
              }`}
            >
              <span className={`text-[11px] font-medium ${hasOverdue ? 'text-red-700' : 'text-slate-500'}`}>
                {hasOverdue ? 'Kritis — perlu tindak lanjut' : 'Aman (≤ 30 hari)'}
              </span>
              <button
                type="button"
                onClick={handleScrollToPendingOverdue}
                className={`inline-flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                  hasOverdue
                    ? 'text-red-700 hover:text-red-900'
                    : 'text-blue-700 hover:text-blue-800'
                }`}
              >
                Lihat Detail
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* KPI 3: Pengantaran Belum Setor (> 6 Hari) */}
          <div
            className={`rounded-lg p-4 flex flex-col justify-between border ${
              hasOverdueDelivery
                ? 'bg-orange-50/70 border-orange-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span
                className={`text-xs font-semibold uppercase tracking-wide ${
                  hasOverdueDelivery ? 'text-orange-900' : 'text-slate-600'
                }`}
              >
                Pengantaran Belum Setor (&gt; 6 Hari)
              </span>
              <div
                className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                  hasOverdueDelivery
                    ? 'bg-orange-100 border-orange-300 text-orange-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}
              >
                {hasOverdueDelivery ? (
                  <Truck className="w-4 h-4" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </div>
            </div>

            <div className="mt-3">
              <div
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                  hasOverdueDelivery ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {summary.overdueDeliveryCount}{' '}
                <span
                  className={`text-sm font-semibold font-sans ${
                    hasOverdueDelivery ? 'text-orange-800' : 'text-slate-500'
                  }`}
                >
                  Muatan
                </span>
              </div>
              <div
                className={`text-xs font-mono tabular-nums font-semibold mt-1 ${
                  hasOverdueDelivery ? 'text-red-800' : 'text-slate-600'
                }`}
              >
                Rp {formatNominal(summary.overdueDeliveryNominal)}
              </div>
            </div>

            <div
              className={`mt-3 pt-2.5 border-t flex items-center justify-between ${
                hasOverdueDelivery ? 'border-orange-200' : 'border-slate-100'
              }`}
            >
              <span
                className={`text-[11px] font-medium ${
                  hasOverdueDelivery ? 'text-orange-900' : 'text-slate-500'
                }`}
              >
                {hasOverdueDelivery ? 'Lewat batas 6 hari setor' : 'Aman (≤ 6 hari)'}
              </span>
              <button
                type="button"
                onClick={handleScrollToDeliveryOverdue}
                className={`inline-flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                  hasOverdueDelivery
                    ? 'text-orange-800 hover:text-red-800'
                    : 'text-blue-700 hover:text-blue-800'
                }`}
              >
                Lihat Detail
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* KPI 4: Peringatan Nomor Urut Loncat (Rekap / Faktur) */}
          <div
            className={`rounded-lg p-4 flex flex-col justify-between border ${
              hasActiveGaps
                ? 'bg-amber-50/50 border-amber-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span
                className={`text-xs font-semibold uppercase tracking-wide ${
                  hasActiveGaps ? 'text-amber-900' : 'text-slate-600'
                }`}
              >
                Peringatan Nomor Urut Loncat
              </span>
              <div
                className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                  hasActiveGaps
                    ? 'bg-amber-100 border-amber-300 text-amber-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                }`}
              >
                {hasActiveGaps ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </div>
            </div>

            <div className="mt-3">
              <div
                className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                  hasActiveGaps ? 'text-amber-800' : 'text-emerald-700'
                }`}
              >
                {summary.activeGapCount}{' '}
                <span className="text-sm font-semibold text-slate-500 font-sans">Perlu Dicek</span>
              </div>
              <div className="text-xs text-slate-600 mt-1 tabular-nums">
                {summary.activeRekapGapCount} No Rekap
                <span aria-hidden="true" className="mx-1.5">·</span>
                {summary.activeFakturGapCount} No Faktur
              </div>
            </div>

            <div
              className={`mt-3 pt-2.5 border-t flex items-center justify-between ${
                hasActiveGaps ? 'border-amber-200' : 'border-slate-100'
              }`}
            >
              <span className="text-[11px] text-slate-500 tabular-nums">
                {summary.resolvedGapCount} case khusus
              </span>
              <button
                type="button"
                onClick={() => setIsAuditModalOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                Buka
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* KPI 4: Total Piutang / List Kredit Aktif */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
                Total Piutang / Kredit Aktif
              </span>
              <div className="w-8 h-8 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
                <CreditCard className="w-4 h-4" />
              </div>
            </div>

            <div className="mt-3">
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
                {summary.activeKreditCount}{' '}
                <span className="text-sm font-semibold text-slate-500 font-sans">Faktur</span>
              </div>
              <div className="text-xs font-mono tabular-nums font-semibold text-blue-800 mt-1">
                Rp {formatNominal(summary.activeKreditNominal)}
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">Sisa kredit belum lunas</span>
              <button
                type="button"
                onClick={() => onNavigateMenu('list-kredit')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                Buka
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </section>

        {/* A2. Panel 2-Tab: Peringatan & Koreksi Konfirmasi Selesai (Administrator & Admin Staf) */}
        <KonfirmasiSelesaiPanel
          refreshTick={refreshTick}
          onDataChanged={() => setRefreshTick((t) => t + 1)}
          onNotify={triggerNotice}
        />

        {/* B. Panel Peringatan: Pengantaran Belum Setoran > 6 Hari */}
        <section
          ref={deliveryPanelRef}
          aria-labelledby="panel-delivery-overdue-title"
          className={`bg-white border rounded-lg overflow-hidden transition-shadow ${
            highlightDeliveryPanel
              ? 'border-orange-400 ring-2 ring-orange-300/70'
              : hasOverdueDelivery
                ? 'border-orange-300'
                : 'border-slate-200'
          }`}
        >
          <div
            className={`px-4 sm:px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
              hasOverdueDelivery
                ? 'bg-orange-50/80 border-orange-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Truck
                className={`w-4 h-4 shrink-0 ${
                  hasOverdueDelivery ? 'text-orange-700' : 'text-slate-500'
                }`}
              />
              <div>
                <h3
                  id="panel-delivery-overdue-title"
                  className="text-sm font-bold text-slate-900"
                >
                  Pengantaran Belum Setoran &gt; 6 Hari
                </h3>
                <p className="text-xs text-slate-600 tabular-nums">
                  {summary.overdueDeliveryCount} muatan melewati batas 6 hari sejak Tgl Muat
                  {summary.overdueDeliveryCount > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      Sisa Belum Setor{' '}
                      <span className="font-semibold text-red-700">
                        Rp {formatNominal(summary.overdueDeliveryNominal)}
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportOverdueDelivery}
                disabled={summary.overdueDeliveryItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Export
              </button>

              <button
                type="button"
                onClick={() => onNavigateMenu('setoran-pengantaran')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Buka Setoran Pengantaran
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[1040px]">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr className="font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    Tgl Muat
                  </th>
                  <th className="px-3 py-2.5 text-center border-r border-slate-200 whitespace-nowrap w-28">
                    Umur (Hari)
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[130px]">
                    PIC
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    D Team
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-20">
                    Rit
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                    Total Muatan
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                    Sudah Disetor
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                    Sisa Belum Setor
                  </th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap w-36">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-[13px]">
                {summary.overdueDeliveryItems.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-10 text-center text-slate-500">
                      <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto mb-1.5" />
                      <p className="text-sm font-semibold text-slate-800">
                        Tidak ada pengantaran belum setor yang melewati 6 hari.
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Seluruh muatan Delivery yang berumur &gt; 6 hari telah selesai disetorkan.
                      </p>
                    </td>
                  </tr>
                ) : (
                  summary.overdueDeliveryItems.map((item, idx) => (
                    <tr
                      key={item.groupKey}
                      className={`${
                        idx % 2 === 1 ? 'bg-orange-50/25' : 'bg-white'
                      } hover:bg-orange-50/55 transition-colors`}
                    >
                      {/* 1. Tgl Muat */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-800">
                        {item.tglMuat ? formatDateDDMMYYYY(item.tglMuat) : '-'}
                      </td>

                      {/* 2. Umur (Hari) */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded font-mono tabular-nums text-xs font-bold border ${
                            item.umurHari > 14
                              ? 'bg-red-100 border-red-300 text-red-800'
                              : 'bg-orange-100 border-orange-300 text-orange-900'
                          }`}
                        >
                          {item.umurHari} Hari
                        </span>
                      </td>

                      {/* 3. PIC */}
                      <td className="px-3 py-2.5 border-r border-slate-200 font-semibold text-slate-900 whitespace-nowrap">
                        {item.pic}
                        <span className="ml-1.5 text-[11px] font-normal font-mono text-slate-400">
                          ({item.invoiceCount})
                        </span>
                      </td>

                      {/* 4. D Team */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {item.dTeam}
                      </td>

                      {/* 5. Rit */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-700">
                        {item.rit}
                      </td>

                      {/* 6. Divisi */}
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800 font-medium">
                        {item.divisi}
                      </td>

                      {/* 7. Total Muatan */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">
                        {formatNominal(item.totalMuatan)}
                      </td>

                      {/* 8. Sudah Disetor */}
                      <td
                        className={`px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums ${
                          item.sudahDisetor > 0 ? 'text-slate-800 font-medium' : 'text-slate-400'
                        }`}
                      >
                        {formatNominal(item.sudahDisetor)}
                      </td>

                      {/* 9. Sisa Belum Setor */}
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-bold text-red-700">
                        {formatNominal(item.sisaBelumSetor)}
                      </td>

                      {/* 10. Aksi */}
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onProcessSetoranDelivery(item.groupKey)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded transition-colors cursor-pointer"
                        >
                          Proses Setoran
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {summary.overdueDeliveryItems.length > 0 && (
                <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={6} className="px-3 py-2.5 text-right border-r border-slate-200">
                      Total ({summary.overdueDeliveryItems.length} Muatan)
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(overdueDeliveryTotals.totalMuatan)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(overdueDeliveryTotals.sudahDisetor)}
                    </td>
                    <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums text-red-700 whitespace-nowrap">
                      {formatNominal(overdueDeliveryTotals.sisaBelumSetor)}
                    </td>
                    <td className="px-3 py-2.5" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        {/* C. Panel Peringatan: Faktur Pending > 30 Hari */}
        <section
          ref={pendingPanelRef}
          aria-labelledby="panel-pending-overdue-title"
          className={`bg-white border rounded-lg overflow-hidden transition-shadow ${
            highlightPendingPanel
              ? 'border-red-400 ring-2 ring-red-300/70'
              : hasOverdue
                ? 'border-red-200'
                : 'border-slate-200'
          }`}
        >
          <div
            className={`px-4 sm:px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
              hasOverdue
                ? 'bg-red-50/70 border-red-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertOctagon
                className={`w-4 h-4 shrink-0 ${
                  hasOverdue ? 'text-red-700' : 'text-slate-500'
                }`}
              />
              <div>
                <h3
                  id="panel-pending-overdue-title"
                  className="text-sm font-bold text-slate-900"
                >
                  Peringatan Faktur Pending &gt; 30 Hari
                </h3>
                <p className="text-xs text-slate-600 tabular-nums">
                  {summary.overduePendingCount} faktur melewati batas 30 hari
                  {summary.overduePendingCount > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      Total Rp {formatNominal(summary.overduePendingNominal)}
                    </>
                  )}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigateMenu('faktur-pending')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Semua Faktur Pending
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[940px]">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                <tr className="font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                    No Faktur
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Nama Toko
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                    Area
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                    Tgl Setor/Faktur
                  </th>
                  <th className="px-3 py-2.5 text-center border-r border-slate-200 whitespace-nowrap w-36">
                    Umur Pending (Hari)
                  </th>
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                    Jumlah
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Keterangan Pending
                  </th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap w-32">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-[13px]">
                {summary.overduePendingItems.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-10 text-center text-slate-500">
                      <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto mb-1.5" />
                      <p className="text-sm font-semibold text-slate-800">
                        Tidak ada faktur pending yang melewati 30 hari.
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Seluruh faktur berstatus Masih Pending berada di bawah batas umur 30 hari.
                      </p>
                    </td>
                  </tr>
                ) : (
                  summary.overduePendingItems.map((item, idx) => (
                    <tr
                      key={item.key}
                      className={`${
                        idx % 2 === 1 ? 'bg-red-50/20' : 'bg-white'
                      } hover:bg-red-50/45 transition-colors`}
                    >
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {item.divisi}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono font-semibold text-slate-900">
                        {item.noFaktur}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 font-medium text-slate-900">
                        {item.namaToko}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-700">
                        {item.area}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {item.tglReferensi ? formatDateDDMMYYYY(item.tglReferensi) : '-'}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 text-center whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 font-mono tabular-nums text-xs font-bold">
                          {item.umurHari} Hari
                        </span>
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        {formatNominal(item.jumlah)}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 text-slate-700">
                        {item.keteranganPending || '-'}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onFollowUpPending(item.noFaktur)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded transition-colors cursor-pointer"
                        >
                          Tindak Lanjuti
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* C. Panel Peringatan 2: Deteksi Nomor Rekap & Nomor Faktur Loncat */}
        <section
          aria-labelledby="panel-sequence-audit-title"
          className={`bg-white border rounded-lg overflow-hidden ${
            hasActiveGaps ? 'border-amber-300' : 'border-slate-200'
          }`}
        >
          <div
            className={`px-4 sm:px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${
              hasActiveGaps
                ? 'bg-amber-50/70 border-amber-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  hasActiveGaps ? 'text-amber-700' : 'text-slate-500'
                }`}
              />
              <div>
                <h3
                  id="panel-sequence-audit-title"
                  className="text-sm font-bold text-slate-900"
                >
                  Deteksi Nomor Rekap &amp; Nomor Faktur Loncat
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  {cutoffDate
                    ? `Mengevaluasi ${summary.evaluatedPenjualanCount} faktur Penjualan (≥ ${formatDateDDMMYYYY(cutoffDate)}, mengabaikan ${summary.skippedBeforeCutoffCount} data saldo awal sebelum cutoff)`
                    : `Mengevaluasi ${summary.evaluatedPenjualanCount} faktur Penjualan (atur Cutoff Audit di kanan atas atau menu Setup untuk mengabaikan saldo awal lama)`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsAuditModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Buka
            </button>
          </div>

          <div className="p-4 sm:p-5">
            {activeGapsPreview.length === 0 ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-emerald-50/50 border border-emerald-200 rounded-md">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-emerald-900">
                      Urutan Nomor Rekap &amp; Nomor Faktur Terkendali
                    </p>
                    <p className="text-xs text-emerald-800 mt-0.5 tabular-nums">
                      Tidak ditemukan nomor loncat yang belum dikonfirmasi.
                      {summary.resolvedGapCount > 0 &&
                        ` (${summary.resolvedGapCount} item tercatat sebagai Case Khusus / Valid)`}
                    </p>
                  </div>
                </div>

                {summary.resolvedGapCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsAuditModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-md transition-colors whitespace-nowrap self-start sm:self-auto cursor-pointer"
                  >
                    Lihat Riwayat Case Khusus
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table className="w-full text-xs border-collapse min-w-[700px]">
                    <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                      <tr className="font-semibold">
                        <th className="px-3 py-2 text-left border-r border-slate-200 w-28">
                          Jenis
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 w-32">
                          Divisi
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 w-48">
                          Referensi / No Rekap Terkait
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200">
                          Nomor Hilang / Loncat
                        </th>
                        <th className="px-3 py-2 text-left w-36">Status Audit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-[13px]">
                      {activeGapsPreview.slice(0, 6).map((gap, idx) => (
                        <tr
                          key={gap.key}
                          className={idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'}
                        >
                          <td className="px-3 py-2 border-r border-slate-200 font-semibold text-slate-800 whitespace-nowrap">
                            {gap.jenis}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 text-slate-800 whitespace-nowrap">
                            {gap.divisi}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200 font-mono text-xs text-slate-700">
                            {gap.referensiRekap}
                          </td>
                          <td className="px-3 py-2 border-r border-slate-200">
                            <span className="font-mono font-bold text-red-700">
                              {gap.nomorHilang}
                            </span>
                            <span className="ml-2 text-xs text-slate-500">
                              ({gap.rentangKonteks})
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs font-semibold text-red-700 whitespace-nowrap">
                            Perlu Dicek
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span className="tabular-nums">
                    {activeGapsPreview.length > 6
                      ? `Menampilkan 6 dari ${activeGapsPreview.length} nomor loncat yang perlu dicek.`
                      : `Total ${activeGapsPreview.length} nomor loncat perlu dicek.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsAuditModalOpen(true)}
                    className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                  >
                    Buka daftar lengkap &amp; beri keterangan case khusus
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
          </>
        )}
      </div>

      {/* Modal: List Rekap dan Faktur yang Diperingatkan */}
      <AuditNomorModal
        isOpen={isAuditModalOpen}
        onClose={() => setIsAuditModalOpen(false)}
        gaps={summary.auditGaps}
        cutoffDate={cutoffDate}
        onNotesUpdated={() => setRefreshTick((t) => t + 1)}
      />
    </div>
  );
}
