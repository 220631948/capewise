/**
 * ============================================================
 * FILE: src/utils/__tests__/authReturnContext.unit.test.ts
 * PURPOSE:
 *   Unit tests for session-scoped auth return context persistence,
 *   validation, TTL expiration, route-state allowlisting, byte-cap
 *   enforcement, consume-once semantics, and storage-unavailable fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify save, peek, consume-once, and clear lifecycle in sessionStorage
 *   - Verify 15-minute TTL expiration and malformed JSON recovery
 *   - Verify open-redirect and auth-route (/sign-in, /signin, /login,
 *     /sign-up, /signup, /register-tenant) rejection
 *   - Verify routeState allowlist, geometry stripping, and byte-cap bounds
 *   - Verify safe degradation to location.state.from and ?plan= when
 *     sessionStorage is unavailable or throws quota errors
 *   - Verify isPendingInviteJoinFlow works across router state and sessionStorage
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test.
 *
 * KEY ELEMENTS:
 *   - saveAuthReturnContext, peekAuthReturnContext, consumeAuthReturnContext, clearAuthReturnContext
 *   - sanitizeRouteState, resolvePostAuthNavigation, isPendingInviteJoinFlow
 *   - isAuthRoutePath, isSafePostAuthReturnPath
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../authReturnContext.ts, ../returnPath.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for sessionStorage auth return context.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_RETURN_CONTEXT_STORAGE_KEY,
  AUTH_RETURN_CONTEXT_TTL_MS,
  AUTH_RETURN_ROUTE_STATE_MAX_BYTES,
  clearAuthReturnContext,
  consumeAuthReturnContext,
  isPendingInviteJoinFlow,
  peekAuthReturnContext,
  resolvePostAuthNavigation,
  sanitizeRouteState,
  saveAuthReturnContext,
} from '../authReturnContext.ts';
import {
  isAuthRoutePath,
  isSafePostAuthReturnPath,
  resolvePostAuthDestination,
} from '../returnPath.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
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

function createThrowingStorage(): Storage {
  return {
    length: 0,
    clear() {
      throw new Error('Storage disabled');
    },
    getItem() {
      throw new Error('Storage disabled');
    },
    key() {
      throw new Error('Storage disabled');
    },
    removeItem() {
      throw new Error('Storage disabled');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
}

test('isAuthRoutePath identifies all canonical and legacy auth/onboarding routes', () => {
  for (const authRoute of [
    '/sign-in',
    '/signin',
    '/login',
    '/sign-up',
    '/signup',
    '/register-tenant',
    '/SIGN-IN/',
    '/sign-in?plan=pro#form',
  ]) {
    assert.equal(isAuthRoutePath(authRoute), true, `Expected ${authRoute} to be treated as auth route`);
    assert.equal(isSafePostAuthReturnPath(authRoute), false);
  }

  assert.equal(isAuthRoutePath('/app/planning'), false);
  assert.equal(isSafePostAuthReturnPath('/app/planning'), true);
  assert.equal(isSafePostAuthReturnPath('//evil.com/app/planning'), false);
});

test('resolvePostAuthDestination rejects auth-loop routes and falls back to ?plan= or /app/map', () => {
  assert.equal(
    resolvePostAuthDestination({ pathname: '/sign-in', search: '', hash: '' }, '?plan=pro'),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(resolvePostAuthDestination('/login', ''), '/app/map');
  assert.equal(resolvePostAuthDestination('/register-tenant', ''), '/app/map');
});

test('save, peek, and consumeAuthReturnContext preserve full URL and selectedErf with consume-once semantics', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;
  const selectedErf = {
    id: 'C01600070000102900000',
    erfNumber: '1029',
    address: '12 Main Rd, Claremont',
    suburb: 'Claremont',
    center: { lng: 18.465, lat: -33.985 },
  };

  const saved = saveAuthReturnContext(
    {
      pathname: '/app/planning',
      search: '?suburb=Claremont',
      hash: '#studio',
      state: { selectedErf, ignoredSecretToken: 'do-not-store' },
    },
    { now, storage },
  );
  assert.equal(saved, true);

  // Peek does not clear the snapshot
  const peeked = peekAuthReturnContext({ now: now + 5_000, storage });
  assert.deepEqual(peeked, {
    pathname: '/app/planning',
    search: '?suburb=Claremont',
    hash: '#studio',
    routeState: { selectedErf },
    createdAt: now,
  });

  // Consume returns the snapshot and atomically clears it
  const consumed = consumeAuthReturnContext({ now: now + 10_000, storage });
  assert.deepEqual(consumed, peeked);
  assert.equal(peekAuthReturnContext({ now: now + 10_001, storage }), null);
  assert.equal(storage.getItem(AUTH_RETURN_CONTEXT_STORAGE_KEY), null);
});

test('expired snapshots older than TTL are discarded and cleared', () => {
  const storage = createMemoryStorage();
  const createdAt = 1_700_000_000_000;

  saveAuthReturnContext('/app/planning?erf=1029', { now: createdAt, storage });
  assert.ok(peekAuthReturnContext({ now: createdAt + AUTH_RETURN_CONTEXT_TTL_MS, storage }));

  const expired = peekAuthReturnContext({
    now: createdAt + AUTH_RETURN_CONTEXT_TTL_MS + 1,
    storage,
  });
  assert.equal(expired, null);
  assert.equal(storage.getItem(AUTH_RETURN_CONTEXT_STORAGE_KEY), null);
});

test('malformed JSON, external URLs, and auth-loop entries in sessionStorage are discarded safely', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;

  storage.setItem(AUTH_RETURN_CONTEXT_STORAGE_KEY, '{not-valid-json');
  assert.equal(peekAuthReturnContext({ now, storage }), null);
  assert.equal(storage.getItem(AUTH_RETURN_CONTEXT_STORAGE_KEY), null);

  storage.setItem(
    AUTH_RETURN_CONTEXT_STORAGE_KEY,
    JSON.stringify({ pathname: '//evil.example/phish', search: '', hash: '', createdAt: now }),
  );
  assert.equal(peekAuthReturnContext({ now, storage }), null);
  assert.equal(storage.getItem(AUTH_RETURN_CONTEXT_STORAGE_KEY), null);

  storage.setItem(
    AUTH_RETURN_CONTEXT_STORAGE_KEY,
    JSON.stringify({ pathname: '/sign-in', search: '', hash: '', createdAt: now }),
  );
  assert.equal(peekAuthReturnContext({ now, storage }), null);

  // Saving an auth route does not clobber an existing valid snapshot
  saveAuthReturnContext('/app/planning', { now, storage });
  assert.equal(saveAuthReturnContext('/sign-in', { now, storage }), false);
  assert.equal(saveAuthReturnContext('/register-tenant', { now, storage }), false);
  assert.equal(peekAuthReturnContext({ now, storage })?.pathname, '/app/planning');
});

test('sanitizeRouteState strips non-allowlisted keys, nested geometries, and oversized payloads', () => {
  const sanitized = sanitizeRouteState({
    selectedErf: {
      id: 'erf-1',
      erfNumber: '1029',
      geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9]]] },
      suburb: 'Claremont',
    },
    drawerTab: 'planning',
    authBearer: 'secret-value',
    nonSerializableFn: () => {},
  });

  assert.deepEqual(sanitized, {
    selectedErf: {
      id: 'erf-1',
      erfNumber: '1029',
      suburb: 'Claremont',
    },
    drawerTab: 'planning',
  });

  const hugeString = 'x'.repeat(AUTH_RETURN_ROUTE_STATE_MAX_BYTES + 100);
  assert.equal(
    sanitizeRouteState({ selectedErf: { id: 'erf-1', address: hugeString } }),
    undefined,
  );
});

test('resolvePostAuthNavigation degrades safely when storage throws or is unavailable', () => {
  const brokenStorage = createThrowingStorage();
  const selectedErf = { id: 'erf-42', erfNumber: '42', suburb: 'Sea Point' };

  assert.equal(
    saveAuthReturnContext(
      { pathname: '/app/planning', search: '', hash: '', state: { selectedErf } },
      { storage: brokenStorage },
    ),
    false,
  );

  // Falls back to router location.state.from (including routeState!)
  const fromFallback = resolvePostAuthNavigation({
    from: { pathname: '/app/planning', search: '?view=mcda', hash: '', state: { selectedErf } },
    search: '?plan=pro',
    consume: true,
    storage: brokenStorage,
  });
  assert.deepEqual(fromFallback, {
    to: { pathname: '/app/planning', search: '?view=mcda', hash: '' },
    state: { selectedErf },
  });

  // Falls back to ?plan= when no valid from exists
  const planFallback = resolvePostAuthNavigation({
    from: { pathname: '/sign-in' },
    search: '?plan=team',
    consume: true,
    storage: brokenStorage,
  });
  assert.deepEqual(planFallback, {
    to: '/app/settings?tab=billing&plan=team',
  });

  // Falls back to /app/map when neither snapshot, from, nor valid ?plan= exists
  const defaultFallback = resolvePostAuthNavigation({
    search: '?plan=free',
    consume: true,
    storage: brokenStorage,
  });
  assert.deepEqual(defaultFallback, { to: '/app/map' });
});

test('isPendingInviteJoinFlow detects /join?invite= from both location.state.from and sessionStorage', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;

  assert.equal(
    isPendingInviteJoinFlow({ pathname: '/join', search: '?invite=INV-1234', hash: '' }, { now, storage }),
    true,
  );

  saveAuthReturnContext('/join?invite=INV-5678', { now, storage });
  assert.equal(isPendingInviteJoinFlow(undefined, { now, storage }), true);
  // Peeking for invite flow must not consume the snapshot
  assert.equal(peekAuthReturnContext({ now, storage })?.pathname, '/join');

  clearAuthReturnContext({ storage });
  assert.equal(isPendingInviteJoinFlow(undefined, { now, storage }), false);
});
