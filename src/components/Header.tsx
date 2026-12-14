import { Building2, LogOut, Menu as MenuIcon, Shield, ShieldCheck, UserCog } from 'lucide-react';
import { AuthSession, UserRole } from '../types/auth';

interface HeaderProps {
  companyName: string;
  session: AuthSession;
  onLogout: () => void;
  onToggleMobileMenu: () => void;
  isSidebarCollapsed: boolean;
  onExpandSidebar: () => void;
}

function getRoleBadgeClass(role: UserRole): string {
  if (role === 'Administrator') {
    return 'bg-blue-50 text-blue-800 border-blue-200';
  }
  if (role === 'Admin Staf') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-300';
}

function renderRoleIcon(role: UserRole) {
  if (role === 'Administrator') {
    return <ShieldCheck className="w-3 h-3" />;
  }
  if (role === 'Admin Staf') {
    return <UserCog className="w-3 h-3" />;
  }
  return <Shield className="w-3 h-3" />;
}

export function Header({
  companyName,
  session,
  onLogout,
  onToggleMobileMenu,
  isSidebarCollapsed,
  onExpandSidebar,
}: HeaderProps) {
  const badgeClass = getRoleBadgeClass(session.role);

  return (
    <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shrink-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onToggleMobileMenu}
            aria-label="Buka menu navigasi"
            title="Tampilkan Menu"
            className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors shrink-0 cursor-pointer"
          >
            <MenuIcon className="w-5 h-5" />
          </button>

          {isSidebarCollapsed && (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="Tampilkan Menu"
              title="Tampilkan Menu"
              className="hidden lg:inline-flex items-center justify-center w-10 h-10 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors shrink-0 cursor-pointer"
            >
              <MenuIcon className="w-5 h-5" />
            </button>
          )}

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

        {/* Active User & Logout */}
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <div className="text-right min-w-0 hidden sm:block">
            <div className="text-xs font-semibold text-slate-900 leading-tight truncate max-w-[180px]">
              {session.namaLengkap}
            </div>
            <div className="flex items-center justify-end gap-1.5 mt-0.5">
              <span className="text-[11px] font-mono text-slate-500">@{session.username}</span>
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border leading-none ${badgeClass}`}
              >
                {renderRoleIcon(session.role)}
                {session.role}
              </span>
            </div>
          </div>

          <span
            className={`sm:hidden inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border ${badgeClass}`}
          >
            {renderRoleIcon(session.role)}
            {session.role}
          </span>

          <button
            type="button"
            onClick={onLogout}
            title={`Logout dari akun ${session.username}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-300 border border-slate-300 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
