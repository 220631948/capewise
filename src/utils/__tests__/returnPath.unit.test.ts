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
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseRequestedPaidPlan,
  resolveBillingPlanReturnPath,
  resolveInternalReturnDestination,
  resolvePostAuthDestination,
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

test('parseRequestedPaidPlan validates paid tiers and rejects free or unknown values', () => {
  assert.equal(parseRequestedPaidPlan('?plan=pro'), 'pro');
  assert.equal(parseRequestedPaidPlan('?plan=team'), 'team');
  assert.equal(parseRequestedPaidPlan('?plan=enterprise'), 'enterprise');
  assert.equal(parseRequestedPaidPlan('?plan=PRO'), 'pro');
  assert.equal(parseRequestedPaidPlan('?plan=free'), null);
  assert.equal(parseRequestedPaidPlan('?plan=invalid'), null);
  assert.equal(parseRequestedPaidPlan('?plan=//evil.com'), null);
  assert.equal(parseRequestedPaidPlan('?other=pro'), null);
  assert.equal(parseRequestedPaidPlan(''), null);
  assert.equal(parseRequestedPaidPlan(null), null);
  assert.equal(parseRequestedPaidPlan(undefined), null);
});

test('resolveBillingPlanReturnPath builds billing destination only for valid paid tiers', () => {
  assert.equal(resolveBillingPlanReturnPath('?plan=pro'), '/app/settings?tab=billing&plan=pro');
  assert.equal(resolveBillingPlanReturnPath('?plan=team'), '/app/settings?tab=billing&plan=team');
  assert.equal(
    resolveBillingPlanReturnPath('?plan=enterprise'),
    '/app/settings?tab=billing&plan=enterprise',
  );
  assert.equal(resolveBillingPlanReturnPath('?plan=free'), null);
  assert.equal(resolveBillingPlanReturnPath('?plan=unknown'), null);
});

test('resolvePostAuthDestination prioritizes safe location.state.from over ?plan= and falls back to /app/map', () => {
  // Explicit invite or deep-link path wins over ?plan=
  assert.deepEqual(
    resolvePostAuthDestination(
      { pathname: '/join', search: '?invite=INV-9999', hash: '' },
      '?plan=team',
    ),
    { pathname: '/join', search: '?invite=INV-9999', hash: '' },
  );
  assert.equal(
    resolvePostAuthDestination('/app/parcel/1029', '?plan=pro'),
    '/app/parcel/1029',
  );

  // Valid ?plan= routes to billing settings when no safe explicit return exists
  assert.equal(
    resolvePostAuthDestination(undefined, '?plan=pro'),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(
    resolvePostAuthDestination({ pathname: '//evil.com' }, '?plan=enterprise'),
    '/app/settings?tab=billing&plan=enterprise',
  );

  // Invalid or free ?plan= falls back to /app/map
  assert.equal(resolvePostAuthDestination(undefined, '?plan=free'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, '?plan=bogus'), '/app/map');
  assert.equal(resolvePostAuthDestination({ pathname: '//evil.com' }, '?plan=free'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, ''), '/app/map');
});
