import { FormEvent, useMemo, useState } from 'react';
import { Check, Download, FileSpreadsheet, Plus, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { recordModuleImportBatch } from '../../data/importHistoryStorage';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { ImportMode } from '../../types/importHistory';
import { exportReturFullToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { RETUR_FULL_STORAGE_KEY } from '../../utils/laporanLK';
import { recordAuditLog } from '../../services/auditLogService';
import { notifySkppfStorageChange } from '../../services/firestoreSync';
import { downloadReturFullTemplate, ImportReturFullModal } from './ImportReturFullModal';

export interface ReturFullRecord {
  id: string;
  penjualanId?: string;
  tglRetur: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keterangan: string;
  import_batch_id?: string;
}

function loadReturFullList(): ReturFullRecord[] {
  try {
    const raw = localStorage.getItem(RETUR_FULL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry: unknown, idx: number): ReturFullRecord | null => {
        if (typeof entry === 'string') {
          return {
            id: `rf_${idx}`,
            tglRetur: '',
            divisi: '-',
            noRekap: '-',
            noFaktur: entry,
            namaToko: '-',
            area: '-',
            jumlah: 0,
            keterangan: '',
          };
        }
        if (!entry || typeof entry !== 'object') return null;
        const r = entry as Record<string, unknown>;
        const noFaktur = String(r.noFaktur ?? '').trim();
        if (!noFaktur) return null;
        return {
          id: String(r.id ?? `rf_${idx}_${noFaktur}`),
          penjualanId: r.penjualanId ? String(r.penjualanId) : undefined,
          tglRetur: String(r.tglRetur ?? '').trim(),
          divisi: String(r.divisi ?? '').trim() || '-',
          noRekap: String(r.noRekap ?? '').trim() || '-',
          noFaktur,
          namaToko: String(r.namaToko ?? '').trim() || '-',
          area: String(r.area ?? '').trim() || '-',
          jumlah: Math.max(0, Number(r.jumlah) || 0),
          keterangan: String(r.keterangan ?? '').trim(),
          import_batch_id: r.import_batch_id ? String(r.import_batch_id).trim() : undefined,
        };
      })
      .filter((item): item is ReturFullRecord => item !== null);
  } catch {
    return [];
  }
}

function saveReturFullList(items: ReturFullRecord[]): void {
  try {
    localStorage.setItem(RETUR_FULL_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(RETUR_FULL_STORAGE_KEY);
  } catch {
    // Ignore storage quota errors
  }
}

export function ReturFullModule() {
  const { canEditOperational, canDeleteData } = useAuth();
  const [returList, setReturList] = useState<ReturFullRecord[]>(() => loadReturFullList());
  const [penjualanList] = useState(() => loadPenjualanFromStorage());
  const [masterDivisi] = useState(() => loadMasterDivisi());

  const [searchQuery, setSearchQuery] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [tglRetur, setTglRetur] = useState(() => getTodayISO());
  const [selectedPenjualanId, setSelectedPenjualanId] = useState('');
  const [manualDivisi, setManualDivisi] = useState(() => masterDivisi[0] ?? '');
  const [manualNoRekap, setManualNoRekap] = useState('');
  const [manualNoFaktur, setManualNoFaktur] = useState('');
  const [manualNamaToko, setManualNamaToko] = useState('');
  const [manualArea, setManualArea] = useState('');
  const [manualJumlah, setManualJumlah] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [inputMode, setInputMode] = useState<'penjualan' | 'manual'>('penjualan');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const existingFakturSet = useMemo(
    () => new Set(returList.map((r) => r.noFaktur.trim().toLowerCase())),
    [returList]
  );

  const availablePenjualan = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    return penjualanList.filter((inv) => {
      if (existingFakturSet.has(inv.noFaktur.trim().toLowerCase())) return false;
      if (!q) return true;
      return (
        inv.noFaktur.toLowerCase().includes(q) ||
        inv.noRekap.toLowerCase().includes(q) ||
        inv.namaToko.toLowerCase().includes(q) ||
        inv.divisi.toLowerCase().includes(q)
      );
    });
  }, [penjualanList, existingFakturSet, invoiceSearch]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return returList;
    return returList.filter(
      (r) =>
        r.noFaktur.toLowerCase().includes(q) ||
        r.noRekap.toLowerCase().includes(q) ||
        r.namaToko.toLowerCase().includes(q) ||
        r.divisi.toLowerCase().includes(q) ||
        r.keterangan.toLowerCase().includes(q)
    );
  }, [returList, searchQuery]);

  const totalNominal = useMemo(
    () => filteredList.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0),
    [filteredList]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (inputMode === 'penjualan') {
      const target = penjualanList.find((inv) => inv.id === selectedPenjualanId);
      if (!target) {
        setError('Pilih faktur dari daftar Penjualan terlebih dahulu.');
        return;
      }
      if (existingFakturSet.has(target.noFaktur.trim().toLowerCase())) {
        setError(`Faktur ${target.noFaktur} sudah tercatat di Retur Full.`);
        return;
      }

      const nextItem: ReturFullRecord = {
        id: `rf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        penjualanId: target.id,
        tglRetur: tglRetur || getTodayISO(),
        divisi: target.divisi || '-',
        noRekap: target.noRekap || '-',
        noFaktur: target.noFaktur,
        namaToko: target.namaToko || '-',
        area: target.area || '-',
        jumlah: Number(target.jumlah) || 0,
        keterangan: keterangan.trim(),
      };

      const nextList = [nextItem, ...returList];
      setReturList(nextList);
      saveReturFullList(nextList);
      void recordAuditLog({
        modul: 'Retur',
        aksi: 'TAMBAH',
        referensi: `${nextItem.noFaktur} (${nextItem.namaToko})`,
        ringkasanPerubahan: `Tgl Retur: ${formatDateDDMMYYYY(nextItem.tglRetur)}; Divisi: ${nextItem.divisi}; Jumlah: ${formatNominal(nextItem.jumlah)}${nextItem.keterangan ? `; Ket: ${nextItem.keterangan}` : ''}`,
      });
      setSelectedPenjualanId('');
      setKeterangan('');
      triggerNotice(`Faktur ${target.noFaktur} dicatat sebagai Retur Full.`);
      return;
    }

    const noFaktur = manualNoFaktur.trim();
    if (!noFaktur) {
      setError('No Faktur wajib diisi.');
      return;
    }
    if (existingFakturSet.has(noFaktur.toLowerCase())) {
      setError(`Faktur ${noFaktur} sudah tercatat di Retur Full.`);
      return;
    }

    const nextItem: ReturFullRecord = {
      id: `rf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tglRetur: tglRetur || getTodayISO(),
      divisi: manualDivisi.trim() || '-',
      noRekap: manualNoRekap.trim() || '-',
      noFaktur,
      namaToko: manualNamaToko.trim() || '-',
      area: manualArea.trim() || '-',
      jumlah: Math.max(0, Number(manualJumlah.replace(/[^0-9]/g, '')) || 0),
      keterangan: keterangan.trim(),
    };

    const nextList = [nextItem, ...returList];
    setReturList(nextList);
    saveReturFullList(nextList);
    void recordAuditLog({
      modul: 'Retur',
      aksi: 'TAMBAH',
      referensi: `${nextItem.noFaktur} (${nextItem.namaToko})`,
      ringkasanPerubahan: `Input manual · Tgl Retur: ${formatDateDDMMYYYY(nextItem.tglRetur)}; Divisi: ${nextItem.divisi}; Jumlah: ${formatNominal(nextItem.jumlah)}${nextItem.keterangan ? `; Ket: ${nextItem.keterangan}` : ''}`,
    });
    setManualNoRekap('');
    setManualNoFaktur('');
    setManualNamaToko('');
    setManualArea('');
    setManualJumlah('');
    setKeterangan('');
    triggerNotice(`Faktur ${noFaktur} dicatat sebagai Retur Full.`);
  };

  const handleDelete = (id: string) => {
    if (!canDeleteData) return;
    const target = returList.find((item) => item.id === id);
    const nextList = returList.filter((item) => item.id !== id);
    setReturList(nextList);
    saveReturFullList(nextList);
    if (target) {
      void recordAuditLog({
        modul: 'Retur',
        aksi: 'HAPUS',
        referensi: `${target.noFaktur} (${target.namaToko})`,
        ringkasanPerubahan: `Retur Full dihapus (Tgl Retur: ${formatDateDDMMYYYY(target.tglRetur)}; Divisi: ${target.divisi}; Jumlah: ${formatNominal(target.jumlah)})`,
      });
    }
    triggerNotice('Data Retur Full dihapus.');
  };

  const handleImportReturFull = (
    imported: ReturFullRecord[],
    mode: ImportMode,
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount: number
  ) => {
    const { batchId, taggedItems } = recordModuleImportBatch<ReturFullRecord>({
      modul: 'Retur Full',
      fileName,
      importedItems: imported,
      mode,
      previousSnapshot: returList,
      storageKey: RETUR_FULL_STORAGE_KEY,
    });
    const nextList = mode === 'replace' ? taggedItems : [...taggedItems, ...returList];
    setReturList(nextList);
    saveReturFullList(nextList);
    const totalImported = taggedItems.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
    void recordAuditLog({
      modul: 'Retur',
      aksi: 'IMPORT',
      referensi: `${batchId} · ${fileName}`,
      ringkasanPerubahan: `Import ${taggedItems.length} baris Retur Full (Mode: ${mode === 'replace' ? 'Ganti Semua' : 'Tambah'}; Total: ${formatNominal(totalImported)})`,
    });

    const notes: string[] = [];
    if (skippedDuplicates > 0) notes.push(`${skippedDuplicates} duplikat dilewati`);
    if (addedDivisiCount > 0) notes.push(`+${addedDivisiCount} divisi baru`);
    const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    triggerNotice(
      `${taggedItems.length} data Retur Full berhasil diimport (${batchId})${suffix}.`
    );
  };

  const handleExportExcel = () => {
    exportReturFullToExcel(filteredList, { searchQuery });
    triggerNotice(`${filteredList.length} baris Retur Full berhasil diekspor ke Excel (.xlsx).`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Retur Full</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filteredList.length} faktur retur penuh
            <span aria-hidden="true" className="mx-1.5">·</span>
            Total Rp {formatNominal(totalNominal)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredList.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed border border-emerald-300 rounded-md transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Excel
          </button>

          {canEditOperational && (
            <>
              <button
                type="button"
                onClick={downloadReturFullTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                Template Excel
              </button>

              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-md transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left: Table */}
        <div className="flex-1 min-w-0 flex flex-col p-4 sm:p-5 space-y-3 border-b lg:border-b-0 lg:border-r border-slate-200">
          <div className="relative w-full sm:w-80 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari No Faktur, Toko, Divisi..."
              className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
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

          <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
            <table className="w-full text-xs border-collapse min-w-[780px]">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                <tr className="font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Tgl Retur
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Divisi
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
                  <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap">
                    Jumlah
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                    Keterangan
                  </th>
                  {canDeleteData && (
                    <th className="px-3 py-2.5 text-center whitespace-nowrap w-20">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-[13px]">
                {filteredList.length === 0 ? (
                  <tr>
                    <td colSpan={canDeleteData ? 8 : 7} className="px-6 py-12 text-center text-slate-500">
                      <RotateCcw className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                      <p className="text-sm font-medium text-slate-700">
                        Belum ada faktur Retur Full.
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Faktur yang dicatat di sini otomatis berstatus Retur Full pada Laporan LK.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredList.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                    >
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {row.tglRetur ? formatDateDDMMYYYY(row.tglRetur) : '-'}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                        {row.divisi}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono text-slate-700">
                        {row.noRekap}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono font-semibold text-slate-900">
                        {row.noFaktur}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-slate-900">
                        {row.namaToko}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                        {formatNominal(row.jumlah)}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 text-slate-700">
                        {row.keterangan || '-'}
                      </td>
                      {canDeleteData && (
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleDelete(row.id)}
                            title="Hapus retur full"
                            className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Form ADD Retur Full (Administrator & Admin Staf) */}
        {canEditOperational && (
          <aside className="w-full lg:w-[340px] shrink-0 bg-slate-50/70 p-4 sm:p-5 overflow-y-auto">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Catat Faktur Retur Full</h3>

          <div className="inline-flex w-full p-1 bg-slate-200/70 rounded-md mb-4">
            <button
              type="button"
              onClick={() => {
                setInputMode('penjualan');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                inputMode === 'penjualan'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dari Penjualan
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('manual');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                inputMode === 'manual'
                  ? 'bg-white text-blue-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Input Manual
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tgl Retur</label>
              <input
                type="date"
                value={tglRetur}
                onChange={(e) => setTglRetur(e.target.value)}
                className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {inputMode === 'penjualan' ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Cari Faktur Penjualan
                  </label>
                  <input
                    type="text"
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    placeholder="Ketik No Faktur / Toko..."
                    className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pilih Faktur
                  </label>
                  <select
                    value={selectedPenjualanId}
                    onChange={(e) => setSelectedPenjualanId(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="">-- Pilih Faktur --</option>
                    {availablePenjualan.slice(0, 120).map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.noFaktur} · {inv.namaToko} (Rp {formatNominal(inv.jumlah)})
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Divisi</label>
                  <select
                    value={manualDivisi}
                    onChange={(e) => setManualDivisi(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {masterDivisi.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      No Rekap
                    </label>
                    <input
                      type="text"
                      value={manualNoRekap}
                      onChange={(e) => setManualNoRekap(e.target.value)}
                      placeholder="PL001"
                      className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      No Faktur *
                    </label>
                    <input
                      type="text"
                      value={manualNoFaktur}
                      onChange={(e) => setManualNoFaktur(e.target.value)}
                      placeholder="No Faktur"
                      className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Toko
                  </label>
                  <input
                    type="text"
                    value={manualNamaToko}
                    onChange={(e) => setManualNamaToko(e.target.value)}
                    placeholder="Nama Toko"
                    className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Area</label>
                    <input
                      type="text"
                      value={manualArea}
                      onChange={(e) => setManualArea(e.target.value)}
                      placeholder="Area"
                      className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jumlah (Rp)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={manualJumlah}
                      onChange={(e) => setManualJumlah(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="0"
                      className="w-full px-3 py-1.5 text-sm text-right font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
              <input
                type="text"
                value={keterangan}
                onChange={(e) => setKeterangan(e.target.value)}
                placeholder="Alasan retur penuh..."
                className="w-full px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {error && <p className="text-xs font-medium text-red-600">{error}</p>}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Simpan Retur Full
            </button>
          </form>
        </aside>
        )}
      </div>

      {canEditOperational && showImportModal && (
        <ImportReturFullModal
          existingItems={returList}
          onClose={() => setShowImportModal(false)}
          onImport={handleImportReturFull}
        />
      )}
    </div>
  );
}
