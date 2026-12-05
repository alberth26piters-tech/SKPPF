import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface SearchableComboboxProps {
  id?: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  allLabel: string;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
  emptyMessage?: string;
}

export const SearchableCombobox: React.FC<SearchableComboboxProps> = ({
  id,
  value,
  options,
  onChange,
  allLabel,
  placeholder,
  ariaLabel,
  className = '',
  compact = false,
  emptyMessage = 'Tidak ada opsi pada periode ini',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [isTyping, setIsTyping] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);

  // Sinkronkan teks input saat nilai eksternal berubah (mis. auto-reset cascading)
  useEffect(() => {
    if (!isOpen) {
      setQuery(value);
      setIsTyping(false);
    } else if (!isTyping) {
      setQuery(value);
    }
  }, [value, isOpen, isTyping]);

  // Tutup dropdown saat klik di luar komponen
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setIsTyping(false);
        setQuery(value);
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, value]);

  const normalizedQuery = isTyping ? query.trim().toLowerCase() : '';

  const showAllOption = useMemo(() => {
    if (!normalizedQuery) return true;
    return allLabel.toLowerCase().includes(normalizedQuery);
  }, [normalizedQuery, allLabel]);

  const filteredOptions = useMemo(() => {
    if (!normalizedQuery) return options;
    return options.filter((opt) => opt.toLowerCase().includes(normalizedQuery));
  }, [options, normalizedQuery]);

  // Daftar item yang bisa dinavigasi dengan keyboard ("" = Semua)
  const navigableItems = useMemo(() => {
    const list: Array<{ value: string; label: string; isAll: boolean }> = [];
    if (showAllOption) {
      list.push({ value: '', label: allLabel, isAll: true });
    }
    filteredOptions.forEach((opt) => {
      list.push({ value: opt, label: opt, isAll: false });
    });
    return list;
  }, [showAllOption, allLabel, filteredOptions]);

  // Reset highlight index saat hasil filter berubah
  useEffect(() => {
    if (!isOpen) {
      setHighlightedIndex(-1);
      return;
    }
    if (navigableItems.length === 0) {
      setHighlightedIndex(-1);
      return;
    }
    const activeIdx = navigableItems.findIndex(
      (item) => item.value.toLowerCase() === value.toLowerCase()
    );
    setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0);
  }, [isOpen, normalizedQuery, navigableItems, value]);

  // Pastikan item yang di-highlight selalu terlihat dalam scroll area
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0 || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-option-index="${highlightedIndex}"]`
    );
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleSelect = (nextVal: string) => {
    onChange(nextVal);
    setQuery(nextVal);
    setIsTyping(false);
    setIsOpen(false);
    setHighlightedIndex(-1);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onChange('');
    setQuery('');
    setIsTyping(false);
    setHighlightedIndex(0);
    inputRef.current?.focus();
  };

  const handleFocus = () => {
    setIsOpen(true);
    setIsTyping(false);
    setQuery(value);
    // Pilih seluruh teks jika sudah terisi agar pengguna bisa langsung mengetik pengganti
    requestAnimationFrame(() => {
      if (inputRef.current && value) {
        inputRef.current.select();
      }
    });
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextText = e.target.value;
    setQuery(nextText);
    setIsTyping(true);
    if (!isOpen) {
      setIsOpen(true);
    }
    if (nextText === '' && value !== '') {
      onChange('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (navigableItems.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % navigableItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (navigableItems.length > 0) {
        setHighlightedIndex((prev) =>
          prev <= 0 ? navigableItems.length - 1 : prev - 1
        );
      }
    } else if (e.key === 'Enter') {
      if (isOpen) {
        e.preventDefault();
        if (highlightedIndex >= 0 && navigableItems[highlightedIndex]) {
          handleSelect(navigableItems[highlightedIndex].value);
        } else if (filteredOptions.length === 1) {
          handleSelect(filteredOptions[0]);
        }
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        setIsOpen(false);
        setIsTyping(false);
        setQuery(value);
      }
    } else if (e.key === 'Tab') {
      setIsOpen(false);
      setIsTyping(false);
      setQuery(value);
    }
  };

  const showClearButton = Boolean(value || (isOpen && query));

  const inputSizingClass = compact
    ? 'px-2 py-1 pr-12 text-xs'
    : 'px-2.5 py-1.5 pr-12 text-xs';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-label={ariaLabel || allLabel}
          autoComplete="off"
          value={isOpen ? query : value}
          onFocus={handleFocus}
          onClick={() => {
            if (!isOpen) setIsOpen(true);
          }}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || allLabel}
          className={`w-full border border-slate-300 rounded bg-white text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors ${inputSizingClass}`}
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {showClearButton && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClear}
              title={`Reset ke ${allLabel}`}
              aria-label={`Reset ${ariaLabel || allLabel}`}
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setIsTyping(false);
                setQuery(value);
              } else {
                inputRef.current?.focus();
                setIsOpen(true);
              }
            }}
            aria-label="Tampilkan pilihan"
            className="p-0.5 rounded text-slate-400 hover:text-slate-600 transition-colors"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isOpen ? 'rotate-180 text-blue-600' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen && (
        <div
          ref={listRef}
          role="listbox"
          className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-md shadow-lg z-50 max-h-60 overflow-y-auto py-1"
        >
          {navigableItems.map((item, idx) => {
            const isSelected =
              item.value === ''
                ? value === ''
                : value.toLowerCase() === item.value.toLowerCase();
            const isHighlighted = idx === highlightedIndex;

            return (
              <button
                key={item.isAll ? '__ALL__' : item.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-option-index={idx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(item.value);
                }}
                onMouseEnter={() => setHighlightedIndex(idx)}
                className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors ${
                  isHighlighted
                    ? 'bg-blue-50 text-blue-800'
                    : isSelected
                      ? 'bg-slate-50 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50'
                } ${item.isAll ? 'border-b border-slate-100 font-medium' : ''}`}
              >
                <span className="truncate">{item.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
              </button>
            );
          })}

          {options.length === 0 && (
            <div className="px-2.5 py-2 text-[11px] text-slate-400 italic text-center">
              {emptyMessage}
            </div>
          )}

          {options.length > 0 && filteredOptions.length === 0 && (
            <div className="px-2.5 py-2 text-[11px] text-slate-400 italic text-center">
              Tidak ditemukan &ldquo;{query.trim()}&rdquo;
            </div>
          )}
        </div>
      )}
    </div>
  );
};
