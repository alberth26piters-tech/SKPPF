import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FilePlus2,
  Link2,
  Package,
  Search,
  Sparkles,
  Truck,
  Unlink2,
  X,
} from 'lucide-react';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { buildFMLockedInvoiceLookup } from '../../services/konfirmasiSelesaiService';
import { DeliveryItem, isMergedDelivery } from '../../types/delivery';
import { PenjualanItem, WILAYAH_OPTIONS } from '../../types/penjualan';
import {
  getAvailableInvoicesForLinking,
  getDeliverySjLabel,
  rankInvoicesForFakturMenyusul,
  relinkFakturMenyusulDelivery,
  RelinkFakturMenyusulResult,
  unlinkFakturMenyusulDelivery,
  UnlinkFakturMenyusulResult,
} from '../../utils/fakturMenyusulSync';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { normInvoiceKey } from '../../utils/partialInvoice';

interface EditTautanFakturModalProps {
  isOpen: boolean;
  targetDelivery: DeliveryItem | null;
  allDeliveries: DeliveryItem[];
  allPenjualan: PenjualanItem[];
  initialConfirmUnlink?: boolean;
  onClose: () => void;
  onRelinked: (result: RelinkFakturMenyusulResult) => void;
  onUnlinked: (result: UnlinkFakturMenyusulResult) => void;
}

export const EditTautanFakturModal: React.FC<EditTautanFakturModalProps> = ({
  isOpen,
  targetDelivery,
  allDeliveries,
  allPenjualan,
  initialConfirmUnlink = false,
  onClose,
  onRelinked,
  onUnlinked,
}) => {
  const [activeTab, setActiveTab] = useState<'existing' | 'manual'>('existing');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual replacement invoice fields
  const [manualPosoMw, setManualPosoMw] = useState('Poso');
  const [manualDivisi, setManualDivisi] = useState('');
  const [manualTglFaktur, setManualTglFaktur] = useState(getTodayISO());
  const [manualNoRekap, setManualNoRekap] = useState('');
  const [manualNoFaktur, setManualNoFaktur] = useState('');
  const [manualNamaToko, setManualNamaToko] = useState('');
  const [manualArea, setManualArea] = useState('');
  const [manualJumlah, setManualJumlah] = useState('');

  const masterDivisiOptions = useMemo(() => loadMasterDivisi(), [isOpen]);

  // Check if there are merged supporting deliveries linked to this primary delivery
  const supportingMergedCount = useMemo(() => {
    if (!targetDelivery || isMergedDelivery(targetDelivery)) return 0;
    return allDeliveries.filter(
      (d) => isMergedDelivery(d) && d.merged_into_delivery_id === targetDelivery.id
    ).length;
  }, [targetDelivery, allDeliveries]);

  // Check if there is an existing Setoran Pengantaran record with financial inputs
  const hasExistingSetoranActivity = useMemo(() => {
    if (!isOpen || !targetDelivery) return false;
    const setoran = loadSetoranPengantaranFromStorage().find(
      (sp) => sp.deliveryId === targetDelivery.id
    );
    if (!setoran) return false;
    return (
      (Number(setoran.pending) || 0) !== 0 ||
      (Number(setoran.retur) || 0) !== 0 ||
      (Number(setoran.kredit) || 0) !== 0 ||
      (Number(setoran.tunai) || 0) !== 0 ||
      (Number(setoran.transfer) || 0) !== 0 ||
      (Number(setoran.cek) || 0) !== 0 ||
      (Number(setoran.aje) || 0) !== 0
    );
  }, [isOpen, targetDelivery]);

  // Available replacement Penjualan invoices (excluding already-loaded deliveries, and excluding the identical current invoice)
  const rankedReplacementInvoices = useMemo(() => {
    if (!targetDelivery) return [];
    const currentFakturKey = normInvoiceKey(targetDelivery.noFaktur);
    const available = getAvailableInvoicesForLinking(allPenjualan, allDeliveries, {
      excludeDeliveryIds: [targetDelivery.id],
    }).filter((inv) => {
      if (targetDelivery.penjualanId && inv.id === targetDelivery.penjualanId) return false;
      if (currentFakturKey && normInvoiceKey(inv.noFaktur) === currentFakturKey) return false;
      return true;
    });
    return rankInvoicesForFakturMenyusul(targetDelivery, available);
  }, [targetDelivery, allPenjualan, allDeliveries]);

  const filteredRankedInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return rankedReplacementInvoices;
    const digitsQuery = q.replace(/[^\d]/g, '');
    return rankedReplacementInvoices.filter(({ invoice }) => {
      const jumlahStr = String(invoice.jumlah ?? '');
      return (
        invoice.namaToko.toLowerCase().includes(q) ||
        invoice.noFaktur.toLowerCase().includes(q) ||
        invoice.noRekap.toLowerCase().includes(q) ||
        (invoice.divisi || '').toLowerCase().includes(q) ||
        (invoice.area || '').toLowerCase().includes(q) ||
        (digitsQuery !== '' && jumlahStr.includes(digitsQuery))
      );
    });
  }, [rankedReplacementInvoices, searchTerm]);

  useEffect(() => {
    if (!isOpen || !targetDelivery) return;
    setActiveTab('existing');
    setSearchTerm('');
    setSelectedInvoiceId('');
    setConfirmUnlink(initialConfirmUnlink);
    setError(null);

    setManualPosoMw(targetDelivery.posoMw?.trim() || 'Poso');
    setManualDivisi(
      targetDelivery.original_divisi_menyusul?.trim() ||
        targetDelivery.divisi?.trim() ||
        masterDivisiOptions[0] ||
        ''
    );
    setManualTglFaktur(targetDelivery.tglFaktur || targetDelivery.tglMuat || getTodayISO());
    setManualNoRekap('');
    setManualNoFaktur('');
    setManualNamaToko(
      targetDelivery.original_nama_toko_menyusul?.trim() || targetDelivery.namaToko || ''
    );
    setManualArea(
      targetDelivery.original_area_menyusul?.trim() ||
        (targetDelivery.area && targetDelivery.area !== '-' ? targetDelivery.area : '')
    );
    setManualJumlah('');
  }, [isOpen, targetDelivery, initialConfirmUnlink, masterDivisiOptions]);

  if (!isOpen || !targetDelivery) return null;

  const selectedNewInvoice = rankedReplacementInvoices.find(
    (r) => r.invoice.id === selectedInvoiceId
  )?.invoice;

  const sjLabel = getDeliverySjLabel(targetDelivery);
  const isTargetMerged = isMergedDelivery(targetDelivery);
  const manualNominalPreview = Number(String(manualJumlah).replace(/[^\d.-]/g, '')) || 0;

  const handleSaveRelink = () => {
    setError(null);

    if (activeTab === 'existing') {
      if (!selectedNewInvoice) {
        setError('Pilih 1 faktur pengganti dari daftar Penjualan terlebih dahulu.');
        return;
      }

      const result = relinkFakturMenyusulDelivery({
        targetDelivery,
        newInvoice: selectedNewInvoice,
        allDeliveries,
        allPenjualan,
      });
      onRelinked(result);
      onClose();
      return;
    }

    const cleanNoFaktur = manualNoFaktur.trim();
    const cleanNamaToko = manualNamaToko.trim();
    const cleanDivisi = manualDivisi.trim();
    const cleanJumlah = Number(String(manualJumlah).replace(/[^\d.-]/g, '')) || 0;

    if (!cleanNoFaktur) {
      setError('No Faktur resmi baru wajib diisi.');
      return;
    }
    if (normInvoiceKey(cleanNoFaktur) === normInvoiceKey(targetDelivery.noFaktur)) {
      setError('No Faktur baru sama dengan No Faktur yang sedang tertaut saat ini.');
      return;
    }
    const lockedLookup = buildFMLockedInvoiceLookup({
      penjualanList: allPenjualan,
      deliveryList: allDeliveries,
    });
    if (lockedLookup.lockedFakturKeys.has(normInvoiceKey(cleanNoFaktur))) {
      setError(
        `No Faktur "${cleanNoFaktur}" sudah dikonfirmasi Selesai untuk Faktur Menyusul di Beranda sehingga tidak dapat ditautkan ulang. Batalkan status Selesai dari Beranda jika perlu koreksi.`
      );
      return;
    }
    if (!cleanNamaToko) {
      setError('Nama Toko wajib diisi.');
      return;
    }
    if (!cleanDivisi) {
      setError('Divisi wajib dipilih.');
      return;
    }
    if (cleanJumlah <= 0) {
      setError('Jumlah nominal faktur baru harus lebih besar dari 0.');
      return;
    }

    const result = relinkFakturMenyusulDelivery({
      targetDelivery,
      allDeliveries,
      allPenjualan,
      manualNewInvoice: {
        posoMw: manualPosoMw || 'Poso',
        divisi: cleanDivisi,
        tglFaktur: manualTglFaktur || getTodayISO(),
        noRekap: manualNoRekap.trim() || '-',
        noFaktur: cleanNoFaktur,
        namaToko: cleanNamaToko,
        area: manualArea.trim() || '-',
        jumlah: cleanJumlah,
      },
    });
    onRelinked(result);
    onClose();
  };

  const handleConfirmUnlink = () => {
    setError(null);
    const result = unlinkFakturMenyusulDelivery({
      targetDelivery,
      allDeliveries,
      allPenjualan,
    });
    onUnlinked(result);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-tautan-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 backdrop-blur-[1px]"
    >
      <div className="flex max-h-[92vh] w-[95vw] max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 bg-gradient-to-r from-blue-50 via-white to-slate-50 px-5 py-4">
          <div className="min-w-0 pr-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-blue-800 border border-blue-200">
                <Link2 className="h-3.5 w-3.5" />
                Edit Tautan Faktur Menyusul
              </span>
              {sjLabel && (
                <span className="inline-flex items-center rounded bg-slate-100 px-2 py-0.5 text-xs font-mono font-semibold text-slate-700 border border-slate-200">
                  Ex SJ: {sjLabel}
                </span>
              )}
              {isTargetMerged && (
                <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 border border-amber-200">
                  Baris Pendukung Gabungan
                </span>
              )}
            </div>
            <h2 id="edit-tautan-title" className="mt-1.5 text-base font-bold text-slate-900">
              Perbaiki atau Lepas Tautan Faktur Delivery
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ganti tautan ke faktur resmi yang benar atau lepas tautan untuk mengembalikan baris
              ini ke status <strong>Faktur Menyusul</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
            aria-label="Tutup modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Section 1: Informasi Delivery + Faktur Tertaut Saat Ini */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Informasi Delivery (Referensi Fisik) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Truck className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                Informasi Pengiriman (Delivery)
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                <div>
                  <dt className="text-[11px] text-slate-500">Tanggal Muat</dt>
                  <dd className="font-semibold text-slate-900 tabular-nums">
                    {formatDateDDMMYYYY(targetDelivery.tglMuat)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Rit / Divisi</dt>
                  <dd className="font-semibold text-slate-900">
                    {targetDelivery.rit} · {targetDelivery.divisi || '-'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">PIC / Sopir</dt>
                  <dd className="font-semibold text-slate-900">{targetDelivery.pic || '-'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500">Armada / D Team</dt>
                  <dd className="font-semibold text-slate-900">{targetDelivery.dTeam || '-'}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[11px] text-slate-500">Nama Toko</dt>
                  <dd className="font-semibold text-slate-900">
                    {targetDelivery.original_nama_toko_menyusul || targetDelivery.namaToko}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[11px] text-slate-500">Keterangan / Barang Menyusul</dt>
                  <dd className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    {sjLabel && (
                      <span className="inline-flex items-center rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                        SJ: {sjLabel}
                      </span>
                    )}
                    {targetDelivery.ketBarangDikirim && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
                        <Package className="h-3 w-3 text-amber-700" />
                        {targetDelivery.ketBarangDikirim}
                      </span>
                    )}
                    {!sjLabel && !targetDelivery.ketBarangDikirim && (
                      <span className="text-slate-700">{targetDelivery.keterangan || '-'}</span>
                    )}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Nomor Faktur Tertaut Saat Ini */}
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3.5 space-y-2 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-950">
                    Faktur Tertaut Saat Ini (Lama)
                  </span>
                  {supportingMergedCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-100 text-blue-800 border border-blue-200">
                      +{supportingMergedCount} baris gabungan
                    </span>
                  )}
                </div>

                <div className="rounded-md bg-white border border-amber-200/80 px-3 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {targetDelivery.noFaktur}
                    </span>
                    <span className="font-mono text-sm font-bold text-amber-900 tabular-nums">
                      Rp {formatNominal(targetDelivery.jumlah)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700 font-medium">
                    {targetDelivery.namaToko}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Tgl Faktur: {formatDateDDMMYYYY(targetDelivery.tglFaktur)} · No Rekap:{' '}
                    <span className="font-mono">{targetDelivery.noRekap || '-'}</span>
                  </div>
                </div>
              </div>

              {hasExistingSetoranActivity && (
                <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-100/70 px-2.5 py-2 text-[11px] text-amber-950">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Baris ini sudah memiliki input di <strong>Setoran Pengantaran</strong>.
                    Mengganti faktur akan memperbarui referensi faktur &amp; nominalnya; melepas
                    tautan akan menghapus setoran terkait baris ini.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Inline Unlink Confirmation Strip */}
          {confirmUnlink && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <Unlink2 className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs text-rose-900">
                  <p className="font-bold">
                    Konfirmasi Lepas Tautan Faktur ({targetDelivery.noFaktur})
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    Baris pengiriman ini
                    {supportingMergedCount > 0
                      ? ` beserta ${supportingMergedCount} baris pengiriman gabungannya`
                      : ''}{' '}
                    akan dikembalikan ke status <strong>Faktur Menyusul</strong> (menunggu faktur
                    resmi), dan faktur <strong>{targetDelivery.noFaktur}</strong> akan dilepas agar
                    dapat dipilih ulang di Penjualan / Delivery.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmUnlink(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmUnlink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md shadow-xs cursor-pointer"
                >
                  <Unlink2 className="h-3.5 w-3.5" />
                  Ya, Lepas Tautan &amp; Kembalikan ke Faktur Menyusul
                </button>
              </div>
            </div>
          )}

          {/* Mode Tabs: Pick New Invoice from Penjualan vs Manual Input */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-100/70 p-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('existing');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'existing'
                  ? 'bg-white text-blue-700 shadow-sm border border-blue-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              Pilih Faktur Baru dari Penjualan ({rankedReplacementInvoices.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('manual');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'manual'
                  ? 'bg-white text-emerald-700 shadow-sm border border-emerald-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Input Faktur Baru (Manual)
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {activeTab === 'existing' ? (
            <div className="space-y-3">
              {/* Search Autocomplete Input */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Cari No Faktur baru, Nama Toko, No Rekap, Divisi, atau Nominal..."
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {/* Preview Comparison when a new invoice is selected */}
              {selectedNewInvoice && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-900 mb-1.5">
                    Pratinjau Perubahan Tautan Faktur
                  </p>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <div className="flex-1 rounded bg-white/90 border border-slate-200 px-2.5 py-1.5">
                      <div className="text-[10px] font-semibold text-slate-500">Faktur Lama</div>
                      <div className="font-mono font-bold text-slate-700 line-through">
                        {targetDelivery.noFaktur}
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">
                        {targetDelivery.namaToko} · Rp {formatNominal(targetDelivery.jumlah)}
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-emerald-700 shrink-0 self-center rotate-90 sm:rotate-0" />
                    <div className="flex-1 rounded bg-white border border-emerald-300 px-2.5 py-1.5">
                      <div className="text-[10px] font-semibold text-emerald-700">Faktur Baru</div>
                      <div className="font-mono font-bold text-emerald-900">
                        {selectedNewInvoice.noFaktur}
                      </div>
                      <div className="text-[11px] text-slate-800 font-medium truncate">
                        {selectedNewInvoice.namaToko} ·{' '}
                        <strong className="tabular-nums">
                          Rp {formatNominal(selectedNewInvoice.jumlah)}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Available Invoices List */}
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="max-h-[34vh] overflow-y-auto overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="w-10 px-3 py-2.5 text-center">Pilih</th>
                        <th className="px-3 py-2.5">Tgl Faktur</th>
                        <th className="px-3 py-2.5">Divisi</th>
                        <th className="px-3 py-2.5">No Rekap</th>
                        <th className="px-3 py-2.5">No Faktur</th>
                        <th className="px-3 py-2.5">Nama Toko</th>
                        <th className="px-3 py-2.5 text-right">Nominal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRankedInvoices.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-xs text-slate-500"
                          >
                            Tidak ada faktur Penjualan pengganti yang tersedia. Gunakan tab{' '}
                            <button
                              type="button"
                              onClick={() => setActiveTab('manual')}
                              className="font-semibold text-blue-600 underline cursor-pointer"
                            >
                              Input Faktur Baru (Manual)
                            </button>{' '}
                            jika faktur belum diinput di menu Penjualan.
                          </td>
                        </tr>
                      ) : (
                        filteredRankedInvoices.map(
                          ({ invoice, isExactStoreDivisiMatch, matchStore }) => {
                            const isSelected = selectedInvoiceId === invoice.id;
                            return (
                              <tr
                                key={invoice.id}
                                onClick={() => {
                                  setError(null);
                                  setSelectedInvoiceId(invoice.id);
                                }}
                                className={`cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'bg-blue-50/90'
                                    : isExactStoreDivisiMatch
                                    ? 'bg-emerald-50/40 hover:bg-emerald-50/80'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="px-3 py-2 text-center">
                                  <input
                                    type="radio"
                                    name="replacement-invoice"
                                    checked={isSelected}
                                    onChange={() => {
                                      setError(null);
                                      setSelectedInvoiceId(invoice.id);
                                    }}
                                    onClick={(e) => e.stopPropagation()}
                                    className="h-4 w-4 border-slate-300 text-blue-600 focus:ring-blue-500"
                                  />
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap text-slate-700 tabular-nums">
                                  {formatDateDDMMYYYY(invoice.tglFaktur)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700">
                                  {invoice.divisi || '-'}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-mono text-slate-600">
                                  {invoice.noRekap || '-'}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap font-mono font-semibold text-slate-900">
                                  {invoice.noFaktur}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-medium text-slate-800">
                                      {invoice.namaToko}
                                    </span>
                                    {isExactStoreDivisiMatch ? (
                                      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 border border-emerald-300 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                        <Sparkles className="h-2.5 w-2.5" />
                                        Cocok Toko &amp; Divisi
                                      </span>
                                    ) : matchStore ? (
                                      <span className="inline-flex items-center rounded bg-sky-100 border border-sky-200 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                        Cocok Toko
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap text-right font-semibold tabular-nums text-slate-900">
                                  Rp {formatNominal(invoice.jumlah)}
                                </td>
                              </tr>
                            );
                          }
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/30 p-4 space-y-3">
              <p className="text-xs text-emerald-900">
                Faktur baru yang diinput di sini otomatis disimpan ke menu{' '}
                <strong>Penjualan</strong> (tanpa duplikasi) lalu menggantikan tautan faktur lama{' '}
                <strong>{targetDelivery.noFaktur}</strong>.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Poso/MW</label>
                  <select
                    value={manualPosoMw}
                    onChange={(e) => setManualPosoMw(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    {WILAYAH_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Divisi <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={manualDivisi}
                    onChange={(e) => setManualDivisi(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="">-- Pilih Divisi --</option>
                    {masterDivisiOptions.map((div) => (
                      <option key={div} value={div}>
                        {div}
                      </option>
                    ))}
                    {manualDivisi && !masterDivisiOptions.includes(manualDivisi) && (
                      <option value={manualDivisi}>{manualDivisi}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tgl Faktur <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={manualTglFaktur}
                    onChange={(e) => setManualTglFaktur(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No Rekap
                  </label>
                  <input
                    type="text"
                    value={manualNoRekap}
                    onChange={(e) => setManualNoRekap(e.target.value)}
                    placeholder="Contoh: RKP-2026-001"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No Faktur Resmi Baru <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={manualNoFaktur}
                    onChange={(e) => setManualNoFaktur(e.target.value)}
                    placeholder="Contoh: FJ-2026-0881"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jumlah Nominal (Rp) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={manualJumlah}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => setManualJumlah(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nama Toko <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={manualNamaToko}
                    onChange={(e) => setManualNamaToko(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Area</label>
                  <input
                    type="text"
                    value={manualArea}
                    onChange={(e) => setManualArea(e.target.value)}
                    placeholder="Opsional"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </div>

              {manualNominalPreview > 0 && manualNoFaktur.trim() && (
                <div className="text-xs text-emerald-900 pt-1">
                  Pratinjau: <strong>{targetDelivery.noFaktur}</strong> →{' '}
                  <strong>{manualNoFaktur.trim()}</strong> ({manualNamaToko.trim() || '-'} · Rp{' '}
                  {formatNominal(manualNominalPreview)})
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setConfirmUnlink(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
          >
            <Unlink2 className="h-3.5 w-3.5" />
            Lepas Tautan (Kembalikan ke Faktur Menyusul)
          </button>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSaveRelink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              Simpan Perubahan Tautan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
