import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  addMissingDivisiToMaster,
  findUnregisteredDivisi,
  loadMasterDivisi,
} from '../../data/masterDataStorage';
import { OpeningPendingItem } from '../../data/openingBalanceStorage';
import {
  downloadFakturPendingTemplate,
  makeOpeningFakturKey,
  parseFakturPendingFile,
} from '../../utils/excelOpeningBalance';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface ImportFakturPendingModalProps {
  existingItems: OpeningPendingItem[];
  existingSetoranFakturSet: Set<string>;
  onClose: () => void;
  onImport: (
    items: OpeningPendingItem[],
    mode: 'append' | 'replace',
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount?: number,
    onProgress?: (msg: string) => void
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
}

export function ImportFakturPendingModal({
  existingItems,
  existingSetoranFakturSet,
  onClose,
  onImport,
}: ImportFakturPendingModalProps) {
  const { canDeleteData } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<OpeningPendingItem[]>([]);
  const [skippedRows, setSkippedRows] = useState(0);
  const [intraFileDuplicates, setIntraFileDuplicates] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [autoAddDivisi, setAutoAddDivisi] = useState(true);

  const effectiveMode: 'append' | 'replace' = canDeleteData ? importMode : 'append';

  const existingOpeningKeySet = useMemo(() => {
    const set = new Set<string>();
    existingItems.forEach((item) => {
      const k = makeOpeningFakturKey(item.noFaktur);
      if (k) set.add(k);
    });
    return set;
  }, [existingItems]);

  const { itemsToImport, existingDuplicateCount } = useMemo(() => {
    const fresh: OpeningPendingItem[] = [];
    let dupCount = 0;

    parsedItems.forEach((row) => {
      const key = makeOpeningFakturKey(row.noFaktur);
      const dupInSetoran = existingSetoranFakturSet.has(key);
      const dupInOpening = effectiveMode === 'append' && existingOpeningKeySet.has(key);
      if (dupInSetoran || dupInOpening) {
        dupCount += 1;
      } else {
        fresh.push(row);
      }
    });

    return { itemsToImport: fresh, existingDuplicateCount: dupCount };
  }, [parsedItems, effectiveMode, existingOpeningKeySet, existingSetoranFakturSet]);

  const unregisteredDivisi = useMemo(() => {
    if (itemsToImport.length === 0) return [];
    return findUnregisteredDivisi(
      itemsToImport.map((row) => row.divisi || ''),
      loadMasterDivisi()
    );
  }, [itemsToImport]);

  const processFile = async (file: File) => {
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setIntraFileDuplicates(0);
    setParsedItems([]);
    setFileName(file.name);
    setIsParsing(true);

    try {
      const result = await parseFakturPendingFile(file);
      if (result.items.length === 0) {
        setErrorMsg(
          'Tidak ditemukan baris data valid. Pastikan nama kolom sesuai dengan Template Excel Faktur Pending.'
        );
      } else {
        setParsedItems(result.items);
        setSkippedRows(result.skippedRows);
        setIntraFileDuplicates(result.intraFileDuplicates);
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
    if (itemsToImport.length === 0 || isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    setSubmitProgress('Menyiapkan batch import Faktur Pending ke Firebase...');
    try {
      let addedDivisiCount = 0;
      if (autoAddDivisi && unregisteredDivisi.length > 0) {
        addMissingDivisiToMaster(unregisteredDivisi);
        addedDivisiCount = unregisteredDivisi.length;
      }
      const totalDupSkipped = existingDuplicateCount + intraFileDuplicates;
      const res = await onImport(
        itemsToImport,
        effectiveMode,
        fileName,
        totalDupSkipped,
        addedDivisiCount,
        (msg) => setSubmitProgress(msg)
      );
      if (res && res.ok === false) {
        setErrorMsg(
          res.errorMessage || 'Gagal menyimpan & memverifikasi import Faktur Pending ke Firebase.'
        );
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan import Faktur Pending.');
    } finally {
      setIsSubmitting(false);
      setSubmitProgress('');
    }
  };

  const totalPreviewJumlah = itemsToImport.reduce(
    (sum, item) => sum + (Number(item.jumlah) || 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-fp-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="import-fp-title" className="text-base font-bold text-slate-900">
              Import Saldo Awal Faktur Pending (Excel / CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Kolom: Divisi, Tgl Faktur, No Faktur, Nama Toko, Area, Jumlah, Keterangan Pending, Keterangan Barang, Ket Jumlah Pending (Poso/MW &amp; No Rekap opsional).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal import Faktur Pending"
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
                Unduh template Excel resmi Faktur Pending. File lama tanpa kolom Tgl Faktur tetap didukung (otomatis menarik tanggal dari master Penjualan).
              </span>
            </div>
            <button
              type="button"
              onClick={downloadFakturPendingTemplate}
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
                <div className="flex items-center gap-2 text-xs font-medium">
                  {itemsToImport.length > 0 ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="text-emerald-800 tabular-nums">
                        {itemsToImport.length} baris siap diimport · Total Pending Rp{' '}
                        {formatNominal(totalPreviewJumlah)}
                        {existingDuplicateCount > 0
                          ? ` · ${existingDuplicateCount} duplikat No Faktur dilewati`
                          : ''}
                        {intraFileDuplicates > 0
                          ? ` · ${intraFileDuplicates} duplikat di file dilewati`
                          : ''}
                        {skippedRows > 0 ? ` · ${skippedRows} baris kosong dilewati` : ''}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="text-amber-800">
                        Semua {parsedItems.length} baris sudah terdaftar di Faktur Pending / Setoran Pengantaran.
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="fpImportMode"
                      checked={effectiveMode === 'append'}
                      onChange={() => setImportMode('append')}
                      className="accent-blue-700"
                    />
                    Tambahkan ke Saldo Awal
                  </label>
                  {canDeleteData && (
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="fpImportMode"
                        checked={effectiveMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="accent-blue-700"
                      />
                      Ganti Saldo Awal Lama
                    </label>
                  )}
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="px-3.5 py-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md space-y-1">
                  <div className="font-semibold">Catatan Validasi:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {unregisteredDivisi.length > 0 && (
                <div className="px-3.5 py-2.5 text-xs text-blue-900 bg-blue-50 border border-blue-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">Divisi baru ditemukan:</span>{' '}
                    {unregisteredDivisi.join(', ')}
                  </div>
                  <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={autoAddDivisi}
                      onChange={(e) => setAutoAddDivisi(e.target.checked)}
                      className="accent-blue-700"
                    />
                    Tambahkan otomatis ke Master Setup
                  </label>
                </div>
              )}

              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="max-h-64 overflow-auto">
                  <table className="w-full text-xs border-collapse min-w-[1050px]">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Divisi
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Tgl Faktur
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          No Faktur
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Nama Toko
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Area
                        </th>
                        <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">
                          Jumlah
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Keterangan Pending
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Keterangan Barang
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Ket Jumlah Pending
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          Poso/MW
                        </th>
                        <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap">
                          No Rekap
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {itemsToImport.slice(0, 50).map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-800">
                            {item.divisi}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {item.tglFaktur ? formatDateDDMMYYYY(item.tglFaktur) : '-'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap font-mono font-semibold text-slate-900">
                            {item.noFaktur}
                          </td>
                          <td className="px-2.5 py-1.5 font-medium text-slate-900">
                            {item.namaToko}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-700">
                            {item.area || '-'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatNominal(item.jumlah)}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-700">
                            {item.keteranganPending || '-'}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-700">
                            {item.keteranganBarang || '-'}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-700">
                            {item.ketJumlahPending || '-'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-600">
                            {item.posoMw || '-'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-slate-600">
                            {item.noRekap || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {itemsToImport.length > 50 && (
                  <div className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200">
                    Menampilkan 50 dari {itemsToImport.length} baris pratinjau. Seluruh baris valid akan diimport.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2.5 shrink-0">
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
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmImport()}
              disabled={itemsToImport.length === 0 || isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Menyimpan...
                </>
              ) : itemsToImport.length > 0 ? (
                `Simpan ${itemsToImport.length} Data Pending`
              ) : (
                'Simpan Data'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
