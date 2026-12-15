import { FormEvent, useMemo, useState } from 'react';
import { Plus, Truck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { PenjualanItem, WILAYAH_OPTIONS } from '../../types/penjualan';
import {
  cabangToPosoMwLabel,
  inferCabangFromDivisi,
  normalizeCabangWilayah,
} from '../../utils/branchAccess';
import { formatNominal, generateId, getTodayISO } from '../../utils/format';
import {
  getActiveKanvasParents,
  normalizeKanvasCode,
  normalizeKanvasFaktur,
} from '../../utils/kanvasSync';

interface AddPenjualanModalProps {
  masterDivisi?: string[];
  onClose: () => void;
  onAdd: (item: PenjualanItem) => void;
}

export function AddPenjualanModal({ masterDivisi, onClose, onAdd }: AddPenjualanModalProps) {
  const { allowedImportBranches, homebaseCabang } = useAuth();
  const allowedWilayahOptions = useMemo(
    () =>
      WILAYAH_OPTIONS.filter((opt) => {
        const norm = normalizeCabangWilayah(opt);
        return norm !== null && allowedImportBranches.includes(norm);
      }),
    [allowedImportBranches]
  );
  const divisiOptions = masterDivisi ?? loadMasterDivisi();
  const [posoMw, setPosoMw] = useState<string>(() => {
    if (allowedImportBranches.length === 1) {
      return cabangToPosoMwLabel(allowedImportBranches[0]);
    }
    return homebaseCabang === 'MW' ? 'MW' : 'Poso';
  });
  const [divisi, setDivisi] = useState(divisiOptions[0] ?? '');
  const [tglFaktur, setTglFaktur] = useState(getTodayISO());
  const [noRekap, setNoRekap] = useState('');
  const [noFaktur, setNoFaktur] = useState('');
  const [namaToko, setNamaToko] = useState('');
  const [area, setArea] = useState('');
  const [jumlahStr, setJumlahStr] = useState('');
  const [error, setError] = useState('');

  const activeKanvasParents = useMemo(
    () => getActiveKanvasParents(loadDeliveryFromStorage()),
    []
  );

  const matchedKanvasParent = useMemo(() => {
    const code = normalizeKanvasCode(noRekap);
    if (!code) return null;
    return activeKanvasParents.find((p) => normalizeKanvasCode(p.noRekap) === code) ?? null;
  }, [activeKanvasParents, noRekap]);

  const parsedJumlah = Number(jumlahStr.replace(/[^0-9]/g, '')) || 0;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!divisi.trim() || !tglFaktur || !noFaktur.trim() || !namaToko.trim()) {
      setError('Mohon lengkapi minimal Divisi, Tgl Faktur, No Faktur, dan Nama Toko.');
      return;
    }

    if (matchedKanvasParent) {
      const existingPenjualan = loadPenjualanFromStorage();
      const targetCode = normalizeKanvasCode(noRekap);
      const targetFaktur = normalizeKanvasFaktur(noFaktur);
      const alreadyExists = existingPenjualan.some(
        (inv) =>
          normalizeKanvasCode(inv.noRekap) === targetCode &&
          normalizeKanvasFaktur(inv.noFaktur) === targetFaktur
      );
      if (alreadyExists) {
        setError(
          `Faktur ${noFaktur.trim()} sudah terdaftar pada muatan Kanvas ${matchedKanvasParent.noRekap}.`
        );
        return;
      }
    }

    const newItem: PenjualanItem = {
      id: generateId('pj'),
      posoMw: posoMw.trim() || 'Poso',
      divisi: divisi.trim(),
      tglFaktur,
      noRekap: noRekap.trim() || '-',
      noFaktur: noFaktur.trim(),
      namaToko: namaToko.trim(),
      area: area.trim() || '-',
      jumlah: parsedJumlah,
    };

    onAdd(newItem);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-penjualan-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h3 id="add-penjualan-title" className="text-base font-bold text-slate-900">
              Tambah Faktur Penjualan
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Input data faktur penjualan baru secara manual ke daftar penjualan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="add-posomw" className="block text-xs font-semibold text-slate-700 mb-1">
                Poso/MW
              </label>
              <select
                id="add-posomw"
                value={posoMw}
                onChange={(e) => setPosoMw(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                {(allowedWilayahOptions.length > 0 ? allowedWilayahOptions : WILAYAH_OPTIONS).map(
                  (opt) => (
                    <option key={opt} value={opt}>
                      {opt === 'MW' ? 'MW (Morowali)' : opt}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label htmlFor="add-divisi" className="block text-xs font-semibold text-slate-700 mb-1">
                Divisi <span className="text-red-600">*</span>
              </label>
              <select
                id="add-divisi"
                value={divisi}
                onChange={(e) => {
                  const nextDiv = e.target.value;
                  setDivisi(nextDiv);
                  const inferred = inferCabangFromDivisi(nextDiv);
                  if (inferred && allowedImportBranches.includes(inferred)) {
                    setPosoMw(cabangToPosoMwLabel(inferred));
                  }
                }}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">-- Pilih Divisi --</option>
                {divisiOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="add-tgl" className="block text-xs font-semibold text-slate-700 mb-1">
                Tgl Faktur <span className="text-red-600">*</span>
              </label>
              <input
                id="add-tgl"
                type="date"
                value={tglFaktur}
                onChange={(e) => setTglFaktur(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="add-norekap" className="block text-xs font-semibold text-slate-700 mb-1">
                No Rekap
              </label>
              <input
                id="add-norekap"
                type="text"
                list="add-penjualan-kanvas-rekap"
                value={noRekap}
                onChange={(e) => {
                  const val = e.target.value;
                  setNoRekap(val);
                  if (error) setError('');
                  const found = activeKanvasParents.find(
                    (p) => normalizeKanvasCode(p.noRekap) === normalizeKanvasCode(val)
                  );
                  if (found?.divisi && divisiOptions.includes(found.divisi)) {
                    setDivisi(found.divisi);
                  }
                }}
                placeholder="Contoh: RKP-2612-006 atau KANVAS-001"
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              {activeKanvasParents.length > 0 && (
                <datalist id="add-penjualan-kanvas-rekap">
                  {activeKanvasParents.map((p) => (
                    <option key={p.id} value={p.noRekap}>
                      Kanvas · PIC {p.pic} ({p.divisi || '-'})
                    </option>
                  ))}
                </datalist>
              )}
              {matchedKanvasParent && (
                <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-800">
                  <Truck className="w-3 h-3 shrink-0" />
                  Auto-link Kanvas: {matchedKanvasParent.noRekap} (PIC: {matchedKanvasParent.pic})
                </p>
              )}
            </div>

            <div>
              <label htmlFor="add-nofaktur" className="block text-xs font-semibold text-slate-700 mb-1">
                No Faktur <span className="text-red-600">*</span>
              </label>
              <input
                id="add-nofaktur"
                type="text"
                value={noFaktur}
                onChange={(e) => setNoFaktur(e.target.value)}
                placeholder="Contoh: FJ-UNC-2612009"
                className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="add-area" className="block text-xs font-semibold text-slate-700 mb-1">
                Area
              </label>
              <input
                id="add-area"
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="Contoh: Poso Kota, Tentena, Bungku"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="add-toko" className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Toko <span className="text-red-600">*</span>
              </label>
              <input
                id="add-toko"
                type="text"
                value={namaToko}
                onChange={(e) => setNamaToko(e.target.value)}
                placeholder="Contoh: Toko Sinar Poso"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="add-jumlah" className="block text-xs font-semibold text-slate-700">
                  Jumlah (Nominal)
                </label>
                {parsedJumlah > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    Pratinjau: Rp {formatNominal(parsedJumlah)}
                  </span>
                )}
              </div>
              <input
                id="add-jumlah"
                type="text"
                inputMode="numeric"
                value={jumlahStr}
                onChange={(e) => setJumlahStr(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Contoh: 4500000"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-right text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Simpan Faktur
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
