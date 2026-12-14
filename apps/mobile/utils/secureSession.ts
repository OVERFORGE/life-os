// Lazy native bindings preserve Metro bundling while allowing Hermes-free unit tests via deps injection.

const SECURE_TOKEN_KEY = 'lifeos_auth_token_v1';
const SECURE_META_KEY = 'lifeos_session_meta_v1';

// Legacy plaintext storage keys that must be migrated or scrubbed on boot/logout.
const LEGACY_TOKEN_KEY = 'user_token';
const LEGACY_USER_ID_KEY = 'user_id';

const ASYNC_USER_CLEANUP_KEYS = [
  LEGACY_TOKEN_KEY,
  LEGACY_USER_ID_KEY,
  'user_name',
  'user_phonetic_name',
  'user_email',
  'user_image',
  'active_conversation_id',
  'lifeos_cached_locations',
  'lifeos_location_cache',
];

export interface SecureSessionMetadata {
  userId: string;
  sessionId?: string;
  expiresAtMs: number;
  userName?: string;
  email?: string;
}

export interface SecureSessionData extends SecureSessionMetadata {
  token: string;
}

export type BootMigrationReason =
  | 'already_secure'
  | 'no_session'
  | 'migrated'
  | 'unauthorized'
  | 'network_or_server_error'
  | 'missing_user_id'
  | 'secure_store_reset';

export interface BootMigrationResult {
  authenticated: boolean;
  migrated: boolean;
  reason: BootMigrationReason;
  session: SecureSessionData | null;
}

export interface SecureStoreAdapter {
  getItemAsync(key: string, options?: { keychainAccessible?: unknown }): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: { keychainAccessible?: unknown }): Promise<void>;
  deleteItemAsync(key: string, options?: { keychainAccessible?: unknown }): Promise<void>;
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY?: unknown;
}

export interface AsyncStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiRemove?(keys: string[]): Promise<void>;
  getAllKeys?(): Promise<string[]>;
}

export interface VaultBridgeAdapter {
  syncSessionTokenToVault(token: string, userId: string, expiresAtMs: number): Promise<boolean | void>;
  clearSessionVault(): Promise<boolean | void>;
}

export interface SecureSessionDeps {
  getSecureStore: () => SecureStoreAdapter;
  asyncStorage: AsyncStorageAdapter;
  getVaultBridge: () => Promise<VaultBridgeAdapter | null>;
  fetchFn: typeof fetch;
  apiUrl: string;
  clearLocationMemory: () => void;
  googleSignOut: () => Promise<void>;
}

function getDefaultSecureStore(): SecureStoreAdapter {
  // Lazy require keeps Node test runners working without native ExpoSecureStore registered.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-secure-store') as SecureStoreAdapter;
}

async function getDefaultVaultBridge(): Promise<VaultBridgeAdapter | null> {
  try {
    const { WidgetSyncBridge } = await import('../services/WidgetSyncBridge');
    return WidgetSyncBridge.getInstance();
  } catch {
    return null;
  }
}

async function defaultGoogleSignOut(): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { NativeModules } = require('react-native');
    if (NativeModules?.RNGoogleSignin) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const gm = require('@react-native-google-signin/google-signin');
      if (gm?.GoogleSignin) {
        await gm.GoogleSignin.signOut();
      }
    }
  } catch {
    // Ignore native GoogleSignin unavailability in headless/test environments.
  }
}

function getDefaultAsyncStorage(): AsyncStorageAdapter {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const asyncStorageMod = require('@react-native-async-storage/async-storage') as {
    default?: AsyncStorageAdapter;
  } & AsyncStorageAdapter;
  return asyncStorageMod.default ?? asyncStorageMod;
}

function getDefaultApiUrl(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('./api') as { API_URL: string }).API_URL;
}

function defaultClearLocationMemory(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('./locationManager') as { clearCachedLocations?: () => void };
  mod.clearCachedLocations?.();
}

function secureOptions(store: SecureStoreAdapter) {
  return store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY !== undefined
    ? { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
    : undefined;
}

function decodeJwtExpirationMs(token: string): number | undefined {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return undefined;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const nodeBuffer = (globalThis as { Buffer?: { from(input: string, encoding: string): { toString(encoding: string): string } } }).Buffer;
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : nodeBuffer
          ? nodeBuffer.from(padded, 'base64').toString('utf8')
          : '';
    if (!json) return undefined;
    const payload = JSON.parse(json) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp * 1000;
    }
  } catch {
    // Ignore malformed JWT payloads; caller falls back to provided expiresAtMs.
  }
  return undefined;
}

export function createSecureSessionManager(overrideDeps?: Partial<SecureSessionDeps>) {
  let cachedSession: SecureSessionData | null = null;
  let migrationPromise: Promise<BootMigrationResult> | null = null;
  const signOutHooks = new Set<() => void | Promise<void>>();
  let sessionExpiredHandler: (() => void) | null = null;

  function registerSessionExpiredHandler(handler: (() => void) | null): void {
    sessionExpiredHandler = handler;
  }

  function resolveDeps(): SecureSessionDeps {
    return {
      getSecureStore: overrideDeps?.getSecureStore ?? getDefaultSecureStore,
      asyncStorage: overrideDeps?.asyncStorage ?? getDefaultAsyncStorage(),
      getVaultBridge: overrideDeps?.getVaultBridge ?? getDefaultVaultBridge,
      fetchFn: overrideDeps?.fetchFn ?? fetch,
      apiUrl: overrideDeps?.apiUrl ?? getDefaultApiUrl(),
      clearLocationMemory: overrideDeps?.clearLocationMemory ?? defaultClearLocationMemory,
      googleSignOut: overrideDeps?.googleSignOut ?? defaultGoogleSignOut,
    };
  }

  async function scrubAsyncStorageKeys(storage: AsyncStorageAdapter, extraKeys: string[] = []): Promise<void> {
    const dynamicKeys: string[] = [];
    try {
      if (storage.getAllKeys) {
        const existing = await storage.getAllKeys();
        for (const k of existing) {
          if (k.startsWith('@set_notes_') || k.startsWith('@lifeos_water_')) {
            dynamicKeys.push(k);
          }
        }
      }
    } catch {
      // Best-effort prefix sweep.
    }
    const allKeys = Array.from(new Set([...ASYNC_USER_CLEANUP_KEYS, ...dynamicKeys, ...extraKeys]));
    try {
      if (storage.multiRemove) {
        await storage.multiRemove(allKeys);
        return;
      }
    } catch {
      // Fall back to sequential removeItem calls below.
    }
    for (const key of allKeys) {
      try {
        await storage.removeItem(key);
      } catch {
        // Ignore single-key removal failures during wipe.
      }
    }
  }

  async function clearSecureStoreEntries(store: SecureStoreAdapter): Promise<void> {
    const opts = secureOptions(store);
    try {
      await store.deleteItemAsync(SECURE_TOKEN_KEY, opts);
    } catch {
      try {
        await store.deleteItemAsync(SECURE_TOKEN_KEY);
      } catch {
        // Ignore deletion failure for corrupted/missing key.
      }
    }
    try {
      await store.deleteItemAsync(SECURE_META_KEY, opts);
    } catch {
      try {
        await store.deleteItemAsync(SECURE_META_KEY);
      } catch {
        // Ignore deletion failure for corrupted/missing key.
      }
    }
  }

  async function setSecureSession(session: SecureSessionData): Promise<void> {
    if (!session.token || !session.userId) {
      throw new Error('Cannot persist secure session without token and userId');
    }
    const deps = resolveDeps();
    const store = deps.getSecureStore();
    const opts = secureOptions(store);

    const jwtExpMs = decodeJwtExpirationMs(session.token);
    const effectiveExpiresAtMs =
      jwtExpMs !== undefined && session.expiresAtMs
        ? Math.min(jwtExpMs, session.expiresAtMs)
        : (jwtExpMs ?? session.expiresAtMs);

    const meta: SecureSessionMetadata = {
      userId: session.userId,
      sessionId: session.sessionId,
      expiresAtMs: effectiveExpiresAtMs,
      userName: session.userName,
      email: session.email,
    };

    await store.setItemAsync(SECURE_TOKEN_KEY, session.token, opts);
    await store.setItemAsync(SECURE_META_KEY, JSON.stringify(meta), opts);
    cachedSession = { ...meta, token: session.token };

    // Remove any legacy plaintext copies immediately after securing in Keystore/Keychain.
    try {
      await deps.asyncStorage.removeItem(LEGACY_TOKEN_KEY);
      await deps.asyncStorage.removeItem(LEGACY_USER_ID_KEY);
    } catch {
      // Best-effort cleanup.
    }

    // Keep non-sensitive display greeting only if explicitly returned, or rely on SecureStore meta.
    if (meta.userName) {
      try {
        await deps.asyncStorage.setItem('user_name', meta.userName);
      } catch {
        // Non-fatal.
      }
    }

    const vault = await deps.getVaultBridge();
    if (vault) {
      await vault.syncSessionTokenToVault(session.token, session.userId, effectiveExpiresAtMs);
    }
  }

  async function getSecureSession(): Promise<SecureSessionData | null> {
    if (cachedSession && cachedSession.token) {
      if (cachedSession.expiresAtMs && cachedSession.expiresAtMs <= Date.now()) {
        await performFullSignOut({ skipServerRevoke: false });
        sessionExpiredHandler?.();
        return null;
      }
      return cachedSession;
    }

    const deps = resolveDeps();
    const store = deps.getSecureStore();
    const opts = secureOptions(store);

    try {
      const token = await store.getItemAsync(SECURE_TOKEN_KEY, opts);
      if (!token) {
        return null;
      }

      const rawMeta = await store.getItemAsync(SECURE_META_KEY, opts);
      let meta: SecureSessionMetadata = {
        userId: '',
        expiresAtMs: Date.now() + 30 * 24 * 60 * 60 * 1000,
      };
      if (rawMeta) {
        try {
          const parsed = JSON.parse(rawMeta) as Partial<SecureSessionMetadata>;
          meta = {
            userId: typeof parsed.userId === 'string' ? parsed.userId : '',
            sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : undefined,
            expiresAtMs:
              typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
                ? parsed.expiresAtMs
                : meta.expiresAtMs,
            userName: typeof parsed.userName === 'string' ? parsed.userName : undefined,
            email: typeof parsed.email === 'string' ? parsed.email : undefined,
          };
        } catch {
          // Malformed metadata fails closed below if userId empty.
        }
      }

      if (meta.expiresAtMs && meta.expiresAtMs <= Date.now()) {
        await performFullSignOut({ skipServerRevoke: false });
        sessionExpiredHandler?.();
        return null;
      }

      if (!meta.userId) {
        // Corrupt/incomplete session without user identity must fail closed.
        await clearSecureStoreEntries(store);
        cachedSession = null;
        return null;
      }

      cachedSession = { ...meta, token };
      return cachedSession;
    } catch {
      // Keystore key invalidation (e.g., backup restore or lockscreen reset): fail closed.
      cachedSession = null;
      await clearSecureStoreEntries(store);
      try {
        await deps.asyncStorage.removeItem(LEGACY_TOKEN_KEY);
      } catch {
        // Ignore.
      }
      const vault = await deps.getVaultBridge();
      await vault?.clearSessionVault();
      return null;
    }
  }

  async function getSecureToken(): Promise<string | null> {
    const session = await getSecureSession();
    return session?.token ?? null;
  }

  async function getSecureUserId(): Promise<string | null> {
    const session = await getSecureSession();
    return session?.userId ?? null;
  }

  async function hasSecureSession(): Promise<boolean> {
    const token = await getSecureToken();
    return Boolean(token);
  }

  async function performFullSignOut(options?: { skipServerRevoke?: boolean }): Promise<void> {
    const deps = resolveDeps();
    const store = deps.getSecureStore();

    let tokenToRevoke: string | null = cachedSession?.token ?? null;
    if (!tokenToRevoke) {
      try {
        tokenToRevoke = await store.getItemAsync(SECURE_TOKEN_KEY, secureOptions(store));
      } catch {
        tokenToRevoke = null;
      }
    }

    if (!options?.skipServerRevoke && tokenToRevoke) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        await deps.fetchFn(`${deps.apiUrl}/sessions/current`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tokenToRevoke}` },
          signal: controller?.signal,
        });
      } catch {
        // Never block local sign-out if network is unavailable.
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    cachedSession = null;
    await clearSecureStoreEntries(store);

    const vault = await deps.getVaultBridge();
    if (vault) {
      await vault.clearSessionVault();
    }

    deps.clearLocationMemory();
    await scrubAsyncStorageKeys(deps.asyncStorage);

    for (const hook of signOutHooks) {
      try {
        await hook();
      } catch {
        // Individual hook failures should not prevent sign-out completion.
      }
    }

    await deps.googleSignOut();
  }

  async function runBootMigration(): Promise<BootMigrationResult> {
    const deps = resolveDeps();
    const store = deps.getSecureStore();
    const opts = secureOptions(store);

    // First check whether SecureStore already holds a valid session.
    let existingSecure: SecureSessionData | null = null;
    let secureReadErrored = false;
    try {
      const token = await store.getItemAsync(SECURE_TOKEN_KEY, opts);
      if (token) {
        existingSecure = await getSecureSession();
      }
    } catch {
      secureReadErrored = true;
    }

    if (secureReadErrored) {
      await performFullSignOut({ skipServerRevoke: true });
      return {
        authenticated: false,
        migrated: false,
        reason: 'secure_store_reset',
        session: null,
      };
    }

    if (existingSecure) {
      // Ensure any leftover legacy plaintext token is purged on upgraded installs.
      try {
        await deps.asyncStorage.removeItem(LEGACY_TOKEN_KEY);
        await deps.asyncStorage.removeItem(LEGACY_USER_ID_KEY);
      } catch {
        // Best-effort cleanup.
      }
      const vault = await deps.getVaultBridge();
      if (vault) {
        await vault.syncSessionTokenToVault(
          existingSecure.token,
          existingSecure.userId,
          existingSecure.expiresAtMs
        );
      }
      return {
        authenticated: true,
        migrated: false,
        reason: 'already_secure',
        session: existingSecure,
      };
    }

    // Check legacy plaintext AsyncStorage session from pre-V1.1 installs.
    const legacyToken = await deps.asyncStorage.getItem(LEGACY_TOKEN_KEY);
    if (!legacyToken) {
      return {
        authenticated: false,
        migrated: false,
        reason: 'no_session',
        session: null,
      };
    }

    // Fail closed if backend rejects OR is unreachable: never leave plaintext fallback active.
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
      let res: Response;
      try {
        res = await deps.fetchFn(`${deps.apiUrl}/user`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${legacyToken}` },
          signal: controller?.signal,
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (res.status === 401 || res.status === 403 || !res.ok) {
        await performFullSignOut({ skipServerRevoke: true });
        return {
          authenticated: false,
          migrated: true,
          reason: res.status === 401 || res.status === 403 ? 'unauthorized' : 'network_or_server_error',
          session: null,
        };
      }

      const payload = (await res.json()) as {
        user?: { _id?: string; id?: string; name?: string; email?: string; sessionId?: string };
        _id?: string;
        id?: string;
        name?: string;
        email?: string;
      };
      const userObj = payload?.user ?? payload;
      const resolvedUserId = String(userObj?._id || userObj?.id || '').trim();
      if (!resolvedUserId) {
        await performFullSignOut({ skipServerRevoke: true });
        return {
          authenticated: false,
          migrated: true,
          reason: 'missing_user_id',
          session: null,
        };
      }

      const migratedSession: SecureSessionData = {
        token: legacyToken,
        userId: resolvedUserId,
        sessionId: typeof payload?.user?.sessionId === 'string' ? payload.user.sessionId : undefined,
        expiresAtMs: Date.now() + 30 * 24 * 60 * 60 * 1000,
        userName: typeof userObj?.name === 'string' ? userObj.name : undefined,
        email: typeof userObj?.email === 'string' ? userObj.email : undefined,
      };

      await setSecureSession(migratedSession);
      return {
        authenticated: true,
        migrated: true,
        reason: 'migrated',
        session: migratedSession,
      };
    } catch {
      await performFullSignOut({ skipServerRevoke: true });
      return {
        authenticated: false,
        migrated: true,
        reason: 'network_or_server_error',
        session: null,
      };
    }
  }

  async function migrateLegacySessionOnBoot(): Promise<BootMigrationResult> {
    if (!migrationPromise) {
      migrationPromise = runBootMigration().finally(() => {
        migrationPromise = null;
      });
    }
    return migrationPromise;
  }

  function registerSignOutCleanup(hook: () => void | Promise<void>): () => void {
    signOutHooks.add(hook);
    return () => {
      signOutHooks.delete(hook);
    };
  }

  function resetInMemorySessionCacheForTests(): void {
    cachedSession = null;
    migrationPromise = null;
  }

  return {
    setSecureSession,
    getSecureSession,
    getSecureToken,
    getSecureUserId,
    hasSecureSession,
    migrateLegacySessionOnBoot,
    performFullSignOut,
    registerSignOutCleanup,
    registerSessionExpiredHandler,
    resetInMemorySessionCacheForTests,
  };
}

const defaultManager = createSecureSessionManager();

export const setSecureSession = defaultManager.setSecureSession;
export const getSecureSession = defaultManager.getSecureSession;
export const getSecureToken = defaultManager.getSecureToken;
export const getSecureUserId = defaultManager.getSecureUserId;
export const hasSecureSession = defaultManager.hasSecureSession;
export const migrateLegacySessionOnBoot = defaultManager.migrateLegacySessionOnBoot;
export const performFullSignOut = defaultManager.performFullSignOut;
export const registerSignOutCleanup = defaultManager.registerSignOutCleanup;
export const registerSessionExpiredHandler = defaultManager.registerSessionExpiredHandler;
export const resetInMemorySessionCacheForTests = defaultManager.resetInMemorySessionCacheForTests;
