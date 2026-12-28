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
  buildSignInReturnUrl,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  resolveInternalReturnDestination,
} from '../returnPath.ts';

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

test('resolveInternalReturnDestination falls back to validated ?returnTo= query parameter when state.from is absent', () => {
  assert.equal(
    resolveInternalReturnDestination(
      undefined,
      '/app/map',
      '?returnTo=%2Fapp%2Fmap%3Ferf%3D12345%23zoning',
    ),
    '/app/map?erf=12345#zoning',
  );

  // location.state.from takes precedence over ?returnTo= when valid
  assert.deepEqual(
    resolveInternalReturnDestination(
      { pathname: '/app/parcel/999', search: '?tab=rates', hash: '#summary' },
      '/app/map',
      '?returnTo=%2Fapp%2Fmap%3Ferf%3D12345',
    ),
    { pathname: '/app/parcel/999', search: '?tab=rates', hash: '#summary' },
  );
});

test('resolveInternalReturnDestination rejects malicious ?returnTo= values and falls back to /app/map', () => {
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=%2F%2Fevil.com'),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=https%3A%2F%2Fevil.com'),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=%2F%5Cevil.com'),
    '/app/map',
  );
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=javascript%3Aalert(1)'),
    '/app/map',
  );
});

test('buildSignInReturnUrl preserves active pathname, search, and hash and rejects unsafe or sign-in paths', () => {
  assert.equal(
    buildSignInReturnUrl({ pathname: '/app/map', search: '?erf=12345', hash: '#zoning' }),
    '/sign-in?returnTo=%2Fapp%2Fmap%3Ferf%3D12345%23zoning',
  );
  assert.equal(buildSignInReturnUrl({ pathname: '/sign-in', search: '?foo=1', hash: '' }), '/sign-in');
  assert.equal(buildSignInReturnUrl({ pathname: '//evil.com', search: '', hash: '' }), '/sign-in');
});

test('isInviteJoinReturnDestination detects safe /join?invite= from ?returnTo= query fallback', () => {
  assert.equal(
    isInviteJoinReturnDestination(
      undefined,
      '?returnTo=%2Fjoin%3Finvite%3DINV-1234567890AB',
    ),
    true,
  );
  assert.equal(
    isInviteJoinReturnDestination(
      undefined,
      '?returnTo=%2F%2Fevil.com%2Fjoin%3Finvite%3DINV-1234567890AB',
    ),
    false,
  );
});
