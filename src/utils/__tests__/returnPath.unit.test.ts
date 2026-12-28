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
  buildAuthSwitchPath,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseSelectedPaidPlan,
  resolveAuthRedirectDestination,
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

test('parseSelectedPaidPlan accepts paid tiers and rejects free or unknown values', () => {
  assert.equal(parseSelectedPaidPlan('?plan=pro'), 'pro');
  assert.equal(parseSelectedPaidPlan('?plan=team'), 'team');
  assert.equal(parseSelectedPaidPlan('?plan=enterprise'), 'enterprise');
  assert.equal(parseSelectedPaidPlan('?plan=free'), null);
  assert.equal(parseSelectedPaidPlan('?plan=invalid'), null);
  assert.equal(parseSelectedPaidPlan(''), null);
});

test('resolveAuthRedirectDestination honors explicit from over ?plan= and falls back safely', () => {
  assert.equal(
    resolveAuthRedirectDestination(undefined, '?plan=team'),
    '/app/settings?tab=billing&plan=team',
  );
  assert.equal(
    resolveAuthRedirectDestination(undefined, '?plan=invalid'),
    '/app/map',
  );
  assert.equal(
    resolveAuthRedirectDestination(undefined, '?plan=free'),
    '/app/map',
  );
  // Explicit invite or internal deep link always takes precedence over ?plan=
  assert.deepEqual(
    resolveAuthRedirectDestination(
      { pathname: '/join', search: '?invite=INV-1234567890AB', hash: '' },
      '?plan=pro',
    ),
    { pathname: '/join', search: '?invite=INV-1234567890AB', hash: '' },
  );
  // Open-redirect attempts in from are ignored, falling back to valid ?plan= or /app/map
  assert.equal(
    resolveAuthRedirectDestination('//evil.example/steal', '?plan=pro'),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(
    resolveAuthRedirectDestination('https://evil.example/steal', '?plan=invalid'),
    '/app/map',
  );
});

test('buildAuthSwitchPath preserves valid paid ?plan= across sign-up/sign-in toggles', () => {
  assert.equal(buildAuthSwitchPath('/sign-in', '?plan=pro'), '/sign-in?plan=pro');
  assert.equal(buildAuthSwitchPath('/sign-up', '?plan=enterprise'), '/sign-up?plan=enterprise');
  assert.equal(buildAuthSwitchPath('/sign-in', '?plan=free'), '/sign-in');
  assert.equal(buildAuthSwitchPath('/sign-up', '?plan=invalid'), '/sign-up');
  assert.equal(buildAuthSwitchPath('/sign-in', ''), '/sign-in');
});
