import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserCog,
  UserX,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  CabangWilayah,
  getWilayahForKas,
  loadKasWilayahMap,
  loadMasterKas,
  MASTER_KAS_STORAGE_KEY,
  MASTER_KAS_WILAYAH_STORAGE_KEY,
} from '../../data/masterDataStorage';
import { useBackgroundSync } from '../../hooks/useBackgroundSync';
import { buildFieldDiffSummary, recordAuditLog } from '../../services/auditLogService';
import {
  createUserAccount,
  subscribeAllUsers,
  toggleUserActiveStatus,
  updateUserAccount,
  updateUserPassword,
} from '../../services/userAuthService';
import { AuditFieldDef } from '../../types/auditLog';
import {
  buildUserAccessPreset,
  createDefaultAccessConfigForRole,
  HomebaseCabang,
  PERMISSION_ACTION_COLUMNS,
  PERMISSION_MENU_ROWS,
  PermissionAction,
  PermissionMenuGroup,
  resolveUserAccessConfig,
  ROLE_OPTIONS,
  SkppfUserRecord,
  UserAccessConfig,
  UserAccessPresetKey,
  UserRole,
} from '../../types/auth';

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

interface UserManagementModuleProps {
  embedded?: boolean;
}

const PRESET_BUTTONS: {
  key: UserAccessPresetKey;
  label: string;
  desc: string;
  badgeClass: string;
}[] = [
  {
    key: 'admin_poso',
    label: 'Admin Poso (PS)',
    desc: 'Import PS+MW, Ops PS, Kas Seri 1, Lintas Cabang (TT, Setoran, Kredit)',
    badgeClass: 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100',
  },
  {
    key: 'admin_morowali',
    label: 'Admin Morowali (MW)',
    desc: 'Import MW, Ops MW, Kas Seri 2, Lintas Cabang (TT, Setoran, Kredit)',
    badgeClass: 'border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100',
  },
  {
    key: 'kasir_setoran',
    label: 'Kasir Setoran',
    desc: 'Fokus Setoran & Kas sesuai cabang + Lintas Cabang (TT, Setoran, Kredit)',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100',
  },
  {
    key: 'viewer',
    label: 'Viewer (Baca Saja)',
    desc: 'Lihat semua data & tarik laporan Excel/Cetak',
    badgeClass: 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100',
  },
];

function summarizeAccessConfig(
  user: SkppfUserRecord,
  masterKas: readonly string[]
): {
  homebaseLabel: string;
  homebaseClass: string;
  importLabel: string;
  kasLabel: string;
  lintasCabang: boolean;
} {
  const cfg = resolveUserAccessConfig(user, masterKas);
  const homebaseLabel =
    user.role === 'Administrator' || cfg.homebaseCabang === 'ALL'
      ? 'Semua Cabang'
      : cfg.homebaseCabang === 'PS'
        ? 'Poso (PS)'
        : 'Morowali (MW)';
  const homebaseClass =
    user.role === 'Administrator' || cfg.homebaseCabang === 'ALL'
      ? 'bg-slate-100 text-slate-700 border-slate-300'
      : cfg.homebaseCabang === 'PS'
        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
        : 'bg-teal-50 text-teal-800 border-teal-200';

  const importLabel =
    cfg.aksesImportWilayah.length === 2
      ? 'Import: PS & MW'
      : cfg.aksesImportWilayah.length === 1
        ? `Import: ${cfg.aksesImportWilayah[0]}`
        : 'Tanpa Import';

  const kasLabel =
    user.role === 'Administrator' || cfg.aksesKas.length >= masterKas.length
      ? 'Semua Kas'
      : cfg.aksesKas.length > 0
        ? cfg.aksesKas.join(', ')
        : 'Belum dipilih';

  return {
    homebaseLabel,
    homebaseClass,
    importLabel,
    kasLabel,
    lintasCabang: user.role === 'Administrator' || cfg.izinLintasCabangSetoran,
  };
}

export function UserManagementModule({ embedded = false }: UserManagementModuleProps) {
  const { session, canManageUsers } = useAuth();
  const [users, setUsers] = useState<SkppfUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [masterKas, setMasterKas] = useState<string[]>(() => loadMasterKas());
  const [kasWilayahMap, setKasWilayahMap] = useState(() => loadKasWilayahMap(loadMasterKas()));

  // Modal state
  const [modal, setModal] = useState<ModalMode>({ type: 'none' });
  const [formUsername, setFormUsername] = useState('');
  const [formNamaLengkap, setFormNamaLengkap] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirmPassword, setFormConfirmPassword] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('Admin Staf');
  const [formAktif, setFormAktif] = useState(true);
  const [formAccess, setFormAccess] = useState<UserAccessConfig>(() =>
    createDefaultAccessConfigForRole('Admin Staf', loadMasterKas())
  );
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useBackgroundSync({
    isLocked: modal.type !== 'none',
    watchKeys: [MASTER_KAS_STORAGE_KEY, MASTER_KAS_WILAYAH_STORAGE_KEY],
    onSilentRefresh: () => {
      const nextKas = loadMasterKas();
      setMasterKas(nextKas);
      setKasWilayahMap(loadKasWilayahMap(nextKas));
    },
  });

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

  const kasByWilayah = useMemo(() => {
    const ps = masterKas.filter((k) => getWilayahForKas(k, kasWilayahMap) === 'PS');
    const mw = masterKas.filter((k) => getWilayahForKas(k, kasWilayahMap) === 'MW');
    return { ps, mw };
  }, [masterKas, kasWilayahMap]);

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
    const freshKas = loadMasterKas();
    const freshMap = loadKasWilayahMap(freshKas);
    setMasterKas(freshKas);
    setKasWilayahMap(freshMap);
    const preset = buildUserAccessPreset('admin_poso', freshKas, freshMap);

    setFormUsername('');
    setFormNamaLengkap('');
    setFormPassword('');
    setFormConfirmPassword('');
    setFormRole(preset.role);
    setFormAktif(true);
    setFormAccess(preset.accessConfig);
    setShowPwd(false);
    setModalError(null);
    setModal({ type: 'create' });
  };

  const openEditModal = (user: SkppfUserRecord) => {
    const freshKas = loadMasterKas();
    const freshMap = loadKasWilayahMap(freshKas);
    setMasterKas(freshKas);
    setKasWilayahMap(freshMap);

    setFormUsername(user.username);
    setFormNamaLengkap(user.namaLengkap);
    setFormRole(user.role);
    setFormAktif(user.aktif);
    setFormAccess(resolveUserAccessConfig(user, freshKas));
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

  const handleApplyPreset = (presetKey: UserAccessPresetKey) => {
    const preferredBranch: CabangWilayah =
      formAccess.homebaseCabang === 'MW' ? 'MW' : 'PS';
    const next = buildUserAccessPreset(presetKey, masterKas, kasWilayahMap, preferredBranch);
    setFormRole(next.role);
    setFormAccess(next.accessConfig);
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setFormRole(nextRole);
    if (nextRole === 'Administrator') {
      setFormAccess(createDefaultAccessConfigForRole('Administrator', masterKas));
    } else if (nextRole === 'Viewer') {
      setFormAccess((prev) => ({
        ...prev,
        aksesImportWilayah: [],
        izinLintasCabangSetoran: false,
        menuPermissions: createDefaultAccessConfigForRole('Viewer', masterKas).menuPermissions,
      }));
    }
  };

  const handleHomebaseChange = (nextHomebase: HomebaseCabang) => {
    setFormAccess((prev) => {
      if (nextHomebase === 'ALL') {
        return {
          ...prev,
          homebaseCabang: 'ALL',
          aksesOperasionalWilayah: ['PS', 'MW'],
          aksesKas: [...masterKas],
        };
      }
      const matchingKas = nextHomebase === 'PS' ? kasByWilayah.ps : kasByWilayah.mw;
      return {
        ...prev,
        homebaseCabang: nextHomebase,
        aksesOperasionalWilayah: [nextHomebase],
        aksesKas: matchingKas.length > 0 ? matchingKas : prev.aksesKas,
      };
    });
  };

  const toggleBranchList = (
    field: 'aksesImportWilayah' | 'aksesOperasionalWilayah',
    branch: CabangWilayah
  ) => {
    setFormAccess((prev) => {
      const current = prev[field];
      const exists = current.includes(branch);
      const nextList = exists
        ? current.filter((b) => b !== branch)
        : [...current, branch];
      // Operational branch must keep at least 1 checked
      if (field === 'aksesOperasionalWilayah' && nextList.length === 0) {
        return prev;
      }
      return {
        ...prev,
        [field]: nextList,
      };
    });
  };

  const toggleKasSelection = (kasName: string) => {
    setFormAccess((prev) => {
      const exists = prev.aksesKas.includes(kasName);
      return {
        ...prev,
        aksesKas: exists
          ? prev.aksesKas.filter((k) => k !== kasName)
          : [...prev.aksesKas, kasName],
      };
    });
  };

  const selectKasSeries = (wilayah: CabangWilayah | 'ALL') => {
    setFormAccess((prev) => ({
      ...prev,
      aksesKas:
        wilayah === 'ALL'
          ? [...masterKas]
          : wilayah === 'PS'
            ? [...kasByWilayah.ps]
            : [...kasByWilayah.mw],
    }));
  };

  const toggleMatrixCell = (group: PermissionMenuGroup, action: PermissionAction) => {
    setFormAccess((prev) => {
      const currentFlags = prev.menuPermissions[group];
      const nextVal = !currentFlags[action];
      const updatedFlags = {
        ...currentFlags,
        [action]: nextVal,
      };
      // Checking Tambah/Edit/Hapus/ImportExport automatically enables Lihat; unchecking Lihat clears write flags
      if (action !== 'lihat' && nextVal) {
        updatedFlags.lihat = true;
      }
      if (action === 'lihat' && !nextVal) {
        updatedFlags.tambah = false;
        updatedFlags.edit = false;
        updatedFlags.hapus = false;
        updatedFlags.importExport = false;
      }
      return {
        ...prev,
        menuPermissions: {
          ...prev.menuPermissions,
          [group]: updatedFlags,
        },
      };
    });
  };

  const toggleMatrixRowAll = (group: PermissionMenuGroup) => {
    setFormAccess((prev) => {
      const current = prev.menuPermissions[group];
      const allChecked =
        current.lihat && current.tambah && current.edit && current.hapus && current.importExport;
      const nextVal = !allChecked;
      return {
        ...prev,
        menuPermissions: {
          ...prev.menuPermissions,
          [group]: {
            lihat: nextVal,
            tambah: nextVal,
            edit: nextVal,
            hapus: nextVal,
            importExport: nextVal,
          },
        },
      };
    });
  };

  const isCurrentUser = (u: SkppfUserRecord): boolean =>
    Boolean(
      session &&
        (session.id === u.id || session.username.toLowerCase() === u.username.toLowerCase())
    );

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
      if (formRole !== 'Administrator' && formAccess.aksesKas.length === 0) {
        setModalError('Pilih minimal 1 Buku Kas yang dapat diakses oleh akun ini.');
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
          accessConfig: formAccess,
        });
        const cleanUser = formUsername.trim();
        const cleanName = formNamaLengkap.trim() || cleanUser;
        void recordAuditLog({
          modul: 'Manajemen User',
          aksi: 'TAMBAH',
          referensi: `${cleanUser} (${cleanName})`,
          ringkasanPerubahan: `Role: ${formRole}; Cabang: ${formAccess.homebaseCabang}; Kas: ${formAccess.aksesKas.join(', ') || 'Semua'}; Lintas Cabang: ${formAccess.izinLintasCabangSetoran ? 'Ya' : 'Tidak'}`,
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
      if (formRole !== 'Administrator' && formAccess.aksesKas.length === 0) {
        setModalError('Pilih minimal 1 Buku Kas yang dapat diakses oleh akun ini.');
        return;
      }

      setSubmitting(true);
      try {
        await updateUserAccount(target.id, {
          namaLengkap: formNamaLengkap,
          role: formRole,
          aktif: formAktif,
          accessConfig: formAccess,
        });
        const nextName = formNamaLengkap.trim() || target.username;
        const diffSummary = buildFieldDiffSummary(
          { namaLengkap: target.namaLengkap, role: target.role, aktif: target.aktif },
          { namaLengkap: nextName, role: formRole, aktif: formAktif },
          USER_AUDIT_FIELDS
        );
        const accessChanged =
          JSON.stringify(resolveUserAccessConfig(target, masterKas)) !==
          JSON.stringify(formAccess);
        const finalSummary = [
          diffSummary,
          accessChanged
            ? `Hak Akses diperbarui (Cabang: ${formAccess.homebaseCabang}, Kas: ${formAccess.aksesKas.join(', ')}, Lintas Cabang: ${formAccess.izinLintasCabangSetoran ? 'Ya' : 'Tidak'})`
            : '',
        ]
          .filter(Boolean)
          .join('; ');

        if (finalSummary) {
          void recordAuditLog({
            modul: 'Manajemen User',
            aksi: 'EDIT',
            referensi: `${target.username} (${nextName})`,
            ringkasanPerubahan: finalSummary,
          });
        }
        setModal({ type: 'none' });
        triggerNotice(`Data & hak akses akun "${target.username}" berhasil diperbarui.`);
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
          ringkasanPerubahan: 'Password: [Di-reset oleh Administrator]',
        });
        setModal({ type: 'none' });
        triggerNotice(`Password untuk "${target.username}" berhasil di-reset.`);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Gagal me-reset password.');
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
  const isAdminSelected = formRole === 'Administrator';

  return (
    <div className="flex flex-col flex-1 min-h-full w-full max-w-full min-w-0 overflow-x-hidden">
      {/* Header (omitted redundant outer padding when embedded in Setup tab) */}
      {!embedded && (
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-700 shrink-0" />
              Manajemen User &amp; Daftar Hak Akses
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur akun, cabang wilayah (Poso PS / Morowali MW), pilihan buku kas, izin jembatan lintas cabang, dan matriks hak akses per menu.
            </p>
          </div>

          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div
        className={`flex-1 flex flex-col min-h-0 space-y-4 ${
          embedded ? '' : 'px-5 sm:px-6 py-4'
        }`}
      >
        {embedded && notice && (
          <div className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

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
          <table className="w-full text-xs border-collapse min-w-[960px]">
            <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
              <tr className="font-semibold text-slate-700">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-40">Username</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-44">
                  Nama Lengkap
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-32">Role</th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200">
                  Cakupan Cabang &amp; Buku Kas
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 w-24">Status</th>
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
                  const scope = summarizeAccessConfig(user, masterKas);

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
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border ${scope.homebaseClass}`}
                          >
                            <MapPin className="w-2.5 h-2.5" />
                            {scope.homebaseLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-200 bg-slate-50 text-slate-700">
                            {scope.importLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-blue-200 bg-blue-50/70 text-blue-800">
                            <Wallet className="w-2.5 h-2.5" />
                            {scope.kasLabel}
                          </span>
                          {scope.lintasCabang && (
                            <span
                              title="Boleh Tarik Faktur Lintas Cabang (PS ↔ MW): Tanda Terima Manual/Pecah Nota, Setoran Pengantaran & Penagihan, serta List Kredit"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold rounded border border-violet-200 bg-violet-50 text-violet-800"
                            >
                              <ArrowLeftRight className="w-2.5 h-2.5" />
                              Lintas Cabang (TT · Setoran · Kredit)
                            </span>
                          )}
                        </div>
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
                      <td className="px-3 py-2 text-center">
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit Akses
                          </button>
                          <button
                            type="button"
                            onClick={() => openPasswordModal(user)}
                            title={`Reset password untuk akun ${user.username}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded whitespace-nowrap cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" />
                            Reset Password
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
            className={`w-full ${
              modal.type === 'password' ? 'max-w-md' : 'max-w-4xl'
            } max-h-[92vh] flex flex-col bg-white border border-slate-300 rounded-xl shadow-2xl overflow-hidden`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="text-sm font-bold text-slate-900">
                {modal.type === 'create'
                  ? 'Tambah User Baru & Atur Hak Akses'
                  : modal.type === 'edit'
                    ? `Edit User & Daftar Hak Akses — ${modal.user.username}`
                    : `Reset Password — ${modal.user.username}`}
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

            <form
              onSubmit={handleModalSubmit}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {modalError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{modalError}</span>
                  </div>
                )}

                {/* Profil Akun Dasar */}
                {(modal.type === 'create' || modal.type === 'edit') && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                          placeholder="Contoh: admin_poso atau kasir_mw"
                          autoFocus
                          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                    )}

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
                        Role Utama <span className="text-red-600">*</span>
                      </label>
                      <select
                        id="usr-role"
                        value={formRole}
                        onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-[11px] text-slate-500 leading-relaxed">
                        {selectedRoleOption.description}
                      </p>
                    </div>

                    <div className="flex items-center pt-5">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={formAktif}
                          onChange={(e) => setFormAktif(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600"
                        />
                        Akun Aktif (diizinkan login ke sistem)
                      </label>
                    </div>
                  </div>
                )}

                {/* Password Fields */}
                {(modal.type === 'create' || modal.type === 'password') && (
                  <div
                    className={`grid grid-cols-1 ${
                      modal.type === 'create' ? 'md:grid-cols-2' : ''
                    } gap-4`}
                  >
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
                  </div>
                )}

                {/* Preset & Access Matrix (Create / Edit only) */}
                {(modal.type === 'create' || modal.type === 'edit') && (
                  <>
                    {/* C. Tombol Preset Cepat (1-Klik) */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                        <Sparkles className="w-4 h-4 text-blue-700" />
                        <span>Preset Cepat Hak Akses (1-Klik)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        {PRESET_BUTTONS.map((preset) => (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={() => handleApplyPreset(preset.key)}
                            className={`text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${preset.badgeClass}`}
                          >
                            <div className="text-xs font-bold">{preset.label}</div>
                            <div className="text-[10px] opacity-85 mt-0.5 leading-snug">
                              {preset.desc}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {isAdminSelected ? (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 leading-relaxed">
                        <strong>Administrator</strong> otomatis memiliki kontrol penuh pada seluruh cabang (<strong>Poso PS &amp; Morowali MW</strong>), seluruh Buku Kas, Jembatan Lintas Cabang, Setup, Tutup Buku, dan seluruh menu. Ubah Role Utama menjadi <strong>Admin Staf</strong> atau <strong>Viewer</strong> untuk menyesuaikan centang hak akses secara spesifik.
                      </div>
                    ) : (
                      <>
                        {/* A. Pengaturan Cabang, Wilayah Kerja & Akses Kas */}
                        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
                          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-2">
                            A. Cabang Homebase, Wilayah Kerja &amp; Akses Buku Kas
                          </h4>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                              <label
                                htmlFor="usr-homebase"
                                className="block text-xs font-semibold text-slate-800 mb-1"
                              >
                                Homebase Cabang
                              </label>
                              <select
                                id="usr-homebase"
                                value={formAccess.homebaseCabang}
                                onChange={(e) =>
                                  handleHomebaseChange(e.target.value as HomebaseCabang)
                                }
                                className="w-full px-2.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                              >
                                <option value="PS">Poso (PS)</option>
                                <option value="MW">Morowali (MW)</option>
                                <option value="ALL">Semua Cabang (PS &amp; MW)</option>
                              </select>
                            </div>

                            <div>
                              <div className="text-xs font-semibold text-slate-800 mb-1.5">
                                Akses Import Penjualan
                              </div>
                              <div className="flex flex-wrap gap-3 pt-1">
                                <label className="inline-flex items-center gap-1.5 text-xs text-slate-800 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={formAccess.aksesImportWilayah.includes('PS')}
                                    onChange={() => toggleBranchList('aksesImportWilayah', 'PS')}
                                    className="w-4 h-4 rounded border-slate-400 text-indigo-700 focus:ring-indigo-600"
                                  />
                                  Poso (PS)
                                </label>
                                <label className="inline-flex items-center gap-1.5 text-xs text-slate-800 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={formAccess.aksesImportWilayah.includes('MW')}
                                    onChange={() => toggleBranchList('aksesImportWilayah', 'MW')}
                                    className="w-4 h-4 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                                  />
                                  Morowali (MW)
                                </label>
                              </div>
                              <p className="text-[10px] text-slate-500 mt-1">
                                Centang PS &amp; MW jika Admin Poso membantu import penjualan Morowali.
                              </p>
                            </div>

                            <div>
                              <div className="text-xs font-semibold text-slate-800 mb-1.5">
                                Akses Operasional (TT, Delivery, Setoran)
                              </div>
                              <div className="flex flex-wrap gap-3 pt-1">
                                <label className="inline-flex items-center gap-1.5 text-xs text-slate-800 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={formAccess.aksesOperasionalWilayah.includes('PS')}
                                    onChange={() =>
                                      toggleBranchList('aksesOperasionalWilayah', 'PS')
                                    }
                                    className="w-4 h-4 rounded border-slate-400 text-indigo-700 focus:ring-indigo-600"
                                  />
                                  Poso (PS)
                                </label>
                                <label className="inline-flex items-center gap-1.5 text-xs text-slate-800 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={formAccess.aksesOperasionalWilayah.includes('MW')}
                                    onChange={() =>
                                      toggleBranchList('aksesOperasionalWilayah', 'MW')
                                    }
                                    className="w-4 h-4 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                                  />
                                  Morowali (MW)
                                </label>
                              </div>
                            </div>
                          </div>

                          {/* Akses Pilihan Buku Kas */}
                          <div className="pt-2 border-t border-slate-200 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800">
                                Akses Pilihan Buku Kas
                              </span>
                              <div className="flex items-center gap-1.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => selectKasSeries('PS')}
                                  className="px-2 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                                >
                                  Pilih Seri 1 (Poso)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectKasSeries('MW')}
                                  className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 cursor-pointer"
                                >
                                  Pilih Seri 2 (Morowali)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectKasSeries('ALL')}
                                  className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
                                >
                                  Semua Kas
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="p-2.5 rounded-md border border-indigo-200 bg-indigo-50/40">
                                <div className="text-[11px] font-semibold text-indigo-900 mb-1.5">
                                  Seri 1 — Poso (PS)
                                </div>
                                <div className="flex flex-wrap gap-2.5">
                                  {kasByWilayah.ps.map((kas) => (
                                    <label
                                      key={kas}
                                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer select-none"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={formAccess.aksesKas.includes(kas)}
                                        onChange={() => toggleKasSelection(kas)}
                                        className="w-4 h-4 rounded border-slate-400 text-indigo-700 focus:ring-indigo-600"
                                      />
                                      {kas}
                                    </label>
                                  ))}
                                </div>
                              </div>

                              <div className="p-2.5 rounded-md border border-teal-200 bg-teal-50/40">
                                <div className="text-[11px] font-semibold text-teal-900 mb-1.5">
                                  Seri 2 — Morowali (MW)
                                </div>
                                <div className="flex flex-wrap gap-2.5">
                                  {kasByWilayah.mw.map((kas) => (
                                    <label
                                      key={kas}
                                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer select-none"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={formAccess.aksesKas.includes(kas)}
                                        onChange={() => toggleKasSelection(kas)}
                                        className="w-4 h-4 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                                      />
                                      {kas}
                                    </label>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Izin Jembatan Lintas Cabang */}
                          <div className="pt-2 border-t border-slate-200">
                            <label className="flex items-start gap-2.5 p-2.5 rounded-md border border-violet-200 bg-violet-50/50 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={formAccess.izinLintasCabangSetoran}
                                onChange={(e) =>
                                  setFormAccess((prev) => ({
                                    ...prev,
                                    izinLintasCabangSetoran: e.target.checked,
                                  }))
                                }
                                className="w-4 h-4 mt-0.5 rounded border-slate-400 text-violet-700 focus:ring-violet-600"
                              />
                              <div>
                                <div className="text-xs font-semibold text-violet-950 flex items-center gap-1.5">
                                  <ArrowLeftRight className="w-3.5 h-3.5 text-violet-700" />
                                  Boleh Tarik Faktur Lintas Cabang (PS ↔ MW)
                                </div>
                                <p className="text-[11px] text-violet-800/90 mt-0.5 leading-relaxed">
                                  Mengaktifkan jembatan lintas cabang secara konsisten untuk{' '}
                                  <strong>Tanda Terima Manual / Pecah Nota</strong>,{' '}
                                  <strong>Setoran Pengantaran &amp; Setoran Penagihan</strong>, serta{' '}
                                  <strong>List Kredit / Pengakuan Kredit</strong> (faktur cabang lain yang dipecah atau dilunasi otomatis menyinkronkan saldo piutang asalnya).
                                </p>
                              </div>
                            </label>
                          </div>
                        </div>

                        {/* B. Matriks Hak Akses per Menu */}
                        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                              B. Matriks Hak Akses per Menu
                            </h4>
                            <span className="text-[11px] text-slate-500">
                              Klik nama menu untuk centang / kosongkan seluruh baris
                            </span>
                          </div>

                          <div className="border border-slate-200 rounded-md overflow-x-auto">
                            <table className="w-full text-xs border-collapse min-w-[600px]">
                              <thead className="bg-slate-100 border-b border-slate-200">
                                <tr className="font-semibold text-slate-700">
                                  <th className="px-3 py-2 text-left border-r border-slate-200">
                                    Menu / Modul
                                  </th>
                                  {PERMISSION_ACTION_COLUMNS.map((col) => (
                                    <th
                                      key={col.key}
                                      className="px-2.5 py-2 text-center border-r last:border-r-0 border-slate-200 w-24"
                                    >
                                      {col.label}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200">
                                {PERMISSION_MENU_ROWS.map((row, rIdx) => {
                                  const flags = formAccess.menuPermissions[row.key];
                                  return (
                                    <tr
                                      key={row.key}
                                      className={rIdx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                                    >
                                      <td className="px-3 py-2 border-r border-slate-200">
                                        <button
                                          type="button"
                                          onClick={() => toggleMatrixRowAll(row.key)}
                                          className="text-left hover:text-blue-700 transition-colors cursor-pointer"
                                        >
                                          <div className="font-semibold text-slate-900">
                                            {row.label}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            {row.hint}
                                          </div>
                                        </button>
                                      </td>
                                      {PERMISSION_ACTION_COLUMNS.map((col) => (
                                        <td
                                          key={col.key}
                                          className="px-2.5 py-2 text-center border-r last:border-r-0 border-slate-200"
                                        >
                                          <input
                                            type="checkbox"
                                            aria-label={`${row.label} - ${col.label}`}
                                            checked={Boolean(flags?.[col.key])}
                                            onChange={() => toggleMatrixCell(row.key, col.key)}
                                            className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer"
                                          />
                                        </td>
                                      ))}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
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
                    ? 'Simpan User & Hak Akses'
                    : modal.type === 'edit'
                      ? 'Simpan Perubahan'
                      : 'Simpan Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
