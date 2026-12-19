import { Printer, X } from 'lucide-react';
import { appStorageGetRaw } from '../../services/appStorage';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { TandaTerimaItem } from '../../types/tandaTerima';
import { formatDateDDMMYYYY, formatNominal } from '../../utils/format';

interface PrintTandaTerimaModalProps {
  noTandaTerima: string;
  items: TandaTerimaItem[];
  resolveOriginalStore: (row: TandaTerimaItem) => string;
  onClose: () => void;
}

function getCompanyName(): string {
  try {
    const saved = appStorageGetRaw(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage access issues
  }
  return DEFAULT_COMPANY_NAME;
}

export function PrintTandaTerimaModal({
  noTandaTerima,
  items,
  resolveOriginalStore,
  onClose,
}: PrintTandaTerimaModalProps) {
  if (items.length === 0) return null;

  const companyName = getCompanyName();
  const uniqueStores = Array.from(
    new Set(items.map((r) => r.namaToko.trim()).filter((s) => s && s !== '-'))
  );
  const uniqueDivisi = Array.from(
    new Set(items.map((r) => r.divisi.trim()).filter((d) => d && d !== '-'))
  );
  const uniqueAreas = Array.from(
    new Set(items.map((r) => (r.area || '').trim()).filter((a) => a && a !== '-'))
  );
  const tglTandaTerima = items[0]?.tglTandaTerima || '';
  const totalManual = items.reduce((sum, r) => sum + (Number(r.jumlahManual) || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/55 print:static print:inset-auto print:z-auto print:block print:p-0 print:bg-white"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-tt-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] bg-white border border-slate-300 rounded-xl shadow-2xl flex flex-col overflow-hidden print:max-w-none print:max-h-none print:border-0 print:rounded-none print:shadow-none print:overflow-visible"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Action Bar (hidden when printing) */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0 print:hidden">
          <div>
            <h3 id="print-tt-title" className="text-sm font-bold text-slate-900">
              Preview Cetak Tanda Terima · {noTandaTerima}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Menampilkan {items.length} faktur dengan Nama Toko penerima Tanda Terima
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak / Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup Preview Cetak"
              className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Sheet */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-8 bg-white text-slate-900 print:overflow-visible print:p-2">
          {/* Kop Dokumen */}
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                {companyName}
              </div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">
                TANDA TERIMA FAKTUR
              </h1>
              <div className="text-xs text-slate-600 mt-1">
                Divisi: <span className="font-semibold text-slate-900">{uniqueDivisi.join(', ') || '-'}</span>
              </div>
            </div>

            <div className="text-left sm:text-right text-xs space-y-1 tabular-nums">
              <div>
                <span className="text-slate-500">No Tanda Terima: </span>
                <span className="font-mono font-bold text-slate-900">{noTandaTerima}</span>
              </div>
              <div>
                <span className="text-slate-500">Tanggal: </span>
                <span className="font-mono font-semibold text-slate-900">
                  {tglTandaTerima ? formatDateDDMMYYYY(tglTandaTerima) : '-'}
                </span>
              </div>
            </div>
          </div>

          {/* Info Penerima Tagihan */}
          <div className="my-4 p-3.5 rounded-md border border-slate-300 bg-slate-50/60 print:bg-white">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-slate-500 block">Kepada / Nama Toko Penerima:</span>
                <span className="text-sm font-bold text-slate-900">
                  {uniqueStores.join(', ') || '-'}
                </span>
              </div>
              <div className="sm:text-right">
                <span className="text-slate-500 block">Area / Wilayah:</span>
                <span className="font-semibold text-slate-800">
                  {uniqueAreas.join(', ') || '-'}
                </span>
              </div>
            </div>
          </div>

          {/* Tabel Rincian Faktur */}
          <table className="w-full text-xs border-collapse border border-slate-400">
            <thead>
              <tr className="bg-slate-100 text-slate-800 border-b border-slate-400">
                <th className="px-2.5 py-2 text-center border-r border-slate-300 w-10">No</th>
                <th className="px-2.5 py-2 text-left border-r border-slate-300">No Rekap</th>
                <th className="px-2.5 py-2 text-left border-r border-slate-300">No Faktur</th>
                <th className="px-2.5 py-2 text-left border-r border-slate-300">Tgl Faktur</th>
                <th className="px-2.5 py-2 text-left border-r border-slate-300">Nama Toko</th>
                <th className="px-2.5 py-2 text-right border-r border-slate-300">Nominal (Rp)</th>
                <th className="px-2.5 py-2 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {items.map((row, idx) => {
                const origStore = resolveOriginalStore(row);
                const isDifferentStore =
                  Boolean(origStore) &&
                  origStore.toLowerCase() !== row.namaToko.trim().toLowerCase();

                return (
                  <tr key={row.id}>
                    <td className="px-2.5 py-2 text-center border-r border-slate-300 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-300 font-mono whitespace-nowrap">
                      {row.noRekap || '-'}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-300 font-mono font-semibold whitespace-nowrap">
                      {row.noFaktur}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                      {row.tglFaktur ? formatDateDDMMYYYY(row.tglFaktur) : '-'}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-300">
                      <div className="font-semibold text-slate-900">{row.namaToko}</div>
                      {isDifferentStore && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Faktur awal: {origStore}
                        </div>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right border-r border-slate-300 font-mono tabular-nums font-semibold whitespace-nowrap">
                      {formatNominal(row.jumlahManual)}
                    </td>
                    <td className="px-2.5 py-2 text-slate-700">{row.keterangan || '-'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 border-t-2 border-slate-500 font-bold">
                <td colSpan={5} className="px-3 py-2 text-right border-r border-slate-300">
                  Total Tanda Terima ({items.length} Faktur)
                </td>
                <td className="px-2.5 py-2 text-right border-r border-slate-300 font-mono tabular-nums whitespace-nowrap">
                  Rp {formatNominal(totalManual)}
                </td>
                <td className="px-2.5 py-2" />
              </tr>
            </tfoot>
          </table>

          {/* Tanda Tangan */}
          <div className="grid grid-cols-2 gap-8 pt-10 text-center text-xs text-slate-800">
            <div>
              <div className="font-semibold">Yang Menyerahkan,</div>
              <div className="h-16" />
              <div className="border-t border-slate-400 w-44 mx-auto pt-1 text-slate-600">
                Admin / Pengantar
              </div>
            </div>
            <div>
              <div className="font-semibold">Yang Menerima (Toko),</div>
              <div className="h-16" />
              <div className="border-t border-slate-400 w-48 mx-auto pt-1 text-slate-600">
                {uniqueStores.length === 1 ? uniqueStores[0] : 'Nama Terang & Cap Toko'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
