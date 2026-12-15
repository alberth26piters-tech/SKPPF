import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  addMissingDivisiToMaster,
  findUnregisteredDivisi,
  loadMasterDivisi,
} from '../../data/masterDataStorage';
import { TandaTerimaItem } from '../../types/tandaTerima';
import {
  downloadTandaTerimaTemplate,
  parseTandaTerimaFile,
} from '../../utils/excelTandaTerima';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface ImportTandaTerimaModalProps {
  onClose: () => void;
  onImport: (
    items: TandaTerimaItem[],
    mode: 'append' | 'replace',
    fileName: string,
    addedDivisiCount?: number,
    onProgress?: (msg: string) => void
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
}

export function ImportTandaTerimaModal({
  onClose,
  onImport,
}: ImportTandaTerimaModalProps) {
  const { canDeleteData } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<TandaTerimaItem[]>([]);
  const [skippedRows, setSkippedRows] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [autoAddDivisi, setAutoAddDivisi] = useState(true);

  const unregisteredDivisi = useMemo(() => {
    if (parsedItems.length === 0) return [];
    return findUnregisteredDivisi(
      parsedItems.map((row) => row.divisi),
      loadMasterDivisi()
    );
  }, [parsedItems]);

  const processFile = async (file: File) => {
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setParsedItems([]);
    setFileName(file.name);
    setIsParsing(true);

    try {
      const result = await parseTandaTerimaFile(file);
      if (result.items.length === 0) {
        setErrorMsg(
          'Tidak ditemukan baris data valid. Pastikan nama kolom sesuai dengan Template Excel Tanda Terima.'
        );
      } else {
        setParsedItems(result.items);
        setSkippedRows(result.skippedRows);
        setWarnings(result.warnings);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV. Periksa format file.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleConfirmImport = async () => {
    if (parsedItems.length === 0 || isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    setSubmitProgress('Menyiapkan batch import Tanda Terima ke Firebase...');
    try {
      let addedDivisiCount = 0;
      if (autoAddDivisi && unregisteredDivisi.length > 0) {
        addMissingDivisiToMaster(unregisteredDivisi);
        addedDivisiCount = unregisteredDivisi.length;
      }
      const res = await onImport(
        parsedItems,
        importMode,
        fileName,
        addedDivisiCount,
        (msg) => setSubmitProgress(msg)
      );
      if (res && res.ok === false) {
        setErrorMsg(
          res.errorMessage || 'Gagal menyimpan & memverifikasi import Tanda Terima ke Firebase.'
        );
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan import Tanda Terima.');
    } finally {
      setIsSubmitting(false);
      setSubmitProgress('');
    }
  };

  const totalPreviewManual = parsedItems.reduce(
    (sum, item) => sum + (Number(item.jumlahManual) || 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-tt-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="import-tt-title" className="text-base font-bold text-slate-900">
              Import Tanda Terima / Saldo Awal (Excel / CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Format kolom: Divisi, Tgl Tanda Terima, No Tanda Terima, Tgl Faktur, No Rekap, No Faktur, Nama Toko, Area, Jumlah Manual, Keterangan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal import Tanda Terima"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Template download strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center gap-2.5 text-xs text-slate-700">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Unduh template Excel resmi untuk import tanda terima lama / saldo awal tanpa data Penjualan.
              </span>
            </div>
            <button
              type="button"
              onClick={downloadTandaTerimaTemplate}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template Excel
            </button>
          </div>

          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50/60'
                : 'border-slate-300 hover:border-slate-400 bg-white'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-800">
              {isParsing
                ? 'Membaca file...'
                : fileName
                  ? `File dipilih: ${fileName}`
                  : 'Klik untuk memilih file atau seret file ke sini'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Mendukung format Microsoft Excel (.xlsx, .xls) dan CSV (.csv)
            </p>
          </div>

          {/* Error alert */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Parsed Preview */}
          {parsedItems.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-emerald-800 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="tabular-nums">
                    {parsedItems.length} baris siap diimport · Total Manual Rp{' '}
                    {formatNominal(totalPreviewManual)}
                    {skippedRows > 0 ? ` · ${skippedRows} baris dilewati` : ''}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="tt-import-mode"
                      value="append"
                      checked={importMode === 'append'}
                      onChange={() => setImportMode('append')}
                      className="accent-blue-700"
                    />
                    Tambahkan ke data
                  </label>
                  {canDeleteData && (
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="tt-import-mode"
                        value="replace"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="accent-blue-700"
                      />
                      Ganti semua data
                    </label>
                  )}
                </div>
              </div>

              {unregisteredDivisi.length > 0 && (
                <label className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs text-blue-900 bg-blue-50/70 border border-blue-200 rounded-md cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAddDivisi}
                    onChange={(e) => setAutoAddDivisi(e.target.checked)}
                    className="mt-0.5 accent-blue-700 cursor-pointer shrink-0"
                  />
                  <span>
                    Terdeteksi <strong>{unregisteredDivisi.length} Divisi baru</strong> yang belum
                    terdaftar di Master Data Setup ({unregisteredDivisi.join(', ')}). Tambahkan
                    otomatis ke Master Divisi saat import.
                  </span>
                </label>
              )}

              {warnings.length > 0 && (
                <div className="px-3.5 py-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                  {warnings.slice(0, 3).map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                  {warnings.length > 3 && (
                    <div className="mt-0.5 text-amber-700">
                      +{warnings.length - 3} peringatan lainnya.
                    </div>
                  )}
                </div>
              )}

              <div className="border border-slate-200 rounded-md overflow-x-auto max-h-64">
                <table className="w-full text-xs border-collapse min-w-[960px]">
                  <thead className="bg-slate-50 text-slate-700 sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Divisi</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Tgl TT</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">No Tanda Terima</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Tgl Faktur</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">No Rekap</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">No Faktur</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Nama Toko</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Area</th>
                      <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">Jumlah Manual</th>
                      <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedItems.slice(0, 50).map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-800">{row.divisi}</td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {formatDateDDMMYYYY(row.tglTandaTerima)}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono font-medium text-slate-900">
                          {row.noTandaTerima}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-600">
                          {row.tglFaktur ? formatDateDDMMYYYY(row.tglFaktur) : '-'}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-slate-700">
                          {row.noRekap}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-slate-900">
                          {row.noFaktur}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-900">
                          {row.namaToko}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-700">
                          {row.area || '-'}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums text-right text-slate-900 font-medium">
                          {formatNominal(row.jumlahManual)}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600 max-w-[180px] truncate">
                          {row.keterangan || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {parsedItems.length > 50 && (
                  <div className="px-3 py-2 text-center text-xs text-slate-500 bg-slate-50 border-t border-slate-200">
                    Menampilkan 50 baris pertama dari {parsedItems.length} baris yang akan diimport.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2.5 px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
          <div className="text-xs text-blue-800 font-medium flex items-center gap-2 min-h-[20px]">
            {isSubmitting && (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{submitProgress || 'Menyimpan & memverifikasi ke Firebase...'}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={parsedItems.length === 0 || isSubmitting}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Import {parsedItems.length > 0 ? `(${parsedItems.length} Data)` : 'Data'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
