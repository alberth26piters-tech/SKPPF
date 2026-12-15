import {
  canRoleEditOperational,
  canRoleManageUsers,
  PermissionMenuGroup,
  resolveUserAccessConfig,
  UserAccessConfig,
  UserRole,
} from './auth';

export type MenuKey =
  | 'beranda'
  | 'penjualan'
  | 'retur-full'
  | 'tanda-terima'
  | 'delivery'
  | 'setoran-pengantaran'
  | 'setoran-penagihan'
  | 'faktur-pending'
  | 'list-kredit'
  | 'penerimaan-lainnya'
  | 'pengeluaran'
  | 'laporan-pemuatan'
  | 'laporan-setoran-pengantaran'
  | 'laporan-setoran-penagihan'
  | 'laporan-lk'
  | 'laporan-setoran-kas'
  | 'import'
  | 'setup'
  | 'manajemen-user'
  | 'history-edit'
  | 'tutup-buku';

export type ParentGroupKey = 'setoran' | 'laporan';

export type MenuAccessLevel = 'all' | 'operational' | 'administrator';

export interface SubMenuItem {
  key: MenuKey;
  label: string;
  pageTitle: string;
  access?: MenuAccessLevel;
}

export interface NavItem {
  key: MenuKey | ParentGroupKey;
  label: string;
  isGroup?: boolean;
  access?: MenuAccessLevel;
  children?: SubMenuItem[];
}

export const OPERATIONAL_ONLY_MENUS: ReadonlySet<MenuKey> = new Set<MenuKey>([
  'import',
  'setup',
]);

export const ADMINISTRATOR_ONLY_MENUS: ReadonlySet<MenuKey> = new Set<MenuKey>([
  'manajemen-user',
  'history-edit',
  'tutup-buku',
]);

export const MENU_TO_PERMISSION_GROUP: Record<MenuKey, PermissionMenuGroup> = {
  beranda: 'beranda',
  penjualan: 'penjualan',
  'retur-full': 'retur-full',
  'tanda-terima': 'tanda-terima',
  delivery: 'delivery',
  'setoran-pengantaran': 'setoran-pengantaran',
  'setoran-penagihan': 'setoran-penagihan',
  'faktur-pending': 'faktur-pending',
  'list-kredit': 'list-kredit',
  'penerimaan-lainnya': 'kas-transaksi',
  pengeluaran: 'kas-transaksi',
  'laporan-pemuatan': 'laporan',
  'laporan-setoran-pengantaran': 'laporan',
  'laporan-setoran-penagihan': 'laporan',
  'laporan-lk': 'laporan',
  'laporan-setoran-kas': 'laporan',
  import: 'penjualan',
  setup: 'setup-tutup-buku',
  'manajemen-user': 'setup-tutup-buku',
  'history-edit': 'setup-tutup-buku',
  'tutup-buku': 'setup-tutup-buku',
};

export function canAccessMenu(
  menu: MenuKey,
  role: UserRole | null | undefined,
  accessConfig?: UserAccessConfig
): boolean {
  if (!role) return false;
  if (role === 'Administrator') return true;
  if (ADMINISTRATOR_ONLY_MENUS.has(menu)) {
    return canRoleManageUsers(role);
  }

  if (accessConfig) {
    const resolved = resolveUserAccessConfig({ role, accessConfig });
    if (menu === 'import') {
      return (
        resolved.menuPermissions.penjualan.importExport ||
        resolved.menuPermissions['setup-tutup-buku'].importExport
      );
    }
    const group = MENU_TO_PERMISSION_GROUP[menu];
    return Boolean(resolved.menuPermissions[group]?.lihat);
  }

  if (OPERATIONAL_ONLY_MENUS.has(menu)) {
    return canRoleEditOperational(role);
  }
  return true;
}

export const NAVIGATION_ITEMS: NavItem[] = [
  { key: 'beranda', label: 'Beranda' },
  { key: 'penjualan', label: 'Penjualan' },
  { key: 'retur-full', label: 'Retur Full' },
  { key: 'tanda-terima', label: 'Tanda Terima' },
  { key: 'delivery', label: 'Delivery' },
  {
    key: 'setoran',
    label: 'Setoran',
    isGroup: true,
    children: [
      {
        key: 'setoran-pengantaran',
        label: 'Setoran Pengantaran',
        pageTitle: 'Setoran - Setoran Pengantaran',
      },
      {
        key: 'setoran-penagihan',
        label: 'Setoran Penagihan',
        pageTitle: 'Setoran - Setoran Penagihan',
      },
    ],
  },
  { key: 'faktur-pending', label: 'Faktur Pending' },
  { key: 'list-kredit', label: 'List Kredit' },
  { key: 'penerimaan-lainnya', label: 'Penerimaan Lainnya' },
  { key: 'pengeluaran', label: 'Pengeluaran' },
  {
    key: 'laporan',
    label: 'Laporan',
    isGroup: true,
    children: [
      {
        key: 'laporan-pemuatan',
        label: 'Laporan Pemuatan',
        pageTitle: 'Laporan - Laporan Pemuatan',
      },
      {
        key: 'laporan-setoran-pengantaran',
        label: 'Laporan Setoran Pengantaran',
        pageTitle: 'Laporan - Laporan Setoran Pengantaran',
      },
      {
        key: 'laporan-setoran-penagihan',
        label: 'Laporan Setoran Penagihan',
        pageTitle: 'Laporan - Laporan Setoran Penagihan',
      },
      {
        key: 'laporan-lk',
        label: 'Laporan LK',
        pageTitle: 'Laporan - Laporan LK',
      },
      {
        key: 'laporan-setoran-kas',
        label: 'Laporan Setoran Kas',
        pageTitle: 'Laporan - Laporan Setoran Kas',
      },
    ],
  },
  { key: 'import', label: 'Import', access: 'operational' },
  { key: 'setup', label: 'Setup', access: 'operational' },
  { key: 'manajemen-user', label: 'Manajemen User', access: 'administrator' },
  { key: 'history-edit', label: 'History Edit', access: 'administrator' },
  { key: 'tutup-buku', label: 'Tutup Buku', access: 'administrator' },
];
