import { useState } from 'react';
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BarChart3,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  FileUp,
  History,
  LayoutDashboard,
  Package,
  PackageCheck,
  PanelLeftClose,
  ReceiptText,
  RotateCcw,
  Settings,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { UserAccessConfig, UserRole } from '../types/auth';
import { canAccessMenu, MenuKey, NAVIGATION_ITEMS, ParentGroupKey } from '../types/navigation';

interface SidebarProps {
  activeMenu: MenuKey;
  userRole?: UserRole;
  accessConfig?: UserAccessConfig;
  canEditOperational: boolean;
  canManageUsers: boolean;
  onSelectMenu: (menu: MenuKey) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isCollapsed: boolean;
  onCollapse: () => void;
}

function getMenuIcon(key: MenuKey | ParentGroupKey, isActive: boolean) {
  const iconClass = `w-4 h-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-500'}`;

  switch (key) {
    case 'beranda':
      return <LayoutDashboard className={iconClass} />;
    case 'penjualan':
      return <ReceiptText className={iconClass} />;
    case 'retur-full':
      return <RotateCcw className={iconClass} />;
    case 'tanda-terima':
      return <ClipboardCheck className={iconClass} />;
    case 'delivery':
      return <Truck className={iconClass} />;
    case 'setoran':
      return <Wallet className={iconClass} />;
    case 'setoran-pengantaran':
      return <PackageCheck className={iconClass} />;
    case 'setoran-penagihan':
      return <Banknote className={iconClass} />;
    case 'penerimaan-lainnya':
      return <ArrowDownLeft className={iconClass} />;
    case 'pengeluaran':
      return <ArrowUpRight className={iconClass} />;
    case 'laporan':
      return <FileSpreadsheet className={iconClass} />;
    case 'faktur-pending':
      return <Clock className={iconClass} />;
    case 'list-kredit':
      return <CreditCard className={iconClass} />;
    case 'laporan-pemuatan':
      return <Package className={iconClass} />;
    case 'laporan-setoran-pengantaran':
      return <ClipboardList className={iconClass} />;
    case 'laporan-setoran-penagihan':
      return <FileText className={iconClass} />;
    case 'laporan-lk':
      return <BarChart3 className={iconClass} />;
    case 'laporan-setoran-kas':
      return <BookOpenCheck className={iconClass} />;
    case 'import':
      return <FileUp className={iconClass} />;
    case 'setup':
      return <Settings className={iconClass} />;
    case 'manajemen-user':
      return <Users className={iconClass} />;
    case 'history-edit':
      return <History className={iconClass} />;
    case 'tutup-buku':
      return <Archive className={iconClass} />;
  }
}

export function Sidebar({
  activeMenu,
  userRole,
  accessConfig,
  canEditOperational,
  canManageUsers,
  onSelectMenu,
  mobileOpen,
  onCloseMobile,
  isCollapsed,
  onCollapse,
}: SidebarProps) {
  // Default open so all sub-menus are immediately visible
  const [expandedGroups, setExpandedGroups] = useState<Record<ParentGroupKey, boolean>>({
    setoran: true,
    laporan: true,
  });

  const isMenuVisible = (key: MenuKey): boolean => {
    if (userRole) {
      return canAccessMenu(key, userRole, accessConfig);
    }
    if (key === 'manajemen-user' || key === 'history-edit' || key === 'tutup-buku') {
      return canManageUsers;
    }
    if (key === 'import' || key === 'setup') {
      return canEditOperational;
    }
    return true;
  };

  const toggleGroup = (groupKey: ParentGroupKey) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  const handleSelect = (key: MenuKey) => {
    onSelectMenu(key);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 select-none">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
        <span className="text-sm font-semibold text-slate-800 tracking-tight">Menu</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCollapse}
            title="Sembunyikan Menu"
            aria-label="Sembunyikan Menu"
            className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup menu navigasi"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <nav aria-label="Navigasi Utama" className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
        {NAVIGATION_ITEMS.filter((item) => {
          if (item.isGroup && item.children) {
            return item.children.some((child) => isMenuVisible(child.key));
          }
          return isMenuVisible(item.key as MenuKey);
        }).map((item) => {
          if (item.isGroup && item.children) {
            const visibleChildren = item.children.filter((child) => isMenuVisible(child.key));
            if (visibleChildren.length === 0) return null;
            const groupKey = item.key as ParentGroupKey;
            const isExpanded = expandedGroups[groupKey];
            const hasActiveChild = visibleChildren.some((child) => child.key === activeMenu);

            return (
              <div key={item.key} className="pt-0.5">
                <button
                  type="button"
                  onClick={() => toggleGroup(groupKey)}
                  aria-expanded={isExpanded}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    hasActiveChild
                      ? 'bg-slate-100 text-slate-900 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {getMenuIcon(groupKey, hasActiveChild)}
                    <span className="truncate whitespace-nowrap">{item.label}</span>
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {isExpanded && (
                  <div className="mt-0.5 ml-4 pl-2.5 border-l border-slate-200 space-y-0.5">
                    {visibleChildren.map((child) => {
                      const isChildActive = activeMenu === child.key;
                      return (
                        <button
                          key={child.key}
                          type="button"
                          onClick={() => handleSelect(child.key)}
                          aria-current={isChildActive ? 'page' : undefined}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                            isChildActive
                              ? 'bg-blue-50 text-blue-800 font-semibold'
                              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal'
                          }`}
                        >
                          {getMenuIcon(child.key, isChildActive)}
                          <span className="truncate whitespace-nowrap">{child.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const leafKey = item.key as MenuKey;
          const isActive = activeMenu === leafKey;

          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSelect(leafKey)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                isActive
                  ? 'bg-blue-50 text-blue-800 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium'
              }`}
            >
              {getMenuIcon(leafKey, isActive)}
              <span className="truncate whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop persistent collapsible sidebar */}
      <aside
        aria-hidden={isCollapsed}
        className={`hidden lg:block shrink-0 h-full overflow-hidden transition-all duration-200 ease-in-out ${
          isCollapsed ? 'w-0 opacity-0 invisible pointer-events-none' : 'w-[272px] opacity-100 visible'
        }`}
      >
        <div className="w-[272px] h-full">{sidebarContent}</div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[82vw] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
