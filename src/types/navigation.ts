import { canRoleEditOperational, canRoleManageUsers, UserRole } from './auth';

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

export function canAccessMenu(menu: MenuKey, role: UserRole | null | undefined): boolean {
  if (ADMINISTRATOR_ONLY_MENUS.has(menu)) {
    return canRoleManageUsers(role);
  }
  if (OPERATIONAL_ONLY_MENUS.has(menu)) {
    return canRoleEditOperational(role);
  }
  return Boolean(role);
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
