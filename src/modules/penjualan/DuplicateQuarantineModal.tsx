import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CopyPlus,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { QuarantinedDuplicateItem } from '../../utils/excelPenjualan';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface DuplicateQuarantineModalProps {
  quarantinedItems: QuarantinedDuplicateItem[];
  fileName: string;
  savedValidCount: number;
  onApproveOverwrite: (selected: QuarantinedDuplicateItem[]) => void;
  onApproveAppend: (selected: QuarantinedDuplicateItem[]) => void;
  onRejectRemaining: () => void;
}

export function DuplicateQuarantineModal({
  quarantinedItems,
  fileName,
  savedValidCount,
  onApproveOverwrite,
  onApproveAppend,
  onRejectRemaining,
}: DuplicateQuarantineModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  // Prune any selection IDs that are no longer in quarantinedItems
  useEffect(() => {
    const validSet = new Set(quarantinedItems.map((q) => q.quarantineId));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validSet.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [quarantinedItems]);

  const allSelected =
    quarantinedItems.length > 0 && selectedIds.size === quarantinedItems.length;

  const selectedItems = useMemo(
    () => quarantinedItems.filter((item) => selectedIds.has(item.quarantineId)),
    [quarantinedItems, selectedIds]
  );

  const selectedTotalNominal = useMemo(
    () => selectedItems.reduce((sum, item) => sum + (Number(item.incoming.jumlah) || 0), 0),
    [selectedItems]
  );

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(quarantinedItems.map((item) => item.quarantineId)));
    }
  };

  const handleToggleRow = (quarantineId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(quarantineId)) next.delete(quarantineId);
      else next.add(quarantineId);
      return next;
    });
  };

  if (quarantinedItems.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quarantine-duplicate-title"
    >
      <div className="bg-white border border-amber-300 rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300">
                <ShieldAlert className="w-3.5 h-3.5" />
                Karantina Duplikat No Faktur
              </span>
              {savedValidCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {savedValidCount} Faktur Valid Sudah Tersimpan
                </span>
              )}
            </div>

            <h3
              id="quarantine-duplicate-title"
              className="text-base font-bold text-slate-900 tracking-tight"
            >
              Faktur Dobel Ditolak Sementara ({quarantinedItems.length} Faktur)
            </h3>

            <p className="text-xs text-slate-700 leading-relaxed">
              Ditemukan <strong>{quarantinedItems.length} No Faktur</strong> yang sudah terdaftar
              (dobel) dari sumber <span className="font-mono font-semibold">{fileName}</span> dan{' '}
              <strong>ditahan sementara</strong> agar tidak merusak data. Bandingkan data import vs
              data lama di bawah, centang faktur yang ingin disetujui, lalu pilih tindakan.
            </p>
          </div>

          <button
            type="button"
            onClick={onRejectRemaining}
            aria-label="Tutup dan abaikan faktur dobel"
            title="Abaikan / Tetap Tolak semua faktur dobel tersisa"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-amber-800 hover:bg-amber-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Selection Toolbar */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <input
                type="checkbox"
                checked={allSelected}
                onChange={handleToggleAll}
                onClick={(e) => e.stopPropagation()}
                aria-label="Pilih semua faktur dobel"
                className="accent-blue-700 cursor-pointer"
              />
              {allSelected ? 'Batal Pilih Semua' : 'Pilih Semua'}
            </button>

            <span className="text-slate-600 tabular-nums">
              <strong className="text-slate-900">{selectedItems.length}</strong> dari{' '}
              <strong>{quarantinedItems.length}</strong> faktur dipilih
              {selectedItems.length > 0 && (
                <>
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  Total Import Dipilih:{' '}
                  <strong className="font-mono text-slate-900">
                    Rp {formatNominal(selectedTotalNominal)}
                  </strong>
                </>
              )}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 text-[11px] text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Baris yang tidak dicentang tidak akan diimport hingga Anda setujui.</span>
          </div>
        </div>

        {/* Comparison Table */}
        <div className="flex-1 min-h-[260px] overflow-auto bg-white">
          <table className="w-full text-xs border-collapse min-w-[1040px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="font-semibold">
                <th className="px-3 py-2.5 text-center border-r border-slate-200 w-12">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={handleToggleAll}
                    aria-label="Pilih semua baris"
                    className="accent-blue-700 cursor-pointer"
                  />
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  Tgl Faktur (Import vs Lama)
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 min-w-[210px]">
                  Nama Toko (Import vs Lama)
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-44">
                  Nominal / Jumlah (Import vs Lama)
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap w-48">
                  Keterangan Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {quarantinedItems.map((item, idx) => {
                const isSelected = selectedIds.has(item.quarantineId);
                const inc = item.incoming;
                const old = item.existing;

                const divChanged =
                  (inc.divisi || '').trim().toLowerCase() !==
                  (old.divisi || '').trim().toLowerCase();
                const dateChanged = (inc.tglFaktur || '') !== (old.tglFaktur || '');
                const storeChanged =
                  (inc.namaToko || '').trim().toLowerCase() !==
                  (old.namaToko || '').trim().toLowerCase();
                const amountDelta = (Number(inc.jumlah) || 0) - (Number(old.jumlah) || 0);
                const amountChanged = amountDelta !== 0;

                return (
                  <tr
                    key={item.quarantineId}
                    onClick={() => handleToggleRow(item.quarantineId)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/75 hover:bg-blue-100/60'
                        : idx % 2 === 1
                          ? 'bg-slate-50/50 hover:bg-amber-50/40'
                          : 'bg-white hover:bg-amber-50/40'
                    }`}
                  >
                    {/* Checkbox */}
                    <td
                      className="px-3 py-2.5 text-center border-r border-slate-200 align-top"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleRow(item.quarantineId)}
                        aria-label={`Pilih faktur ${inc.noFaktur}`}
                        className="mt-0.5 accent-blue-700 cursor-pointer"
                      />
                    </td>

                    {/* No Faktur */}
                    <td className="px-3 py-2.5 border-r border-slate-200 align-top whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">{inc.noFaktur}</div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        Rekap: {inc.noRekap || '-'}
                      </div>
                    </td>

                    {/* Divisi */}
                    <td className="px-3 py-2.5 border-r border-slate-200 align-top whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{inc.divisi || '-'}</div>
                      {divChanged ? (
                        <div className="text-[11px] text-amber-800 mt-0.5">
                          Lama: <span className="font-semibold">{old.divisi || '-'}</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400 mt-0.5">Sama</div>
                      )}
                    </td>

                    {/* Tgl Faktur (Import vs Lama) */}
                    <td className="px-3 py-2.5 border-r border-slate-200 align-top whitespace-nowrap font-mono tabular-nums">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-sans font-bold uppercase text-blue-700">
                          Import
                        </span>
                        <span className="font-semibold text-slate-900">
                          {formatDateDDMMYYYY(inc.tglFaktur)}
                        </span>
                      </div>
                      <div
                        className={`flex items-center gap-1.5 mt-0.5 ${
                          dateChanged ? 'text-amber-800 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        <span className="text-[10px] font-sans font-semibold uppercase text-slate-500">
                          Lama
                        </span>
                        <span>{formatDateDDMMYYYY(old.tglFaktur)}</span>
                      </div>
                    </td>

                    {/* Nama Toko (Import vs Lama) */}
                    <td className="px-3 py-2.5 border-r border-slate-200 align-top">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[10px] font-bold uppercase text-blue-700 shrink-0">
                          Import
                        </span>
                        <span className="font-semibold text-slate-900">{inc.namaToko || '-'}</span>
                      </div>
                      <div
                        className={`flex items-baseline gap-1.5 mt-0.5 ${
                          storeChanged ? 'text-amber-800 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        <span className="text-[10px] font-semibold uppercase text-slate-500 shrink-0">
                          Lama
                        </span>
                        <span>{old.namaToko || '-'}</span>
                      </div>
                    </td>

                    {/* Nominal / Jumlah (Import vs Lama) */}
                    <td className="px-3 py-2.5 border-r border-slate-200 align-top text-right whitespace-nowrap font-mono tabular-nums">
                      <div className="flex items-center justify-end gap-1.5">
                        <span className="text-[10px] font-sans font-bold uppercase text-blue-700">
                          Import
                        </span>
                        <span className="font-bold text-slate-900">
                          Rp {formatNominal(inc.jumlah)}
                        </span>
                      </div>
                      <div
                        className={`flex items-center justify-end gap-1.5 mt-0.5 ${
                          amountChanged ? 'text-amber-800 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        <span className="text-[10px] font-sans font-semibold uppercase text-slate-500">
                          Lama
                        </span>
                        <span>Rp {formatNominal(old.jumlah)}</span>
                      </div>
                      {amountChanged && (
                        <div
                          className={`text-[10px] font-semibold mt-0.5 ${
                            amountDelta > 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          Selisih: {amountDelta > 0 ? '+' : ''}
                          {formatNominal(amountDelta)}
                        </div>
                      )}
                    </td>

                    {/* Keterangan Status */}
                    <td className="px-3 py-2.5 align-top whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          item.reason === 'database'
                            ? 'bg-red-50 text-red-800 border-red-200'
                            : item.reason === 'intra_file'
                              ? 'bg-amber-50 text-amber-900 border-amber-300'
                              : 'bg-rose-100 text-rose-900 border-rose-300'
                        }`}
                      >
                        {item.statusLabel}
                      </span>
                      {!divChanged && !dateChanged && !storeChanged && !amountChanged ? (
                        <div className="text-[11px] text-slate-500 mt-1">
                          Identik dengan data lama
                        </div>
                      ) : (
                        <div className="text-[11px] text-amber-800 font-medium mt-1">
                          Ada perbedaan isi data
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer with 3 Explicit Action Options */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onRejectRemaining}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <XCircle className="w-4 h-4 shrink-0" />
            Abaikan / Tetap Tolak ({quarantinedItems.length})
          </button>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              disabled={selectedItems.length === 0}
              onClick={() => onApproveAppend(selectedItems)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed border border-indigo-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <CopyPlus className="w-4 h-4 shrink-0" />
              Agree & Import Sebagai Baris Baru (Izinkan Dobel)
              {selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
            </button>

            <button
              type="button"
              disabled={selectedItems.length === 0}
              onClick={() => onApproveOverwrite(selectedItems)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              Agree & Import Terpilih (Timpa / Update Data Lama)
              {selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
