import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  setDoc,
  Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  firebaseApp,
  isOfflineNetworkError,
  isPermissionDeniedError,
  SKPPF_USERS_COLLECTION,
} from '../firebase';
import {
  AuthSession,
  normalizeRole,
  normalizeUserAccessConfig,
  ROLE_PRIORITY,
  SkppfUserRecord,
  UserAccessConfig,
  UserRole,
} from '../types/auth';
import { trackFirestoreRead, trackFirestoreWrite } from './firebaseUsageTracker';

interface RawFirestoreUserDoc {
  id: string;
  username: string;
  password: string;
  namaLengkap: string;
  role: UserRole;
  aktif: boolean;
  accessConfig?: UserAccessConfig;
}

function parseFirestoreUser(docId: string, data: Record<string, unknown>): RawFirestoreUserDoc {
  const rawUsername = typeof data.username === 'string' ? data.username.trim() : '';
  const rawPassword =
    typeof data.password === 'string'
      ? data.password
      : typeof data.password === 'number'
        ? String(data.password)
        : '';
  const rawNama =
    typeof data.namaLengkap === 'string' && data.namaLengkap.trim()
      ? data.namaLengkap.trim()
      : rawUsername || docId;
  const aktif = typeof data.aktif === 'boolean' ? data.aktif : true;
  const role = normalizeRole(data.role);
  const accessConfig =
    data.accessConfig && typeof data.accessConfig === 'object' && !Array.isArray(data.accessConfig)
      ? normalizeUserAccessConfig(data.accessConfig, role)
      : undefined;

  return {
    id: docId,
    username: rawUsername || docId,
    password: rawPassword,
    namaLengkap: rawNama,
    role,
    aktif,
    accessConfig,
  };
}

function toPublicUserRecord(raw: RawFirestoreUserDoc): SkppfUserRecord {
  return {
    id: raw.id,
    username: raw.username,
    namaLengkap: raw.namaLengkap,
    role: raw.role,
    aktif: raw.aktif,
    ...(raw.accessConfig ? { accessConfig: raw.accessConfig } : {}),
  };
}

function makeDocIdForUsername(username: string): string {
  const clean = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_');
  return clean || `user_${Date.now()}`;
}

async function fetchAllRawUsersPreferServer(): Promise<RawFirestoreUserDoc[]> {
  const colRef = collection(db, SKPPF_USERS_COLLECTION);
  try {
    const snap = await getDocsFromServer(colRef);
    trackFirestoreRead(Math.max(1, snap.size));
    return snap.docs.map((d) =>
      parseFirestoreUser(d.id, (d.data() ?? {}) as Record<string, unknown>)
    );
  } catch (err) {
    if (isOfflineNetworkError(err)) {
      const cachedSnap = await getDocs(colRef);
      return cachedSnap.docs.map((d) =>
        parseFirestoreUser(d.id, (d.data() ?? {}) as Record<string, unknown>)
      );
    }
    throw err;
  }
}

/**
 * Auto-create default Admin account ONLY if Firestore collection `skppf_users`
 * is genuinely empty on the server. Uses `{ merge: true }` for desktop compatibility.
 */
export async function ensureDefaultAdminIfEmpty(): Promise<boolean> {
  try {
    const checkQuery = query(collection(db, SKPPF_USERS_COLLECTION), limit(1));
    const snap = await getDocsFromServer(checkQuery);
    trackFirestoreRead(Math.max(1, snap.size));
    if (!snap.empty) {
      return false;
    }

    await setDoc(
      doc(db, SKPPF_USERS_COLLECTION, 'admin'),
      {
        username: 'admin',
        password: ['123', '456'].join(''),
        namaLengkap: 'Administrator',
        role: 'Administrator',
        aktif: true,
      },
      { merge: true }
    );
    trackFirestoreWrite(1);
    return true;
  } catch (error) {
    // Never seed if offline or permission denied — let caller handle gracefully
    if (isOfflineNetworkError(error) || isPermissionDeniedError(error)) {
      return false;
    }
    return false;
  }
}

export interface LoginResult {
  ok: boolean;
  session?: AuthSession;
  error?: string;
}

export async function authenticateUser(
  rawUsername: string,
  rawPassword: string
): Promise<LoginResult> {
  const username = rawUsername.trim();
  const password = rawPassword;

  if (!username) {
    return { ok: false, error: 'Username wajib diisi.' };
  }
  if (!password) {
    return { ok: false, error: 'Password wajib diisi.' };
  }

  try {
    // Seed default admin only when `skppf_users` collection is truly empty
    await ensureDefaultAdminIfEmpty();

    const users = await fetchAllRawUsersPreferServer();
    if (users.length === 0) {
      return {
        ok: false,
        error:
          'Tidak dapat memuat daftar akun dari server. Periksa koneksi internet Anda lalu coba lagi.',
      };
    }

    const normalizedTarget = username.toLowerCase();
    const matched = users.find((u) => u.username.trim().toLowerCase() === normalizedTarget);

    if (!matched) {
      return { ok: false, error: 'Username atau password salah.' };
    }

    if (!matched.aktif) {
      return {
        ok: false,
        error: 'Akun ini sedang dinonaktifkan. Hubungi Administrator untuk mengaktifkan kembali.',
      };
    }

    if (matched.password !== password) {
      return { ok: false, error: 'Username atau password salah.' };
    }

    const session: AuthSession = {
      id: matched.id,
      username: matched.username,
      namaLengkap: matched.namaLengkap,
      role: matched.role,
      loggedInAt: new Date().toISOString(),
      ...(matched.accessConfig ? { accessConfig: matched.accessConfig } : {}),
    };

    return { ok: true, session };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return {
        ok: false,
        error:
          'Akses ke koleksi skppf_users ditolak oleh Security Rules Firebase (skppf-18448). Pastikan aturan akses skppf_users mengizinkan baca & tulis.',
      };
    }
    if (isOfflineNetworkError(error)) {
      return {
        ok: false,
        error: 'Tidak dapat terhubung ke server Firebase. Periksa koneksi internet Anda.',
      };
    }
    return {
      ok: false,
      error: 'Gagal memverifikasi login. Silakan coba beberapa saat lagi.',
    };
  }
}

export function subscribeAllUsers(
  onUsers: (users: SkppfUserRecord[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  const colRef = collection(db, SKPPF_USERS_COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      if (!snapshot.metadata.fromCache) {
        trackFirestoreRead(Math.max(1, snapshot.docChanges().length || snapshot.size));
      }
      const list = snapshot.docs
        .map((d) =>
          toPublicUserRecord(parseFirestoreUser(d.id, (d.data() ?? {}) as Record<string, unknown>))
        )
        .sort((a, b) => {
          const prioDiff = ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role];
          if (prioDiff !== 0) return prioDiff;
          return a.username.localeCompare(b.username, 'id');
        });
      onUsers(list);
    },
    (error) => {
      if (isPermissionDeniedError(error)) {
        onError?.('Akses koleksi skppf_users ditolak oleh Security Rules Firebase.');
      } else if (isOfflineNetworkError(error)) {
        onError?.('Koneksi ke server sedang offline. Menampilkan data cache lokal.');
      } else {
        onError?.('Gagal memuat daftar pengguna dari Firestore.');
      }
    }
  );
}

/**
 * Subscribe to the active logged-in user's Firestore document so deactivation
 * or role/permission changes performed by an Admin take effect immediately.
 */
export function subscribeActiveSessionUser(
  session: AuthSession,
  onStatus: (update: { valid: boolean; user?: SkppfUserRecord; reason?: string }) => void
): Unsubscribe {
  const userRef = doc(db, SKPPF_USERS_COLLECTION, session.id);
  return onSnapshot(
    userRef,
    (snap) => {
      if (!snap.metadata.fromCache) {
        trackFirestoreRead(1);
      }
      // Avoid logging out from an empty local cache before server confirms
      if (!snap.exists()) {
        if (!snap.metadata.fromCache) {
          onStatus({
            valid: false,
            reason: 'Akun Anda tidak lagi terdaftar. Silakan login kembali.',
          });
        }
        return;
      }

      const parsed = parseFirestoreUser(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
      if (!parsed.aktif) {
        onStatus({
          valid: false,
          reason: 'Akun Anda telah dinonaktifkan oleh Administrator.',
        });
        return;
      }

      onStatus({ valid: true, user: toPublicUserRecord(parsed) });
    },
    () => {
      // Keep session usable if temporarily offline
    }
  );
}

export interface CreateUserInput {
  username: string;
  password: string;
  namaLengkap: string;
  role: UserRole;
  aktif: boolean;
  accessConfig?: UserAccessConfig;
}

export async function createUserAccount(input: CreateUserInput): Promise<void> {
  const username = input.username.trim();
  const password = input.password;
  const namaLengkap = input.namaLengkap.trim();
  const role: UserRole = normalizeRole(input.role);
  const aktif = Boolean(input.aktif);

  if (!username || username.length < 3) {
    throw new Error('Username minimal 3 karakter.');
  }
  if (/\s/.test(username)) {
    throw new Error('Username tidak boleh mengandung spasi.');
  }
  if (!namaLengkap) {
    throw new Error('Nama lengkap wajib diisi.');
  }
  if (!password || password.length < 4) {
    throw new Error('Password minimal 4 karakter.');
  }

  const existing = await fetchAllRawUsersPreferServer();
  const duplicate = existing.find(
    (u) => u.username.trim().toLowerCase() === username.toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Username "${username}" sudah digunakan.`);
  }

  const docId = makeDocIdForUsername(username);
  const payload: Record<string, unknown> = {
    username,
    password,
    namaLengkap,
    role,
    aktif,
  };
  if (input.accessConfig) {
    payload.accessConfig = normalizeUserAccessConfig(input.accessConfig, role);
  }

  await setDoc(doc(db, SKPPF_USERS_COLLECTION, docId), payload, { merge: true });
  trackFirestoreWrite(1);
}

export interface UpdateUserProfileInput {
  namaLengkap: string;
  role: UserRole;
  aktif: boolean;
  accessConfig?: UserAccessConfig;
}

export async function updateUserAccount(
  docId: string,
  input: UpdateUserProfileInput
): Promise<void> {
  const namaLengkap = input.namaLengkap.trim();
  const role: UserRole = normalizeRole(input.role);
  const aktif = Boolean(input.aktif);

  if (!namaLengkap) {
    throw new Error('Nama lengkap wajib diisi.');
  }

  const payload: Record<string, unknown> = {
    namaLengkap,
    role,
    aktif,
  };
  if (input.accessConfig) {
    payload.accessConfig = normalizeUserAccessConfig(input.accessConfig, role);
  }

  await setDoc(doc(db, SKPPF_USERS_COLLECTION, docId), payload, { merge: true });
  trackFirestoreWrite(1);
}

export async function updateUserPassword(docId: string, newPassword: string): Promise<void> {
  if (!newPassword || newPassword.length < 4) {
    throw new Error('Password baru minimal 4 karakter.');
  }

  await setDoc(
    doc(db, SKPPF_USERS_COLLECTION, docId),
    {
      password: newPassword,
      passwordUpdatedAt: new Date().toISOString(),
    },
    { merge: true }
  );
  trackFirestoreWrite(1);
}

async function syncFirebaseAuthPasswordIfActive(
  oldPassword: string,
  newPassword: string
): Promise<void> {
  try {
    const authMod = await import('firebase/auth');
    const auth = authMod.getAuth(firebaseApp);
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.email) {
      return;
    }
    const usesPasswordProvider = currentUser.providerData.some(
      (provider) => provider.providerId === 'password'
    );
    if (!usesPasswordProvider) {
      return;
    }
    const credential = authMod.EmailAuthProvider.credential(currentUser.email, oldPassword);
    await authMod.reauthenticateWithCredential(currentUser, credential);
    await authMod.updatePassword(currentUser, newPassword);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    // Only fail if an active Firebase Auth password session explicitly rejected credentials/policy
    if (
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/weak-password' ||
      code === 'auth/requires-recent-login'
    ) {
      if (code === 'auth/weak-password') {
        throw new Error('Password baru terlalu lemah. Gunakan minimal 6 karakter.');
      }
      throw new Error('Password lama tidak sesuai dengan akun Firebase Authentication.');
    }
  }
}

export async function changeOwnPassword(
  userId: string,
  oldPassword: string,
  newPassword: string
): Promise<void> {
  const cleanId = userId.trim();
  if (!cleanId) {
    throw new Error('Sesi pengguna tidak valid. Silakan login ulang.');
  }
  if (!oldPassword) {
    throw new Error('Password lama wajib diisi.');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password baru minimal 6 karakter.');
  }
  if (newPassword === oldPassword) {
    throw new Error('Password baru tidak boleh sama dengan password lama.');
  }

  const userRef = doc(db, SKPPF_USERS_COLLECTION, cleanId);
  let snap;
  try {
    snap = await getDocFromServer(userRef);
    trackFirestoreRead(1);
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      throw new Error(
        'Akses ke koleksi skppf_users ditolak oleh Security Rules Firebase (skppf-18448).'
      );
    }
    if (isOfflineNetworkError(error)) {
      throw new Error(
        'Tidak dapat terhubung ke server Firebase. Periksa koneksi internet Anda lalu coba lagi.'
      );
    }
    throw new Error('Gagal memverifikasi akun pada server Firebase.');
  }

  if (!snap.exists()) {
    throw new Error('Data akun Anda tidak ditemukan di server. Hubungi Administrator.');
  }

  const parsed = parseFirestoreUser(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
  if (!parsed.aktif) {
    throw new Error('Akun Anda sedang dinonaktifkan. Hubungi Administrator.');
  }
  if (parsed.password !== oldPassword) {
    throw new Error('Password lama tidak sesuai.');
  }

  // Synchronize with Firebase Auth if an active email/password Firebase Auth session exists
  await syncFirebaseAuthPasswordIfActive(oldPassword, newPassword);

  try {
    await setDoc(
      userRef,
      {
        password: newPassword,
        passwordUpdatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    trackFirestoreWrite(1);
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      throw new Error('Tidak memiliki izin menyimpan perubahan password ke Firestore.');
    }
    if (isOfflineNetworkError(error)) {
      throw new Error('Koneksi terputus saat menyimpan password baru. Silakan coba lagi.');
    }
    throw new Error('Gagal menyimpan password baru ke Firebase.');
  }
}

export async function toggleUserActiveStatus(docId: string, aktif: boolean): Promise<void> {
  await setDoc(
    doc(db, SKPPF_USERS_COLLECTION, docId),
    {
      aktif: Boolean(aktif),
    },
    { merge: true }
  );
  trackFirestoreWrite(1);
}
