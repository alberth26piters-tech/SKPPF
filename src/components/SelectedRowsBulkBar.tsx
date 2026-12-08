import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  CheckSquare,
  ChevronDown,
  Clock,
  CreditCard,
  FileCheck2,
  Landmark,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { formatNominal } from '../utils/format';

export type SelectedBulkMoveTarget =
  | 'tunai'
  | 'transfer'
  | 'kredit'
  | 'cek'
  | 'pending'
  | 'aje'
  | 'reset';

interface MoveOption {
  key: SelectedBulkMoveTarget;
  label: string;
  description: string;
  iconBgClass: string;
  iconTextClass: string;
  hoverClass: string;
  isDividerBefore?: boolean;
}

const PENGANTARAN_MOVE_OPTIONS: MoveOption[] = [
  {
    key: 'tunai',
    label: 'Tunai',
    description: 'Pindah penuh/sisa ke Tunai · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-emerald-100',
    iconTextClass: 'text-emerald-700',
    hoverClass: 'hover:bg-emerald-50/80',
  },
  {
    key: 'transfer',
    label: 'Transfer (TF)',
    description: 'Pindah penuh/sisa ke Transfer · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-blue-100',
    iconTextClass: 'text-blue-700',
    hoverClass: 'hover:bg-blue-50/80',
  },
  {
    key: 'kredit',
    label: 'Kredit',
    description: 'Pindah penuh/sisa ke Kredit · kosongkan Tgl Setor & Kas',
    iconBgClass: 'bg-orange-100',
    iconTextClass: 'text-orange-700',
    hoverClass: 'hover:bg-orange-50/80',
  },
  {
    key: 'cek',
    label: 'Cek',
    description: 'Pindah penuh/sisa ke Cek · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-indigo-100',
    iconTextClass: 'text-indigo-700',
    hoverClass: 'hover:bg-indigo-50/80',
  },
  {
    key: 'pending',
    label: 'Pending',
    description: 'Pindah penuh/sisa ke Pending · kosongkan Tgl Setor & Kas',
    iconBgClass: 'bg-amber-100',
    iconTextClass: 'text-amber-700',
    hoverClass: 'hover:bg-amber-50/80',
  },
  {
    key: 'aje',
    label: 'Aje',
    description: 'Pindah penuh/sisa ke Aje · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-slate-200',
    iconTextClass: 'text-slate-700',
    hoverClass: 'hover:bg-slate-100',
  },
  {
    key: 'reset',
    label: 'Kosongkan / Reset ke 0',
    description: 'Nol-kan seluruh kolom pelunasan baris terpilih',
    iconBgClass: 'bg-red-100',
    iconTextClass: 'text-red-700',
    hoverClass: 'hover:bg-red-50/80',
    isDividerBefore: true,
  },
];

const PENAGIHAN_MOVE_OPTIONS: MoveOption[] = [
  {
    key: 'tunai',
    label: 'Tunai',
    description: 'Pindah penuh/sisa ke Tunai · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-emerald-100',
    iconTextClass: 'text-emerald-700',
    hoverClass: 'hover:bg-emerald-50/80',
  },
  {
    key: 'transfer',
    label: 'Transfer (TF)',
    description: 'Pindah penuh/sisa ke Transfer · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-blue-100',
    iconTextClass: 'text-blue-700',
    hoverClass: 'hover:bg-blue-50/80',
  },
  {
    key: 'cek',
    label: 'Cek',
    description: 'Pindah penuh/sisa ke Cek · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-indigo-100',
    iconTextClass: 'text-indigo-700',
    hoverClass: 'hover:bg-indigo-50/80',
  },
  {
    key: 'aje',
    label: 'Aje',
    description: 'Pindah penuh/sisa ke Aje · isi Tgl Setor & Kas default',
    iconBgClass: 'bg-slate-200',
    iconTextClass: 'text-slate-700',
    hoverClass: 'hover:bg-slate-100',
  },
  {
    key: 'reset',
    label: 'Kosongkan / Reset ke 0',
    description: 'Nol-kan seluruh kolom pelunasan baris terpilih',
    iconBgClass: 'bg-red-100',
    iconTextClass: 'text-red-700',
    hoverClass: 'hover:bg-red-50/80',
    isDividerBefore: true,
  },
];

function renderMoveIcon(key: SelectedBulkMoveTarget, className: string) {
  switch (key) {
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
    case 'reset':
      return <RotateCcw className={className} />;
  }
}

interface SelectedRowsBulkBarProps {
  mode: 'pengantaran' | 'penagihan';
  selectedCount: number;
  selectedTotalNominal: number;
  masterKas: string[];
  onMoveSelected: (target: SelectedBulkMoveTarget) => void;
  onSetKasSelected: (kasValue: string) => void;
  onClearSelection: () => void;
}

export function SelectedRowsBulkBar({
  mode,
  selectedCount,
  selectedTotalNominal,
  masterKas,
  onMoveSelected,
  onSetKasSelected,
  onClearSelection,
}: SelectedRowsBulkBarProps) {
  const [openMenu, setOpenMenu] = useState<'move' | 'kas' | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenu]);

  if (selectedCount <= 0) return null;

  const moveOptions = mode === 'pengantaran' ? PENGANTARAN_MOVE_OPTIONS : PENAGIHAN_MOVE_OPTIONS;

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Aksi massal baris terpilih"
      className="relative z-30 flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 rounded-md border border-blue-300 bg-blue-50/90 shrink-0"
    >
      {/* Ringkasan Baris Ditandai */}
      <div className="flex items-center gap-2 text-xs text-blue-950 tabular-nums">
        <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-blue-700 text-white shrink-0">
          <CheckSquare className="w-3.5 h-3.5" />
        </span>
        <div>
          <span className="font-bold">{selectedCount} faktur ditandai</span>
          <span aria-hidden="true" className="mx-1.5 text-blue-400">
            ·
          </span>
          <span className="text-blue-800 font-mono font-semibold">
            Total Rp {formatNominal(selectedTotalNominal)}
          </span>
        </div>
      </div>

      {/* Dua Kontrol Massal Berdampingan + Batal Tandai */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Kontrol A: Pindah X Terpilih ke */}
        <div className="relative inline-block">
          <button
            type="button"
            onClick={() => setOpenMenu((curr) => (curr === 'move' ? null : 'move'))}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'move'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md shadow-xs transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
            <span>Pindah {selectedCount} Terpilih ke</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                openMenu === 'move' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openMenu === 'move' && (
            <div
              role="menu"
              aria-label={`Pindah ${selectedCount} faktur terpilih`}
              className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-72 bg-white border border-slate-300 rounded-lg shadow-xl z-50 py-1.5 overflow-hidden"
            >
              <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                Pindah penuh / sisa saldo {selectedCount} faktur terpilih
              </div>
              {moveOptions.map((opt) => (
                <div key={opt.key}>
                  {opt.isDividerBefore && <div className="my-1 border-t border-slate-200" />}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      onMoveSelected(opt.key);
                    }}
                    className={`w-full text-left px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${opt.hoverClass}`}
                  >
                    <span
                      className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-md shrink-0 ${opt.iconBgClass} ${opt.iconTextClass}`}
                    >
                      {renderMoveIcon(opt.key, 'w-3.5 h-3.5')}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-slate-900">
                        {opt.label}
                      </span>
                      <span className="block text-[11px] text-slate-500 leading-tight mt-0.5">
                        {opt.description}
                      </span>
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Kontrol B: Set Kas X Terpilih ke */}
        <div className="relative inline-block">
          <button
            type="button"
            onClick={() => setOpenMenu((curr) => (curr === 'kas' ? null : 'kas'))}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'kas'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-50 border border-emerald-400 rounded-md shadow-xs transition-colors whitespace-nowrap cursor-pointer"
          >
            <Landmark className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>Set Kas {selectedCount} Terpilih ke</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                openMenu === 'kas' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openMenu === 'kas' && (
            <div
              role="menu"
              aria-label={`Set Kas untuk ${selectedCount} faktur terpilih`}
              className="absolute right-0 mt-1.5 w-60 max-h-72 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-xl z-50 py-1.5"
            >
              <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                Ubah kolom Kas ({selectedCount} faktur terpilih)
              </div>

              {masterKas.length === 0 ? (
                <div className="px-3 py-2 text-xs text-slate-400">
                  Belum ada akun di Master Kas
                </div>
              ) : (
                masterKas.map((kasOpt) => (
                  <button
                    key={kasOpt}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      onSetKasSelected(kasOpt);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-emerald-50 hover:text-emerald-900 flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Landmark className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">{kasOpt}</span>
                  </button>
                ))
              )}

              <div className="my-1 border-t border-slate-200" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSetKasSelected('');
                }}
                className="w-full text-left px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5 shrink-0" />
                <span>Kosongkan Kas (-)</span>
              </button>
            </div>
          )}
        </div>

        {/* Tombol Batal Tandai */}
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            onClearSelection();
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <X className="w-3.5 h-3.5 text-slate-500" />
          Batal Tandai
        </button>
      </div>
    </div>
  );
}
