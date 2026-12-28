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
  buildAuthUrlWithReturnTo,
  formatInternalReturnPath,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseReturnToParam,
  resolveAuthReturnDestination,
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

test('formatInternalReturnPath and parseReturnToParam validate internal paths and reject open redirects', () => {
  assert.equal(
    formatInternalReturnPath({ pathname: '/rates', search: '?val=3500000&cat=commercial', hash: '' }),
    '/rates?val=3500000&cat=commercial',
  );
  assert.equal(formatInternalReturnPath('//evil.example/rates'), null);
  assert.equal(formatInternalReturnPath('https://evil.example/rates'), null);
  assert.equal(formatInternalReturnPath('/\\evil.example'), null);

  assert.equal(
    parseReturnToParam(`?returnTo=${encodeURIComponent('/rates?val=2500000&cat=residential')}`),
    '/rates?val=2500000&cat=residential',
  );
  assert.equal(parseReturnToParam(`?returnTo=${encodeURIComponent('//evil.example/phish')}`), null);
  assert.equal(parseReturnToParam(`?returnTo=${encodeURIComponent('https://evil.example')}`), null);
  assert.equal(parseReturnToParam(`?returnTo=${encodeURIComponent('/\\evil.example')}`), null);
  assert.equal(parseReturnToParam(''), null);
});

test('buildAuthUrlWithReturnTo encodes return paths and avoids nesting auth routes', () => {
  assert.equal(
    buildAuthUrlWithReturnTo('/sign-in', { pathname: '/rates', search: '?val=4000000&cat=commercial' }),
    `/sign-in?returnTo=${encodeURIComponent('/rates?val=4000000&cat=commercial')}`,
  );
  assert.equal(
    buildAuthUrlWithReturnTo('/sign-up', {
      pathname: '/sign-in',
      search: `?returnTo=${encodeURIComponent('/rates?val=4000000&cat=commercial')}`,
    }),
    `/sign-up?returnTo=${encodeURIComponent('/rates?val=4000000&cat=commercial')}`,
  );
  assert.equal(buildAuthUrlWithReturnTo('/sign-up', { pathname: '/sign-in', search: '' }), '/sign-up');
  assert.equal(buildAuthUrlWithReturnTo('/sign-in', '//evil.example'), '/sign-in');
});

test('resolveAuthReturnDestination prefers location.state.from, falls back to ?returnTo=, then /app/map', () => {
  assert.deepEqual(
    resolveAuthReturnDestination(
      { pathname: '/app/deals', search: '?view=table', hash: '' },
      `?returnTo=${encodeURIComponent('/rates?val=3000000')}`,
    ),
    { pathname: '/app/deals', search: '?view=table', hash: '' },
  );
  assert.equal(
    resolveAuthReturnDestination(undefined, `?returnTo=${encodeURIComponent('/rates?val=3000000&cat=commercial')}`),
    '/rates?val=3000000&cat=commercial',
  );
  assert.equal(
    resolveAuthReturnDestination(
      { pathname: '//evil.example' },
      `?returnTo=${encodeURIComponent('/rates')}`,
    ),
    '/rates',
  );
  assert.equal(
    resolveAuthReturnDestination(undefined, `?returnTo=${encodeURIComponent('https://evil.example')}`),
    '/app/map',
  );
  assert.equal(resolveAuthReturnDestination(undefined, ''), '/app/map');
});
