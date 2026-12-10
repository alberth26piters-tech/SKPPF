export type UserRole = 'Administrator' | 'Admin Staf' | 'Viewer';

export interface SkppfUserRecord {
  id: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  aktif: boolean;
}

export interface AuthSession {
  id: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  loggedInAt: string;
}

export const AUTH_SESSION_STORAGE_KEY = 'skppf_auth_session';

export const ROLE_OPTIONS: { value: UserRole; label: string; description: string }[] = [
  {
    value: 'Administrator',
    label: 'Administrator (Kontrol Penuh)',
    description: 'Akses penuh seluruh modul, Hapus, Restore, dan Manajemen User.',
  },
  {
    value: 'Admin Staf',
    label: 'Admin Staf (Input & Edit Operasional)',
    description: 'Tambah, Import, Edit, Save, Print & Export tanpa Hapus, Restore, dan Manajemen User.',
  },
  {
    value: 'Viewer',
    label: 'Viewer (Lihat & Tarik Laporan Saja)',
    description: 'Hanya melihat data, mencari/filter, Print, dan Export Excel.',
  },
];

export const ROLE_PRIORITY: Record<UserRole, number> = {
  Administrator: 0,
  'Admin Staf': 1,
  Viewer: 2,
};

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
