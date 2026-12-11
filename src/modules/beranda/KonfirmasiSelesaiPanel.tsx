import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  History,
  RotateCcw,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  buildKonfirmasiSelesaiDashboardData,
  ConfirmedHistoryItem,
  KonfirmasiEntityType,
  PendingFakturMenyusulQueueItem,
  PendingPenjualanQueueItem,
  PendingTandaTerimaQueueItem,
  setDeliveryConfirmedSelesai,
  setPenjualanConfirmedSelesai,
  setTandaTerimaConfirmedSelesai,
} from '../../services/konfirmasiSelesaiService';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface KonfirmasiSelesaiPanelProps {
  refreshTick: number;
  onDataChanged: () => void;
  onNotify: (message: string) => void;
}

type PanelTab = 'pending' | 'history';
type HistoryFilterType = 'all' | KonfirmasiEntityType;

function formatTimestampShort(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return formatDateDDMMYYYY(iso);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function KonfirmasiSelesaiPanel({
  refreshTick,
  onDataChanged,
  onNotify,
}: KonfirmasiSelesaiPanelProps) {
  const { session, canEditOperational } = useAuth();
  const [activeTab, setActiveTab] = useState<PanelTab>('pending');
  const [historySearch, setHistorySearch] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<HistoryFilterType>('all');
  const [localTick, setLocalTick] = useState(0);
  const [undoTarget, setUndoTarget] = useState<ConfirmedHistoryItem | null>(null);
  const [showAllTT, setShowAllTT] = useState(false);
  const [showAllReady, setShowAllReady] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const data = useMemo(
    () => buildKonfirmasiSelesaiDashboardData(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshTick, localTick]
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return data.confirmedHistory.filter((item) => {
      if (historyTypeFilter !== 'all' && item.entityType !== historyTypeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.noFaktur.toLowerCase().includes(q) ||
        item.referensi.toLowerCase().includes(q) ||
        item.namaToko.toLowerCase().includes(q) ||
        item.divisi.toLowerCase().includes(q) ||
        item.confirmedSelesaiBy.toLowerCase().includes(q) ||
        item.detailNote.toLowerCase().includes(q)
      );
    });
  }, [data.confirmedHistory, historySearch, historyTypeFilter]);

  if (!canEditOperational) return null;

  const triggerReload = () => {
    setLocalTick((t) => t + 1);
    onDataChanged();
  };

  const handleConfirmTT = (entry: PendingTandaTerimaQueueItem) => {
    const { target } = setTandaTerimaConfirmedSelesai({
      tandaTerimaId: entry.item.id,
      confirmed: true,
      actor: session,
    });
    triggerReload();
    if (target) {
      onNotify(
        `Tanda Terima ${target.noTandaTerima} (${target.noFaktur}) dikonfirmasi Selesai & nomor faktur dikunci.`
      );
    }
  };

  const handleConfirmFakturMenyusul = (entry: PendingFakturMenyusulQueueItem) => {
    const { target } = setDeliveryConfirmedSelesai({
      deliveryId: entry.item.id,
      confirmed: true,
      actor: session,
    });
    triggerReload();
    if (target) {
      onNotify(
        `Faktur Menyusul ${target.noFaktur} (${target.namaToko}) dikonfirmasi Selesai & nomor faktur dikunci.`
      );
    }
  };

  const handleConfirmPenjualan = (entry: PendingPenjualanQueueItem) => {
    const { target } = setPenjualanConfirmedSelesai({
      penjualanId: entry.item.id,
      confirmed: true,
      actor: session,
      totalTT: entry.totalAllocatedTT,
    });
    triggerReload();
    if (target) {
      onNotify(
        `Faktur Penjualan ${target.noFaktur} (${target.namaToko}) dikonfirmasi Selesai & nomor faktur dikunci.`
      );
    }
  };

  const handleConfirmUndo = () => {
    if (!undoTarget) return;
    const item = undoTarget;

    if (item.entityType === 'tanda-terima') {
      setTandaTerimaConfirmedSelesai({
        tandaTerimaId: item.id,
        confirmed: false,
        actor: session,
      });
    } else if (item.entityType === 'faktur-menyusul') {
      setDeliveryConfirmedSelesai({
        deliveryId: item.id,
        confirmed: false,
        actor: session,
      });
    } else {
      setPenjualanConfirmedSelesai({
        penjualanId: item.id,
        confirmed: false,
        actor: session,
      });
    }

    setUndoTarget(null);
    triggerReload();
    onNotify(
      `Status Selesai untuk ${item.noFaktur} (${item.namaToko}) dibatalkan → Aktif / Berjalan. Nomor faktur kembali dibuka.`
    );
  };

  const readySectionCount = data.pendingFakturMenyusul.length + data.pendingPenjualan.length;
  const visibleTT = showAllTT ? data.pendingTandaTerima : data.pendingTandaTerima.slice(0, 15);
  const combinedReadyRows: Array<
    | { kind: 'faktur-menyusul'; entry: PendingFakturMenyusulQueueItem }
    | { kind: 'penjualan'; entry: PendingPenjualanQueueItem }
  > = [
    ...data.pendingFakturMenyusul.map((entry) => ({
      kind: 'faktur-menyusul' as const,
      entry,
    })),
    ...data.pendingPenjualan.map((entry) => ({
      kind: 'penjualan' as const,
      entry,
    })),
  ];
  const visibleReadyRows = showAllReady ? combinedReadyRows : combinedReadyRows.slice(0, 15);
  const visibleHistoryRows = showAllHistory ? filteredHistory : filteredHistory.slice(0, 20);

  const renderEntityBadge = (type: KonfirmasiEntityType) => {
    if (type === 'tanda-terima') {
      return (
        <span className="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold text-indigo-800 whitespace-nowrap">
          Tanda Terima
        </span>
      );
    }
    if (type === 'faktur-menyusul') {
      return (
        <span className="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-900 whitespace-nowrap">
          Faktur Menyusul (SJ)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-bold text-blue-800 whitespace-nowrap">
        Faktur Penjualan
      </span>
    );
  };

  return (
    <section
      aria-label="Panel Peringatan dan Koreksi Konfirmasi Selesai"
      className="bg-white border border-slate-300 rounded-md overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 border ${
              data.totalPendingCount > 0
                ? 'bg-amber-50 border-amber-300 text-amber-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Peringatan &amp; Koreksi Konfirmasi Selesai
              </h3>
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold tabular-nums border ${
                  data.totalPendingCount > 0
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                }`}
              >
                {data.totalPendingCount > 0 && <AlertTriangle className="w-3 h-3 shrink-0" />}
                Perlu Konfirmasi Selesai ({data.totalPendingCount})
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Konfirmasi manual Tanda Terima, Faktur Menyusul (Delivery), dan Faktur Penjualan
              sebelum nomor faktur dikunci atau dibersihkan saat Tutup Buku Periode.
            </p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="inline-flex items-center gap-1 bg-slate-200/70 p-1 rounded-md border border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('pending')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'pending'
                ? 'bg-white text-slate-900 shadow-2xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 ${
                data.totalPendingCount > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
            />
            Perlu Konfirmasi Selesai
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                data.totalPendingCount > 0
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {data.totalPendingCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-white text-slate-900 shadow-2xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5 text-emerald-700" />
            Riwayat Sudah Dikonfirmasi Selesai
            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums bg-emerald-100 text-emerald-900">
              {data.confirmedHistory.length}
            </span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'pending' ? (
        <div className="p-4 space-y-5">
          {data.totalPendingCount === 0 ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50/50 px-4 py-6 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-1.5" />
              <p className="text-xs font-semibold text-emerald-950">
                Tidak ada dokumen yang menunggu Konfirmasi Selesai
              </p>
              <p className="text-[11px] text-emerald-800/80 mt-0.5">
                Semua Tanda Terima, Faktur Menyusul, dan Faktur Penjualan yang sudah memenuhi
                syarat telah dikonfirmasi.
              </p>
            </div>
          ) : (
            <>
              {/* Section 1: Tanda Terima Perlu Konfirmasi Selesai */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      1. Tanda Terima Perlu Konfirmasi Selesai
                    </h4>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-800 tabular-nums">
                      {data.pendingTandaTerima.length}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Sisa alokasi/tagihan Rp 0 atau melebihi nilai faktur awal, belum dikonfirmasi
                    Selesai
                  </span>
                </div>

                {data.pendingTandaTerima.length === 0 ? (
                  <div className="rounded border border-slate-200 bg-slate-50/60 px-3.5 py-3 text-xs text-slate-500">
                    Tidak ada Tanda Terima yang menunggu konfirmasi selesai.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-md overflow-auto">
                    <table className="w-full text-xs border-collapse min-w-[820px]">
                      <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        <tr className="font-semibold">
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                            No Tanda Terima
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                            No Faktur / Divisi
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200">
                            Nama Toko
                          </th>
                          <th className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap">
                            Faktur vs Manual
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                            Status / Peringatan
                          </th>
                          <th className="px-3 py-2 text-center whitespace-nowrap w-40">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {visibleTT.map((entry) => (
                          <tr
                            key={entry.item.id}
                            className="bg-white hover:bg-blue-50/40 transition-colors"
                          >
                            <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900">
                                {entry.item.noTandaTerima}
                              </div>
                              <div className="text-[10px] font-mono tabular-nums text-slate-500">
                                {formatDateDDMMYYYY(entry.item.tglTandaTerima)}
                              </div>
                            </td>
                            <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900">
                                {entry.item.noFaktur}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {entry.item.divisi || '-'} · Rekap {entry.item.noRekap || '-'}
                              </div>
                            </td>
                            <td className="px-3 py-2 border-r border-slate-200">
                              <div className="font-medium text-slate-900">
                                {entry.item.namaToko}
                              </div>
                              {entry.item.keterangan && (
                                <div className="text-[10px] text-slate-500 truncate max-w-[220px]">
                                  {entry.item.keterangan}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="text-slate-600 text-[11px]">
                                Faktur: Rp {formatNominal(entry.jumlahFaktur)}
                              </div>
                              <div className="font-semibold text-slate-900">
                                Manual: Rp {formatNominal(entry.jumlahManual)}
                              </div>
                            </td>
                            <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                              {entry.excessNominal > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                  {entry.reasonLabel}
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                                  {entry.reasonLabel}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleConfirmTT(entry)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                Konfirmasi Selesai
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {data.pendingTandaTerima.length > 15 && (
                      <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-center">
                        <button
                          type="button"
                          onClick={() => setShowAllTT((v) => !v)}
                          className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          {showAllTT
                            ? 'Tampilkan lebih ringkas'
                            : `Tampilkan semua ${data.pendingTandaTerima.length} Tanda Terima`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Section 2: Faktur Menyusul (Delivery) & Faktur Penjualan Siap Selesai */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                      2. Faktur Menyusul (Delivery) &amp; Faktur Penjualan Siap Selesai
                    </h4>
                    <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-800 tabular-nums">
                      {readySectionCount}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Faktur Menyusul yang sudah tertaut &amp; Faktur Penjualan yang siap dikunci
                    Selesai
                  </span>
                </div>

                {combinedReadyRows.length === 0 ? (
                  <div className="rounded border border-slate-200 bg-slate-50/60 px-3.5 py-3 text-xs text-slate-500">
                    Tidak ada Faktur Menyusul atau Faktur Penjualan yang menunggu konfirmasi
                    selesai.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-md overflow-auto">
                    <table className="w-full text-xs border-collapse min-w-[820px]">
                      <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                        <tr className="font-semibold">
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap w-36">
                            Jenis
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                            No Faktur / Ref
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200">
                            Nama Toko / Divisi
                          </th>
                          <th className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap">
                            Nominal
                          </th>
                          <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                            Status Kesiapan
                          </th>
                          <th className="px-3 py-2 text-center whitespace-nowrap w-40">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {visibleReadyRows.map((row) => {
                          if (row.kind === 'faktur-menyusul') {
                            const { item, sjLabel, isMerged } = row.entry;
                            return (
                              <tr
                                key={`fm-${item.id}`}
                                className="bg-white hover:bg-blue-50/40 transition-colors"
                              >
                                <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                  {renderEntityBadge('faktur-menyusul')}
                                </td>
                                <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                  <div className="font-mono font-semibold text-slate-900">
                                    {item.noFaktur}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500">
                                    {sjLabel ? `SJ: ${sjLabel}` : `Muat ${formatDateDDMMYYYY(item.tglMuat)}`}
                                    {isMerged ? ' · Gabungan' : ''}
                                  </div>
                                </td>
                                <td className="px-3 py-2 border-r border-slate-200">
                                  <div className="font-medium text-slate-900">{item.namaToko}</div>
                                  <div className="text-[10px] text-slate-500">
                                    {item.divisi || '-'} · PIC {item.pic} · {item.dTeam}
                                  </div>
                                </td>
                                <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                  Rp {formatNominal(item.jumlah)}
                                </td>
                                <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                  <span className="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                    Tertaut ke Faktur Resmi · Belum Selesai
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmFakturMenyusul(row.entry)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    Konfirmasi Selesai
                                  </button>
                                </td>
                              </tr>
                            );
                          }

                          const entry = row.entry;
                          return (
                            <tr
                              key={`penj-${entry.item.id}`}
                              className="bg-white hover:bg-blue-50/40 transition-colors"
                            >
                              <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                {renderEntityBadge('penjualan')}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                <div className="font-mono font-semibold text-slate-900">
                                  {entry.item.noFaktur}
                                </div>
                                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                                  {formatDateDDMMYYYY(entry.item.tglFaktur)} · Rekap{' '}
                                  {entry.item.noRekap || '-'}
                                </div>
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200">
                                <div className="font-medium text-slate-900">
                                  {entry.item.namaToko}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {entry.item.divisi || '-'}
                                  {entry.ttTotalCount > 0
                                    ? ` · TT ${entry.ttConfirmedCount}/${entry.ttTotalCount} Selesai`
                                    : ''}
                                  {entry.fmTotalCount > 0
                                    ? ` · SJ ${entry.fmConfirmedCount}/${entry.fmTotalCount} Selesai`
                                    : ''}
                                </div>
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums whitespace-nowrap">
                                <div className="font-semibold text-slate-900">
                                  Rp {formatNominal(entry.item.jumlah)}
                                </div>
                                {entry.totalAllocatedTT > 0 && (
                                  <div className="text-[10px] text-slate-500">
                                    TT: Rp {formatNominal(entry.totalAllocatedTT)}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                                {entry.allChildrenConfirmed ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                                    <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-700" />
                                    {entry.readinessLabel}
                                  </span>
                                ) : entry.excessNominal > 0 ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                    <AlertTriangle className="w-3 h-3 shrink-0 text-amber-700" />
                                    {entry.readinessLabel}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                                    {entry.readinessLabel}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmPenjualan(entry)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  Konfirmasi Selesai
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {combinedReadyRows.length > 15 && (
                      <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-center">
                        <button
                          type="button"
                          onClick={() => setShowAllReady((v) => !v)}
                          className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          {showAllReady
                            ? 'Tampilkan lebih ringkas'
                            : `Tampilkan semua ${combinedReadyRows.length} item siap selesai`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        /* TAB 2: Riwayat Sudah Dikonfirmasi Selesai (Bisa Edit / Batalkan) */
        <div className="p-4 space-y-3.5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Cari No Faktur, Nama Toko, No TT, SJ, atau Nama Admin..."
                aria-label="Cari riwayat konfirmasi selesai"
                className="w-full pl-8 pr-7 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              {historySearch && (
                <button
                  type="button"
                  onClick={() => setHistorySearch('')}
                  aria-label="Hapus pencarian riwayat"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'tanda-terima', label: 'Tanda Terima' },
                  { id: 'faktur-menyusul', label: 'Faktur Menyusul' },
                  { id: 'penjualan', label: 'Faktur Penjualan' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setHistoryTypeFilter(opt.id)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                    historyTypeFilter === opt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-xs text-slate-500">
              {data.confirmedHistory.length === 0
                ? 'Belum ada Tanda Terima, Faktur Menyusul, atau Faktur Penjualan yang dikonfirmasi Selesai.'
                : 'Tidak ada riwayat konfirmasi selesai yang sesuai dengan kata kunci pencarian.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-md overflow-auto">
              <table className="w-full text-xs border-collapse min-w-[820px]">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  <tr className="font-semibold">
                    <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap w-36">
                      Jenis
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                      No Faktur / Ref
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200">
                      Nama Toko / Divisi
                    </th>
                    <th className="px-3 py-2 text-right border-r border-slate-200 whitespace-nowrap">
                      Nominal
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap">
                      Dikonfirmasi Oleh &amp; Waktu
                    </th>
                    <th className="px-3 py-2 text-center whitespace-nowrap w-40">Koreksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleHistoryRows.map((item) => (
                    <tr
                      key={`${item.entityType}-${item.id}`}
                      className="bg-white hover:bg-slate-50 transition-colors"
                    >
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        {renderEntityBadge(item.entityType)}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {item.noFaktur}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          Ref: {item.referensi}
                        </div>
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200">
                        <div className="font-medium text-slate-900">{item.namaToko}</div>
                        <div className="text-[10px] text-slate-500">
                          {item.divisi} · {item.detailNote}
                        </div>
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        Rp {formatNominal(item.nominal)}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{item.confirmedSelesaiBy}</div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-500">
                          {formatTimestampShort(item.confirmedSelesaiAt)}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setUndoTarget(item)}
                          title="Batalkan status Selesai agar kembali Aktif / Berjalan & buka kunci No Faktur"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 shrink-0" />
                          Batalkan Selesai
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredHistory.length > 20 && (
                <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllHistory((v) => !v)}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    {showAllHistory
                      ? 'Tampilkan lebih ringkas'
                      : `Tampilkan semua ${filteredHistory.length} riwayat`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal Konfirmasi Batalkan Selesai (Undo) */}
      {undoTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="undo-konfirmasi-selesai-title"
        >
          <div className="bg-white border border-slate-300 rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Unlock className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <h3
                    id="undo-konfirmasi-selesai-title"
                    className="text-sm font-bold text-slate-900"
                  >
                    Batalkan Status Selesai?
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Status dokumen akan dikembalikan ke <strong>Aktif / Berjalan</strong> dan nomor
                    faktur dibuka kembali untuk penarikan di Tanda Terima maupun Delivery.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUndoTarget(null)}
                aria-label="Tutup dialog"
                className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Jenis Dokumen</span>
                  {renderEntityBadge(undoTarget.entityType)}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">No Faktur</span>
                  <span className="font-mono font-bold text-slate-900">{undoTarget.noFaktur}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Referensi</span>
                  <span className="font-mono text-slate-800">{undoTarget.referensi}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Nama Toko</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {undoTarget.namaToko}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Nominal</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    Rp {formatNominal(undoTarget.nominal)}
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Pembatalan ini otomatis tercatat di <strong>History Edit (Audit Log)</strong>.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUndoTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmUndo}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Ya, Batalkan Selesai
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
