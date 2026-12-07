import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  ChevronDown,
  Clock,
  CreditCard,
  FileCheck2,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { formatNominal } from '../utils/format';

export type BulkSettlementTarget =
  | 'tunai'
  | 'transfer'
  | 'kredit'
  | 'cek'
  | 'pending'
  | 'aje';

export interface BulkTargetOption {
  key: BulkSettlementTarget;
  menuLabel: string;
  shortLabel: string;
  description: string;
  iconBgClass: string;
  iconTextClass: string;
  hoverClass: string;
  confirmBtnClass: string;
  fillsCashDateAndKas: boolean;
}

export const PENGANTARAN_BULK_OPTIONS: BulkTargetOption[] = [
  {
    key: 'tunai',
    menuLabel: 'Semua ke Tunai',
    shortLabel: 'Tunai',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-emerald-100',
    iconTextClass: 'text-emerald-700',
    hoverClass: 'hover:bg-emerald-50/80',
    confirmBtnClass: 'bg-emerald-700 hover:bg-emerald-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'transfer',
    menuLabel: 'Semua ke Transfer (TF)',
    shortLabel: 'Transfer (TF)',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-blue-100',
    iconTextClass: 'text-blue-700',
    hoverClass: 'hover:bg-blue-50/80',
    confirmBtnClass: 'bg-blue-700 hover:bg-blue-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'kredit',
    menuLabel: 'Semua ke Kredit',
    shortLabel: 'Kredit',
    description: 'Tgl Setor & Kas dibiarkan kosong (-)',
    iconBgClass: 'bg-orange-100',
    iconTextClass: 'text-orange-700',
    hoverClass: 'hover:bg-orange-50/80',
    confirmBtnClass: 'bg-orange-600 hover:bg-orange-700',
    fillsCashDateAndKas: false,
  },
  {
    key: 'cek',
    menuLabel: 'Semua ke Cek',
    shortLabel: 'Cek',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-indigo-100',
    iconTextClass: 'text-indigo-700',
    hoverClass: 'hover:bg-indigo-50/80',
    confirmBtnClass: 'bg-indigo-700 hover:bg-indigo-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'pending',
    menuLabel: 'Semua ke Pending',
    shortLabel: 'Pending',
    description: 'Tgl Setor & Kas dibiarkan kosong (-)',
    iconBgClass: 'bg-amber-100',
    iconTextClass: 'text-amber-700',
    hoverClass: 'hover:bg-amber-50/80',
    confirmBtnClass: 'bg-amber-600 hover:bg-amber-700',
    fillsCashDateAndKas: false,
  },
];

export const PENAGIHAN_BULK_OPTIONS: BulkTargetOption[] = [
  {
    key: 'tunai',
    menuLabel: 'Semua ke Tunai',
    shortLabel: 'Tunai',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-emerald-100',
    iconTextClass: 'text-emerald-700',
    hoverClass: 'hover:bg-emerald-50/80',
    confirmBtnClass: 'bg-emerald-700 hover:bg-emerald-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'transfer',
    menuLabel: 'Semua ke Transfer (TF)',
    shortLabel: 'Transfer (TF)',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-blue-100',
    iconTextClass: 'text-blue-700',
    hoverClass: 'hover:bg-blue-50/80',
    confirmBtnClass: 'bg-blue-700 hover:bg-blue-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'cek',
    menuLabel: 'Semua ke Cek',
    shortLabel: 'Cek',
    description: 'Otomatis isi Tgl Setor & Kas default jika kosong',
    iconBgClass: 'bg-indigo-100',
    iconTextClass: 'text-indigo-700',
    hoverClass: 'hover:bg-indigo-50/80',
    confirmBtnClass: 'bg-indigo-700 hover:bg-indigo-800',
    fillsCashDateAndKas: true,
  },
  {
    key: 'aje',
    menuLabel: 'Semua ke Aje',
    shortLabel: 'Aje',
    description: 'Alokasikan sisa saldo sebagai penyesuaian (Aje)',
    iconBgClass: 'bg-slate-200',
    iconTextClass: 'text-slate-700',
    hoverClass: 'hover:bg-slate-100',
    confirmBtnClass: 'bg-slate-800 hover:bg-slate-900',
    fillsCashDateAndKas: false,
  },
];

function renderTargetIcon(target: BulkSettlementTarget, className: string) {
  switch (target) {
    case 'tunai':
      return <Banknote className={className} />;
    case 'transfer':
      return <ArrowLeftRight className={className} />;
    case 'kredit':
      return <CreditCard className={className} />;
    case 'cek':
      return <FileCheck2 className={className} />;
    case 'pending':
      return <Clock className={className} />;
    case 'aje':
      return <SlidersHorizontal className={className} />;
  }
}

interface BulkSetTargetDropdownProps {
  options: BulkTargetOption[];
  isFiltered: boolean;
  disabled?: boolean;
  /** Preview count and total remaining saldo of eligible displayed rows */
  getPreview: (target: BulkSettlementTarget) => {
    eligibleCount: number;
    totalSaldo: number;
    defaultKas?: string;
    defaultDateLabel?: string;
  };
  /** Called immediately if no eligible rows have remaining saldo */
  onEmptyNotice: (message: string) => void;
  /** Called after user confirms in the confirmation dialog */
  onConfirmApply: (target: BulkSettlementTarget) => void;
}

export function BulkSetTargetDropdown({
  options,
  isFiltered,
  disabled = false,
  getPreview,
  onEmptyNotice,
  onConfirmApply,
}: BulkSetTargetDropdownProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingOption, setPendingOption] = useState<{
    option: BulkTargetOption;
    eligibleCount: number;
    totalSaldo: number;
    defaultKas?: string;
    defaultDateLabel?: string;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const handleChooseOption = (option: BulkTargetOption) => {
    setMenuOpen(false);
    const preview = getPreview(option.key);
    if (preview.eligibleCount === 0) {
      const scopeLabel = isFiltered ? ' pada filter aktif' : '';
      onEmptyNotice(
        `Seluruh faktur${scopeLabel} sudah lunas (tidak ada sisa Saldo > 0 untuk dialokasikan ke ${option.shortLabel}).`
      );
      return;
    }
    setPendingOption({
      option,
      ...preview,
    });
  };

  const handleConfirm = () => {
    if (!pendingOption) return;
    const chosenTarget = pendingOption.option.key;
    setPendingOption(null);
    onConfirmApply(chosenTarget);
  };

  const buttonLabel = isFiltered ? 'Set Baris Tampil ke' : 'Set Semua ke';

  return (
    <>
      <div ref={containerRef} className="relative inline-block">
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={
            isFiltered
              ? 'Alokasikan sisa Saldo baris yang lolos filter ke metode pelunasan pilihan'
              : 'Alokasikan sisa Saldo semua baris ke metode pelunasan pilihan'
          }
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200 disabled:cursor-not-allowed ${
            isFiltered
              ? 'text-blue-900 bg-blue-50 hover:bg-blue-100 border-blue-300'
              : 'text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border-emerald-300'
          }`}
        >
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>{buttonLabel}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 transition-transform ${
              menuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {menuOpen && (
          <div
            role="menu"
            aria-label={buttonLabel}
            className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-300 rounded-lg shadow-xl z-40 py-1.5 overflow-hidden"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500">
              {isFiltered
                ? 'Terapkan ke baris lolos filter (Saldo > 0)'
                : 'Terapkan ke semua baris (Saldo > 0)'}
            </div>

            {options.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="menuitem"
                onClick={() => handleChooseOption(opt)}
                className={`w-full text-left px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${opt.hoverClass}`}
              >
                <span
                  className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-md shrink-0 ${opt.iconBgClass} ${opt.iconTextClass}`}
                >
                  {renderTargetIcon(opt.key, 'w-3.5 h-3.5')}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-slate-900">
                    {opt.menuLabel}
                  </span>
                  <span className="block text-[11px] text-slate-500 leading-tight mt-0.5">
                    {opt.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* In-app Confirmation Modal (iframe-safe) */}
      {pendingOption && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-confirm-title"
          onClick={() => setPendingOption(null)}
        >
          <div
            className="bg-white border border-slate-300 rounded-lg shadow-2xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center justify-center w-7 h-7 rounded-md ${pendingOption.option.iconBgClass} ${pendingOption.option.iconTextClass}`}
                >
                  {renderTargetIcon(pendingOption.option.key, 'w-4 h-4')}
                </span>
                <h4 id="bulk-confirm-title" className="text-sm font-bold text-slate-900">
                  Konfirmasi Alokasi Massal
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPendingOption(null)}
                aria-label="Tutup konfirmasi"
                className="w-7 h-7 inline-flex items-center justify-center rounded text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-slate-700">
              <p className="text-sm font-semibold text-slate-900 leading-snug">
                Alokasikan sisa saldo{' '}
                <span className="font-mono text-blue-700">
                  {pendingOption.eligibleCount} faktur tampil
                </span>{' '}
                ke{' '}
                <span className={pendingOption.option.iconTextClass}>
                  {pendingOption.option.shortLabel}
                </span>
                ?
              </p>

              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-1 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Total Sisa Saldo Dialokasikan</span>
                  <span className="font-mono font-bold text-slate-900">
                    Rp {formatNominal(pendingOption.totalSaldo)}
                  </span>
                </div>
                {pendingOption.option.fillsCashDateAndKas ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Tgl Setor (jika kosong)</span>
                      <span className="font-mono font-medium text-slate-800">
                        {pendingOption.defaultDateLabel || 'Hari ini'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Kas Default (jika kosong)</span>
                      <span className="font-medium text-slate-800">
                        {pendingOption.defaultKas || '(Belum ada Master Kas)'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] text-slate-600 pt-0.5">
                    {pendingOption.option.key === 'kredit' ||
                    pendingOption.option.key === 'pending'
                      ? 'Kolom Tgl Setor & Kas dibiarkan kosong (-) karena belum ada uang disetor ke kas.'
                      : 'Kolom Tgl Setor & Kas yang sudah ada tidak diubah.'}
                  </div>
                )}
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Baris yang sudah lunas (Saldo = 0) tidak akan diubah. Hasil alokasi tetap berupa{' '}
                <strong className="text-slate-700">draft</strong> di mode Edit hingga Anda menekan
                tombol <strong className="text-emerald-700">Save</strong>.
              </p>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingOption(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className={`px-4 py-1.5 text-xs font-semibold text-white rounded-md transition-colors cursor-pointer ${pendingOption.option.confirmBtnClass}`}
              >
                Ya, Alokasikan
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
