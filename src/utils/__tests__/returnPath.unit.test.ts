/**
 * ============================================================
 * FILE: src/utils/__tests__/returnPath.unit.test.ts
 * PURPOSE:
 *   Unit tests for safe internal return-path validation and resolution
 *   (src/utils/returnPath.ts) shared by SignInPage, SignUpPage, and
 *   RegisterTenantPage.
 *
 * RESPONSIBILITIES:
 *   - Verify full pathname, search, and hash restoration for valid internal deep links
 *   - Verify open-redirect vectors (//evil.com, https://..., backslashes) fall back safely
 *   - Verify missing or malformed state falls back to /app/map
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test.
 *
 * KEY ELEMENTS:
 *   - isSafeInternalPath
 *   - resolveInternalReturnDestination
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../returnPath.ts
 *
 * DATA FLOW:
 *   Input: candidate location.state.from objects and strings
 *   Output: TAP assertions on resolved navigation targets
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created unit tests for return-path helper.
 *
 * AI AGENT NOTES:
 *   - Keep open-redirect test vectors comprehensive.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStoredReturnDestination,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  persistReturnDestination,
  readStoredReturnDestination,
  resolveInternalReturnDestination,
  RETURN_PATH_STORAGE_KEY,
} from '../returnPath.ts';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

test('isSafeInternalPath accepts single-slash internal paths and rejects open redirects', () => {
  assert.equal(isSafeInternalPath('/app/parcel/12345'), true);
  assert.equal(isSafeInternalPath('/register-tenant'), true);
  assert.equal(isSafeInternalPath('//evil.example/phish'), false);
  assert.equal(isSafeInternalPath('https://evil.example/app/map'), false);
  assert.equal(isSafeInternalPath('/\\evil.example'), false);
  assert.equal(isSafeInternalPath('javascript:alert(1)'), false);
  assert.equal(isSafeInternalPath('app/map'), false);
  assert.equal(isSafeInternalPath(null), false);
  assert.equal(isSafeInternalPath(undefined), false);
});

test('resolveInternalReturnDestination preserves pathname, search, and hash for deep links', () => {
  const result = resolveInternalReturnDestination({
    pathname: '/app/parcel/12345',
    search: '?erf=987&tab=details',
    hash: '#zoning',
  });

  assert.deepEqual(result, {
    pathname: '/app/parcel/12345',
    search: '?erf=987&tab=details',
    hash: '#zoning',
  });
});

test('resolveInternalReturnDestination normalizes missing search and hash to empty strings', () => {
  const result = resolveInternalReturnDestination({
    pathname: '/app/watchlists',
  });

  assert.deepEqual(result, {
    pathname: '/app/watchlists',
    search: '',
    hash: '',
  });
});

test('resolveInternalReturnDestination rejects open-redirect objects and falls back to /app/map', () => {
  assert.equal(
    resolveInternalReturnDestination({ pathname: '//evil.com', search: '?x=1', hash: '#y' }),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination({ pathname: '/\\evil.com' }),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination('https://evil.com/steal'),
    '/app/map',
  );
  assert.equal(resolveInternalReturnDestination(undefined), '/app/map');
  assert.equal(resolveInternalReturnDestination(null), '/app/map');
});

test('resolveInternalReturnDestination accepts safe string return paths', () => {
  assert.equal(resolveInternalReturnDestination('/app/projects'), '/app/projects');
});

test('isInviteJoinReturnDestination detects safe /join?invite= targets and rejects open redirects', () => {
  assert.equal(
    isInviteJoinReturnDestination({ pathname: '/join', search: '?invite=INV-1234567890AB', hash: '' }),
    true,
  );
  assert.equal(
    isInviteJoinReturnDestination('/join?invite=INV-1234567890AB'),
    true,
  );
  assert.equal(
    isInviteJoinReturnDestination({ pathname: '/join', search: '' }),
    false,
  );
  assert.equal(
    isInviteJoinReturnDestination({ pathname: '/join', search: '?invite=   ' }),
    false,
  );
  assert.equal(
    isInviteJoinReturnDestination({ pathname: '/app/map', search: '?invite=INV-1234567890AB' }),
    false,
  );
  assert.equal(
    isInviteJoinReturnDestination('//evil.com/join?invite=INV-1234567890AB'),
    false,
  );
  assert.equal(
    isInviteJoinReturnDestination({ pathname: '/\\evil.com/join', search: '?invite=INV-1234567890AB' }),
    false,
  );
  assert.equal(isInviteJoinReturnDestination(null), false);
});

test('resolveInternalReturnDestination falls back to safe ?returnTo= query parameter and blocks open redirects', () => {
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', {
      search: '?returnTo=%2Frates%3Fval%3D3000000',
      storage: createMemoryStorage(),
    }),
    '/rates?val=3000000',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', {
      search: '?returnTo=//evil.example/phish',
      storage: createMemoryStorage(),
    }),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', {
      search: '?returnTo=/\\evil.example',
      storage: createMemoryStorage(),
    }),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', {
      search: '?returnTo=https://evil.example',
      storage: createMemoryStorage(),
    }),
    '/app/map',
  );
});

test('persistReturnDestination, readStoredReturnDestination, and clearStoredReturnDestination preserve reload fallback safely', () => {
  const storage = createMemoryStorage();

  // Persist a structured location object (e.g. from PublicLayout Link state)
  const persisted = persistReturnDestination(
    { pathname: '/rates', search: '?cat=commercial', hash: '#summary' },
    storage,
  );
  assert.equal(persisted, '/rates?cat=commercial#summary');
  assert.equal(storage.getItem(RETURN_PATH_STORAGE_KEY), '/rates?cat=commercial#summary');
  assert.equal(readStoredReturnDestination(storage), '/rates?cat=commercial#summary');

  // Simulate reload where location.state?.from is lost
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', { storage }),
    '/rates?cat=commercial#summary',
  );

  // Explicit state takes precedence over sessionStorage
  assert.deepEqual(
    resolveInternalReturnDestination({ pathname: '/app/deals', search: '', hash: '' }, '/app/map', {
      storage,
    }),
    { pathname: '/app/deals', search: '', hash: '' },
  );

  // Clear after redirect
  clearStoredReturnDestination(storage);
  assert.equal(readStoredReturnDestination(storage), null);
  assert.equal(resolveInternalReturnDestination(undefined, '/app/map', { storage }), '/app/map');
});

test('sessionStorage fallback rejects tampered open-redirect values and auth-route loops', () => {
  const storage = createMemoryStorage();

  // Never persist auth routes or open redirects
  assert.equal(persistReturnDestination('/sign-in', storage), null);
  assert.equal(persistReturnDestination('/sign-up', storage), null);
  assert.equal(persistReturnDestination('//evil.com/steal', storage), null);
  assert.equal(persistReturnDestination('/\\evil.com', storage), null);

  // Tampered storage value must be ignored
  storage.setItem(RETURN_PATH_STORAGE_KEY, '//evil.com/phish');
  assert.equal(readStoredReturnDestination(storage), null);
  assert.equal(resolveInternalReturnDestination(undefined, '/app/map', { storage }), '/app/map');

  storage.setItem(RETURN_PATH_STORAGE_KEY, '/\\evil.com');
  assert.equal(readStoredReturnDestination(storage), null);
  assert.equal(resolveInternalReturnDestination(undefined, '/app/map', { storage }), '/app/map');
});

test('isInviteJoinReturnDestination supports ?returnTo= and sessionStorage reload fallback', () => {
  const storage = createMemoryStorage();
  persistReturnDestination('/join?invite=INV-RELOAD-99', storage);
  assert.equal(isInviteJoinReturnDestination(undefined, { storage }), true);
  assert.equal(
    isInviteJoinReturnDestination(undefined, {
      search: '?returnTo=%2Fjoin%3Finvite%3DINV-QUERY-88',
      storage: createMemoryStorage(),
    }),
    true,
  );
});
