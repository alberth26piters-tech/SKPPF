import { useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar } from './components/Sidebar';
import { useAuth } from './context/AuthContext';
import { HistoryEditModule } from './modules/audit-log/HistoryEditModule';
import { BerandaModule } from './modules/beranda/BerandaModule';
import { DeliveryModule } from './modules/delivery/DeliveryModule';
import { ImportModule } from './modules/import/ImportModule';
import { FakturPendingModule } from './modules/laporan/FakturPendingModule';
import { LaporanLKModule } from './modules/laporan/LaporanLKModule';
import { LaporanPemuatanModule } from './modules/laporan/LaporanPemuatanModule';
import { LaporanSetoranKasModule } from './modules/laporan/LaporanSetoranKasModule';
import { LaporanSetoranPenagihanModule } from './modules/laporan/LaporanSetoranPenagihanModule';
import { LaporanSetoranPengantaranModule } from './modules/laporan/LaporanSetoranPengantaranModule';
import { ListKreditModule } from './modules/laporan/ListKreditModule';
import { PenerimaanLainnyaModule } from './modules/penerimaan-lainnya/PenerimaanLainnyaModule';
import { PengeluaranModule } from './modules/pengeluaran/PengeluaranModule';
import { PenjualanModule } from './modules/penjualan/PenjualanModule';
import { ReturFullModule } from './modules/retur-full/ReturFullModule';
import { SetoranPenagihanModule } from './modules/setoran/SetoranPenagihanModule';
import { SetoranPengantaranModule } from './modules/setoran/SetoranPengantaranModule';
import { SetupModule } from './modules/setup/SetupModule';
import { TandaTerimaModule } from './modules/tanda-terima/TandaTerimaModule';
import { TutupBukuModule } from './modules/tutup-buku/TutupBukuModule';
import { UserManagementModule } from './modules/users/UserManagementModule';
import { canAccessMenu, MenuKey } from './types/navigation';
import { COMPANY_NAME_STORAGE_KEY, DEFAULT_COMPANY_NAME } from './types/penjualan';
import {
  CLOUD_SYNC_EVENT_NAME,
  notifySkppfStorageChange,
} from './services/firestoreSync';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'skppf_sidebar_collapsed';

function loadCompanyName(): string {
  try {
    const saved = localStorage.getItem(COMPANY_NAME_STORAGE_KEY);
    if (saved && saved.trim()) {
      return saved.trim();
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_COMPANY_NAME;
}

function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export default function App() {
  const { session, isAdministrator, canEditOperational, canManageUsers, logout } = useAuth();
  const [activeMenu, setActiveMenu] = useState<MenuKey>('beranda');
  const [focusedPendingFaktur, setFocusedPendingFaktur] = useState<string>('');
  const [focusedSetoranGroupKey, setFocusedSetoranGroupKey] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string>(() => loadCompanyName());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() =>
    loadSidebarCollapsed()
  );
  const [cloudSyncVersion, setCloudSyncVersion] = useState(0);
  const pendingCloudRefreshRef = useRef(false);

  useEffect(() => {
    document.title = `SKPPF - ${companyName}`;
  }, [companyName]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(isSidebarCollapsed));
    } catch {
      // Ignore storage errors cleanly
    }
  }, [isSidebarCollapsed]);

  // Keyboard shortcut: Ctrl+B (or Cmd+B on macOS) to toggle sidebar
  useEffect(() => {
    if (!session) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'b'
      ) {
        event.preventDefault();
        if (window.innerWidth >= 1024) {
          setIsSidebarCollapsed((prev) => !prev);
        } else {
          setMobileMenuOpen((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [session]);

  // Redirect user automatically if active menu is outside their role's allowed menus
  useEffect(() => {
    if (session && !canAccessMenu(activeMenu, session.role)) {
      setActiveMenu('beranda');
    }
  }, [session, activeMenu]);

  // Listen to real-time updates from Firestore and refresh active view safely
  useEffect(() => {
    const isUserActivelyEditing = (): boolean => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      if (el.closest('[role="dialog"]')) return true;
      return false;
    };

    const handleCloudSync = () => {
      setCompanyName(loadCompanyName());
      if (isUserActivelyEditing()) {
        pendingCloudRefreshRef.current = true;
      } else {
        setCloudSyncVersion((v) => v + 1);
      }
    };

    const handleFocusOut = () => {
      if (!pendingCloudRefreshRef.current) return;
      window.setTimeout(() => {
        if (!pendingCloudRefreshRef.current) return;
        if (!isUserActivelyEditing()) {
          pendingCloudRefreshRef.current = false;
          setCloudSyncVersion((v) => v + 1);
        }
      }, 150);
    };

    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  if (!session) {
    return <LoginScreen companyName={companyName} />;
  }

  const handleUpdateCompanyName = (newName: string) => {
    if (!canEditOperational) return;
    setCompanyName(newName);
    try {
      localStorage.setItem(COMPANY_NAME_STORAGE_KEY, newName);
      notifySkppfStorageChange(COMPANY_NAME_STORAGE_KEY);
    } catch {
      // Ignore storage errors cleanly
    }
  };

  const handleSelectMenu = (menu: MenuKey) => {
    if (!canAccessMenu(menu, session.role)) {
      return;
    }
    if (pendingCloudRefreshRef.current) {
      pendingCloudRefreshRef.current = false;
      setCloudSyncVersion((v) => v + 1);
    }
    if (menu !== 'faktur-pending') {
      setFocusedPendingFaktur('');
    }
    if (menu !== 'setoran-pengantaran') {
      setFocusedSetoranGroupKey(null);
    }
    setActiveMenu(menu);
  };

  const handleFollowUpPending = (noFaktur: string) => {
    setFocusedPendingFaktur(noFaktur);
    setActiveMenu('faktur-pending');
  };

  const handleProcessSetoranDelivery = (groupKey: string) => {
    setFocusedSetoranGroupKey(groupKey);
    setActiveMenu('setoran-pengantaran');
  };

  const handleLogout = () => {
    setMobileMenuOpen(false);
    setActiveMenu('beranda');
    logout();
  };

  const renderActiveModule = () => {
    switch (activeMenu) {
      case 'beranda':
        return (
          <BerandaModule
            onNavigateMenu={handleSelectMenu}
            onFollowUpPending={handleFollowUpPending}
            onProcessSetoranDelivery={handleProcessSetoranDelivery}
          />
        );
      case 'penjualan':
        return <PenjualanModule />;
      case 'retur-full':
        return <ReturFullModule />;
      case 'tanda-terima':
        return <TandaTerimaModule />;
      case 'delivery':
        return <DeliveryModule />;
      case 'setoran-pengantaran':
        return (
          <SetoranPengantaranModule initialSelectedGroupKey={focusedSetoranGroupKey} />
        );
      case 'setoran-penagihan':
        return <SetoranPenagihanModule />;
      case 'faktur-pending':
        return <FakturPendingModule initialSearchQuery={focusedPendingFaktur} />;
      case 'list-kredit':
        return <ListKreditModule />;
      case 'penerimaan-lainnya':
        return <PenerimaanLainnyaModule />;
      case 'pengeluaran':
        return <PengeluaranModule />;
      case 'laporan-pemuatan':
        return <LaporanPemuatanModule />;
      case 'laporan-setoran-pengantaran':
        return <LaporanSetoranPengantaranModule />;
      case 'laporan-setoran-penagihan':
        return <LaporanSetoranPenagihanModule />;
      case 'laporan-lk':
        return <LaporanLKModule />;
      case 'laporan-setoran-kas':
        return <LaporanSetoranKasModule />;
      case 'import':
        return canEditOperational ? <ImportModule /> : null;
      case 'setup':
        return canEditOperational ? (
          <SetupModule
            companyName={companyName}
            onUpdateCompanyName={handleUpdateCompanyName}
            onDatabaseChanged={() => setCompanyName(loadCompanyName())}
            onNavigateMenu={handleSelectMenu}
          />
        ) : null;
      case 'manajemen-user':
        return canManageUsers ? <UserManagementModule /> : null;
      case 'history-edit':
        return isAdministrator ? <HistoryEditModule /> : null;
      case 'tutup-buku':
        return isAdministrator ? <TutupBukuModule /> : null;
    }
  };

  return (
    <div className="h-screen flex flex-col bg-slate-100 text-slate-900 overflow-hidden">
      <Header
        companyName={companyName}
        session={session}
        onLogout={handleLogout}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
        isSidebarCollapsed={isSidebarCollapsed}
        onExpandSidebar={() => setIsSidebarCollapsed(false)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          activeMenu={activeMenu}
          canEditOperational={canEditOperational}
          canManageUsers={canManageUsers}
          onSelectMenu={handleSelectMenu}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          isCollapsed={isSidebarCollapsed}
          onCollapse={() => setIsSidebarCollapsed(true)}
        />

        {/* Panel Kanan (Area Preview / Konten Utama) */}
        <main className="flex-1 min-w-0 min-h-0 p-3 sm:p-4 overflow-y-auto overflow-x-hidden flex flex-col">
          <div
            key={
              activeMenu === 'setup' ||
              activeMenu === 'manajemen-user' ||
              activeMenu === 'history-edit' ||
              activeMenu === 'tutup-buku'
                ? activeMenu
                : `v-${cloudSyncVersion}`
            }
            className="flex-1 min-h-full w-full max-w-full min-w-0 overflow-x-hidden bg-white border border-slate-300 rounded-lg flex flex-col"
          >
            {renderActiveModule()}
          </div>
        </main>
      </div>
    </div>
  );
}
