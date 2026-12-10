import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  UserCheck,
  UserCog,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { buildFieldDiffSummary, recordAuditLog } from '../../services/auditLogService';
import {
  createUserAccount,
  subscribeAllUsers,
  toggleUserActiveStatus,
  updateUserAccount,
  updateUserPassword,
} from '../../services/userAuthService';
import { AuditFieldDef } from '../../types/auditLog';
import { ROLE_OPTIONS, SkppfUserRecord, UserRole } from '../../types/auth';

const USER_AUDIT_FIELDS: AuditFieldDef<
  Pick<SkppfUserRecord, 'namaLengkap' | 'role' | 'aktif'>
>[] = [
  { key: 'namaLengkap', label: 'Nama Lengkap', type: 'text' },
  { key: 'role', label: 'Role', type: 'text' },
  { key: 'aktif', label: 'Status', type: 'boolean', trueLabel: 'Aktif', falseLabel: 'Nonaktif' },
];

type ModalMode =
  | { type: 'none' }
  | { type: 'create' }
  | { type: 'edit'; user: SkppfUserRecord }
  | { type: 'password'; user: SkppfUserRecord };

export function UserManagementModule() {
  const { session, canManageUsers } = useAuth();
  const [users, setUsers] = useState<SkppfUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Modal state
  const [modal, setModal] = useState<ModalMode>({ type: 'none' });
  const [formUsername, setFormUsername] = useState('');
  const [formNamaLengkap, setFormNamaLengkap] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirmPassword, setFormConfirmPassword] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('Viewer');
  const [formAktif, setFormAktif] = useState(true);
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeAllUsers(
      (list) => {
        setUsers(list);
        setLoading(false);
        setLoadError(null);
      },
      (errMsg) => {
        setLoading(false);
        setLoadError(errMsg);
      }
    );
    return () => unsub();
  }, []);

  const triggerNotice = (message: string) => {
    setActionError(null);
    setNotice(message);
    window.setTimeout(() => {
      setNotice((curr) => (curr === message ? null : curr));
    }, 3500);
  };

  const activeAdminCount = useMemo(
    () => users.filter((u) => u.role === 'Administrator' && u.aktif).length,
    [users]
  );

  const summary = useMemo(() => {
    let administratorAktif = 0;
    let adminStafAktif = 0;
    let viewerAktif = 0;
    let nonaktif = 0;
    users.forEach((u) => {
      if (!u.aktif) nonaktif += 1;
      else if (u.role === 'Administrator') administratorAktif += 1;
      else if (u.role === 'Admin Staf') adminStafAktif += 1;
      else viewerAktif += 1;
    });
    return {
      total: users.length,
      administratorAktif,
      adminStafAktif,
      viewerAktif,
      nonaktif,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.namaLengkap.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter]);

  const closeModal = () => {
    if (submitting) return;
    setModal({ type: 'none' });
    setModalError(null);
    setShowPwd(false);
  };

  const openCreateModal = () => {
    setFormUsername('');
    setFormNamaLengkap('');
    setFormPassword('');
    setFormConfirmPassword('');
    setFormRole('Viewer');
    setFormAktif(true);
    setShowPwd(false);
    setModalError(null);
    setModal({ type: 'create' });
  };

  const openEditModal = (user: SkppfUserRecord) => {
    setFormUsername(user.username);
    setFormNamaLengkap(user.namaLengkap);
    setFormRole(user.role);
    setFormAktif(user.aktif);
    setModalError(null);
    setModal({ type: 'edit', user });
  };

  const openPasswordModal = (user: SkppfUserRecord) => {
    setFormPassword('');
    setFormConfirmPassword('');
    setShowPwd(false);
    setModalError(null);
    setModal({ type: 'password', user });
  };

  const isCurrentUser = (u: SkppfUserRecord): boolean =>
    Boolean(session && (session.id === u.id || session.username.toLowerCase() === u.username.toLowerCase()));

  const handleToggleActive = async (user: SkppfUserRecord) => {
    if (togglingId) return;
    setActionError(null);

    const nextAktif = !user.aktif;
    if (!nextAktif && isCurrentUser(user)) {
      setActionError('Anda tidak dapat menonaktifkan akun yang sedang Anda gunakan.');
      return;
    }
    if (!nextAktif && user.role === 'Administrator' && activeAdminCount <= 1) {
      setActionError('Minimal harus ada 1 akun Administrator yang aktif.');
      return;
    }

    setTogglingId(user.id);
    try {
      await toggleUserActiveStatus(user.id, nextAktif);
      void recordAuditLog({
        modul: 'Manajemen User',
        aksi: 'EDIT',
        referensi: `${user.username} (${user.namaLengkap})`,
        ringkasanPerubahan: `Status: ${user.aktif ? 'Aktif' : 'Nonaktif'} → ${nextAktif ? 'Aktif' : 'Nonaktif'}`,
      });
      triggerNotice(
        `Akun "${user.username}" berhasil ${nextAktif ? 'diaktifkan' : 'dinonaktifkan'}.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal mengubah status akun.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleModalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setModalError(null);

    if (modal.type === 'create') {
      if (formPassword !== formConfirmPassword) {
        setModalError('Konfirmasi password tidak cocok.');
        return;
      }
      setSubmitting(true);
      try {
        await createUserAccount({
          username: formUsername,
          password: formPassword,
          namaLengkap: formNamaLengkap,
          role: formRole,
          aktif: formAktif,
        });
        const cleanUser = formUsername.trim();
        const cleanName = formNamaLengkap.trim() || cleanUser;
        void recordAuditLog({
          modul: 'Manajemen User',
          aksi: 'TAMBAH',
          referensi: `${cleanUser} (${cleanName})`,
          ringkasanPerubahan: `Role: ${formRole}; Status: ${formAktif ? 'Aktif' : 'Nonaktif'}`,
        });
        setModal({ type: 'none' });
        triggerNotice(`User "${cleanUser}" berhasil ditambahkan.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Gagal menambahkan user.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (modal.type === 'edit') {
      const target = modal.user;
      const losingAdmin =
        target.role === 'Administrator' &&
        target.aktif &&
        (formRole !== 'Administrator' || !formAktif);

      if (isCurrentUser(target) && (!formAktif || formRole !== 'Administrator')) {
        setModalError(
          'Anda tidak dapat menurunkan peran atau menonaktifkan akun yang sedang dipakai login.'
        );
        return;
      }
      if (losingAdmin && activeAdminCount <= 1) {
        setModalError('Minimal harus tersisa 1 akun Administrator yang aktif.');
        return;
      }

      setSubmitting(true);
      try {
        await updateUserAccount(target.id, {
          namaLengkap: formNamaLengkap,
          role: formRole,
          aktif: formAktif,
        });
        const nextName = formNamaLengkap.trim() || target.username;
        const diffSummary = buildFieldDiffSummary(
          { namaLengkap: target.namaLengkap, role: target.role, aktif: target.aktif },
          { namaLengkap: nextName, role: formRole, aktif: formAktif },
          USER_AUDIT_FIELDS
        );
        if (diffSummary) {
          void recordAuditLog({
            modul: 'Manajemen User',
            aksi: 'EDIT',
            referensi: `${target.username} (${nextName})`,
            ringkasanPerubahan: diffSummary,
          });
        }
        setModal({ type: 'none' });
        triggerNotice(`Data akun "${target.username}" berhasil diperbarui.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan akun.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (modal.type === 'password') {
      const target = modal.user;
      if (formPassword !== formConfirmPassword) {
        setModalError('Konfirmasi password baru tidak cocok.');
        return;
      }
      setSubmitting(true);
      try {
        await updateUserPassword(target.id, formPassword);
        void recordAuditLog({
          modul: 'Manajemen User',
          aksi: 'EDIT',
          referensi: `${target.username} (${target.namaLengkap})`,
          ringkasanPerubahan: 'Password: [Diubah]',
        });
        setModal({ type: 'none' });
        triggerNotice(`Password untuk "${target.username}" berhasil diperbarui.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Gagal mengganti password.');
      } finally {
        setSubmitting(false);
      }
    }
  };

  if (!canManageUsers) {
    return null;
  }

  const selectedRoleOption =
    ROLE_OPTIONS.find((opt) => opt.value === formRole) ?? ROLE_OPTIONS[2];

  return (
    <div className="flex flex-col flex-1 min-h-full w-full max-w-full min-w-0 overflow-x-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-700 shrink-0" />
            Manajemen User &amp; Hak Akses
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Kelola akun pengguna SKPPF (skppf_users) — Administrator (kontrol penuh), Admin Staf (input &amp; edit operasional), Viewer (lihat &amp; tarik laporan).
          </p>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-4">
        {/* Ringkasan Akun */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 shrink-0">
          <div className="p-3.5 rounded-md border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Total Akun
            </div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {summary.total}
            </div>
          </div>
          <div className="p-3.5 rounded-md border border-blue-200 bg-blue-50/60">
            <div className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide">
              Administrator
            </div>
            <div className="text-xl font-bold text-blue-900 tabular-nums mt-1">
              {summary.administratorAktif}
            </div>
          </div>
          <div className="p-3.5 rounded-md border border-amber-200 bg-amber-50/60">
            <div className="text-[11px] font-semibold text-amber-800 uppercase tracking-wide">
              Admin Staf
            </div>
            <div className="text-xl font-bold text-amber-900 tabular-nums mt-1">
              {summary.adminStafAktif}
            </div>
          </div>
          <div className="p-3.5 rounded-md border border-slate-200 bg-white">
            <div className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
              Viewer Aktif
            </div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {summary.viewerAktif}
            </div>
          </div>
          <div className="p-3.5 rounded-md border border-slate-200 bg-white">
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Akun Nonaktif
            </div>
            <div className="text-xl font-bold text-slate-700 tabular-nums mt-1">
              {summary.nonaktif}
            </div>
          </div>
        </div>

        {(loadError || actionError) && (
          <div
            role="alert"
            className="flex items-start gap-2 px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError || loadError}</span>
          </div>
        )}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-y border-slate-200 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari username atau nama lengkap..."
                aria-label="Cari pengguna"
                className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'ALL' | UserRole)}
              aria-label="Filter role pengguna"
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="ALL">Semua Role</option>
              <option value="Administrator">Role: Administrator</option>
              <option value="Admin Staf">Role: Admin Staf</option>
              <option value="Viewer">Role: Viewer</option>
            </select>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah User
          </button>
        </div>

        {/* Users Table */}
        <div className="flex-1 min-h-[300px] border border-slate-300 rounded-md overflow-x-auto overflow-y-auto bg-white">
          <table className="w-full text-xs border-collapse min-w-[780px]">
            <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
              <tr className="font-semibold text-slate-700">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-44">Username</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200">Nama Lengkap</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-32">Role</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-32">Status</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-28">Password</th>
                <th className="px-3 py-2.5 text-center w-64">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                      Memuat daftar pengguna dari Firestore...
                    </span>
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                    Tidak ada pengguna yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user, idx) => {
                  const self = isCurrentUser(user);
                  const isBusy = togglingId === user.id;

                  return (
                    <tr
                      key={user.id}
                      className={`${
                        idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'
                      } hover:bg-blue-50/35 transition-colors`}
                    >
                      <td className="px-3 py-2.5 border-r border-slate-200 font-mono font-semibold text-slate-900">
                        <span>{user.username}</span>
                        {self && (
                          <span className="ml-2 text-[10px] font-sans font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                            Anda
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 font-medium text-slate-900">
                        {user.namaLengkap}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap ${
                            user.role === 'Administrator'
                              ? 'bg-blue-50 text-blue-800 border-blue-200'
                              : user.role === 'Admin Staf'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                          }`}
                        >
                          {user.role === 'Administrator' ? (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          ) : user.role === 'Admin Staf' ? (
                            <UserCog className="w-3.5 h-3.5" />
                          ) : (
                            <Shield className="w-3.5 h-3.5" />
                          )}
                          {user.role}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border ${
                            user.aktif
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          {user.aktif ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 font-mono text-slate-400 tracking-widest">
                        ••••••••
                      </td>
                      <td className="px-3 py-2 text-center">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => openPasswordModal(user)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" />
                            Password
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || self}
                            onClick={() => handleToggleActive(user)}
                            title={
                              self
                                ? 'Tidak dapat menonaktifkan akun sendiri'
                                : user.aktif
                                  ? 'Nonaktifkan akun'
                                  : 'Aktifkan kembali akun'
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                              self
                                ? 'text-slate-400 bg-slate-50 border-slate-200 cursor-not-allowed'
                                : user.aktif
                                  ? 'text-red-700 bg-red-50 hover:bg-red-100 border-red-200 cursor-pointer'
                                  : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200 cursor-pointer'
                            }`}
                          >
                            {user.aktif ? (
                              <>
                                <UserX className="w-3 h-3" />
                                Nonaktifkan
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3" />
                                Aktifkan
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Create / Edit / Change Password */}
      {modal.type !== 'none' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
          role="dialog"
          aria-modal="true"
          onClick={closeModal}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-300 rounded-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                {modal.type === 'create'
                  ? 'Tambah User Baru'
                  : modal.type === 'edit'
                    ? `Edit User — ${modal.user.username}`
                    : `Ganti Password — ${modal.user.username}`}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Tutup modal"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="p-5 space-y-4">
              {modalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              {modal.type === 'create' && (
                <div>
                  <label
                    htmlFor="usr-username"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Username <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="usr-username"
                    type="text"
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    placeholder="Contoh: kasir1 atau viewer_pusat"
                    autoFocus
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              {(modal.type === 'create' || modal.type === 'edit') && (
                <>
                  <div>
                    <label
                      htmlFor="usr-nama"
                      className="block text-xs font-semibold text-slate-800 mb-1"
                    >
                      Nama Lengkap <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="usr-nama"
                      type="text"
                      value={formNamaLengkap}
                      onChange={(e) => setFormNamaLengkap(e.target.value)}
                      placeholder="Nama pengguna"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="usr-role"
                      className="block text-xs font-semibold text-slate-800 mb-1"
                    >
                      Role / Hak Akses <span className="text-red-600">*</span>
                    </label>
                    <select
                      id="usr-role"
                      value={formRole}
                      onChange={(e) => setFormRole(e.target.value as UserRole)}
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {ROLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[11px] text-slate-500 leading-relaxed">
                      {selectedRoleOption.description}
                    </p>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={formAktif}
                      onChange={(e) => setFormAktif(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600"
                    />
                    Akun Aktif (diizinkan login ke sistem)
                  </label>
                </>
              )}

              {(modal.type === 'create' || modal.type === 'password') && (
                <>
                  <div>
                    <label
                      htmlFor="usr-pwd"
                      className="block text-xs font-semibold text-slate-800 mb-1"
                    >
                      {modal.type === 'password' ? 'Password Baru' : 'Password'}{' '}
                      <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="usr-pwd"
                        type={showPwd ? 'text' : 'password'}
                        value={formPassword}
                        onChange={(e) => setFormPassword(e.target.value)}
                        placeholder="Minimal 4 karakter"
                        autoFocus={modal.type === 'password'}
                        className="w-full pl-3 pr-9 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPwd((p) => !p)}
                        aria-label={showPwd ? 'Sembunyikan password' : 'Tampilkan password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="usr-pwd-confirm"
                      className="block text-xs font-semibold text-slate-800 mb-1"
                    >
                      Konfirmasi Password <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="usr-pwd-confirm"
                      type={showPwd ? 'text' : 'password'}
                      value={formConfirmPassword}
                      onChange={(e) => setFormConfirmPassword(e.target.value)}
                      placeholder="Ulangi password"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-md cursor-pointer"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {modal.type === 'create'
                    ? 'Simpan User'
                    : modal.type === 'edit'
                      ? 'Simpan Perubahan'
                      : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
