import { Building2, Menu as MenuIcon } from 'lucide-react';

interface HeaderProps {
  companyName: string;
  onToggleMobileMenu: () => void;
}

export function Header({ companyName, onToggleMobileMenu }: HeaderProps) {
  return (
    <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shrink-0">
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          aria-label="Buka menu navigasi"
          className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors shrink-0 cursor-pointer"
        >
          <MenuIcon className="w-5 h-5" />
        </button>

        <div className="hidden sm:flex items-center justify-center w-10 h-10 rounded-md bg-slate-900 text-white shrink-0">
          <Building2 className="w-5 h-5" />
        </div>

        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 leading-tight truncate">
            {companyName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 font-medium leading-snug truncate">
            Sistem Kontrol Pengantaran dan Penyetoran Faktur (SKPPF)
          </p>
        </div>
      </div>
    </header>
  );
}
