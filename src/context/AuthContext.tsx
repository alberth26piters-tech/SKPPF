import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { setAuditActorSession } from '../services/auditLogService';
import { setFirestoreWriteAllowed } from '../services/firestoreSync';
import {
  authenticateUser,
  ensureDefaultAdminIfEmpty,
  LoginResult,
  subscribeActiveSessionUser,
} from '../services/userAuthService';
import {
  AUTH_SESSION_STORAGE_KEY,
  AuthSession,
  canRoleDeleteData,
  canRoleEditOperational,
  canRoleManageUsers,
  normalizeRole,
} from '../types/auth';

interface AuthContextValue {
  session: AuthSession | null;
  isAdministrator: boolean;
  isAdminStaf: boolean;
  isViewer: boolean;
  canEditOperational: boolean;
  canDeleteData: boolean;
  canManageUsers: boolean;
  authNotice: string | null;
  login: (username: string, password: string) => Promise<LoginResult>;
  logout: (reason?: string) => void;
  clearAuthNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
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

    return {
      id,
      username,
      namaLengkap,
      role,
      loggedInAt,
    };
  } catch {
    return null;
  }
}

function persistSession(session: AuthSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    } else {
      // Strictly store non-sensitive session profile only (never store password)
      const safePayload: AuthSession = {
        id: session.id,
        username: session.username,
        namaLengkap: session.namaLengkap,
        role: session.role,
        loggedInAt: session.loggedInAt,
      };
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(safePayload));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => {
    const initial = loadStoredSession();
    setFirestoreWriteAllowed(canRoleEditOperational(initial?.role));
    setAuditActorSession(initial);
    return initial;
  });
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Ensure default Administrator exists only if `skppf_users` collection is genuinely empty
  useEffect(() => {
    void ensureDefaultAdminIfEmpty();
  }, []);

  // Keep Firestore operational write guard and audit actor synchronized with active role
  useEffect(() => {
    setFirestoreWriteAllowed(canRoleEditOperational(session?.role));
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

  // Live-sync active session against Firestore `skppf_users` so deactivation / role changes apply immediately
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
          if (
            prev.role === nextUser.role &&
            prev.namaLengkap === nextUser.namaLengkap &&
            prev.username === nextUser.username
          ) {
            return prev;
          }
          const updated: AuthSession = {
            ...prev,
            username: nextUser.username,
            namaLengkap: nextUser.namaLengkap,
            role: nextUser.role,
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
      setFirestoreWriteAllowed(canRoleEditOperational(result.session.role));
      setAuditActorSession(result.session);
      persistSession(result.session);
      setSession(result.session);
    }
    return result;
  }, []);

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const role = session?.role ?? null;
    return {
      session,
      isAdministrator: role === 'Administrator',
      isAdminStaf: role === 'Admin Staf',
      isViewer: role === 'Viewer',
      canEditOperational: canRoleEditOperational(role),
      canDeleteData: canRoleDeleteData(role),
      canManageUsers: canRoleManageUsers(role),
      authNotice,
      login,
      logout,
      clearAuthNotice,
    };
  }, [session, authNotice, login, logout, clearAuthNotice]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  }
  return ctx;
}
