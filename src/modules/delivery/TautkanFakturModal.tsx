import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FilePlus2,
  GitMerge,
  Link2,
  Package,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { loadMasterDivisi } from '../../data/masterDataStorage';
import { buildFMLockedInvoiceLookup } from '../../services/konfirmasiSelesaiService';
import { DeliveryItem } from '../../types/delivery';
import { PenjualanItem, WILAYAH_OPTIONS } from '../../types/penjualan';
import {
  findRelatedFakturMenyusulDeliveries,
  getAvailableInvoicesForLinking,
  getDeliverySjLabel,
  linkFakturMenyusulToInvoices,
  LinkFakturMenyusulResult,
  rankInvoicesForFakturMenyusul,
} from '../../utils/fakturMenyusulSync';
import { formatDateDDMMYYYY, formatNominal, getTodayISO } from '../../utils/format';
import { normInvoiceKey } from '../../utils/partialInvoice';

interface TautkanFakturModalProps {
  isOpen: boolean;
  targetDelivery: DeliveryItem | null;
  allDeliveries: DeliveryItem[];
  allPenjualan: PenjualanItem[];
  onClose: () => void;
  onLinked: (result: LinkFakturMenyusulResult) => void;
}

export const TautkanFakturModal: React.FC<TautkanFakturModalProps> = ({
  isOpen,
  targetDelivery,
  allDeliveries,
  allPenjualan,
  onClose,
  onLinked,
}) => {
  const [activeTab, setActiveTab] = useState<'existing' | 'manual'>('existing');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [selectedExtraDeliveryIds, setSelectedExtraDeliveryIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Manual official invoice fields
  const [manualPosoMw, setManualPosoMw] = useState('Poso');
  const [manualDivisi, setManualDivisi] = useState('');
  const [manualTglFaktur, setManualTglFaktur] = useState(getTodayISO());
  const [manualNoRekap, setManualNoRekap] = useState('');
  const [manualNoFaktur, setManualNoFaktur] = useState('');
  const [manualNamaToko, setManualNamaToko] = useState('');
  const [manualArea, setManualArea] = useState('');
  const [manualJumlah, setManualJumlah] = useState('');

  const masterDivisiOptions = useMemo(() => loadMasterDivisi(), [isOpen]);

  // Other active Faktur Menyusul deliveries for the same Nama Toko & Divisi (for N Kirim -> 1 Faktur)
  const relatedDeliveries = useMemo(() => {
    if (!targetDelivery) return [];
    return findRelatedFakturMenyusulDeliveries(targetDelivery, allDeliveries);
  }, [targetDelivery, allDeliveries]);

  // Available official Penjualan invoices not yet loaded in active Delivery
  const rankedInvoices = useMemo(() => {
    if (!targetDelivery) return [];
    const available = getAvailableInvoicesForLinking(allPenjualan, allDeliveries);
    return rankInvoicesForFakturMenyusul(targetDelivery, available);
  }, [targetDelivery, allPenjualan, allDeliveries]);

  const filteredRankedInvoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return rankedInvoices;
    return rankedInvoices.filter(({ invoice }) => {
      const jumlahStr = String(invoice.jumlah ?? '');
      return (
        invoice.namaToko.toLowerCase().includes(q) ||
        invoice.noFaktur.toLowerCase().includes(q) ||
        invoice.noRekap.toLowerCase().includes(q) ||
        (invoice.divisi || '').toLowerCase().includes(q) ||
        (invoice.area || '').toLowerCase().includes(q) ||
        jumlahStr.includes(q.replace(/[^\d]/g, '') || q)
      );
    });
  }, [rankedInvoices, searchTerm]);

  useEffect(() => {
    if (!isOpen || !targetDelivery) return;
    setActiveTab('existing');
    setSearchTerm('');
    setSelectedInvoiceIds([]);
    setSelectedExtraDeliveryIds(relatedDeliveries.map((d) => d.id));
    setError(null);

    setManualPosoMw(targetDelivery.posoMw?.trim() || 'Poso');
    setManualDivisi(targetDelivery.divisi?.trim() || masterDivisiOptions[0] || '');
    setManualTglFaktur(targetDelivery.tglMuat || getTodayISO());
    setManualNoRekap('');
    setManualNoFaktur('');
    setManualNamaToko(targetDelivery.namaToko || '');
    setManualArea(targetDelivery.area && targetDelivery.area !== '-' ? targetDelivery.area : '');
    setManualJumlah(targetDelivery.jumlah > 0 ? String(targetDelivery.jumlah) : '');
  }, [isOpen, targetDelivery, relatedDeliveries, masterDivisiOptions]);

  if (!isOpen || !targetDelivery) return null;

  const selectedDeliveries: DeliveryItem[] = [
    targetDelivery,
    ...relatedDeliveries.filter((d) => selectedExtraDeliveryIds.includes(d.id)),
  ];

  const selectedInvoices: PenjualanItem[] = rankedInvoices
    .filter((r) => selectedInvoiceIds.includes(r.invoice.id))
    .map((r) => r.invoice);

  const toggleInvoiceSelection = (invoiceId: string) => {
    setError(null);
    setSelectedInvoiceIds((prev) =>
      prev.includes(invoiceId) ? prev.filter((id) => id !== invoiceId) : [...prev, invoiceId]
    );
  };

  const toggleExtraDelivery = (deliveryId: string) => {
    setSelectedExtraDeliveryIds((prev) =>
      prev.includes(deliveryId) ? prev.filter((id) => id !== deliveryId) : [...prev, deliveryId]
    );
  };

  const targetSjLabel = getDeliverySjLabel(targetDelivery);
  const totalSelectedInvoiceNominal = selectedInvoices.reduce(
    (sum, inv) => sum + (Number(inv.jumlah) || 0),
    0
  );

  const handleConfirmLink = () => {
    setError(null);

    if (activeTab === 'existing') {
      if (selectedInvoices.length === 0) {
        setError('Pilih minimal 1 faktur resmi dari daftar Penjualan terlebih dahulu.');
        return;
      }

      const result = linkFakturMenyusulToInvoices({
        selectedDeliveries,
        selectedInvoices,
        allDeliveries,
        allPenjualan,
      });
      onLinked(result);
      onClose();
      return;
    }

    // Manual new official invoice mode
    const cleanNoFaktur = manualNoFaktur.trim();
    const cleanNamaToko = manualNamaToko.trim();
    const cleanDivisi = manualDivisi.trim();
    const cleanJumlah = Number(String(manualJumlah).replace(/[^\d.-]/g, '')) || 0;

    if (!cleanNoFaktur) {
      setError('No Faktur resmi wajib diisi.');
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
      setError('Jumlah nominal faktur resmi harus lebih besar dari 0.');
      return;
    }

    const result = linkFakturMenyusulToInvoices({
      selectedDeliveries,
      selectedInvoices: [],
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
    onLinked(result);
    onClose();
  };

  const manualNominalPreview = Number(String(manualJumlah).replace(/[^\d.-]/g, '')) || 0;
  const previewNominal =
    activeTab === 'existing' ? totalSelectedInvoiceNominal : manualNominalPreview;
  const previewInvoiceCount = activeTab === 'existing' ? selectedInvoices.length : 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[92vh] w-[95vw] max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 bg-gradient-to-r from-amber-50 via-white to-slate-50 px-5 py-4">
          <div className="min-w-0 pr-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800 border border-amber-300">
                <Link2 className="h-3.5 w-3.5" />
                Tautkan Faktur Resmi
              </span>
              {targetSjLabel && (
                <span className="inline-flex items-center rounded bg-slate-100 px-2 py-0.5 text-xs font-mono font-semibold text-slate-700 border border-slate-200">
                  SJ: {targetSjLabel}
                </span>
              )}
              {targetDelivery.ketBarangDikirim && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900 border border-amber-200">
                  <Package className="h-3.5 w-3.5 text-amber-700" />
                  {targetDelivery.ketBarangDikirim}
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-base font-bold text-slate-900 truncate">
              {targetDelivery.namaToko}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Divisi <span className="font-semibold text-slate-800">{targetDelivery.divisi || '-'}</span>{' '}
              · Tgl Muat <span className="font-semibold text-slate-800">{formatDateDDMMYYYY(targetDelivery.tglMuat)}</span>{' '}
              · PIC <span className="font-semibold text-slate-800">{targetDelivery.pic}</span>{' '}
              · D Team <span className="font-semibold text-slate-800">{targetDelivery.dTeam}</span>{' '}
              ({targetDelivery.rit})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
            title="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Multi-delivery Merge Banner (N Kirim -> 1 Faktur) */}
          {relatedDeliveries.length > 0 && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5">
              <div className="flex items-start gap-2.5">
                <GitMerge className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-blue-900">
                    Ditemukan {relatedDeliveries.length} pengiriman &ldquo;Faktur Menyusul&rdquo;
                    lainnya untuk toko ini yang dapat digabungkan ke faktur ini
                  </p>
                  <p className="text-[11px] text-blue-700 mt-0.5">
                    Anti Double Saldo: 1 baris utama (Tgl Muat terbaru) akan membawa 100% nilai
                    faktur resmi, sementara baris pengiriman pendukung otomatis diset Rp 0
                    (Selesai Gabungan) dengan riwayat Tgl Muat &amp; D Team tetap utuh.
                  </p>

                  <div className="mt-2.5 space-y-1.5">
                    {relatedDeliveries.map((rel) => {
                      const checked = selectedExtraDeliveryIds.includes(rel.id);
                      const relSj = getDeliverySjLabel(rel);
                      const relBarang = (rel.ketBarangDikirim ?? '').trim();
                      return (
                        <label
                          key={rel.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'border-blue-300 bg-white text-slate-800 shadow-2xs'
                              : 'border-blue-100 bg-blue-50/40 text-slate-500'
                          }`}
                        >
                          <span className="flex flex-wrap items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleExtraDelivery(rel.id)}
                              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                            <span className="font-semibold whitespace-nowrap">
                              {formatDateDDMMYYYY(rel.tglMuat)}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="truncate">
                              {rel.rit} · PIC {rel.pic} · {rel.dTeam}
                            </span>
                            {relSj && (
                              <span className="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-800 shrink-0">
                                SJ: {relSj}
                              </span>
                            )}
                            {relBarang && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 shrink-0">
                                <Package className="h-3 w-3 text-amber-700" />
                                {relBarang}
                              </span>
                            )}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 shrink-0">
                            {rel.noFaktur}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  {/* Ringkasan Verifikasi Fisik Barang dari Semua Surat Jalan Terpilih */}
                  <div className="mt-3 rounded-md border border-blue-200 bg-white/90 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-blue-950 mb-1">
                      <Package className="h-3.5 w-3.5 text-blue-700" />
                      Verifikasi Fisik Barang ({selectedDeliveries.length} Surat Jalan Terpilih)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedDeliveries.map((dlv) => {
                        const sj = getDeliverySjLabel(dlv) || dlv.noFaktur;
                        const barang = (dlv.ketBarangDikirim ?? '').trim();
                        return (
                          <span
                            key={dlv.id}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-800"
                          >
                            <span className="font-mono font-semibold text-slate-700">{sj}</span>
                            <span className="text-slate-400">:</span>
                            <span className={barang ? 'font-semibold text-amber-900' : 'text-slate-400 italic'}>
                              {barang || 'tanpa catatan barang'}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Mode Tabs: Pick from Penjualan vs Manual Input */}
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-100/70 p-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('existing');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-all ${
                activeTab === 'existing'
                  ? 'bg-white text-blue-700 shadow-sm border border-blue-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              Pilih Faktur dari Penjualan ({rankedInvoices.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('manual');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-all ${
                activeTab === 'manual'
                  ? 'bg-white text-emerald-700 shadow-sm border border-emerald-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Input Faktur Resmi Baru (Manual)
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
              {/* Search & Helper Tip */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Cari Nama Toko, No Faktur, No Rekap, Divisi, atau Nominal..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">
                  Centang <strong>1</strong> faktur (atau <strong>&gt;1</strong> untuk pecah 1 Kirim → N Faktur)
                </span>
              </div>

              {/* Invoice Table */}
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="max-h-[38vh] overflow-y-auto overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="w-10 px-3 py-2.5 text-center">Pilih</th>
                        <th className="px-3 py-2.5">Tgl Faktur</th>
                        <th className="px-3 py-2.5">Divisi</th>
                        <th className="px-3 py-2.5">No Rekap</th>
                        <th className="px-3 py-2.5">No Faktur</th>
                        <th className="px-3 py-2.5">Nama Toko</th>
                        <th className="px-3 py-2.5 text-right">Jumlah</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRankedInvoices.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-xs text-slate-500"
                          >
                            Tidak ada faktur Penjualan yang belum dimuat Delivery. Gunakan tab{' '}
                            <button
                              type="button"
                              onClick={() => setActiveTab('manual')}
                              className="font-semibold text-blue-600 underline"
                            >
                              Input Faktur Resmi Baru (Manual)
                            </button>{' '}
                            jika faktur belum diinput di menu Penjualan.
                          </td>
                        </tr>
                      ) : (
                        filteredRankedInvoices.map(
                          ({ invoice, isExactStoreDivisiMatch, matchStore }) => {
                            const isChecked = selectedInvoiceIds.includes(invoice.id);
                            return (
                              <tr
                                key={invoice.id}
                                onClick={() => toggleInvoiceSelection(invoice.id)}
                                className={`cursor-pointer transition-colors ${
                                  isChecked
                                    ? 'bg-blue-50/90'
                                    : isExactStoreDivisiMatch
                                    ? 'bg-emerald-50/40 hover:bg-emerald-50/80'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="px-3 py-2 text-center">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleInvoiceSelection(invoice.id)}
                                    onClick={(e) => e.stopPropagation()}
                                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                  />
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap text-slate-700">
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
                                  {invoice.area && invoice.area !== '-' && (
                                    <span className="text-[10px] text-slate-500">
                                      {invoice.area}
                                    </span>
                                  )}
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
                Faktur yang diinput di sini otomatis disimpan ke menu{' '}
                <strong>Penjualan</strong> (tanpa duplikasi) sekaligus ditautkan ke pengiriman ini.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Poso/MW
                  </label>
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
                    No Faktur Resmi <span className="text-rose-500">*</span>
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
                    onChange={(e) => setManualJumlah(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Area
                  </label>
                  <input
                    type="text"
                    value={manualArea}
                    onChange={(e) => setManualArea(e.target.value)}
                    placeholder="Opsional"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="text-xs text-slate-600">
            <span className="font-semibold text-slate-800">
              {selectedDeliveries.length} Kirim
            </span>{' '}
            →{' '}
            <span className="font-semibold text-blue-700">
              {previewInvoiceCount} Faktur Resmi
            </span>
            {previewNominal > 0 && (
              <>
                {' '}
                · Total{' '}
                <span className="font-bold text-slate-900 tabular-nums">
                  Rp {formatNominal(previewNominal)}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleConfirmLink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
            >
              <CheckCircle2 className="h-4 w-4" />
              Tautkan Faktur Sekarang
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
