/**
 * ============================================================
 * FILE: src/contexts/__tests__/authSessionLifecycle.unit.test.ts
 * PURPOSE:
 *   Unit and static contract tests verifying multi-tenant session isolation
 *   during authenticated UID switches, UID-locked Google Meet authorization,
 *   and guaranteed local cleanup when logout() encounters Firebase errors.
 *
 * RESPONSIBILITIES:
 *   - Verify isAuthenticatedUidSwitch detects uid-a -> uid-b transitions only
 *   - Verify purgeLocalSessionState clears map state, compare items, branding
 *     cache, and CapeWise storage keys while preserving vite-ui-theme
 *   - Verify runScopedMeetAccessRequest blocks setAuth when UID changes mid-flow
 *   - Verify AuthContext.tsx wires UID-switch cleanup in onIdTokenChanged,
 *     UID verification in requestGoogleMeetAccess, and try/finally in logout()
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting AuthContext multi-tenant session boundaries.
 *
 * KEY ELEMENTS:
 *   - isAuthenticatedUidSwitch
 *   - purgeLocalSessionState
 *   - runScopedMeetAccessRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/contexts/authSessionLifecycle, @/lib/capewiseStorage
 *   - @/services/branding/brandingCacheStore
 *
 * DATA FLOW:
 *   Input: synthetic storage stubs, UID transition fixtures, and AuthContext source
 *   Output: assertions on cleanup invocation, storage keys, and token isolation
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created unit test suite for UID-switch cleanup, Meet UID locking,
 *     and logout try/finally guarantees.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isAuthenticatedUidSwitch,
  purgeLocalSessionState,
  runScopedMeetAccessRequest,
} from '../authSessionLifecycle';
import { purgeCapewiseStorage } from '../../lib/capewiseStorage';
import {
  getBrandingCacheEntry,
  invalidateTenantBrandingCache,
  setBrandingCacheEntry,
} from '../../services/branding/brandingCacheStore';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('authSessionLifecycle', () => {
  it('detects direct authenticated UID switches without flagging initial sign-in or sign-out', () => {
    assert.equal(isAuthenticatedUidSwitch('uid-tenant-a', 'uid-tenant-b'), true);
    assert.equal(isAuthenticatedUidSwitch('uid-tenant-a', 'uid-tenant-a'), false);
    assert.equal(isAuthenticatedUidSwitch(null, 'uid-tenant-a'), false);
    assert.equal(isAuthenticatedUidSwitch('uid-tenant-a', null), false);
    assert.equal(isAuthenticatedUidSwitch(null, null), false);
    assert.equal(isAuthenticatedUidSwitch(undefined, 'uid-tenant-a'), false);
  });

  it('purges map local state, compare items, branding cache, and CapeWise storage while preserving vite-ui-theme', () => {
    let mapCleared = 0;
    let compareCleared = 0;
    let brandingCleared = 0;

    setBrandingCacheEntry({
      sessionKey: 'uid-tenant-a:tenant-a:none',
      branding: {
        organizationName: 'Tenant A',
        logoUrl: null,
        primaryColor: '#0e98d9',
        footerText: null,
        watermarkText: null,
      } as never,
      fetchedAt: Date.now(),
    });
    assert.ok(getBrandingCacheEntry('uid-tenant-a:tenant-a:none'));

    const local = createMemoryStorage({
      capewise_dev_user: '{"uid":"legacy"}',
      capewise_cached_claims: '{"tenantId":"tenant-a"}',
      capewise_last_token_refresh: '123456',
      capewise_map_session: '{"zoom":15}',
      'capewise.workspace': '{"draft":true}',
      'vite-ui-theme': 'dark',
    });
    const session = createMemoryStorage({
      capewise_recent_search: 'Sea Point',
      non_capewise_flag: 'keep',
    });

    purgeLocalSessionState({
      clearAllMapLocalState: () => {
        mapCleared += 1;
      },
      clearPersistedCompareItems: () => {
        compareCleared += 1;
      },
      invalidateTenantBrandingCache: () => {
        brandingCleared += 1;
        invalidateTenantBrandingCache();
      },
      purgeCapewiseStorage,
      getLocalStorage: () => local,
      getSessionStorage: () => session,
    });

    assert.equal(mapCleared, 1);
    assert.equal(compareCleared, 1);
    assert.equal(brandingCleared, 1);
    assert.equal(getBrandingCacheEntry('uid-tenant-a:tenant-a:none'), null);

    assert.equal(local.getItem('capewise_dev_user'), null);
    assert.equal(local.getItem('capewise_cached_claims'), null);
    assert.equal(local.getItem('capewise_last_token_refresh'), null);
    assert.equal(local.getItem('capewise_map_session'), null);
    assert.equal(local.getItem('capewise.workspace'), null);
    assert.equal(local.getItem('vite-ui-theme'), 'dark');
    assert.equal(session.getItem('capewise_recent_search'), null);
    assert.equal(session.getItem('non_capewise_flag'), 'keep');
  });

  it('tolerates SecurityError on restricted browser storage during purgeLocalSessionState', () => {
    let mapCleared = 0;
    let compareCleared = 0;
    let brandingCleared = 0;

    assert.doesNotThrow(() => {
      purgeLocalSessionState({
        clearAllMapLocalState: () => {
          mapCleared += 1;
        },
        clearPersistedCompareItems: () => {
          compareCleared += 1;
        },
        invalidateTenantBrandingCache: () => {
          brandingCleared += 1;
        },
        purgeCapewiseStorage,
        getLocalStorage: () => {
          throw new Error('SecurityError');
        },
        getSessionStorage: () => {
          throw new Error('SecurityError');
        },
      });
    });

    assert.equal(mapCleared, 1);
    assert.equal(compareCleared, 1);
    assert.equal(brandingCleared, 1);
  });

  it('applies Meet token only when active Firebase UID and userRef UID still match the starting UID', async () => {
    const appliedTokens: Array<string | null> = [];

    const okToken = await runScopedMeetAccessRequest({
      getRefUid: () => 'uid-tenant-a',
      getAuthUid: () => 'uid-tenant-a',
      requestMeetToken: async () => 'mock-meet-token-a',
      applyToken: (token) => {
        appliedTokens.push(token);
      },
    });
    assert.equal(okToken, 'mock-meet-token-a');
    assert.deepEqual(appliedTokens, ['mock-meet-token-a']);

    // Signed-out caller is rejected before requesting Meet access
    let meetRequested = false;
    await assert.rejects(
      () =>
        runScopedMeetAccessRequest({
          getRefUid: () => null,
          getAuthUid: () => null,
          requestMeetToken: async () => {
            meetRequested = true;
            return 'should-not-run';
          },
          applyToken: (token) => {
            appliedTokens.push(token);
          },
        }),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, 'auth/no-current-user');
        return true;
      }
    );
    assert.equal(meetRequested, false);

    // Mid-request UID switch blocks setAuth/applyToken
    let authUid = 'uid-tenant-a';
    await assert.rejects(
      () =>
        runScopedMeetAccessRequest({
          getRefUid: () => 'uid-tenant-a',
          getAuthUid: () => authUid,
          requestMeetToken: async () => {
            authUid = 'uid-tenant-b';
            return 'mock-meet-token-b';
          },
          applyToken: (token) => {
            appliedTokens.push(token);
          },
        }),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, 'auth/user-mismatch');
        return true;
      }
    );

    assert.deepEqual(appliedTokens, ['mock-meet-token-a']);
  });

  it('wires UID-switch cleanup, Meet UID verification, and logout try/finally cleanup in AuthContext.tsx', () => {
    const authSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
      'utf8'
    );

    // 1. onIdTokenChanged purges tenant state on authenticated UID switches
    const onIdStart = authSrc.indexOf('const unsubscribe = onIdTokenChanged(');
    const onIdEnd = authSrc.indexOf('refreshCustomClaims = async () =>');
    assert.ok(onIdStart > -1 && onIdEnd > onIdStart, 'onIdTokenChanged block must exist');
    const onIdBody = authSrc.slice(onIdStart, onIdEnd);
    assert.match(onIdBody, /isAuthenticatedUidSwitch\(/);
    assert.match(onIdBody, /purgeLocalSessionState\(/);
    assert.match(onIdBody, /clearAllMapLocalState/);
    assert.match(onIdBody, /clearPersistedCompareItems/);
    assert.match(onIdBody, /invalidateTenantBrandingCache/);
    assert.match(onIdBody, /purgeCapewiseStorage/);
    assert.match(onIdBody, /clearCachedGoogleAccessToken\(\)/);

    // 2. requestGoogleMeetAccess verifies active UID before calling setAuth
    const meetStart = authSrc.indexOf('const requestGoogleMeetAccess = useCallback(');
    const meetEnd = authSrc.indexOf('const signUpWithEmail = useCallback(');
    assert.ok(meetStart > -1 && meetEnd > meetStart, 'requestGoogleMeetAccess block must exist');
    const meetBody = authSrc.slice(meetStart, meetEnd);
    assert.match(meetBody, /runScopedMeetAccessRequest\(/);
    assert.match(meetBody, /userRef\.current\.uid === auth\.currentUser\?\.uid/);

    // 3. logout() wraps loadFirebaseModule() + signOutUser() in try/finally
    const logoutStart = authSrc.indexOf('const logout = useCallback(async () => {');
    const logoutEnd = authSrc.indexOf('const role = useMemo(');
    assert.ok(logoutStart > -1 && logoutEnd > logoutStart, 'logout block must exist');
    const logoutBody = authSrc.slice(logoutStart, logoutEnd);
    assert.match(
      logoutBody,
      /try\s*\{[\s\S]*loadFirebaseModule\(\)[\s\S]*signOutUser\(activeGoogleToken\)[\s\S]*\}\s*finally\s*\{[\s\S]*invalidateTenantBrandingCache\(\)[\s\S]*userRef\.current = null;[\s\S]*claimsRef\.current = null;[\s\S]*googleAccessTokenRef\.current = null;[\s\S]*useAppStore\.getState\(\)\.logout\(\);[\s\S]*\}/
    );
  });
});
