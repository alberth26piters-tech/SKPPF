import { ChangeEvent, DragEvent, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  addMissingDivisiToMaster,
  findUnregisteredDivisi,
} from '../../data/masterDataStorage';
import { ImportMode } from '../../types/importHistory';
import { normalizeExcelDateToISO, normalizeExcelNumber } from '../../utils/excelNormalize';
import { exportStyledExcel } from '../../utils/excelStyled';
import { formatDateDDMMYYYY, formatNominal, generateId, getTodayISO } from '../../utils/format';
import type { ReturFullRecord } from './ReturFullModule';

const RETUR_FULL_HEADERS = [
  'Tgl Retur',
  'Divisi',
  'No Rekap',
  'No Faktur',
  'Nama Toko',
  'Area',
  'Jumlah',
  'Keterangan',
];

export function downloadReturFullTemplate(): void {
  const sampleRows: (string | number)[][] = [
    RETUR_FULL_HEADERS,
    [
      getTodayISO(),
      'Unicharm',
      'RKP-2612-001',
      'FJ-UNC-2612099',
      'Toko Contoh Poso',
      'Poso Kota',
      1850000,
      'Toko tutup / retur penuh',
    ],
  ];
  exportStyledExcel({
    fileName: 'Template_Import_Retur_Full.xlsx',
    sheets: [
      {
        name: 'Template Retur Full',
        data: sampleRows,
        headerRowIndex: 0,
        baseCols: [
          { wch: 14 },
          { wch: 16 },
          { wch: 16 },
          { wch: 20 },
          { wch: 26 },
          { wch: 16 },
          { wch: 15 },
          { wch: 28 },
        ],
      },
    ],
  });
}

function normalizeHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '').trim();
}

function parseExcelDate(raw: unknown): string {
  return normalizeExcelDateToISO(raw, true);
}

function parseNominal(raw: unknown): number {
  return normalizeExcelNumber(raw, false);
}

export async function parseReturFullFile(
  file: File
): Promise<{ items: ReturFullRecord[]; skipped: number }> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return { items: [], skipped: 0 };

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (matrix.length < 2) return { items: [], skipped: 0 };

  const headerRow = (matrix[0] || []).map((cell) => normalizeHeader(String(cell ?? '')));
  const findCol = (aliases: string[]): number =>
    headerRow.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));

  const colTgl = findCol(['tglretur', 'tanggalretur', 'tglfaktur', 'tanggal', 'tgl']);
  const colDivisi = findCol(['divisi', 'division']);
  const colRekap = findCol(['norekap', 'rekap']);
  const colFaktur = findCol(['nofaktur', 'faktur', 'noinvoice']);
  const colToko = findCol(['namatoko', 'toko', 'outlet', 'customer']);
  const colArea = findCol(['area', 'wilayah']);
  const colJumlah = findCol(['jumlah', 'nominal', 'total', 'nilai']);
  const colKet = findCol(['keterangan', 'ket', 'alasan', 'catatan']);

  if (colFaktur === -1) {
    throw new Error('Kolom "No Faktur" tidak ditemukan pada baris header file.');
  }

  const items: ReturFullRecord[] = [];
  let skipped = 0;

  for (let i = 1; i < matrix.length; i += 1) {
    const row = matrix[i] || [];
    const noFaktur = String(row[colFaktur] ?? '').trim();
    if (!noFaktur) {
      skipped += 1;
      continue;
    }

    items.push({
      id: generateId('rf'),
      tglRetur: colTgl >= 0 ? parseExcelDate(row[colTgl]) : getTodayISO(),
      divisi: (colDivisi >= 0 ? String(row[colDivisi] ?? '').trim() : '') || '-',
      noRekap: (colRekap >= 0 ? String(row[colRekap] ?? '').trim() : '') || '-',
      noFaktur,
      namaToko: (colToko >= 0 ? String(row[colToko] ?? '').trim() : '') || '-',
      area: (colArea >= 0 ? String(row[colArea] ?? '').trim() : '') || '-',
      jumlah: colJumlah >= 0 ? parseNominal(row[colJumlah]) : 0,
      keterangan: colKet >= 0 ? String(row[colKet] ?? '').trim() : '',
    });
  }

  return { items, skipped };
}

interface ImportReturFullModalProps {
  existingItems: ReturFullRecord[];
  onClose: () => void;
  onImport: (
    items: ReturFullRecord[],
    mode: ImportMode,
    fileName: string,
    skippedDuplicates: number,
    addedDivisiCount: number,
    onProgress?: (msg: string) => void
  ) => Promise<{ ok: boolean; errorMessage?: string } | void> | void;
}

export function ImportReturFullModal({
  existingItems,
  onClose,
  onImport,
}: ImportReturFullModalProps) {
  const { canDeleteData } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsedItems, setParsedItems] = useState<ReturFullRecord[]>([]);
  const [skippedRows, setSkippedRows] = useState(0);
  const [mode, setMode] = useState<ImportMode>('append');
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');

  const effectiveMode: ImportMode = canDeleteData ? mode : 'append';

  const existingFakturSet = useMemo(
    () => new Set(existingItems.map((r) => r.noFaktur.trim().toLowerCase())),
    [existingItems]
  );

  const { itemsToImport, duplicateCount } = useMemo(() => {
    const seen = new Set<string>(effectiveMode === 'append' ? existingFakturSet : []);
    const unique: ReturFullRecord[] = [];
    let dup = 0;

    parsedItems.forEach((row) => {
      const key = row.noFaktur.trim().toLowerCase();
      if (seen.has(key)) {
        dup += 1;
        return;
      }
      seen.add(key);
      unique.push(row);
    });

    return { itemsToImport: unique, duplicateCount: dup };
  }, [parsedItems, existingFakturSet, effectiveMode]);

  const totalNominal = useMemo(
    () => itemsToImport.reduce((sum, r) => sum + (Number(r.jumlah) || 0), 0),
    [itemsToImport]
  );

  const processFile = async (file: File) => {
    setErrorMsg('');
    setParsedItems([]);
    setSkippedRows(0);
    setFileName(file.name);
    setIsParsing(true);
    try {
      const res = await parseReturFullFile(file);
      if (res.items.length === 0) {
        setErrorMsg('Tidak ditemukan baris Retur Full valid pada file ini.');
      } else {
        setParsedItems(res.items);
        setSkippedRows(res.skipped);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void processFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const handleConfirm = async () => {
    if (itemsToImport.length === 0 || isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    setSubmitProgress('Menyiapkan batch import Retur Full ke Firebase...');
    try {
      const divisiCandidates = itemsToImport.map((r) => r.divisi).filter((d) => d && d !== '-');
      const missingDivisi = findUnregisteredDivisi(divisiCandidates);
      if (missingDivisi.length > 0) {
        addMissingDivisiToMaster(missingDivisi);
      }
      const res = await onImport(
        itemsToImport,
        effectiveMode,
        fileName || 'Import_Retur_Full.xlsx',
        duplicateCount,
        missingDivisi.length,
        (msg) => setSubmitProgress(msg)
      );
      if (res && res.ok === false) {
        setErrorMsg(
          res.errorMessage || 'Gagal menyimpan & memverifikasi import Retur Full ke Firebase.'
        );
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan import Retur Full.');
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
      aria-labelledby="import-retur-full-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="import-retur-full-title" className="text-base font-bold text-slate-900">
              Import Data Retur Full (Excel / CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Unggah daftar faktur Retur Full secara massal dan tercatat otomatis di History Import.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal import retur full"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center gap-2 text-xs text-slate-700">
              <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Kolom: <strong>Tgl Retur | Divisi | No Rekap | No Faktur | Nama Toko | Area | Jumlah | Keterangan</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={downloadReturFullTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Template Excel
            </button>
          </div>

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
                ? 'border-blue-600 bg-blue-50/50'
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
                    {itemsToImport.length} baris siap import · Total Rp {formatNominal(totalNominal)}
                    {duplicateCount > 0 ? ` · ${duplicateCount} duplikat dilewati` : ''}
                    {skippedRows > 0 ? ` · ${skippedRows} baris kosong` : ''}
                  </span>
                </div>

                <div className="inline-flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="rf-import-mode"
                      checked={effectiveMode === 'append'}
                      onChange={() => setMode('append')}
                    />
                    <span>Tambahkan</span>
                  </label>
                  {canDeleteData && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="rf-import-mode"
                        checked={effectiveMode === 'replace'}
                        onChange={() => setMode('replace')}
                      />
                      <span>Ganti Semua</span>
                    </label>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-md overflow-x-auto max-h-56">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-700 sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Tgl Retur</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Divisi</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">No Rekap</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">No Faktur</th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Nama Toko</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemsToImport.slice(0, 50).map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-1.5 font-mono whitespace-nowrap">
                          {formatDateDDMMYYYY(r.tglRetur)}
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{r.divisi}</td>
                        <td className="px-3 py-1.5 font-mono whitespace-nowrap">{r.noRekap}</td>
                        <td className="px-3 py-1.5 font-mono font-medium whitespace-nowrap">
                          {r.noFaktur}
                        </td>
                        <td className="px-3 py-1.5">{r.namaToko}</td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatNominal(r.jumlah)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={itemsToImport.length === 0 || isSubmitting}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Import {itemsToImport.length > 0 ? `(${itemsToImport.length} Baris)` : ''}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
