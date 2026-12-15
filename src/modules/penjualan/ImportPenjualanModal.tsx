import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Loader2,
  ShieldAlert,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import {
  addMissingDivisiToMaster,
  findUnregisteredDivisi,
  loadMasterDivisi,
} from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { PenjualanItem } from '../../types/penjualan';
import { cabangToPosoMwLabel } from '../../utils/branchAccess';
import {
  downloadPenjualanTemplate,
  parsePenjualanFile,
  parsePenjualanPastedText,
  partitionPenjualanDuplicates,
  QuarantinedDuplicateItem,
} from '../../utils/excelPenjualan';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';
import { getActiveKanvasParents, normalizeKanvasCode } from '../../utils/kanvasSync';

export interface PenjualanImportSubmitPayload {
  validItems: PenjualanItem[];
  quarantinedItems: QuarantinedDuplicateItem[];
  mode: 'append' | 'replace';
  fileName: string;
  addedDivisiCount: number;
  autoAddDivisi: boolean;
}

interface ImportPenjualanModalProps {
  onClose: () => void;
  onImport: (
    payload: PenjualanImportSubmitPayload,
    onProgress?: (msg: string) => void
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
}

type InputSourceTab = 'file' | 'paste';
type PreviewTab = 'valid' | 'duplicate';

export function ImportPenjualanModal({ onClose, onImport }: ImportPenjualanModalProps) {
  const { canDeleteData, allowedImportBranches } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceTab, setSourceTab] = useState<InputSourceTab>('file');
  const [pastedText, setPastedText] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<PenjualanItem[]>([]);
  const [parsedSource, setParsedSource] = useState<InputSourceTab>('file');
  const [skippedRows, setSkippedRows] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [autoAddDivisi, setAutoAddDivisi] = useState(true);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('valid');
  const [targetWilayahOverride, setTargetWilayahOverride] = useState<'FILE' | 'Poso' | 'MW'>(() =>
    allowedImportBranches.length === 1
      ? cabangToPosoMwLabel(allowedImportBranches[0])
      : 'FILE'
  );

  // Terapkan cabang tujuan import (terkunci jika user hanya punya 1 cabang import, atau opsional override jika punya PS & MW)
  const effectiveParsedItems = useMemo(() => {
    const forcedLabel =
      allowedImportBranches.length === 1
        ? cabangToPosoMwLabel(allowedImportBranches[0])
        : targetWilayahOverride === 'FILE'
          ? null
          : targetWilayahOverride;
    if (!forcedLabel) return parsedItems;
    return parsedItems.map((row) => ({ ...row, posoMw: forcedLabel }));
  }, [parsedItems, allowedImportBranches, targetWilayahOverride]);

  // Snapshot latest saved Penjualan from localStorage (synced with Firebase skppf-18448)
  const existingPenjualan = useMemo(() => loadPenjualanFromStorage(), []);

  const activeKanvasParents = useMemo(
    () => getActiveKanvasParents(loadDeliveryFromStorage()),
    []
  );

  const activeKanvasCodeMap = useMemo(() => {
    const map = new Map<string, string>();
    activeKanvasParents.forEach((p) => {
      map.set(normalizeKanvasCode(p.noRekap), p.noRekap.trim());
    });
    return map;
  }, [activeKanvasParents]);

  // Separate parsed rows into Valid (New) vs Quarantined Duplicates (DB + intra-file)
  const { validItems, quarantinedItems } = useMemo(
    () =>
      partitionPenjualanDuplicates({
        incomingItems: effectiveParsedItems,
        existingItems: existingPenjualan,
        importMode,
        sourceType: parsedSource,
      }),
    [effectiveParsedItems, existingPenjualan, importMode, parsedSource]
  );

  const { matchedKanvasCodes, matchedKanvasCount } = useMemo(() => {
    const codeSet = new Set<string>();
    let kanvasCount = 0;
    validItems.forEach((row) => {
      const code = normalizeKanvasCode(row.noRekap);
      const canonicalCode = activeKanvasCodeMap.get(code);
      if (canonicalCode) {
        codeSet.add(canonicalCode);
        kanvasCount += 1;
      }
    });
    return {
      matchedKanvasCodes: Array.from(codeSet),
      matchedKanvasCount: kanvasCount,
    };
  }, [validItems, activeKanvasCodeMap]);

  const unregisteredDivisi = useMemo(() => {
    if (validItems.length === 0) return [];
    return findUnregisteredDivisi(
      validItems.map((row) => row.divisi),
      loadMasterDivisi()
    );
  }, [validItems]);

  const processFile = async (file: File) => {
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setParsedItems([]);
    setFileName(file.name);
    setParsedSource('file');
    setIsParsing(true);

    try {
      const result = await parsePenjualanFile(file);
      if (result.items.length === 0) {
        setErrorMsg(
          'Tidak ditemukan baris data valid. Pastikan nama kolom sesuai dengan Template Excel.'
        );
      } else {
        setParsedItems(result.items);
        setSkippedRows(result.skippedRows);
        setWarnings(result.warnings);
        setPreviewTab('valid');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV. Periksa format file.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleProcessPastedText = () => {
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setParsedItems([]);
    setParsedSource('paste');

    try {
      const result = parsePenjualanPastedText(pastedText);
      if (result.items.length === 0) {
        setErrorMsg(
          'Tidak ditemukan baris data penjualan yang valid dari teks yang ditempel. Pastikan kolom mencakup No Faktur, Nama Toko, dan Jumlah.'
        );
      } else {
        setFileName('Paste Data Penjualan');
        setParsedItems(result.items);
        setSkippedRows(result.skippedRows);
        setWarnings(result.warnings);
        setPreviewTab('valid');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memproses data paste. Periksa format kolom.'
      );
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

  const handleSwitchSourceTab = (tab: InputSourceTab) => {
    setSourceTab(tab);
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setParsedItems([]);
    setFileName('');
    setPreviewTab('valid');
  };

  const handleConfirmImport = async () => {
    if ((validItems.length === 0 && quarantinedItems.length === 0) || isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    setSubmitProgress('Menyiapkan batch import ke Firebase...');
    try {
      let addedDivisiCount = 0;
      if (autoAddDivisi && unregisteredDivisi.length > 0 && validItems.length > 0) {
        addMissingDivisiToMaster(unregisteredDivisi);
        addedDivisiCount = unregisteredDivisi.length;
      }
      const res = await onImport(
        {
          validItems,
          quarantinedItems,
          mode: importMode,
          fileName: fileName || (sourceTab === 'paste' ? 'Paste Data Penjualan' : 'File Import'),
          addedDivisiCount,
          autoAddDivisi,
        },
        (msg) => setSubmitProgress(msg)
      );
      if (res && res.ok === false) {
        setErrorMsg(
          res.errorMessage ||
            'Gagal menyimpan & memverifikasi data import ke Firebase. Riwayat import tidak dicatat.'
        );
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan data import.'
      );
    } finally {
      setIsSubmitting(false);
      setSubmitProgress('');
    }
  };

  const totalValidNominal = validItems.reduce((sum, item) => sum + item.jumlah, 0);
  const totalQuarantinedNominal = quarantinedItems.reduce(
    (sum, item) => sum + item.incoming.jumlah,
    0
  );

  // Auto-select duplicate preview tab if there are 0 valid items and >0 duplicates
  const activePreviewTab: PreviewTab =
    validItems.length === 0 && quarantinedItems.length > 0 ? 'duplicate' : previewTab;

  const canSubmit = validItems.length > 0 || quarantinedItems.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-penjualan-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="import-penjualan-title" className="text-base font-bold text-slate-900">
              Import Data Penjualan (Excel / CSV / Paste)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Deteksi & karantina otomatis No Faktur dobel aktif. Urutan kolom: Poso/MW, Divisi, Tgl
              Faktur, No Rekap, No Faktur, Nama Toko, Area, Jumlah.
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Tutup modal import"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Source Switcher Tabs: Upload File vs Paste Data */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Sumber Import Penjualan"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'file'}
                onClick={() => handleSwitchSourceTab('file')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  sourceTab === 'file'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Upload File Excel / CSV
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'paste'}
                onClick={() => handleSwitchSourceTab('paste')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  sourceTab === 'paste'
                    ? 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Paste Data (Excel / Teks)
              </button>
            </div>

            <button
              type="button"
              onClick={downloadPenjualanTemplate}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template Excel
            </button>
          </div>

          {/* Pemilihan Cabang Tujuan Import (Poso PS vs Morowali MW) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-md border border-slate-200 bg-slate-50 text-xs">
            <div className="text-slate-700">
              <span className="font-semibold text-slate-900">Target Cabang Import:</span>{' '}
              {allowedImportBranches.length === 1 ? (
                <span className="inline-flex items-center px-2 py-0.5 ml-1 rounded font-semibold bg-sky-100 text-sky-900 border border-sky-200">
                  {allowedImportBranches[0] === 'MW' ? 'Morowali (MW)' : 'Poso (PS)'}
                </span>
              ) : (
                <span className="text-slate-600">
                  Anda memiliki izin import untuk Poso (PS) &amp; Morowali (MW).
                </span>
              )}
            </div>

            {allowedImportBranches.length >= 2 && (
              <select
                value={targetWilayahOverride}
                onChange={(e) =>
                  setTargetWilayahOverride(e.target.value as 'FILE' | 'Poso' | 'MW')
                }
                aria-label="Target Cabang Import Penjualan"
                className="px-2.5 py-1 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
              >
                <option value="FILE">Ikuti Kolom Poso/MW pada File</option>
                <option value="Poso">Tetapkan Semua ke Poso (PS)</option>
                <option value="MW">Tetapkan Semua ke Morowali (MW)</option>
              </select>
            )}
          </div>

          {/* Input Area: File Upload OR Paste Data */}
          {sourceTab === 'file' ? (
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
          ) : (
            <div className="space-y-2.5 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="paste-penjualan-textarea"
                  className="text-xs font-semibold text-slate-800"
                >
                  Tempel (Ctrl+V) baris tabel dari Excel / Google Sheets
                </label>
                <span className="text-[11px] text-slate-500">
                  Mendukung format Tab, Titik Koma (;), atau Koma (,) — dengan atau tanpa header
                </span>
              </div>

              <textarea
                id="paste-penjualan-textarea"
                rows={5}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder={
                  'Poso\tABC PS\t01/12/2026\tRKP-01\tFJ-001\tToko Sinar Poso\tPoso Kota\t3750000\nMW\tM1 MW\t02/12/2026\tRKP-02\tFJ-002\tToko Jaya Abadi\tBungku\t5200000'
                }
                className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />

              <div className="flex flex-wrap items-center justify-end gap-2">
                {pastedText && (
                  <button
                    type="button"
                    onClick={() => {
                      setPastedText('');
                      setParsedItems([]);
                      setErrorMsg('');
                      setWarnings([]);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer"
                  >
                    Bersihkan
                  </button>
                )}
                <button
                  type="button"
                  disabled={!pastedText.trim()}
                  onClick={handleProcessPastedText}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Proses & Cek Duplikat
                </button>
              </div>
            </div>
          )}

          {/* Error alert */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Parsed Preview & Duplicate Quarantine Summary */}
          {parsedItems.length > 0 && (
            <div className="space-y-3">
              {/* Summary Strip & Import Mode */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    {validItems.length} Faktur Valid (Baru) · Rp {formatNominal(totalValidNominal)}
                  </span>
                  {quarantinedItems.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-semibold">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      {quarantinedItems.length} Dobel Ditahan (Rp{' '}
                      {formatNominal(totalQuarantinedNominal)})
                    </span>
                  )}
                  {skippedRows > 0 && (
                    <span className="text-slate-500">· {skippedRows} baris kosong dilewati</span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs shrink-0">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="import-mode"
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
                        name="import-mode"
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

              {/* Duplicate Quarantine Warning Alert */}
              {quarantinedItems.length > 0 && (
                <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-amber-950 bg-amber-50 border border-amber-300 rounded-md">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-amber-950">
                      Ditemukan {quarantinedItems.length} No Faktur yang sudah terdaftar (dobel) dan
                      ditahan sementara.
                    </div>
                    <p className="text-amber-900 leading-relaxed">
                      {validItems.length > 0 ? (
                        <>
                          <strong>{validItems.length} faktur valid (baru)</strong> akan langsung
                          masuk ke daftar Penjualan, sedangkan{' '}
                          <strong>{quarantinedItems.length} faktur dobel</strong> tidak langsung
                          disimpan dan akan dibuka di panel konfirmasi karantina agar Anda bisa
                          memilih <strong>Timpa Data Lama</strong>,{' '}
                          <strong>Import Sebagai Baris Baru</strong>, atau{' '}
                          <strong>Abaikan / Tolak</strong>.
                        </>
                      ) : (
                        <>
                          Seluruh baris dalam import ini terdeteksi dobel dan ditahan sementara.
                          Klik tombol di bawah untuk membuka panel perbandingan karantina dan
                          memilih tindakan persetujuan manual.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              )}

              {matchedKanvasCount > 0 && (
                <div className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-md">
                  <Truck className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">Auto-Link Delivery Kanvas Terdeteksi:</span>{' '}
                    <strong>{matchedKanvasCount} faktur baru</strong> cocok dengan muatan Kanvas{' '}
                    <span className="font-mono font-semibold">
                      {matchedKanvasCodes.join(', ')}
                    </span>{' '}
                    dan akan otomatis terakumulasi ke Setoran Pengantaran.
                  </div>
                </div>
              )}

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

              {/* Preview Tabs: Valid vs Quarantined Duplicates */}
              {quarantinedItems.length > 0 && (
                <div className="flex items-center gap-1.5 border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('valid')}
                    className={`px-3 py-1.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      activePreviewTab === 'valid'
                        ? 'border-emerald-600 text-emerald-800'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Faktur Valid / Baru ({validItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('duplicate')}
                    className={`px-3 py-1.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      activePreviewTab === 'duplicate'
                        ? 'border-amber-600 text-amber-900'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Faktur Dobel / Karantina ({quarantinedItems.length})
                  </button>
                </div>
              )}

              {/* Preview Table */}
              {activePreviewTab === 'valid' ? (
                <div className="border border-slate-200 rounded-md overflow-x-auto max-h-60">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-50 text-slate-700 sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Poso/MW
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Divisi
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Tgl Faktur
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          No Rekap
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          No Faktur
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Nama Toko
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Area
                        </th>
                        <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                          Jumlah
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {validItems.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                            Tidak ada faktur baru — seluruh baris terdeteksi sebagai No Faktur
                            dobel.
                          </td>
                        </tr>
                      ) : (
                        validItems.slice(0, 50).map((row) => (
                          <tr key={row.id} className="hover:bg-slate-50">
                            <td className="px-3 py-1.5 whitespace-nowrap text-slate-800">
                              {row.posoMw}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap text-slate-800">
                              {row.divisi}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700">
                              {formatDateDDMMYYYY(row.tglFaktur)}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap font-mono text-slate-700">
                              {row.noRekap}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap font-mono text-slate-900 font-semibold">
                              {row.noFaktur}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap text-slate-900">
                              {row.namaToko}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">
                              {row.area}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-right text-slate-900">
                              {formatNominal(row.jumlah)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  {validItems.length > 50 && (
                    <div className="px-3 py-2 text-center text-xs text-slate-500 bg-slate-50 border-t border-slate-200">
                      Menampilkan 50 baris pertama dari {validItems.length} faktur valid yang akan
                      diimport.
                    </div>
                  )}
                </div>
              ) : (
                <div className="border border-amber-300 rounded-md overflow-x-auto max-h-60 bg-amber-50/20">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-amber-100/80 text-amber-950 sticky top-0 border-b border-amber-200">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          No Faktur
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Divisi
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Tgl Faktur (Import / Lama)
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Nama Toko (Import / Lama)
                        </th>
                        <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                          Jumlah (Import / Lama)
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          Keterangan Status
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-200/70 bg-white">
                      {quarantinedItems.slice(0, 50).map((item) => (
                        <tr key={item.quarantineId} className="hover:bg-amber-50/40">
                          <td className="px-3 py-1.5 whitespace-nowrap font-mono font-semibold text-slate-900">
                            {item.incoming.noFaktur}
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-800">
                            {item.incoming.divisi}
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700">
                            {formatDateDDMMYYYY(item.incoming.tglFaktur)}{' '}
                            <span className="text-slate-400">
                              / {formatDateDDMMYYYY(item.existing.tglFaktur)}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-900">
                            {item.incoming.namaToko}
                            {item.incoming.namaToko.trim().toLowerCase() !==
                              item.existing.namaToko.trim().toLowerCase() && (
                              <span className="text-amber-800 ml-1">
                                (Lama: {item.existing.namaToko})
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-right text-slate-900">
                            {formatNominal(item.incoming.jumlah)}{' '}
                            <span className="text-slate-400">
                              / {formatNominal(item.existing.jumlah)}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                              {item.statusLabel}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {quarantinedItems.length > 50 && (
                    <div className="px-3 py-2 text-center text-xs text-amber-900 bg-amber-50 border-t border-amber-200">
                      Menampilkan 50 baris pertama dari {quarantinedItems.length} faktur dobel
                      (seluruh baris akan tampil di panel konfirmasi karantina).
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
          <div className="text-xs text-blue-800 font-medium flex items-center gap-2 min-h-[20px]">
            {isSubmitting && (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{submitProgress || 'Menyimpan & memverifikasi ke Firebase...'}</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!canSubmit || isSubmitting}
              onClick={() => void handleConfirmImport()}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white rounded-md transition-colors cursor-pointer disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed ${
                validItems.length === 0 && quarantinedItems.length > 0
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan &amp; Verifikasi...
                </>
              ) : validItems.length === 0 && quarantinedItems.length > 0 ? (
                <>
                  <ShieldAlert className="w-4 h-4" />
                  Tinjau {quarantinedItems.length} Faktur Dobel (Karantina)
                </>
              ) : quarantinedItems.length > 0 ? (
                <>
                  <Upload className="w-4 h-4" />
                  Import {validItems.length} Valid &amp; Tinjau {quarantinedItems.length} Dobel
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Import {validItems.length > 0 ? `(${validItems.length} Data)` : 'Data'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
