import { ChevronLeft, ChevronRight } from 'lucide-react';

export type PageSizeOption = 10 | 25 | 50 | 100 | 'all';

export const PAGE_SIZE_OPTIONS: { value: PageSizeOption; label: string }[] = [
  { value: 10, label: '10' },
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 'all', label: 'Semua' },
];

export function getTotalPages(totalItems: number, pageSize: PageSizeOption): number {
  if (pageSize === 'all' || totalItems === 0) return 1;
  return Math.max(1, Math.ceil(totalItems / pageSize));
}

export function getSafePage(currentPage: number, totalItems: number, pageSize: PageSizeOption): number {
  const totalPages = getTotalPages(totalItems, pageSize);
  return Math.min(Math.max(1, currentPage), totalPages);
}

export function paginateItems<T>(
  items: T[],
  currentPage: number,
  pageSize: PageSizeOption
): T[] {
  if (pageSize === 'all') return items;
  const safePage = getSafePage(currentPage, items.length, pageSize);
  const start = (safePage - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: PageSizeOption;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: PageSizeOption) => void;
}

export function TablePagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: TablePaginationProps) {
  const totalPages = getTotalPages(totalItems, pageSize);
  const safePage = getSafePage(currentPage, totalItems, pageSize);

  const startIndex =
    totalItems === 0 ? 0 : pageSize === 'all' ? 1 : (safePage - 1) * pageSize + 1;
  const endIndex =
    totalItems === 0
      ? 0
      : pageSize === 'all'
        ? totalItems
        : Math.min(safePage * pageSize, totalItems);

  // Build compact page number sequence with ellipses for large datasets
  const pageNumbers: (number | 'ellipsis-left' | 'ellipsis-right')[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i += 1) {
      pageNumbers.push(i);
    }
  } else {
    pageNumbers.push(1);
    if (safePage > 3) {
      pageNumbers.push('ellipsis-left');
    }
    const windowStart = Math.max(2, safePage - 1);
    const windowEnd = Math.min(totalPages - 1, safePage + 1);
    for (let i = windowStart; i <= windowEnd; i += 1) {
      pageNumbers.push(i);
    }
    if (safePage < totalPages - 2) {
      pageNumbers.push('ellipsis-right');
    }
    pageNumbers.push(totalPages);
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-200 text-xs text-slate-600 shrink-0">
      {/* Left: Page size selector & range info */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-600 whitespace-nowrap">Tampilkan</span>
          <select
            value={String(pageSize)}
            onChange={(e) => {
              const raw = e.target.value;
              const next: PageSizeOption =
                raw === 'all' ? 'all' : (Number(raw) as 10 | 25 | 50 | 100);
              onPageSizeChange(next);
            }}
            aria-label="Jumlah baris per halaman"
            className="px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={String(opt.value)} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
          <span className="text-slate-600 whitespace-nowrap">data</span>
        </div>

        <span className="text-slate-500 tabular-nums">
          Menampilkan <strong className="text-slate-800">{startIndex}</strong> -{' '}
          <strong className="text-slate-800">{endIndex}</strong> dari{' '}
          <strong className="text-slate-800">{totalItems}</strong> data
        </span>
      </div>

      {/* Right: Page navigation */}
      <div className="flex items-center gap-1 self-end sm:self-auto">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={pageSize === 'all' || safePage <= 1}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Sebelumnya
        </button>

        {pageSize !== 'all' && (
          <div className="hidden md:flex items-center gap-1">
            {pageNumbers.map((item) => {
              if (item === 'ellipsis-left' || item === 'ellipsis-right') {
                return (
                  <span key={item} className="px-1.5 text-slate-400 select-none">
                    ...
                  </span>
                );
              }
              const isCurrent = item === safePage;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => onPageChange(item)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`min-w-7 px-2 py-1 text-xs font-medium rounded border transition-colors tabular-nums cursor-pointer ${
                    isCurrent
                      ? 'bg-blue-700 text-white border-blue-700 font-semibold'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {item}
                </button>
              );
            })}
          </div>
        )}

        <span className="md:hidden px-2 text-xs text-slate-600 tabular-nums whitespace-nowrap">
          Hal {safePage}/{totalPages}
        </span>

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={pageSize === 'all' || safePage >= totalPages}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Berikutnya
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
