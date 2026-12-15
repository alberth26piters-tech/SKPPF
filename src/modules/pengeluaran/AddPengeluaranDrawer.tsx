import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { useAuth } from '../../context/AuthContext';
import { loadMasterKas } from '../../data/masterDataStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { PengeluaranItem } from '../../types/kasTransaksi';
import {
  filterAllowedKasOptions,
  resolveActiveSettlementWilayah,
} from '../../utils/branchAccess';
import { formatNominal, generateId, getTodayISO } from '../../utils/format';

interface AddPengeluaranDrawerProps {
  open: boolean;
  onClose: () => void;
  onSave: (newItems: PengeluaranItem[]) => void;
}

interface DraftRow {
  tempId: string;
  tglSetor: string;
  keterangan: string;
  jumlah: number;
  kas: string;
}

function createEmptyRow(defaultKas: string): DraftRow {
  return {
    tempId: generateId('pg-row'),
    tglSetor: getTodayISO(),
    keterangan: '',
    jumlah: 0,
    kas: defaultKas,
  };
}

export function AddPengeluaranDrawer({
  open,
  onClose,
  onSave,
}: AddPengeluaranDrawerProps) {
  const { homebaseCabang, allowedOperationalBranches, allowedKasList } = useAuth();
  const [masterKas, setMasterKas] = useState<string[]>([]);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [formError, setFormError] = useState<string>('');
  const firstInputRef = useRef<HTMLInputElement>(null);

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: open,
    onBackgroundRefresh: () => {},
  });

  useEffect(() => {
    if (!open) return;
    const kasList = loadMasterKas();
    setMasterKas(kasList);
    const allowedOptions = filterAllowedKasOptions(kasList, allowedKasList);
    setRows([createEmptyRow(allowedOptions[0] ?? '')]);
    setFormError('');
    markSynced();
    window.setTimeout(() => {
      firstInputRef.current?.focus();
    }, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, markSynced]);

  const allowedKasOptions = useMemo(
    () => filterAllowedKasOptions(masterKas, allowedKasList),
    [masterKas, allowedKasList]
  );

  const handleReloadMaster = () => {
    setMasterKas(loadMasterKas());
    markSynced();
  };

  const totalJumlah = useMemo(
    () => rows.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0),
    [rows]
  );

  const handleFieldChange = <K extends keyof DraftRow>(
    tempId: string,
    field: K,
    value: DraftRow[K]
  ) => {
    setRows((prev) =>
      prev.map((row) => (row.tempId === tempId ? { ...row, [field]: value } : row))
    );
    if (formError) setFormError('');
  };

  const handleAddRow = () => {
    const lastRow = rows[rows.length - 1];
    setRows((prev) => [
      ...prev,
      {
        tempId: generateId('pg-row'),
        tglSetor: lastRow?.tglSetor || getTodayISO(),
        keterangan: '',
        jumlah: 0,
        kas: lastRow?.kas || allowedKasOptions[0] || '',
      },
    ]);
  };

  const handleRemoveRow = (tempId: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.tempId !== tempId));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const lineNo = i + 1;
      if (!row.tglSetor) {
        setFormError(`Baris ${lineNo}: Tgl Setor wajib diisi.`);
        return;
      }
      if (!row.keterangan.trim()) {
        setFormError(`Baris ${lineNo}: Keterangan pengeluaran wajib diisi.`);
        return;
      }
      const jumlah = Math.max(0, Math.round(Number(row.jumlah) || 0));
      if (jumlah <= 0) {
        setFormError(`Baris ${lineNo}: Nominal Jumlah pengeluaran harus lebih dari 0.`);
        return;
      }
      if (!row.kas.trim()) {
        setFormError(`Baris ${lineNo}: Pos Kas sumber dana wajib dipilih.`);
        return;
      }
    }

    const created: PengeluaranItem[] = rows.map((row) => {
      const cleanKas = row.kas.trim();
      return {
        id: generateId('pg'),
        tglSetor: row.tglSetor,
        keterangan: row.keterangan.trim(),
        jumlah: Math.max(0, Math.round(Number(row.jumlah) || 0)),
        kas: cleanKas,
        cabang: resolveActiveSettlementWilayah(
          homebaseCabang,
          allowedOperationalBranches,
          cleanKas
        ),
      };
    });

    onSave(created);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-pengeluaran-title"
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      <div className="w-full max-w-4xl bg-white h-full border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden">
        {/* Header Form Add */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="drawer-pengeluaran-title" className="text-base font-bold text-slate-900">
              Form Add — Pengeluaran
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Catat pengeluaran operasional harian ({rows.length} baris siap disimpan)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form Add"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <BackgroundSyncBanner
              visible={hasBackgroundUpdate}
              onReload={handleReloadMaster}
              onDismiss={markSynced}
              message="Ada pembaruan data baru dari perangkat lain di latar belakang. Inputan Anda tetap aman."
            />

            {formError && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
                {formError}
              </div>
            )}

            {/* 4 Kolom Input Mendatar: Tgl Setor | Keterangan | Jumlah | Kas */}
            <div className="border border-slate-300 rounded-md overflow-x-auto bg-white">
              <table className="w-full text-xs border-collapse min-w-[660px]">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="font-semibold">
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                      Tgl Setor
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Keterangan
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                      Jumlah
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                      Kas
                    </th>
                    <th className="px-2 py-2.5 text-center whitespace-nowrap w-12">
                      Hapus
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {rows.map((row, idx) => (
                    <tr key={row.tempId} className="bg-white">
                      {/* 1. Tgl Setor */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          type="date"
                          value={row.tglSetor}
                          onChange={(e) =>
                            handleFieldChange(row.tempId, 'tglSetor', e.target.value)
                          }
                          aria-label={`Tgl Setor baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 2. Keterangan */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          ref={idx === 0 ? firstInputRef : undefined}
                          type="text"
                          value={row.keterangan}
                          onChange={(e) =>
                            handleFieldChange(row.tempId, 'keterangan', e.target.value)
                          }
                          placeholder="Uang jalan, BBM, bongkar muat, ATK..."
                          aria-label={`Keterangan baris ${idx + 1}`}
                          className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 3. Jumlah */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          value={row.jumlah}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handleFieldChange(
                              row.tempId,
                              'jumlah',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label={`Jumlah baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 4. Kas */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <select
                          value={row.kas}
                          onChange={(e) => handleFieldChange(row.tempId, 'kas', e.target.value)}
                          aria-label={`Kas baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        >
                          <option value="">-- Kas --</option>
                          {filterAllowedKasOptions(allowedKasOptions, allowedKasList, row.kas).map(
                            (kasOpt) => (
                              <option key={kasOpt} value={kasOpt}>
                                {kasOpt}
                              </option>
                            )
                          )}
                        </select>
                      </td>

                      {/* Hapus Baris */}
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(row.tempId)}
                          disabled={rows.length <= 1}
                          title="Hapus baris"
                          aria-label={`Hapus baris ${idx + 1}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>

                <tfoot className="bg-slate-50 border-t border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={2} className="px-2.5 py-2 text-right border-r border-slate-200">
                      Subtotal ({rows.length} Baris)
                    </td>
                    <td className="px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totalJumlah)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Baris
              </button>
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700 tabular-nums">
              Total Pengeluaran:{' '}
              <span className="font-mono font-bold text-red-700">
                Rp {formatNominal(totalJumlah)}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
