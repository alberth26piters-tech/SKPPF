import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  History,
  RotateCcw,
  Search,
  Truck,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  buildKonfirmasiSelesaiDashboardData,
  ParentFakturKonfirmasiItem,
  setPenjualanConfirmedSelesai,
} from '../../services/konfirmasiSelesaiService';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface KonfirmasiSelesaiPanelProps {
  refreshTick: number;
  onDataChanged: () => void;
  onNotify: (message: string) => void;
}

type PanelTab = 'pending' | 'history';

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
  const [pendingSearch, setPendingSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [localTick, setLocalTick] = useState(0);
  const [undoTarget, setUndoTarget] = useState<ParentFakturKonfirmasiItem | null>(null);
  const [showAllPending, setShowAllPending] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const data = useMemo(
    () => buildKonfirmasiSelesaiDashboardData(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshTick, localTick]
  );

  const filteredPending = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    if (!q) return data.pendingParentFakturs;
    return data.pendingParentFakturs.filter(
      (item) =>
        item.noFaktur.toLowerCase().includes(q) ||
        item.noRekap.toLowerCase().includes(q) ||
        item.namaToko.toLowerCase().includes(q) ||
        item.divisi.toLowerCase().includes(q) ||
        item.ringkasanTautan.toLowerCase().includes(q) ||
        item.sjLabels.some((sj) => sj.toLowerCase().includes(q))
    );
  }, [data.pendingParentFakturs, pendingSearch]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return data.confirmedParentFakturs;
    return data.confirmedParentFakturs.filter(
      (item) =>
        item.noFaktur.toLowerCase().includes(q) ||
        item.noRekap.toLowerCase().includes(q) ||
        item.namaToko.toLowerCase().includes(q) ||
        item.divisi.toLowerCase().includes(q) ||
        item.confirmedSelesaiBy.toLowerCase().includes(q) ||
        item.ringkasanTautan.toLowerCase().includes(q)
    );
  }, [data.confirmedParentFakturs, historySearch]);

  if (!canEditOperational) return null;

  const triggerReload = () => {
    setLocalTick((t) => t + 1);
    onDataChanged();
  };

  const handleConfirmParentFaktur = (entry: ParentFakturKonfirmasiItem) => {
    const { target } = setPenjualanConfirmedSelesai({
      penjualanId: entry.penjualan.id,
      confirmed: true,
      actor: session,
      totalTT: entry.ttTotalManual,
      ringkasanTautan: entry.ringkasanTautan,
      lockTandaTerima: entry.ttCount > 0 || entry.triggeredByTT,
      lockFakturMenyusul: entry.sjCount > 0 || entry.triggeredByFM,
    });
    triggerReload();
    if (target) {
      const lockScope =
        entry.sjCount > 0 && entry.ttCount > 0
          ? 'penarikan Tanda Terima baru & penautan Faktur Menyusul baru'
          : entry.sjCount > 0
            ? 'penautan Faktur Menyusul (Delivery) baru'
            : 'pembuatan Tanda Terima baru (tetap dapat ditarik ke Pengantaran / Delivery)';
      onNotify(
        `Nomor Induk ${target.noFaktur} (${target.namaToko}) dikonfirmasi Selesai & dikunci dari ${lockScope}.`
      );
    }
  };

  const handleConfirmUndo = () => {
    if (!undoTarget) return;
    const item = undoTarget;
    setPenjualanConfirmedSelesai({
      penjualanId: item.penjualan.id,
      confirmed: false,
      actor: session,
      totalTT: item.ttTotalManual,
      ringkasanTautan: item.ringkasanTautan,
    });
    setUndoTarget(null);
    triggerReload();
    onNotify(
      `Status Selesai untuk Nomor Induk ${item.noFaktur} (${item.namaToko}) dibatalkan → Aktif / Berjalan. Nomor faktur kembali dibuka.`
    );
  };

  const visiblePendingRows = showAllPending ? filteredPending : filteredPending.slice(0, 20);
  const visibleHistoryRows = showAllHistory ? filteredHistory : filteredHistory.slice(0, 20);

  const renderRingkasanTautan = (entry: ParentFakturKonfirmasiItem) => (
    <div className="space-y-1">
      {entry.ttCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-semibold text-indigo-900">
            <FileText className="w-3 h-3 shrink-0 text-indigo-700" />
            {entry.ttCount} Tanda Terima
          </span>
          <span className="text-[11px] font-mono tabular-nums text-slate-700">
            Total Manual:{' '}
            <strong className="text-slate-900">Rp {formatNominal(entry.ttTotalManual)}</strong> vs
            Faktur:{' '}
            <strong className="text-slate-900">Rp {formatNominal(entry.nilaiFaktur)}</strong>
          </span>
          {entry.ttExcessNominal > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 tabular-nums">
              <AlertTriangle className="w-2.5 h-2.5 shrink-0 text-amber-700" />
              +Rp {formatNominal(entry.ttExcessNominal)}
            </span>
          )}
        </div>
      )}

      {entry.sjCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
            <Truck className="w-3 h-3 shrink-0 text-amber-700" />
            {entry.sjCount} SJ Tertaut
          </span>
          {entry.sjLabels.length > 0 && (
            <span className="text-[11px] font-mono text-slate-600">
              SJ: {entry.sjLabels.slice(0, 3).join(', ')}
              {entry.sjLabels.length > 3 ? ` (+${entry.sjLabels.length - 3})` : ''}
            </span>
          )}
          {entry.ttCount === 0 && (
            <span className="text-[11px] font-mono tabular-nums text-slate-600">
              · Faktur Rp {formatNominal(entry.nilaiFaktur)}
            </span>
          )}
        </div>
      )}

      {entry.ttCount === 0 && entry.sjCount === 0 && (
        <span className="text-[11px] text-slate-600 font-mono tabular-nums">
          Faktur Induk · Rp {formatNominal(entry.nilaiFaktur)}
        </span>
      )}
    </div>
  );

  return (
    <section
      aria-label="Panel Peringatan dan Koreksi Konfirmasi Selesai Nomor Induk"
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
                Peringatan &amp; Koreksi Konfirmasi Selesai (Per Nomor Induk)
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
              Kontrol terpusat per <strong>No Faktur Induk</strong> untuk faktur yang alokasi Tanda
              Terimanya sudah mencapai <strong>Sisa Alokasi &le; Rp 0</strong> (pas maupun lebih)
              tetapi belum dicentang <strong>Selesai</strong>, serta faktur susulan dari Surat Jalan.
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
            Sudah Dikonfirmasi Selesai
            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums bg-emerald-100 text-emerald-900">
              {data.confirmedParentFakturs.length}
            </span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'pending' ? (
        <div className="p-4 space-y-3.5">
          {data.pendingParentFakturs.length === 0 ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50/50 px-4 py-6 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-1.5" />
              <p className="text-xs font-semibold text-emerald-950">
                Tidak ada Nomor Induk yang menunggu Konfirmasi Selesai
              </p>
              <p className="text-[11px] text-emerald-800/80 mt-0.5">
                Semua faktur dengan Sisa Alokasi Tanda Terima &le; Rp 0 dan faktur susulan Surat
                Jalan sudah dikonfirmasi Selesai.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={pendingSearch}
                    onChange={(e) => setPendingSearch(e.target.value)}
                    placeholder="Cari No Faktur Induk, Nama Toko, Divisi, atau SJ..."
                    aria-label="Cari nomor induk yang perlu konfirmasi selesai"
                    className="w-full pl-8 pr-7 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                  {pendingSearch && (
                    <button
                      type="button"
                      onClick={() => setPendingSearch('')}
                      aria-label="Hapus pencarian"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  Menampilkan <strong>{filteredPending.length}</strong> dari{' '}
                  <strong>{data.pendingParentFakturs.length}</strong> Nomor Induk siap konfirmasi
                </span>
              </div>

              {filteredPending.length === 0 ? (
                <div className="rounded-md border border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
                  Tidak ada Nomor Induk yang sesuai dengan kata kunci pencarian.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-auto">
                  <table className="w-full text-xs border-collapse min-w-[780px]">
                    <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                      <tr className="font-semibold">
                        <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap w-48">
                          No Faktur Induk &amp; Tgl
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200 w-56">
                          Nama Toko / Divisi
                        </th>
                        <th className="px-3 py-2 text-left border-r border-slate-200">
                          Ringkasan Tautan
                        </th>
                        <th className="px-3 py-2 text-center whitespace-nowrap w-44">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visiblePendingRows.map((entry) => (
                        <tr
                          key={entry.penjualan.id}
                          className="bg-white hover:bg-blue-50/40 transition-colors"
                        >
                          <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                            <div className="font-mono font-bold text-slate-900">
                              {entry.noFaktur}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                              {formatDateDDMMYYYY(entry.tglFaktur)} · Rekap {entry.noRekap}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 border-r border-slate-200">
                            <div className="font-semibold text-slate-900">{entry.namaToko}</div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              Divisi: {entry.divisi}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 border-r border-slate-200">
                            {renderRingkasanTautan(entry)}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleConfirmParentFaktur(entry)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Konfirmasi Selesai
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredPending.length > 20 && (
                    <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllPending((v) => !v)}
                        className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        {showAllPending
                          ? 'Tampilkan lebih ringkas'
                          : `Tampilkan semua ${filteredPending.length} Nomor Induk`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        /* TAB 2: Riwayat Sudah Dikonfirmasi Selesai (Bisa Edit / Batalkan) */
        <div className="p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Cari No Faktur Induk, Nama Toko, Divisi, atau Admin..."
                aria-label="Cari riwayat nomor induk yang sudah dikonfirmasi selesai"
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
            <span className="text-[11px] text-slate-500">
              Total <strong>{filteredHistory.length}</strong> Nomor Induk sudah dikonfirmasi
              Selesai
            </span>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-xs text-slate-500">
              {data.confirmedParentFakturs.length === 0
                ? 'Belum ada Nomor Induk Faktur yang dikonfirmasi Selesai.'
                : 'Tidak ada riwayat konfirmasi selesai yang sesuai dengan kata kunci pencarian.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-md overflow-auto">
              <table className="w-full text-xs border-collapse min-w-[820px]">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-200">
                  <tr className="font-semibold">
                    <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap w-48">
                      No Faktur Induk &amp; Tgl
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200 w-52">
                      Nama Toko / Divisi
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200">
                      Ringkasan Tautan
                    </th>
                    <th className="px-3 py-2 text-left border-r border-slate-200 whitespace-nowrap w-44">
                      Dikonfirmasi Oleh &amp; Waktu
                    </th>
                    <th className="px-3 py-2 text-center whitespace-nowrap w-40">Koreksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleHistoryRows.map((entry) => (
                    <tr
                      key={entry.penjualan.id}
                      className="bg-white hover:bg-slate-50 transition-colors"
                    >
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">{entry.noFaktur}</div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                          {formatDateDDMMYYYY(entry.tglFaktur)} · Rekap {entry.noRekap}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200">
                        <div className="font-semibold text-slate-900">{entry.namaToko}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Divisi: {entry.divisi}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200">
                        {renderRingkasanTautan(entry)}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        <div className="font-medium text-slate-800">
                          {entry.confirmedSelesaiBy}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-500">
                          {formatTimestampShort(entry.confirmedSelesaiAt)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setUndoTarget(entry)}
                          title="Batalkan status Selesai agar kembali Aktif / Berjalan & buka kunci No Faktur Induk"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors cursor-pointer"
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
                      : `Tampilkan semua ${filteredHistory.length} Nomor Induk`}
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
                    Batalkan Status Selesai Nomor Induk?
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Status Nomor Induk akan dikembalikan ke <strong>Aktif / Berjalan</strong> (
                    <code>isConfirmedSelesai: false</code>) dan kembali terbuka di daftar penarikan
                    Tanda Terima maupun Faktur Menyusul (Delivery).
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
                  <span className="text-slate-500">No Faktur Induk</span>
                  <span className="font-mono font-bold text-slate-900">{undoTarget.noFaktur}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Tanggal Faktur</span>
                  <span className="font-mono text-slate-800">
                    {formatDateDDMMYYYY(undoTarget.tglFaktur)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Nama Toko / Divisi</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {undoTarget.namaToko} ({undoTarget.divisi})
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Nilai Faktur</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    Rp {formatNominal(undoTarget.nilaiFaktur)}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-slate-200">
                  <span className="text-slate-500 block mb-0.5">Ringkasan Tautan</span>
                  <span className="text-slate-800 font-medium">{undoTarget.ringkasanTautan}</span>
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
