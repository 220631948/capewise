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
  buildAuthSwitchTo,
  buildAuthUrl,
  formatReturnLocation,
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
  assert.equal(
    isInviteJoinReturnDestination(null, '?returnTo=%2Fjoin%3Finvite%3DINV-987654'),
    true,
  );
});

test('resolveInternalReturnDestination reads validated returnTo query param when location.state.from is absent', () => {
  assert.equal(
    resolveInternalReturnDestination(
      undefined,
      '/app/map',
      '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26plan%3Dpro&plan=pro',
    ),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(
    resolveInternalReturnDestination(
      null,
      '/app/map',
      '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029%23planning',
    ),
    '/app/map?erf=1029#planning',
  );
});

test('resolveInternalReturnDestination prefers valid location.state.from over returnTo query param', () => {
  assert.deepEqual(
    resolveInternalReturnDestination(
      { pathname: '/app/parcel/42', search: '?tab=planning', hash: '' },
      '/app/map',
      '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling',
    ),
    { pathname: '/app/parcel/42', search: '?tab=planning', hash: '' },
  );
});

test('resolveInternalReturnDestination rejects unsafe returnTo query params and falls back to /app/map', () => {
  assert.equal(
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=%2F%2Fevil.com%2Fphish'),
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
    resolveInternalReturnDestination(undefined, '/app/map', '?returnTo=%2Fapp%2F%2Fevil'),
    '/app/map',
  );
});

test('buildAuthUrl and formatReturnLocation preserve valid internal destinations and block unsafe or auth-loop targets', () => {
  assert.equal(
    formatReturnLocation({ pathname: '/app/map', search: '?erf=1029', hash: '#planning' }),
    '/app/map?erf=1029#planning',
  );
  assert.equal(formatReturnLocation('/sign-in?foo=1'), null);
  assert.equal(formatReturnLocation('//evil.com'), null);

  const signUpUrl = buildAuthUrl('/sign-up', '/app/settings?tab=billing&plan=team', { plan: 'team' });
  const parsed = new URL(signUpUrl, 'http://localhost');
  assert.equal(parsed.pathname, '/sign-up');
  assert.equal(parsed.searchParams.get('returnTo'), '/app/settings?tab=billing&plan=team');
  assert.equal(parsed.searchParams.get('plan'), 'team');

  assert.equal(buildAuthUrl('/sign-in', '//evil.com'), '/sign-in');
});

test('buildAuthSwitchTo preserves safe returnTo and extra params while stripping unsafe returnTo', () => {
  const switched = buildAuthSwitchTo(
    '/sign-in',
    '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26plan%3Dpro&plan=pro',
  );
  const parsed = new URL(switched, 'http://localhost');
  assert.equal(parsed.pathname, '/sign-in');
  assert.equal(parsed.searchParams.get('returnTo'), '/app/settings?tab=billing&plan=pro');
  assert.equal(parsed.searchParams.get('plan'), 'pro');

  const stripped = buildAuthSwitchTo('/sign-up', '?returnTo=%2F%2Fevil.com&tenantId=t1');
  const parsedStripped = new URL(stripped, 'http://localhost');
  assert.equal(parsedStripped.pathname, '/sign-up');
  assert.equal(parsedStripped.searchParams.get('returnTo'), null);
  assert.equal(parsedStripped.searchParams.get('tenantId'), 't1');
});
