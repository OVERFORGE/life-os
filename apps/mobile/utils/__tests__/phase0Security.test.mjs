import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSecureSessionManager } from '../secureSession.ts';
import { isSafeExternalUrl } from '../urlSafety.ts';

describe('Phase 0 Mobile Security — GA-5, GA-8 & MOB-DATA-002', () => {
  it('GA-5 & MOB-DATA-002: Boot migration promotes/fails-closed cleanly and sign-out wipes every layer', async () => {
    const secureMap = new Map();
    const asyncMap = new Map();
    const vaultState = {
      token: null,
      userId: null,
      clearCount: 0,
    };
    let clearedLocationMem = false;
    let signedOutGoogle = false;
    let clearedQueryCache = false;
    let throwOnSecureRead = false;
    let nextFetchHandler = async () =>
      new Response(JSON.stringify({ user: { _id: 'usr_real_123', name: 'Ankur' } }), { status: 200 });

    const secureStoreMock = {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 2,
      async getItemAsync(k) {
        if (throwOnSecureRead) {
          throw new Error('Android Keystore key invalidated');
        }
        return secureMap.get(k) ?? null;
      },
      async setItemAsync(k, v) {
        secureMap.set(k, v);
      },
      async deleteItemAsync(k) {
        secureMap.delete(k);
      },
    };
    const asyncStorageMock = {
      async getItem(k) {
        return asyncMap.get(k) ?? null;
      },
      async setItem(k, v) {
        asyncMap.set(k, v);
      },
      async removeItem(k) {
        asyncMap.delete(k);
      },
      async multiRemove(keys) {
        for (const k of keys) asyncMap.delete(k);
      },
    };
    const vaultMock = {
      async syncSessionTokenToVault(token, userId) {
        vaultState.token = token;
        vaultState.userId = userId;
        return true;
      },
      async clearSessionVault() {
        vaultState.token = null;
        vaultState.userId = null;
        vaultState.clearCount++;
        return true;
      },
    };

    const mgr = createSecureSessionManager({
      getSecureStore: () => secureStoreMock,
      asyncStorage: asyncStorageMock,
      getVaultBridge: async () => vaultMock,
      fetchFn: (url, init) => nextFetchHandler(url, init),
      apiUrl: 'http://localhost:3456/api',
      clearLocationMemory: () => {
        clearedLocationMem = true;
      },
      googleSignOut: async () => {
        signedOutGoogle = true;
      },
    });
    mgr.registerSignOutCleanup(() => {
      clearedQueryCache = true;
    });

    // Case A: Legacy AsyncStorage token promoted to SecureStore + Keystore vault & purged from AsyncStorage
    asyncMap.set('user_token', 'legacy_valid_jwt_abc');
    asyncMap.set('user_id', 'usr_old');
    const resMigrated = await mgr.migrateLegacySessionOnBoot();
    assert.equal(resMigrated.authenticated, true);
    assert.equal(resMigrated.migrated, true);
    assert.equal(resMigrated.reason, 'migrated');
    assert.equal(asyncMap.get('user_token'), undefined);
    assert.equal(asyncMap.get('user_id'), undefined);
    assert.equal(await mgr.getSecureToken(), 'legacy_valid_jwt_abc');
    assert.equal(await mgr.getSecureUserId(), 'usr_real_123');
    assert.equal(vaultState.userId, 'usr_real_123');

    // Full sign-out calls DELETE /api/sessions/current and wipes every layer
    let revokeCalledWithBearer = '';
    nextFetchHandler = async (url, init) => {
      if (url.endsWith('/sessions/current') && init?.method === 'DELETE') {
        revokeCalledWithBearer = String(init.headers?.Authorization || '');
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    asyncMap.set('user_email', 'ankur@example.com');
    await mgr.performFullSignOut();

    assert.equal(revokeCalledWithBearer, 'Bearer legacy_valid_jwt_abc');
    assert.equal(await mgr.getSecureToken(), null);
    assert.equal(secureMap.size, 0);
    assert.equal(asyncMap.get('user_email'), undefined);
    assert.equal(vaultState.token, null);
    assert.ok(vaultState.clearCount >= 1);
    assert.equal(clearedLocationMem, true);
    assert.equal(signedOutGoogle, true);
    assert.equal(clearedQueryCache, true);

    // Case B: Revoked/invalid legacy token fails closed and purges AsyncStorage
    mgr.resetInMemorySessionCacheForTests();
    asyncMap.set('user_token', 'expired_legacy_jwt');
    nextFetchHandler = async () => new Response('Unauthorized', { status: 401 });
    const resInvalid = await mgr.migrateLegacySessionOnBoot();
    assert.equal(resInvalid.authenticated, false);
    assert.equal(resInvalid.reason, 'unauthorized');
    assert.equal(asyncMap.get('user_token'), undefined);
    assert.equal(await mgr.getSecureToken(), null);

    // Case C: Corrupted SecureStore resets cleanly without leaving plaintext fallback
    mgr.resetInMemorySessionCacheForTests();
    asyncMap.set('user_token', 'should_be_wiped_on_reset');
    throwOnSecureRead = true;
    const resCorrupt = await mgr.migrateLegacySessionOnBoot();
    assert.equal(resCorrupt.authenticated, false);
    assert.equal(resCorrupt.reason, 'secure_store_reset');
    assert.equal(asyncMap.get('user_token'), undefined);
  });

  it('GA-8: isSafeExternalUrl allows https: only and blocks dangerous schemes', () => {
    assert.equal(isSafeExternalUrl('https://lifeos.example.com/path?q=1'), true);
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('tel:+15551234'), false);
    assert.equal(isSafeExternalUrl('intent://foo#Intent;end'), false);
    assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalUrl('http://insecure.example.com'), false);
    assert.equal(isSafeExternalUrl('/relative/path'), false);
  });
});
