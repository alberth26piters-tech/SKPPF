import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Store, X } from 'lucide-react';

interface FreeTextAutocompleteInputProps {
  id: string;
  value: string;
  options: string[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Editable free-text input with live autocomplete dropdown suggestions.
 * Users can pick from known database options OR freely type any new text.
 */
export function FreeTextAutocompleteInput({
  id,
  value,
  options,
  onChange,
  placeholder = 'Ketik atau pilih...',
  ariaLabel,
  className = '',
}: FreeTextAutocompleteInputProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredOptions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return options.slice(0, 40);
    const startsWith: string[] = [];
    const contains: string[] = [];
    for (const opt of options) {
      const lower = opt.toLowerCase();
      if (lower.startsWith(q)) startsWith.push(opt);
      else if (lower.includes(q)) contains.push(opt);
    }
    return [...startsWith, ...contains].slice(0, 40);
  }, [options, value]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [value, open]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (filteredOptions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredOptions.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open && filteredOptions.length > 0) {
        setHighlightedIdx((prev) => (prev <= 0 ? filteredOptions.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }

    if (e.key === 'Enter' && open && filteredOptions[highlightedIdx]) {
      e.preventDefault();
      onChange(filteredOptions[highlightedIdx]);
      setOpen(false);
    }
  };

  const trimmedVal = value.trim();
  const isExactExisting = useMemo(
    () =>
      Boolean(trimmedVal) &&
      options.some((opt) => opt.toLowerCase() === trimmedVal.toLowerCase()),
    [options, trimmedVal]
  );

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <input
          id={id}
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={`w-full pl-3 pr-14 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors ${className}`}
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(true);
              }}
              aria-label="Hapus teks"
              className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-label="Tampilkan daftar saran nama toko"
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {open && (
        <div className="absolute z-40 mt-1 w-full bg-white border border-slate-300 rounded-md shadow-xl max-h-56 overflow-y-auto py-1">
          {trimmedVal && !isExactExisting && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(trimmedVal);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 text-xs text-blue-800 bg-blue-50/70 hover:bg-blue-100/80 border-b border-blue-100 flex items-center gap-2 cursor-pointer"
            >
              <Store className="w-3.5 h-3.5 shrink-0 text-blue-700" />
              <span className="truncate">
                Gunakan nama baru: <strong>&ldquo;{trimmedVal}&rdquo;</strong>
              </span>
            </button>
          )}

          {filteredOptions.length === 0 ? (
            <div className="px-3 py-2.5 text-xs text-slate-500">
              {trimmedVal
                ? 'Tekan lanjut untuk memakai nama toko baru di atas.'
                : 'Belum ada daftar toko tersimpan — ketik nama toko secara bebas.'}
            </div>
          ) : (
            filteredOptions.map((opt, idx) => {
              const isHighlighted = idx === highlightedIdx;
              const isSelected = opt.toLowerCase() === trimmedVal.toLowerCase();
              return (
                <button
                  key={opt}
                  type="button"
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(opt);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center gap-2 cursor-pointer ${
                    isSelected
                      ? 'bg-blue-50 text-blue-800 font-semibold'
                      : isHighlighted
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <Store className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{opt}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
