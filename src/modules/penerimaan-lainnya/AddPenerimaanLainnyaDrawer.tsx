import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { BackgroundSyncBanner } from '../../components/BackgroundSyncBanner';
import { useAuth } from '../../context/AuthContext';
import {
  DivisiDefaultKasMap,
  loadDivisiDefaultKasMap,
  loadMasterDivisi,
  loadMasterKas,
  resolveAutoKasValue,
} from '../../data/masterDataStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { PenerimaanLainnyaItem } from '../../types/kasTransaksi';
import {
  filterAllowedKasOptions,
  resolveActiveSettlementWilayah,
} from '../../utils/branchAccess';
import { formatNominal, generateId, getTodayISO } from '../../utils/format';

interface AddPenerimaanLainnyaDrawerProps {
  open: boolean;
  onClose: () => void;
  onSave: (newItems: PenerimaanLainnyaItem[]) => void;
}

interface DraftRow {
  tempId: string;
  tglSetor: string;
  divisi: string;
  keterangan: string;
  tunai: number;
  transfer: number;
  cek: number;
  kas: string;
}

function createEmptyRow(tglSetor?: string, divisi = ''): DraftRow {
  return {
    tempId: generateId('pl-row'),
    tglSetor: tglSetor || getTodayISO(),
    divisi,
    keterangan: '',
    tunai: 0,
    transfer: 0,
    cek: 0,
    kas: '',
  };
}

export function AddPenerimaanLainnyaDrawer({
  open,
  onClose,
  onSave,
}: AddPenerimaanLainnyaDrawerProps) {
  const { homebaseCabang, allowedOperationalBranches, allowedKasList } = useAuth();
  const [masterKas, setMasterKas] = useState<string[]>([]);
  const [masterDivisi, setMasterDivisi] = useState<string[]>([]);
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>({});
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [manualKasIds, setManualKasIds] = useState<Set<string>>(() => new Set());
  const [formError, setFormError] = useState<string>('');
  const firstInputRef = useRef<HTMLInputElement>(null);

  const { hasBackgroundUpdate, markSynced } = useBackgroundSync({
    isLocked: open,
    onBackgroundRefresh: () => {},
  });

  useEffect(() => {
    if (!open) return;
    setMasterKas(loadMasterKas());
    setMasterDivisi(loadMasterDivisi());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    setRows([createEmptyRow()]);
    setManualKasIds(new Set());
    setFormError('');
    markSynced();
    window.setTimeout(() => {
      firstInputRef.current?.focus();
    }, 60);
  }, [open, markSynced]);

  const handleReloadMaster = () => {
    setMasterKas(loadMasterKas());
    setMasterDivisi(loadMasterDivisi());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    markSynced();
  };

  const allowedKasOptions = useMemo(
    () => filterAllowedKasOptions(masterKas, allowedKasList),
    [masterKas, allowedKasList]
  );

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => {
        acc.tunai += Number(r.tunai) || 0;
        acc.transfer += Number(r.transfer) || 0;
        acc.cek += Number(r.cek) || 0;
        return acc;
      },
      { tunai: 0, transfer: 0, cek: 0 }
    );
  }, [rows]);

  const handleFieldChange = <K extends keyof DraftRow>(
    tempId: string,
    field: K,
    value: DraftRow[K]
  ) => {
    if (field === 'kas') {
      const kasStr = String(value ?? '').trim();
      setManualKasIds((prev) => {
        const next = new Set(prev);
        if (kasStr) next.add(tempId);
        else next.delete(tempId);
        return next;
      });
    }

    const isCashOrDivisi =
      field === 'tunai' || field === 'transfer' || field === 'cek' || field === 'divisi';

    setRows((prev) =>
      prev.map((row) => {
        if (row.tempId !== tempId) return row;
        const nextRow: DraftRow = { ...row, [field]: value };
        if (isCashOrDivisi) {
          const isManual = manualKasIds.has(tempId);
          // If Divisi changed and Kas wasn't manually chosen, recalculate from new Divisi default
          const baseKas = field === 'divisi' && !isManual ? '' : nextRow.kas;
          nextRow.kas = resolveAutoKasValue({
            divisi: nextRow.divisi,
            tunai: Number(nextRow.tunai) || 0,
            transfer: Number(nextRow.transfer) || 0,
            cek: Number(nextRow.cek) || 0,
            currentKas: baseKas,
            isManualKas: isManual,
            defaultKasMap: divisiDefaultKasMap,
            wilayah: resolveActiveSettlementWilayah(
              homebaseCabang,
              allowedOperationalBranches,
              nextRow.kas
            ),
            allowedKas: allowedKasList,
          });
        }
        return nextRow;
      })
    );
    if (formError) setFormError('');
  };

  const handleAddRow = () => {
    const lastRow = rows[rows.length - 1];
    setRows((prev) => [...prev, createEmptyRow(lastRow?.tglSetor, lastRow?.divisi || '')]);
  };

  const handleRemoveRow = (tempId: string) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.tempId !== tempId));
    setManualKasIds((prev) => {
      if (!prev.has(tempId)) return prev;
      const next = new Set(prev);
      next.delete(tempId);
      return next;
    });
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
        setFormError(`Baris ${lineNo}: Keterangan penerimaan wajib diisi.`);
        return;
      }
      const tunai = Math.max(0, Math.round(Number(row.tunai) || 0));
      const transfer = Math.max(0, Math.round(Number(row.transfer) || 0));
      const cek = Math.max(0, Math.round(Number(row.cek) || 0));
      if (tunai + transfer + cek <= 0) {
        setFormError(
          `Baris ${lineNo}: Isi minimal satu nominal pada kolom Tunai, Transfer, atau Cek.`
        );
        return;
      }
      if (!row.kas.trim()) {
        setFormError(`Baris ${lineNo}: Pos Kas tujuan wajib dipilih.`);
        return;
      }
    }

    const created: PenerimaanLainnyaItem[] = rows.map((row) => {
      const cleanDivisi = row.divisi.trim();
      const cleanKas = row.kas.trim();
      return {
        id: generateId('pl'),
        tglSetor: row.tglSetor,
        ...(cleanDivisi ? { divisi: cleanDivisi } : {}),
        keterangan: row.keterangan.trim(),
        tunai: Math.max(0, Math.round(Number(row.tunai) || 0)),
        transfer: Math.max(0, Math.round(Number(row.transfer) || 0)),
        cek: Math.max(0, Math.round(Number(row.cek) || 0)),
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
      aria-labelledby="drawer-penerimaan-title"
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      <div className="w-full max-w-5xl bg-white h-full border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden">
        {/* Header Form ADD */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="drawer-penerimaan-title" className="text-base font-bold text-slate-900">
              Form ADD — Penerimaan Lainnya
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Input penerimaan kas di luar faktur penjualan ({rows.length} baris siap disimpan)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form ADD"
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

            {/* Kolom Input Mendatar: Tgl Setor | Divisi | Keterangan | Tunai | Transfer | Cek | Kas */}
            <div className="border border-slate-300 rounded-md overflow-x-auto bg-white">
              <table className="w-full text-xs border-collapse min-w-[940px]">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <tr className="font-semibold">
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                      Tgl Setor
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                      Divisi
                    </th>
                    <th className="px-2.5 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                      Keterangan
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Tunai
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Transfer
                    </th>
                    <th className="px-2.5 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-32">
                      Cek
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

                      {/* 2. Divisi (Opsional — untuk isi Kas Default otomatis) */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <select
                          value={row.divisi}
                          onChange={(e) =>
                            handleFieldChange(row.tempId, 'divisi', e.target.value)
                          }
                          aria-label={`Divisi baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        >
                          <option value="">-- Divisi --</option>
                          {masterDivisi.map((divOpt) => (
                            <option key={divOpt} value={divOpt}>
                              {divOpt}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* 3. Keterangan */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          ref={idx === 0 ? firstInputRef : undefined}
                          type="text"
                          value={row.keterangan}
                          onChange={(e) =>
                            handleFieldChange(row.tempId, 'keterangan', e.target.value)
                          }
                          placeholder="Keterangan penerimaan lainnya..."
                          aria-label={`Keterangan baris ${idx + 1}`}
                          className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 3. Tunai */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          value={row.tunai}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handleFieldChange(
                              row.tempId,
                              'tunai',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label={`Tunai baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 4. Transfer */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          value={row.transfer}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handleFieldChange(
                              row.tempId,
                              'transfer',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label={`Transfer baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 5. Cek */}
                      <td className="px-2 py-2 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          value={row.cek}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            handleFieldChange(
                              row.tempId,
                              'cek',
                              Math.max(0, Math.round(Number(e.target.value) || 0))
                            )
                          }
                          aria-label={`Cek baris ${idx + 1}`}
                          className="w-full px-2 py-1.5 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 focus:border-blue-600"
                        />
                      </td>

                      {/* 6. Kas */}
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
                    <td colSpan={3} className="px-2.5 py-2 text-right border-r border-slate-200">
                      Subtotal ({rows.length} Baris)
                    </td>
                    <td className="px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.tunai)}
                    </td>
                    <td className="px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.transfer)}
                    </td>
                    <td className="px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap">
                      {formatNominal(totals.cek)}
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
              Total Penerimaan:{' '}
              <span className="font-mono font-bold text-slate-900">
                Rp {formatNominal(totals.tunai + totals.transfer + totals.cek)}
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
