import { ChangeEvent, DragEvent, FormEvent, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { loadDeliveryFromStorage, saveDeliveryToStorage } from '../../data/deliveryStorage';
import { executeVerifiedModuleImport } from '../../data/importHistoryStorage';
import { loadPenjualanFromStorage, savePenjualanToStorage } from '../../data/penjualanStorage';
import { isKanvasParentDelivery } from '../../types/delivery';
import { PENJUALAN_STORAGE_KEY, PenjualanItem, WILAYAH_OPTIONS } from '../../types/penjualan';
import { SETORAN_PENGANTARAN_STORAGE_KEY } from '../../types/setoranPengantaran';
import {
  cabangToPosoMwLabel,
  inferCabangFromDivisi,
  inferStrictDivisiCabang,
  normalizeCabangWilayah,
} from '../../utils/branchAccess';
import {
  downloadKanvasFakturTemplate,
  parseKanvasFakturFile,
} from '../../utils/excelKanvasFaktur';
import { formatDateDDMMYYYY, formatNominal, generateId, getTodayISO } from '../../utils/format';
import {
  appendKanvasInvoicesToPenjualan,
  normalizeKanvasCode,
  normalizeKanvasFaktur,
} from '../../utils/kanvasSync';

export interface KanvasTargetMeta {
  kanvasCode: string;
  divisi: string;
  posoMw: string;
  pic: string;
  dTeam: string;
  tglMuat: string;
}

interface AddKanvasFakturModalProps {
  meta: KanvasTargetMeta;
  onClose: () => void;
  onCommitted: (
    addedItems: PenjualanItem[],
    allPenjualan: PenjualanItem[],
    keepOpen: boolean
  ) => void;
}

export function AddKanvasFakturModal({
  meta,
  onClose,
  onCommitted,
}: AddKanvasFakturModalProps) {
  const inferredMetaCabang =
    inferStrictDivisiCabang(meta.divisi) ??
    normalizeCabangWilayah(meta.posoMw) ??
    inferCabangFromDivisi(meta.divisi);
  const [posoMw, setPosoMw] = useState<string>(
    inferredMetaCabang ? cabangToPosoMwLabel(inferredMetaCabang) : meta.posoMw || 'Poso'
  );
  const [tglFaktur, setTglFaktur] = useState<string>(getTodayISO());
  const [noFaktur, setNoFaktur] = useState<string>('');
  const [namaToko, setNamaToko] = useState<string>('');
  const [area, setArea] = useState<string>('');
  const [jumlahStr, setJumlahStr] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [addedSessionCount, setAddedSessionCount] = useState<number>(0);

  const noFakturInputRef = useRef<HTMLInputElement>(null);

  const parsedJumlah = Number(jumlahStr.replace(/[^0-9]/g, '')) || 0;

  const commitEntry = (keepOpen: boolean) => {
    const cleanFaktur = noFaktur.trim();
    const cleanToko = namaToko.trim();

    if (!tglFaktur) {
      setErrorMsg('Tgl Faktur wajib diisi.');
      return;
    }
    if (!cleanFaktur) {
      setErrorMsg('No Faktur wajib diisi.');
      return;
    }
    if (!cleanToko) {
      setErrorMsg('Nama Toko wajib diisi.');
      return;
    }
    if (parsedJumlah <= 0) {
      setErrorMsg('Jumlah nominal faktur harus lebih dari 0.');
      return;
    }

    const existingPenjualan = loadPenjualanFromStorage();
    const targetCode = normalizeKanvasCode(meta.kanvasCode);
    const targetFaktur = normalizeKanvasFaktur(cleanFaktur);

    const isDuplicate = existingPenjualan.some(
      (inv) =>
        normalizeKanvasCode(inv.noRekap) === targetCode &&
        normalizeKanvasFaktur(inv.noFaktur) === targetFaktur
    );
    if (isDuplicate) {
      setErrorMsg(
        `No Faktur "${cleanFaktur}" sudah terdaftar pada muatan Kanvas ${meta.kanvasCode}.`
      );
      return;
    }

    const newInvoice: PenjualanItem = {
      id: generateId('pj_kvs'),
      posoMw: posoMw.trim() || 'Poso',
      divisi: meta.divisi || '-',
      tglFaktur,
      noRekap: meta.kanvasCode,
      noFaktur: cleanFaktur,
      namaToko: cleanToko,
      area: area.trim() || '-',
      jumlah: parsedJumlah,
    };

    const result = appendKanvasInvoicesToPenjualan(
      [newInvoice],
      existingPenjualan,
      savePenjualanToStorage
    );

    if (result.added.length === 0) {
      setErrorMsg(`No Faktur "${cleanFaktur}" sudah ada di data Penjualan.`);
      return;
    }

    onCommitted(result.added, result.allPenjualan, keepOpen);

    if (keepOpen) {
      setAddedSessionCount((c) => c + 1);
      setNoFaktur('');
      setNamaToko('');
      setArea('');
      setJumlahStr('');
      setErrorMsg('');
      noFakturInputRef.current?.focus();
    } else {
      onClose();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitEntry(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-kanvas-faktur-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div>
            <h3 id="add-kanvas-faktur-title" className="text-sm sm:text-base font-bold text-slate-900">
              Tambah Faktur Kanvas
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Otomatis tersimpan ke Penjualan & siap diisi pelunasan di Setoran Pengantaran
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form tambah faktur kanvas"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Context Strip */}
          <div className="px-3.5 py-2.5 bg-indigo-50/80 border border-indigo-200 rounded-md text-xs text-indigo-950 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Truck className="w-3.5 h-3.5 text-indigo-700" />
              No Rekap: <span className="font-mono font-bold">{meta.kanvasCode}</span>
            </span>
            <span>·</span>
            <span>
              Divisi: <strong>{meta.divisi}</strong>
            </span>
            <span>·</span>
            <span>
              PIC: <strong>{meta.pic}</strong>
            </span>
          </div>

          {addedSessionCount > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {addedSessionCount} faktur kanvas berhasil ditambahkan & disinkronkan ke Penjualan.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="kvs-faktur-tgl"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Tgl Faktur <span className="text-red-600">*</span>
              </label>
              <input
                id="kvs-faktur-tgl"
                type="date"
                value={tglFaktur}
                onChange={(e) => {
                  setTglFaktur(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="kvs-faktur-poso"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Poso/MW <span className="text-red-600">*</span>
              </label>
              <select
                id="kvs-faktur-poso"
                value={posoMw}
                onChange={(e) => setPosoMw(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                {WILAYAH_OPTIONS.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="kvs-faktur-no"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                No Faktur <span className="text-red-600">*</span>
              </label>
              <input
                ref={noFakturInputRef}
                id="kvs-faktur-no"
                type="text"
                value={noFaktur}
                onChange={(e) => {
                  setNoFaktur(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Contoh: FJ-KVS-001"
                autoFocus
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="kvs-faktur-jumlah"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Jumlah (Rp) <span className="text-red-600">*</span>
              </label>
              <input
                id="kvs-faktur-jumlah"
                type="text"
                inputMode="numeric"
                value={jumlahStr}
                onChange={(e) => {
                  setJumlahStr(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Contoh: 2450000"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              {parsedJumlah > 0 && (
                <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-1 text-right">
                  Rp {formatNominal(parsedJumlah)}
                </p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="kvs-faktur-toko"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nama Toko <span className="text-red-600">*</span>
              </label>
              <input
                id="kvs-faktur-toko"
                type="text"
                value={namaToko}
                onChange={(e) => {
                  setNamaToko(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Contoh: Toko Sinar Poso"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="kvs-faktur-area"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Area
              </label>
              <input
                id="kvs-faktur-area"
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="Contoh: Poso Kota, Tentena, Bahodopi (opsional)"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={() => commitEntry(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 rounded-md cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Simpan & Tambah Lagi
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              Simpan Faktur
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ImportKanvasFakturModalProps {
  meta: KanvasTargetMeta;
  onClose: () => void;
  onImported: (
    addedItems: PenjualanItem[],
    allPenjualan: PenjualanItem[],
    skippedDuplicates: number
  ) => void;
}

export function ImportKanvasFakturModal({
  meta,
  onClose,
  onImported,
}: ImportKanvasFakturModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<PenjualanItem[]>([]);
  const [skippedRows, setSkippedRows] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');

  const existingFakturKeySet = useMemo(() => {
    const set = new Set<string>();
    const targetCode = normalizeKanvasCode(meta.kanvasCode);
    loadPenjualanFromStorage().forEach((inv) => {
      if (normalizeKanvasCode(inv.noRekap) !== targetCode) return;
      const fk = normalizeKanvasFaktur(inv.noFaktur);
      if (fk && fk !== '-') set.add(fk);
    });
    return set;
  }, [meta.kanvasCode]);

  const { itemsToImport, duplicateCount } = useMemo(() => {
    const fresh: PenjualanItem[] = [];
    const seen = new Set<string>(existingFakturKeySet);
    let dup = 0;

    parsedItems.forEach((row) => {
      const fk = normalizeKanvasFaktur(row.noFaktur);
      if (fk && fk !== '-' && seen.has(fk)) {
        dup += 1;
        return;
      }
      if (fk) seen.add(fk);
      fresh.push(row);
    });

    return { itemsToImport: fresh, duplicateCount: dup };
  }, [parsedItems, existingFakturKeySet]);

  const totalNominal = useMemo(
    () => itemsToImport.reduce((sum, item) => sum + (Number(item.jumlah) || 0), 0),
    [itemsToImport]
  );

  const processFile = async (file: File) => {
    setErrorMsg('');
    setWarnings([]);
    setSkippedRows(0);
    setParsedItems([]);
    setFileName(file.name);
    setIsParsing(true);

    try {
      const inferredKanvasCabang =
        inferStrictDivisiCabang(meta.divisi) ??
        normalizeCabangWilayah(meta.posoMw) ??
        inferCabangFromDivisi(meta.divisi);
      const effectiveDefaultPosoMw = inferredKanvasCabang
        ? cabangToPosoMwLabel(inferredKanvasCabang)
        : meta.posoMw || '';

      const result = await parseKanvasFakturFile(file, {
        kanvasCode: meta.kanvasCode,
        divisi: meta.divisi,
        defaultPosoMw: effectiveDefaultPosoMw,
      });
      if (result.items.length === 0) {
        setErrorMsg(
          'Tidak ditemukan baris faktur valid. Pastikan file memiliki kolom Tgl Faktur, No Faktur, Nama Toko, Area, dan Jumlah.'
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
    if (itemsToImport.length === 0 || isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    setSubmitProgress('Menyiapkan batch import Faktur Kanvas ke Firebase...');

    try {
      const existingPenjualan = loadPenjualanFromStorage();
      const existingPairKeys = new Set<string>();
      existingPenjualan.forEach((inv) => {
        const rk = normalizeKanvasCode(inv.noRekap);
        const fk = normalizeKanvasFaktur(inv.noFaktur);
        if (rk && rk !== '-' && fk && fk !== '-') {
          existingPairKeys.add(`${rk}||${fk}`);
        }
      });

      const netNewItems = itemsToImport.filter((item) => {
        const rk = normalizeKanvasCode(item.noRekap);
        const fk = normalizeKanvasFaktur(item.noFaktur);
        return !(rk && rk !== '-' && fk && fk !== '-' && existingPairKeys.has(`${rk}||${fk}`));
      });

      if (netNewItems.length === 0) {
        onImported([], existingPenjualan, duplicateCount + itemsToImport.length);
        onClose();
        return;
      }

      const res = await executeVerifiedModuleImport<PenjualanItem>({
        modul: 'Kanvas',
        fileName: fileName || `Import_Kanvas_${meta.kanvasCode}.xlsx`,
        importedItems: netNewItems,
        mode: 'append',
        currentTargetItems: existingPenjualan,
        storageKey: SETORAN_PENGANTARAN_STORAGE_KEY,
        targetStorageKey: PENJUALAN_STORAGE_KEY,
        secondaryStorageKey: PENJUALAN_STORAGE_KEY,
        metaInfo: `${meta.kanvasCode} · ${meta.divisi} · PIC ${meta.pic}`,
        prepend: true,
        getDedupeKey: (item) => {
          const rk = normalizeKanvasCode(item.noRekap);
          const fk = normalizeKanvasFaktur(item.noFaktur);
          return rk && rk !== '-' && fk && fk !== '-' ? `${rk}||${fk}` : fk || null;
        },
        onProgress: (msg) => setSubmitProgress(msg),
      });

      if (!res.ok) {
        setErrorMsg(
          res.errorMessage || 'Gagal menyimpan & memverifikasi Faktur Kanvas ke Firebase.'
        );
        return;
      }

      // Pastikan dokumen induk Kanvas di skppf_delivery juga memiliki cabang & posoMw yang akurat
      const targetCabang =
        inferStrictDivisiCabang(meta.divisi) ??
        normalizeCabangWilayah(netNewItems[0]?.posoMw) ??
        inferCabangFromDivisi(meta.divisi) ??
        normalizeCabangWilayah(meta.posoMw);
      if (targetCabang) {
        const deliveries = loadDeliveryFromStorage();
        const targetCodeNorm = normalizeKanvasCode(meta.kanvasCode);
        let parentChanged = false;
        const nextDeliveries = deliveries.map((dlv) => {
          if (!isKanvasParentDelivery(dlv)) return dlv;
          if (normalizeKanvasCode(dlv.noRekap) !== targetCodeNorm) return dlv;
          const nextPoso = cabangToPosoMwLabel(targetCabang);
          if (dlv.cabang === targetCabang && dlv.posoMw === nextPoso) return dlv;
          parentChanged = true;
          return { ...dlv, cabang: targetCabang, posoMw: nextPoso };
        });
        if (parentChanged) {
          saveDeliveryToStorage(nextDeliveries);
        }
      }

      onImported(
        res.taggedItems,
        res.updatedTargetItems,
        duplicateCount + res.skippedDuplicatesInCommit
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan import Faktur Kanvas.');
    } finally {
      setIsSubmitting(false);
      setSubmitProgress('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-kanvas-faktur-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="import-kanvas-faktur-title" className="text-base font-bold text-slate-900">
              Import Faktur Kanvas (Excel / CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Semua faktur yang diimport otomatis terikat ke{' '}
              <strong className="font-mono text-indigo-800">{meta.kanvasCode}</strong> ({meta.divisi})
              dan tersimpan ke Penjualan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal import faktur kanvas"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Template Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center gap-2.5 text-xs text-slate-700">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Format kolom: <strong>Tgl Faktur | No Faktur | Nama Toko | Area | Jumlah | Poso/MW</strong>{' '}
                (No Rekap & Divisi terisi otomatis).
              </span>
            </div>
            <button
              type="button"
              onClick={() => downloadKanvasFakturTemplate(meta.kanvasCode, meta.posoMw || 'Poso')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Template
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
                ? 'border-indigo-600 bg-indigo-50/60'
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
                  : 'Klik untuk memilih file Excel/CSV atau seret ke sini'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Faktur hari sebelumnya yang sudah disetor tetap utuh dan tidak tertimpa.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {parsedItems.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="tabular-nums">
                    {itemsToImport.length} faktur baru siap masuk · Total Rp{' '}
                    {formatNominal(totalNominal)}
                    {duplicateCount > 0 ? ` · ${duplicateCount} duplikat dilewati` : ''}
                    {skippedRows > 0 ? ` · ${skippedRows} baris kosong dilewati` : ''}
                  </span>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="px-3.5 py-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                  {warnings.slice(0, 3).map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}

              <div className="border border-slate-200 rounded-md overflow-x-auto max-h-60">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-700 sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Poso/MW</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Tgl Faktur</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">No Rekap</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">No Faktur</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Nama Toko</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Area</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemsToImport.slice(0, 50).map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 whitespace-nowrap text-slate-800">{row.posoMw}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-slate-700">
                          {formatDateDDMMYYYY(row.tglFaktur)}
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap font-mono text-indigo-800 font-semibold">
                          {row.noRekap}
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap font-mono text-slate-900">
                          {row.noFaktur}
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap text-slate-900">{row.namaToko}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">{row.area}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap font-mono tabular-nums text-right text-slate-900">
                          {formatNominal(row.jumlah)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {itemsToImport.length > 50 && (
                  <div className="px-3 py-2 text-center text-xs text-slate-500 bg-slate-50 border-t border-slate-200">
                    Menampilkan 50 dari {itemsToImport.length} faktur baru yang akan diimport.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2.5 px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
          <div className="text-xs text-indigo-800 font-medium flex items-center gap-2 min-h-[20px]">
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
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={itemsToImport.length === 0 || isSubmitting}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Import {itemsToImport.length > 0 ? `(${itemsToImport.length} Faktur)` : 'Faktur'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
