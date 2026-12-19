import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  CabangWilayah,
  loadMasterKas,
  MASTER_KAS_STORAGE_KEY,
  MASTER_KAS_WILAYAH_STORAGE_KEY,
} from '../data/masterDataStorage';
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from '../services/appStorage';
import { recordAuditLog, setAuditActorSession } from '../services/auditLogService';
import { CLOUD_SYNC_EVENT_NAME, setFirestoreWriteAllowed } from '../services/firestoreSync';
import {
  authenticateUser,
  changeOwnPassword as changeOwnPasswordService,
  ensureDefaultAdminIfEmpty,
  LoginResult,
  subscribeActiveSessionUser,
} from '../services/userAuthService';
import {
  AUTH_SESSION_STORAGE_KEY,
  AuthSession,
  canAccessConfigWriteAny,
  canRoleDeleteData,
  canRoleManageUsers,
  HomebaseCabang,
  normalizeRole,
  normalizeUserAccessConfig,
  PermissionAction,
  PermissionMenuGroup,
  resolveUserAccessConfig,
  UserAccessConfig,
} from '../types/auth';

interface AuthContextValue {
  session: AuthSession | null;
  isAdministrator: boolean;
  isAdminStaf: boolean;
  isViewer: boolean;
  canEditOperational: boolean;
  canDeleteData: boolean;
  canManageUsers: boolean;
  accessConfig: UserAccessConfig;
  homebaseCabang: HomebaseCabang;
  allowedImportBranches: CabangWilayah[];
  allowedOperationalBranches: CabangWilayah[];
  allowedKasList: string[];
  canCrossBranchSetoran: boolean;
  canMenuAction: (group: PermissionMenuGroup, action: PermissionAction) => boolean;
  authNotice: string | null;
  login: (username: string, password: string) => Promise<LoginResult>;
  logout: (reason?: string) => void;
  changeOwnPassword: (oldPassword: string, newPassword: string) => Promise<void>;
  clearAuthNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadStoredSession(): AuthSession | null {
  try {
    const raw = safeLocalStorageGet(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const id = typeof parsed.id === 'string' ? parsed.id.trim() : '';
    const username = typeof parsed.username === 'string' ? parsed.username.trim() : '';
    if (!id || !username) return null;

    const namaLengkap =
      typeof parsed.namaLengkap === 'string' && parsed.namaLengkap.trim()
        ? parsed.namaLengkap.trim()
        : username;
    const role = normalizeRole(parsed.role);
    const loggedInAt =
      typeof parsed.loggedInAt === 'string' && parsed.loggedInAt.trim()
        ? parsed.loggedInAt.trim()
        : new Date().toISOString();
    const accessConfig =
      parsed.accessConfig &&
      typeof parsed.accessConfig === 'object' &&
      !Array.isArray(parsed.accessConfig)
        ? normalizeUserAccessConfig(parsed.accessConfig, role)
        : undefined;

    return {
      id,
      username,
      namaLengkap,
      role,
      loggedInAt,
      ...(accessConfig ? { accessConfig } : {}),
    };
  } catch {
    return null;
  }
}

function persistSession(session: AuthSession | null): void {
  try {
    if (!session) {
      safeLocalStorageRemove(AUTH_SESSION_STORAGE_KEY);
    } else {
      // Strictly store non-sensitive session profile only (never store password)
      const safePayload: AuthSession = {
        id: session.id,
        username: session.username,
        namaLengkap: session.namaLengkap,
        role: session.role,
        loggedInAt: session.loggedInAt,
        ...(session.accessConfig ? { accessConfig: session.accessConfig } : {}),
      };
      safeLocalStorageSet(AUTH_SESSION_STORAGE_KEY, JSON.stringify(safePayload));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => {
    const initial = loadStoredSession();
    setFirestoreWriteAllowed(canAccessConfigWriteAny(initial?.role, initial?.accessConfig));
    setAuditActorSession(initial);
    return initial;
  });
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [masterKasList, setMasterKasList] = useState<string[]>(() => loadMasterKas());

  // Ensure default Administrator exists only if `skppf_users` collection is genuinely empty
  useEffect(() => {
    void ensureDefaultAdminIfEmpty();
  }, []);

  // Keep master Kas list updated silently when Setup modifies Kas
  useEffect(() => {
    const refreshKas = () => {
      setMasterKasList(loadMasterKas());
    };
    const handleStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        event.key === MASTER_KAS_STORAGE_KEY ||
        event.key === MASTER_KAS_WILAYAH_STORAGE_KEY
      ) {
        refreshKas();
      }
    };
    window.addEventListener(CLOUD_SYNC_EVENT_NAME, refreshKas);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CLOUD_SYNC_EVENT_NAME, refreshKas);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  // Keep Firestore operational write guard and audit actor synchronized with active role & accessConfig
  useEffect(() => {
    setFirestoreWriteAllowed(canAccessConfigWriteAny(session?.role, session?.accessConfig));
    setAuditActorSession(session);
  }, [session]);

  const logout = useCallback((reason?: string) => {
    setFirestoreWriteAllowed(false);
    setAuditActorSession(null);
    persistSession(null);
    setSession(null);
    if (reason) {
      setAuthNotice(reason);
    }
  }, []);

  // Live-sync active session against Firestore `skppf_users` so deactivation / role / access changes apply immediately
  useEffect(() => {
    if (!session) return;

    const unsubscribe = subscribeActiveSessionUser(session, (update) => {
      if (!update.valid) {
        logout(update.reason || 'Sesi Anda telah berakhir. Silakan login kembali.');
        return;
      }
      if (update.user) {
        const nextUser = update.user;
        setSession((prev) => {
          if (!prev) return prev;
          const prevAccessJson = JSON.stringify(prev.accessConfig ?? null);
          const nextAccessJson = JSON.stringify(nextUser.accessConfig ?? null);
          if (
            prev.role === nextUser.role &&
            prev.namaLengkap === nextUser.namaLengkap &&
            prev.username === nextUser.username &&
            prevAccessJson === nextAccessJson
          ) {
            return prev;
          }
          const updated: AuthSession = {
            ...prev,
            username: nextUser.username,
            namaLengkap: nextUser.namaLengkap,
            role: nextUser.role,
            accessConfig: nextUser.accessConfig,
          };
          persistSession(updated);
          return updated;
        });
      }
    });

    return () => unsubscribe();
  }, [session?.id, logout]);

  const login = useCallback(async (username: string, password: string): Promise<LoginResult> => {
    setAuthNotice(null);
    const result = await authenticateUser(username, password);
    if (result.ok && result.session) {
      setFirestoreWriteAllowed(
        canAccessConfigWriteAny(result.session.role, result.session.accessConfig)
      );
      setAuditActorSession(result.session);
      persistSession(result.session);
      setSession(result.session);
    }
    return result;
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const changeOwnPassword = useCallback(
    async (oldPassword: string, newPassword: string): Promise<void> => {
      if (!session) {
        throw new Error('Anda harus login terlebih dahulu untuk mengganti password.');
      }
      await changeOwnPasswordService(session.id, oldPassword, newPassword);
      void recordAuditLog({
        modul: 'Akun Saya',
        aksi: 'EDIT',
        referensi: `${session.username} (${session.namaLengkap})`,
        ringkasanPerubahan: 'Password Mandiri: [Diubah]',
      });
    },
    [session]
  );

  const value = useMemo<AuthContextValue>(() => {
    const role = session?.role ?? null;
    const resolved = resolveUserAccessConfig(session, masterKasList);
    const isAdmin = role === 'Administrator';
    const canWrite = canAccessConfigWriteAny(role, session?.accessConfig);

    const canMenuAction = (group: PermissionMenuGroup, action: PermissionAction): boolean => {
      if (!role) return false;
      if (isAdmin) return true;
      const flags = resolved.menuPermissions[group];
      return Boolean(flags?.[action]);
    };

    const allowedKasList = isAdmin
      ? [...masterKasList]
      : resolved.aksesKas.length > 0
        ? resolved.aksesKas
        : [...masterKasList];

    const allowedOperationalBranches: CabangWilayah[] = isAdmin
      ? ['PS', 'MW']
      : resolved.aksesOperasionalWilayah.length > 0
        ? resolved.aksesOperasionalWilayah
        : resolved.homebaseCabang === 'PS'
          ? ['PS']
          : resolved.homebaseCabang === 'MW'
            ? ['MW']
            : ['PS', 'MW'];

    const allowedImportBranches: CabangWilayah[] = isAdmin
      ? ['PS', 'MW']
      : resolved.aksesImportWilayah;

    return {
      session,
      isAdministrator: isAdmin,
      isAdminStaf: role === 'Admin Staf',
      isViewer: role === 'Viewer',
      canEditOperational: canWrite,
      canDeleteData: canRoleDeleteData(role),
      canManageUsers: canRoleManageUsers(role),
      accessConfig: resolved,
      homebaseCabang: isAdmin ? 'ALL' : resolved.homebaseCabang,
      allowedImportBranches,
      allowedOperationalBranches,
      allowedKasList,
      canCrossBranchSetoran: isAdmin || resolved.izinLintasCabangSetoran,
      canMenuAction,
      authNotice,
      login,
      logout,
      changeOwnPassword,
      clearAuthNotice,
    };
  }, [session, masterKasList, authNotice, login, logout, changeOwnPassword, clearAuthNotice]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  }
  return ctx;
}
