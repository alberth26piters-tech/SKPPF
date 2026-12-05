import { useState } from 'react';
import { Building2, LogIn, LogOut, Menu as MenuIcon } from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';

interface HeaderProps {
  companyName: string;
  onToggleMobileMenu: () => void;
}

export function Header({ companyName, onToggleMobileMenu }: HeaderProps) {
  const { user, authReady, signInWithGoogle, signOutUser } = useFirebase();
  const [authBusy, setAuthBusy] = useState(false);

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      // Ignore popup cancellation cleanly
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
    } catch {
      // Ignore sign-out error cleanly
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shrink-0">
      <div className="flex items-center justify-between gap-3.5">
        <div className="flex items-center gap-3.5 min-w-0">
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

        {authReady && (
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <>
                <span
                  className="hidden md:inline-block text-xs font-medium text-slate-600 max-w-[200px] truncate"
                  title={user.email ?? user.displayName ?? ''}
                >
                  {user.email || user.displayName}
                </span>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleSignOut}
                  title="Keluar akun Google"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-60 border border-slate-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 text-slate-500" />
                  Keluar
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                {authBusy ? 'Masuk...' : 'Masuk Google'}
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
