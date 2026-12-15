import {
  CabangWilayah,
  DEFAULT_KAS_OPTIONS,
  getWilayahForKas,
  KasWilayahMap,
  loadKasWilayahMap,
  loadMasterKas,
} from '../data/masterDataStorage';

export type UserRole = 'Administrator' | 'Admin Staf' | 'Viewer';

export type HomebaseCabang = 'PS' | 'MW' | 'ALL';

export type PermissionMenuGroup =
  | 'beranda'
  | 'penjualan'
  | 'tanda-terima'
  | 'delivery'
  | 'setoran-pengantaran'
  | 'setoran-penagihan'
  | 'retur-full'
  | 'faktur-pending'
  | 'list-kredit'
  | 'kas-transaksi'
  | 'laporan'
  | 'setup-tutup-buku';

export type PermissionAction = 'lihat' | 'tambah' | 'edit' | 'hapus' | 'importExport';

export interface MenuPermissionFlags {
  lihat: boolean;
  tambah: boolean;
  edit: boolean;
  hapus: boolean;
  importExport: boolean;
}

export type MenuPermissionMatrix = Record<PermissionMenuGroup, MenuPermissionFlags>;

export interface UserAccessConfig {
  homebaseCabang: HomebaseCabang;
  aksesImportWilayah: CabangWilayah[];
  aksesOperasionalWilayah: CabangWilayah[];
  aksesKas: string[];
  izinLintasCabangSetoran: boolean;
  menuPermissions: MenuPermissionMatrix;
}

export interface SkppfUserRecord {
  id: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  aktif: boolean;
  accessConfig?: UserAccessConfig;
}

export interface AuthSession {
  id: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  loggedInAt: string;
  accessConfig?: UserAccessConfig;
}

export const AUTH_SESSION_STORAGE_KEY = 'skppf_auth_session';

export const ROLE_OPTIONS: { value: UserRole; label: string; description: string }[] = [
  {
    value: 'Administrator',
    label: 'Administrator (Kontrol Penuh)',
    description: 'Akses penuh seluruh cabang, modul, Hapus, Restore, Tutup Buku, dan Manajemen User.',
  },
  {
    value: 'Admin Staf',
    label: 'Admin Staf (Operasional / Kasir Cabang)',
    description:
      'Input, Import, Edit, dan Setoran sesuai cakupan cabang, buku kas, dan matriks hak akses yang dicentang.',
  },
  {
    value: 'Viewer',
    label: 'Viewer (Baca Saja & Tarik Laporan)',
    description: 'Melihat data dan menarik laporan (Print / Export Excel) tanpa mengubah transaksi.',
  },
];

export const ROLE_PRIORITY: Record<UserRole, number> = {
  Administrator: 0,
  'Admin Staf': 1,
  Viewer: 2,
};

export interface PermissionMenuRowDef {
  key: PermissionMenuGroup;
  label: string;
  hint: string;
}

export const PERMISSION_MENU_ROWS: PermissionMenuRowDef[] = [
  { key: 'beranda', label: 'Beranda', hint: 'Ringkasan dashboard & grafik' },
  { key: 'penjualan', label: 'Penjualan', hint: 'Daftar penjualan, import & tambah faktur' },
  { key: 'tanda-terima', label: 'Tanda Terima', hint: 'TT satuan, TT rekap & cetak' },
  { key: 'delivery', label: 'Delivery', hint: 'Pemuatan & pengantaran sopir' },
  { key: 'setoran-pengantaran', label: 'Setoran Pengantaran', hint: 'Pelunasan muatan sopir' },
  { key: 'setoran-penagihan', label: 'Setoran Penagihan', hint: 'Pelunasan faktur kredit/collector' },
  { key: 'retur-full', label: 'Retur Full', hint: 'Retur penuh faktur dari gudang/pending/kredit' },
  { key: 'faktur-pending', label: 'Faktur Pending', hint: 'Daftar & tindak lanjut faktur tertunda' },
  { key: 'list-kredit', label: 'List Kredit', hint: 'Daftar sisa piutang faktur kredit' },
  {
    key: 'kas-transaksi',
    label: 'Penerimaan & Pengeluaran',
    hint: 'Penerimaan Lainnya & Pengeluaran kas',
  },
  {
    key: 'laporan',
    label: 'Laporan',
    hint: 'Lap. Pemuatan, Setoran Pengantaran/Penagihan, LK & Kas',
  },
  {
    key: 'setup-tutup-buku',
    label: 'Setup & Tutup Buku',
    hint: 'Master data, Import riwayat, Audit & Tutup Buku',
  },
];

export const PERMISSION_ACTION_COLUMNS: { key: PermissionAction; label: string }[] = [
  { key: 'lihat', label: 'Lihat' },
  { key: 'tambah', label: 'Tambah' },
  { key: 'edit', label: 'Edit' },
  { key: 'hapus', label: 'Hapus' },
  { key: 'importExport', label: 'Import/Export' },
];

export type UserAccessPresetKey = 'admin_poso' | 'admin_morowali' | 'kasir_setoran' | 'viewer';

function makeFlags(
  lihat: boolean,
  tambah: boolean,
  edit: boolean,
  hapus: boolean,
  importExport: boolean
): MenuPermissionFlags {
  return { lihat, tambah, edit, hapus, importExport };
}

function buildMatrix(
  factory: (group: PermissionMenuGroup) => MenuPermissionFlags
): MenuPermissionMatrix {
  const result = {} as MenuPermissionMatrix;
  for (const row of PERMISSION_MENU_ROWS) {
    result[row.key] = factory(row.key);
  }
  return result;
}

export function createDefaultMenuPermissionsForRole(role: UserRole): MenuPermissionMatrix {
  if (role === 'Administrator') {
    return buildMatrix(() => makeFlags(true, true, true, true, true));
  }
  if (role === 'Admin Staf') {
    return buildMatrix((group) => {
      if (group === 'beranda') return makeFlags(true, false, false, false, true);
      if (group === 'laporan') return makeFlags(true, false, true, false, true);
      if (group === 'setup-tutup-buku') return makeFlags(true, true, true, false, true);
      return makeFlags(true, true, true, false, true);
    });
  }
  // Viewer
  return buildMatrix((group) => {
    if (group === 'setup-tutup-buku') return makeFlags(false, false, false, false, false);
    return makeFlags(true, false, false, false, true);
  });
}

function uniqueBranches(list: readonly unknown[], fallback: CabangWilayah[]): CabangWilayah[] {
  const out: CabangWilayah[] = [];
  for (const item of list) {
    const upper = String(item ?? '').trim().toUpperCase();
    if ((upper === 'PS' || upper === 'POSO') && !out.includes('PS')) {
      out.push('PS');
    } else if ((upper === 'MW' || upper === 'MOROWALI') && !out.includes('MW')) {
      out.push('MW');
    }
  }
  return out.length > 0 ? out : fallback;
}

function normalizeHomebase(raw: unknown, fallback: HomebaseCabang): HomebaseCabang {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (upper === 'PS' || upper === 'POSO') return 'PS';
  if (upper === 'MW' || upper === 'MOROWALI') return 'MW';
  if (upper === 'ALL' || upper === 'SEMUA') return 'ALL';
  return fallback;
}

export function createDefaultAccessConfigForRole(
  role: UserRole,
  masterKas?: readonly string[]
): UserAccessConfig {
  const allKas =
    masterKas && masterKas.length > 0
      ? [...masterKas]
      : typeof window !== 'undefined'
        ? loadMasterKas()
        : [...DEFAULT_KAS_OPTIONS];

  if (role === 'Administrator') {
    return {
      homebaseCabang: 'ALL',
      aksesImportWilayah: ['PS', 'MW'],
      aksesOperasionalWilayah: ['PS', 'MW'],
      aksesKas: allKas,
      izinLintasCabangSetoran: true,
      menuPermissions: createDefaultMenuPermissionsForRole('Administrator'),
    };
  }

  if (role === 'Admin Staf') {
    // Legacy Admin Staf accounts without explicit accessConfig keep full backward-compatible access
    return {
      homebaseCabang: 'ALL',
      aksesImportWilayah: ['PS', 'MW'],
      aksesOperasionalWilayah: ['PS', 'MW'],
      aksesKas: allKas,
      izinLintasCabangSetoran: true,
      menuPermissions: createDefaultMenuPermissionsForRole('Admin Staf'),
    };
  }

  return {
    homebaseCabang: 'ALL',
    aksesImportWilayah: [],
    aksesOperasionalWilayah: ['PS', 'MW'],
    aksesKas: allKas,
    izinLintasCabangSetoran: false,
    menuPermissions: createDefaultMenuPermissionsForRole('Viewer'),
  };
}

export function normalizeUserAccessConfig(
  raw: unknown,
  role: UserRole,
  masterKas?: readonly string[]
): UserAccessConfig {
  const defaults = createDefaultAccessConfigForRole(role, masterKas);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }

  const obj = raw as Record<string, unknown>;
  const homebaseCabang = normalizeHomebase(obj.homebaseCabang, defaults.homebaseCabang);

  const aksesImportWilayah = Array.isArray(obj.aksesImportWilayah)
    ? uniqueBranches(obj.aksesImportWilayah, [])
    : defaults.aksesImportWilayah;

  const fallbackOps: CabangWilayah[] =
    homebaseCabang === 'PS' ? ['PS'] : homebaseCabang === 'MW' ? ['MW'] : ['PS', 'MW'];
  const aksesOperasionalWilayah = Array.isArray(obj.aksesOperasionalWilayah)
    ? uniqueBranches(obj.aksesOperasionalWilayah, fallbackOps)
    : fallbackOps;

  const aksesKas = Array.isArray(obj.aksesKas)
    ? Array.from(
        new Set(
          obj.aksesKas
            .map((k) => String(k ?? '').trim())
            .filter((k) => k.length > 0)
        )
      )
    : defaults.aksesKas;

  const izinLintasCabangSetoran =
    typeof obj.izinLintasCabangSetoran === 'boolean'
      ? obj.izinLintasCabangSetoran
      : defaults.izinLintasCabangSetoran;

  const rawMatrix =
    obj.menuPermissions && typeof obj.menuPermissions === 'object' && !Array.isArray(obj.menuPermissions)
      ? (obj.menuPermissions as Record<string, unknown>)
      : {};

  const menuPermissions = buildMatrix((group) => {
    const fallbackFlags = defaults.menuPermissions[group];
    const entry = rawMatrix[group];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ...fallbackFlags };
    }
    const e = entry as Record<string, unknown>;
    return {
      lihat: typeof e.lihat === 'boolean' ? e.lihat : fallbackFlags.lihat,
      tambah: typeof e.tambah === 'boolean' ? e.tambah : fallbackFlags.tambah,
      edit: typeof e.edit === 'boolean' ? e.edit : fallbackFlags.edit,
      hapus: typeof e.hapus === 'boolean' ? e.hapus : fallbackFlags.hapus,
      importExport:
        typeof e.importExport === 'boolean' ? e.importExport : fallbackFlags.importExport,
    };
  });

  // Administrator always retains full access to prevent accidental self-lockout
  if (role === 'Administrator') {
    return {
      homebaseCabang: 'ALL',
      aksesImportWilayah: ['PS', 'MW'],
      aksesOperasionalWilayah: ['PS', 'MW'],
      aksesKas: defaults.aksesKas,
      izinLintasCabangSetoran: true,
      menuPermissions: createDefaultMenuPermissionsForRole('Administrator'),
    };
  }

  return {
    homebaseCabang,
    aksesImportWilayah,
    aksesOperasionalWilayah,
    aksesKas,
    izinLintasCabangSetoran,
    menuPermissions,
  };
}

export function resolveUserAccessConfig(
  userOrSession: Pick<AuthSession, 'role' | 'accessConfig'> | null | undefined,
  masterKas?: readonly string[]
): UserAccessConfig {
  const role: UserRole = userOrSession?.role ?? 'Viewer';
  return normalizeUserAccessConfig(userOrSession?.accessConfig, role, masterKas);
}

export function buildUserAccessPreset(
  preset: UserAccessPresetKey,
  masterKas: readonly string[],
  kasWilayahMap?: KasWilayahMap,
  preferredBranch: CabangWilayah = 'PS'
): { role: UserRole; accessConfig: UserAccessConfig } {
  const map = kasWilayahMap ?? loadKasWilayahMap(masterKas);
  const kasPS = masterKas.filter((k) => getWilayahForKas(k, map) === 'PS');
  const kasMW = masterKas.filter((k) => getWilayahForKas(k, map) === 'MW');

  if (preset === 'admin_poso') {
    return {
      role: 'Admin Staf',
      accessConfig: {
        homebaseCabang: 'PS',
        aksesImportWilayah: ['PS', 'MW'],
        aksesOperasionalWilayah: ['PS'],
        aksesKas: kasPS.length > 0 ? kasPS : [...masterKas],
        izinLintasCabangSetoran: true,
        menuPermissions: buildMatrix((group) => {
          if (group === 'beranda') return makeFlags(true, false, false, false, true);
          if (group === 'laporan') return makeFlags(true, false, true, false, true);
          if (group === 'setup-tutup-buku') return makeFlags(false, false, false, false, false);
          return makeFlags(true, true, true, false, true);
        }),
      },
    };
  }

  if (preset === 'admin_morowali') {
    return {
      role: 'Admin Staf',
      accessConfig: {
        homebaseCabang: 'MW',
        aksesImportWilayah: ['MW'],
        aksesOperasionalWilayah: ['MW'],
        aksesKas: kasMW.length > 0 ? kasMW : [...masterKas],
        izinLintasCabangSetoran: true,
        menuPermissions: buildMatrix((group) => {
          if (group === 'beranda') return makeFlags(true, false, false, false, true);
          if (group === 'laporan') return makeFlags(true, false, true, false, true);
          if (group === 'setup-tutup-buku') return makeFlags(false, false, false, false, false);
          return makeFlags(true, true, true, false, true);
        }),
      },
    };
  }

  if (preset === 'kasir_setoran') {
    const branchKas = preferredBranch === 'MW' ? kasMW : kasPS;
    return {
      role: 'Admin Staf',
      accessConfig: {
        homebaseCabang: preferredBranch,
        aksesImportWilayah: [],
        aksesOperasionalWilayah: [preferredBranch],
        aksesKas: branchKas.length > 0 ? branchKas : [...masterKas],
        izinLintasCabangSetoran: true,
        menuPermissions: buildMatrix((group) => {
          if (
            group === 'setoran-pengantaran' ||
            group === 'setoran-penagihan' ||
            group === 'kas-transaksi'
          ) {
            return makeFlags(true, true, true, false, true);
          }
          if (group === 'setup-tutup-buku') {
            return makeFlags(false, false, false, false, false);
          }
          if (
            group === 'beranda' ||
            group === 'faktur-pending' ||
            group === 'list-kredit' ||
            group === 'laporan'
          ) {
            return makeFlags(true, false, false, false, true);
          }
          return makeFlags(true, false, false, false, false);
        }),
      },
    };
  }

  // viewer
  return {
    role: 'Viewer',
    accessConfig: {
      homebaseCabang: 'ALL',
      aksesImportWilayah: [],
      aksesOperasionalWilayah: ['PS', 'MW'],
      aksesKas: [...masterKas],
      izinLintasCabangSetoran: false,
      menuPermissions: createDefaultMenuPermissionsForRole('Viewer'),
    },
  };
}

/**
 * Normalize role string from Firestore / localStorage.
 * Treats legacy "Admin" as "Administrator" for full backward compatibility.
 */
export function normalizeRole(raw: unknown): UserRole {
  const val = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (val === 'administrator' || val === 'admin') return 'Administrator';
  if (val === 'admin staf' || val === 'admin staff' || val === 'staf' || val === 'staff') {
    return 'Admin Staf';
  }
  return 'Viewer';
}

export function canRoleEditOperational(role: UserRole | null | undefined): boolean {
  return role === 'Administrator' || role === 'Admin Staf';
}

export function canRoleDeleteData(role: UserRole | null | undefined): boolean {
  return role === 'Administrator';
}

export function canRoleManageUsers(role: UserRole | null | undefined): boolean {
  return role === 'Administrator';
}

export function canAccessConfigWriteAny(
  role: UserRole | null | undefined,
  accessConfig?: UserAccessConfig
): boolean {
  if (role === 'Administrator') return true;
  if (!accessConfig) return canRoleEditOperational(role);
  return Object.values(accessConfig.menuPermissions).some(
    (flags) => flags.tambah || flags.edit || flags.hapus
  );
}
