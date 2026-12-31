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
 *   - 2026-12-31: Added unit tests for resolvePostAuthNavigation (from.state forwarding,
 *     omission on fallback/rejected targets, open-redirect guards) and isExcludedReturnPath.
 *   - 2026-12-21: Created unit tests for return-path helper.
 *
 * AI AGENT NOTES:
 *   - Keep open-redirect test vectors comprehensive.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthRouteUrl,
  isExcludedReturnPath,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseRequestedPaidPlan,
  parseReturnToParam,
  resolveBillingPlanReturnPath,
  resolveDefaultPlanForUpgradeSource,
  resolveInternalReturnDestination,
  resolvePostAuthDestination,
  resolvePostAuthNavigation,
  resolveUpgradeSourceMeta,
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

test('parseReturnToParam validates internal returnTo paths and rejects open redirects or auth loops', () => {
  assert.equal(
    parseReturnToParam('?returnTo=%2Fapp%2Fmap%3Ferf%3D1029%23planning'),
    '/app/map?erf=1029#planning',
  );
  assert.equal(parseReturnToParam('?returnTo=https%3A%2F%2Fevil.com%2Fphish'), null);
  assert.equal(parseReturnToParam('?returnTo=%2F%2Fevil.com%2Fphish'), null);
  assert.equal(parseReturnToParam('?returnTo=%2F%5Cevil.com'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsign-in%3Fplan%3Dpro'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsign-up'), null);
  assert.equal(parseReturnToParam(''), null);
});

test('resolvePostAuthDestination uses validated returnTo query param and rejects external URLs', () => {
  assert.equal(
    resolvePostAuthDestination(
      undefined,
      '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26erf%3D1029%26source%3Dsectional-units&plan=pro',
    ),
    '/app/settings?tab=billing&erf=1029&source=sectional-units',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029'),
    '/app/map?erf=1029',
  );
  // External returnTo is rejected and falls back to /app/map when no valid plan exists
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=https%3A%2F%2Fevil.com%2Fsteal'),
    '/app/map',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=%2F%2Fevil.com%2Fsteal'),
    '/app/map',
  );
  // Router state.from still takes precedence over query returnTo
  assert.deepEqual(
    resolvePostAuthDestination(
      { pathname: '/app/map', search: '?erf=555', hash: '' },
      '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029',
    ),
    { pathname: '/app/map', search: '?erf=555', hash: '' },
  );
});

test('buildAuthRouteUrl builds canonical /sign-in and /sign-up URLs with validated params', () => {
  assert.equal(
    buildAuthRouteUrl('/sign-in', {
      returnTo: { pathname: '/app/map', search: '?erf=1029', hash: '#planning' },
    }),
    '/sign-in?returnTo=%2Fapp%2Fmap%3Ferf%3D1029%23planning',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      returnTo: '/app/settings?tab=billing&erf=1029&source=sectional-units',
      plan: 'pro',
      erf: '1029',
      source: 'sectional-units',
    }),
    '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26erf%3D1029%26source%3Dsectional-units&plan=pro&erf=1029&source=sectional-units',
  );
  // Unsafe returnTo and invalid plan are stripped
  assert.equal(
    buildAuthRouteUrl('/sign-in', {
      returnTo: 'https://evil.com/phish',
      plan: 'free',
    }),
    '/sign-in',
  );
  // Self-referencing auth routes are omitted to prevent loops
  assert.equal(
    buildAuthRouteUrl('/sign-in', {
      returnTo: { pathname: '/sign-in', search: '?foo=1', hash: '' },
    }),
    '/sign-in',
  );
});

test('resolveUpgradeSourceMeta and resolveDefaultPlanForUpgradeSource map known paywall sources', () => {
  assert.deepEqual(resolveUpgradeSourceMeta('sectional-units'), {
    defaultPlan: 'pro',
    label: 'Sectional Units Roster',
  });
  assert.equal(resolveDefaultPlanForUpgradeSource('solar_sealed_report'), 'pro');
  assert.equal(resolveDefaultPlanForUpgradeSource('commercial_checkout'), 'pro');
  assert.deepEqual(resolveUpgradeSourceMeta('acquisition_radar'), {
    defaultPlan: 'pro',
    label: 'Acquisition & Disposal Radar',
  });
  assert.equal(resolveDefaultPlanForUpgradeSource('acquisition_radar'), 'pro');
  assert.equal(resolveDefaultPlanForUpgradeSource('unknown_source'), null);
  assert.equal(resolveDefaultPlanForUpgradeSource(null), null);
});

test('isExcludedReturnPath detects canonical auth routes and legacy aliases with query/hash', () => {
  assert.equal(isExcludedReturnPath('/sign-in'), true);
  assert.equal(isExcludedReturnPath('/sign-up?returnTo=%2Frates'), true);
  assert.equal(isExcludedReturnPath('/signin#form'), true);
  assert.equal(isExcludedReturnPath('/login'), true);
  assert.equal(isExcludedReturnPath('/signup'), true);
  assert.equal(isExcludedReturnPath('/'), false);
  assert.equal(isExcludedReturnPath('/rates?value=2500000'), false);
  assert.equal(isExcludedReturnPath('/app/planning'), false);
});

test('resolvePostAuthNavigation forwards safe from.state for validated location.state.from objects', () => {
  const selectedErf = {
    id: 'erf-1029',
    erfNumber: '1029',
    address: '10 Main Rd, Retreat',
    suburb: 'Retreat',
    center: { lng: 18.46, lat: -34.06 },
  };

  const result = resolvePostAuthNavigation(
    {
      pathname: '/app/planning',
      search: '?tab=observatory',
      hash: '#parcel',
      state: { selectedErf },
    },
    '?returnTo=%2Fapp%2Fmap',
  );

  assert.deepEqual(result, {
    to: {
      pathname: '/app/planning',
      search: '?tab=observatory',
      hash: '#parcel',
    },
    state: { selectedErf },
  });
});

test('resolvePostAuthNavigation omits state when from has no safe state or is a string', () => {
  assert.deepEqual(
    resolvePostAuthNavigation({ pathname: '/rates', search: '?value=2500000', hash: '' }),
    {
      to: { pathname: '/rates', search: '?value=2500000', hash: '' },
    },
  );
  assert.deepEqual(
    resolvePostAuthNavigation({ pathname: '/rates', state: null }),
    {
      to: { pathname: '/rates', search: '', hash: '' },
    },
  );
  assert.deepEqual(
    resolvePostAuthNavigation({ pathname: '/rates', state: () => 'unsafe' }),
    {
      to: { pathname: '/rates', search: '', hash: '' },
    },
  );
  assert.deepEqual(
    resolvePostAuthNavigation('/second-dwelling?zone=SR1&area=650'),
    {
      to: '/second-dwelling?zone=SR1&area=650',
    },
  );
});

test('resolvePostAuthNavigation never forwards from.state when destination falls back to ?returnTo=, ?plan=, or /app/map', () => {
  const leakedState = { selectedErf: { id: 'erf-1029' } };

  // Rejected open-redirect from falling back to ?returnTo=
  assert.deepEqual(
    resolvePostAuthNavigation(
      { pathname: '//evil.com/phish', state: leakedState },
      '?returnTo=%2Fapp%2Fplanning',
    ),
    { to: '/app/planning' },
  );

  // Rejected backslash open-redirect from falling back to ?plan=
  assert.deepEqual(
    resolvePostAuthNavigation(
      { pathname: '/\\evil.com', state: leakedState },
      '?plan=pro',
    ),
    { to: '/app/settings?tab=billing&plan=pro' },
  );

  // Rejected external URL from falling back to /app/map
  assert.deepEqual(
    resolvePostAuthNavigation(
      { pathname: 'https://evil.com/steal', state: leakedState },
      '?returnTo=%2F%2Fevil.com',
    ),
    { to: '/app/map' },
  );

  // Missing from falling back to ?returnTo=, ?plan=, or /app/map
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?returnTo=%2Frates%3Fvalue%3D2500000'),
    { to: '/rates?value=2500000' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?plan=team'),
    { to: '/app/settings?tab=billing&plan=team' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, ''),
    { to: '/app/map' },
  );
});
