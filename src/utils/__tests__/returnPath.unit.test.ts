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
 *   - 2027-01-01: Added unit tests for buildAuthRouteUrl pack/cycle validation,
 *     buildAuthSwitchPath pack/cycle preservation, and free+cycle / pack_15 assertions.
 *   - 2026-12-31: Added unit tests for parseRequestedCreditPack, parseRequestedBillingCycle,
 *     and pack/cycle preservation across resolveBillingPlanReturnPath,
 *     resolvePostAuthDestination, and resolvePostAuthNavigation.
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
  buildAuthEntryPath,
  buildAuthRouteUrl,
  buildAuthSwitchPath,
  formatReturnPath,
  isAuthOnlyPath,
  isExcludedReturnPath,
  isInviteJoinReturnDestination,
  isSafeInternalPath,
  parseRequestedBillingCycle,
  parseRequestedCreditPack,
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

test('parseRequestedCreditPack validates credit pack IDs and rejects unknown or injected values', () => {
  assert.equal(parseRequestedCreditPack('?pack=pack_5'), 'pack_5');
  assert.equal(parseRequestedCreditPack('?pack=pack_15'), 'pack_15');
  assert.equal(parseRequestedCreditPack('?pack=pack_50'), 'pack_50');
  assert.equal(parseRequestedCreditPack('?pack=PACK_15'), 'pack_15');
  assert.equal(parseRequestedCreditPack('?pack=%20pack_50%20'), 'pack_50');
  assert.equal(parseRequestedCreditPack('?pack=pack_99'), null);
  assert.equal(parseRequestedCreditPack('?pack=pro'), null);
  assert.equal(parseRequestedCreditPack('?pack=//evil.com'), null);
  assert.equal(parseRequestedCreditPack('?other=pack_5'), null);
  assert.equal(parseRequestedCreditPack(''), null);
  assert.equal(parseRequestedCreditPack(null), null);
  assert.equal(parseRequestedCreditPack(undefined), null);
});

test('parseRequestedBillingCycle validates monthly/annual cycles and rejects unknown or injected values', () => {
  assert.equal(parseRequestedBillingCycle('?cycle=monthly'), 'monthly');
  assert.equal(parseRequestedBillingCycle('?cycle=annual'), 'annual');
  assert.equal(parseRequestedBillingCycle('?cycle=ANNUAL'), 'annual');
  assert.equal(parseRequestedBillingCycle('?cycle=%20Monthly%20'), 'monthly');
  assert.equal(parseRequestedBillingCycle('?cycle=weekly'), null);
  assert.equal(parseRequestedBillingCycle('?cycle=//evil.com'), null);
  assert.equal(parseRequestedBillingCycle('?other=annual'), null);
  assert.equal(parseRequestedBillingCycle(''), null);
  assert.equal(parseRequestedBillingCycle(null), null);
  assert.equal(parseRequestedBillingCycle(undefined), null);
});

test('resolveBillingPlanReturnPath builds billing destination only for valid paid tiers, packs, and cycles', () => {
  assert.equal(resolveBillingPlanReturnPath('?plan=pro'), '/app/settings?tab=billing&plan=pro');
  assert.equal(resolveBillingPlanReturnPath('?plan=team'), '/app/settings?tab=billing&plan=team');
  assert.equal(
    resolveBillingPlanReturnPath('?plan=enterprise'),
    '/app/settings?tab=billing&plan=enterprise',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=pro&cycle=annual'),
    '/app/settings?tab=billing&plan=pro&cycle=annual',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=TEAM&cycle=ANNUAL'),
    '/app/settings?tab=billing&plan=team&cycle=annual',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=pro&cycle=monthly'),
    '/app/settings?tab=billing&plan=pro&cycle=monthly',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=pro&cycle=weekly'),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?pack=pack_5'),
    '/app/settings?tab=billing&pack=pack_5',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?pack=PACK_15'),
    '/app/settings?tab=billing&pack=pack_15',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?pack=pack_50&cycle=annual'),
    '/app/settings?tab=billing&pack=pack_50',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=pro&pack=pack_15&cycle=annual'),
    '/app/settings?tab=billing&plan=pro&cycle=annual&pack=pack_15',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=free&pack=pack_15&cycle=annual'),
    '/app/settings?tab=billing&pack=pack_15',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?pack=pack_15&erf=1029&source=pricing'),
    '/app/settings?tab=billing&pack=pack_15&erf=1029&source=pricing',
  );
  assert.equal(
    resolveBillingPlanReturnPath('?plan=pro&cycle=annual&erf=1029&source=sectional-units'),
    '/app/settings?tab=billing&plan=pro&cycle=annual&erf=1029&source=sectional-units',
  );
  assert.equal(resolveBillingPlanReturnPath('?cycle=annual'), null);
  assert.equal(resolveBillingPlanReturnPath('?pack=invalid'), null);
  assert.equal(resolveBillingPlanReturnPath('?pack=//evil.com'), null);
  assert.equal(resolveBillingPlanReturnPath('?pack=invalid&cycle=annual'), null);
  assert.equal(resolveBillingPlanReturnPath('?plan=free'), null);
  assert.equal(resolveBillingPlanReturnPath('?plan=free&cycle=annual'), null);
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

  // Valid ?plan=, ?plan=&cycle=, and ?pack= route to billing settings when no safe explicit return exists
  assert.equal(
    resolvePostAuthDestination(undefined, '?plan=pro'),
    '/app/settings?tab=billing&plan=pro',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?plan=pro&cycle=annual'),
    '/app/settings?tab=billing&plan=pro&cycle=annual',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?pack=pack_15'),
    '/app/settings?tab=billing&pack=pack_15',
  );
  assert.equal(
    resolvePostAuthDestination({ pathname: '//evil.com' }, '?plan=enterprise'),
    '/app/settings?tab=billing&plan=enterprise',
  );
  assert.equal(
    resolvePostAuthDestination('/app/parcel/1029', '?pack=pack_15'),
    '/app/parcel/1029',
  );

  // Invalid or free ?plan=, invalid ?pack=, or standalone ?cycle= falls back to /app/map
  assert.equal(resolvePostAuthDestination(undefined, '?plan=free'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, '?plan=bogus'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, '?pack=//evil.com'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, '?cycle=annual'), '/app/map');
  assert.equal(resolvePostAuthDestination({ pathname: '//evil.com' }, '?plan=free'), '/app/map');
  assert.equal(resolvePostAuthDestination(undefined, ''), '/app/map');
});

test('isAuthOnlyPath detects all auth-only routes and variants to prevent redirect loops', () => {
  for (const path of ['/sign-in', '/signin', '/login', '/sign-up', '/signup', '/register-tenant']) {
    assert.equal(isAuthOnlyPath(path), true, `expected ${path} to be auth-only`);
    assert.equal(isAuthOnlyPath(`${path}/`), true, `expected ${path}/ to be auth-only`);
    assert.equal(isAuthOnlyPath(path.toUpperCase()), true, `expected uppercase ${path} to be auth-only`);
    assert.equal(isAuthOnlyPath(`${path}?returnTo=%2Fapp%2Fmap`), true, `expected ${path}?... to be auth-only`);
    assert.equal(isAuthOnlyPath({ pathname: path, search: '?x=1' }), true, `expected object ${path} to be auth-only`);
  }

  assert.equal(isAuthOnlyPath('/app/map'), false);
  assert.equal(isAuthOnlyPath('/rates?val=2500000'), false);
  assert.equal(isAuthOnlyPath('/join?invite=INV-123'), false);
  assert.equal(isAuthOnlyPath(null), false);
});

test('parseReturnToParam reads ?returnTo= (and legacy ?next=), rejecting open redirects and auth loops', () => {
  assert.equal(
    parseReturnToParam('?returnTo=%2Frates%3Fval%3D2500000'),
    '/rates?val=2500000',
  );
  assert.equal(
    parseReturnToParam('?returnTo=%2Fapp%2Fmap%3Ferf%3D1029%23planning'),
    '/app/map?erf=1029#planning',
  );
  assert.equal(
    parseReturnToParam('?next=%2Fapp%2Fplanning%3Ferf%3D123'),
    '/app/planning?erf=123',
  );
  // returnTo wins over legacy next
  assert.equal(
    parseReturnToParam('?next=%2Fstr-screener&returnTo=%2Frates%3Fval%3D2500000'),
    '/rates?val=2500000',
  );
  // Falls back to safe next when returnTo is unsafe or auth-only
  assert.equal(
    parseReturnToParam('?returnTo=//evil.com&next=%2Fapp%2Fplanning'),
    '/app/planning',
  );
  assert.equal(
    parseReturnToParam('?returnTo=%2Fsign-in&next=%2Fapp%2Fplanning'),
    '/app/planning',
  );

  // Open redirects rejected
  assert.equal(parseReturnToParam('?returnTo=//evil.com'), null);
  assert.equal(parseReturnToParam('?returnTo=%2F%2Fevil.com%2Fphish'), null);
  assert.equal(parseReturnToParam('?returnTo=https://evil.com/phish'), null);
  assert.equal(parseReturnToParam('?returnTo=https%3A%2F%2Fevil.com%2Fphish'), null);
  assert.equal(parseReturnToParam('?returnTo=/\\evil.com'), null);
  assert.equal(parseReturnToParam('?returnTo=%2F%5Cevil.com'), null);
  assert.equal(parseReturnToParam('?returnTo=javascript:alert(1)'), null);

  // Auth-only loops rejected
  assert.equal(parseReturnToParam('?returnTo=%2Fsign-in'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsign-in%3Fplan%3Dpro'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsignin'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Flogin'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsign-up'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fsignup'), null);
  assert.equal(parseReturnToParam('?returnTo=%2Fregister-tenant'), null);
  assert.equal(parseReturnToParam(''), null);
});

test('resolveInternalReturnDestination rejects auth-only return targets to prevent redirect loops', () => {
  assert.equal(resolveInternalReturnDestination('/sign-in'), '/app/map');
  assert.equal(resolveInternalReturnDestination('/signin'), '/app/map');
  assert.equal(resolveInternalReturnDestination('/login'), '/app/map');
  assert.equal(resolveInternalReturnDestination('/sign-up'), '/app/map');
  assert.equal(resolveInternalReturnDestination('/signup'), '/app/map');
  assert.equal(resolveInternalReturnDestination('/register-tenant'), '/app/map');
  assert.equal(resolveInternalReturnDestination({ pathname: '/sign-in', search: '?plan=pro' }), '/app/map');
  assert.equal(resolveInternalReturnDestination({ pathname: '/register-tenant' }), '/app/map');
});

test('resolvePostAuthDestination prioritizes safe ?returnTo= over state.from and ?plan= (surviving reloads)', () => {
  // Reloading /sign-in?returnTo=%2Frates%3Fval%3D2500000 with empty router state
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=%2Frates%3Fval%3D2500000'),
    '/rates?val=2500000',
  );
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

  // Safe URL returnTo takes precedence over state.from and ?plan=
  assert.equal(
    resolvePostAuthDestination(
      { pathname: '/app/projects', search: '', hash: '' },
      '?returnTo=%2Fapp%2Fplanning%3Ferf%3D123&plan=pro',
    ),
    '/app/planning?erf=123',
  );

  // Unsafe or auth-loop ?returnTo= falls back to safe state.from
  assert.deepEqual(
    resolvePostAuthDestination(
      { pathname: '/app/planning', search: '?erf=456', hash: '' },
      '?returnTo=//evil.com',
    ),
    { pathname: '/app/planning', search: '?erf=456', hash: '' },
  );
  assert.deepEqual(
    resolvePostAuthDestination(
      { pathname: '/str-screener', search: '', hash: '' },
      '?returnTo=%2Fsign-in',
    ),
    { pathname: '/str-screener', search: '', hash: '' },
  );

  // Unsafe ?returnTo= and auth-loop state.from fall back to ?plan= then /app/map
  assert.equal(
    resolvePostAuthDestination({ pathname: '/register-tenant' }, '?returnTo=https://evil.com&plan=team'),
    '/app/settings?tab=billing&plan=team',
  );
  assert.equal(
    resolvePostAuthDestination({ pathname: '/sign-in' }, '?returnTo=/\\evil.com'),
    '/app/map',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=https%3A%2F%2Fevil.com%2Fsteal'),
    '/app/map',
  );
  assert.equal(
    resolvePostAuthDestination(undefined, '?returnTo=%2F%2Fevil.com%2Fsteal'),
    '/app/map',
  );
});

test('isInviteJoinReturnDestination detects /join?invite= from URL ?returnTo= across reloads', () => {
  assert.equal(
    isInviteJoinReturnDestination(undefined, '?returnTo=%2Fjoin%3Finvite%3DINV-RELOAD-99'),
    true,
  );
  assert.equal(
    isInviteJoinReturnDestination(undefined, '?returnTo=%2Fjoin'),
    false,
  );
  assert.equal(
    isInviteJoinReturnDestination(undefined, '?returnTo=//evil.com/join?invite=INV-123'),
    false,
  );
});

test('formatReturnPath, buildAuthEntryPath, and buildAuthSwitchPath encode safe targets and prevent loops', () => {
  assert.equal(
    formatReturnPath({ pathname: '/app/planning', search: '?erf=123&suburb=Gardens', hash: '#matrix' }),
    '/app/planning?erf=123&suburb=Gardens#matrix',
  );
  assert.equal(formatReturnPath('//evil.com'), null);
  assert.equal(formatReturnPath('/sign-in'), null);

  assert.equal(
    buildAuthEntryPath('/sign-in', { pathname: '/rates', search: '?val=2500000', hash: '' }),
    '/sign-in?returnTo=%2Frates%3Fval%3D2500000',
  );
  assert.equal(
    buildAuthEntryPath('/sign-up', '/app/settings?tab=billing&erf=1029&source=sectional-units'),
    '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26erf%3D1029%26source%3Dsectional-units',
  );
  // Preserves existing returnTo when called from an auth-only location
  assert.equal(
    buildAuthEntryPath('/sign-up', { pathname: '/sign-in', search: '?returnTo=%2Frates%3Fval%3D2500000', hash: '' }),
    '/sign-up?returnTo=%2Frates%3Fval%3D2500000',
  );
  // Drops auth-only path with no returnTo
  assert.equal(buildAuthEntryPath('/sign-in', { pathname: '/sign-in', search: '', hash: '' }), '/sign-in');
  assert.equal(buildAuthEntryPath('/sign-in', null), '/sign-in');

  // Switching between /sign-in and /sign-up preserves returnTo and plan, and promotes state.from
  assert.equal(
    buildAuthSwitchPath('/sign-up', '?returnTo=%2Frates%3Fval%3D2500000&plan=pro', undefined),
    '/sign-up?returnTo=%2Frates%3Fval%3D2500000&plan=pro',
  );
  assert.equal(
    buildAuthSwitchPath('/sign-in', '?plan=pro', { pathname: '/app/planning', search: '?erf=123', hash: '' }),
    '/sign-in?returnTo=%2Fapp%2Fplanning%3Ferf%3D123&plan=pro',
  );
  assert.equal(
    buildAuthSwitchPath('/sign-up', '?returnTo=//evil.com&plan=pro', undefined),
    '/sign-up?plan=pro',
  );
  // Switching between /sign-up and /sign-in keeps pack and cycle intact
  assert.equal(
    buildAuthSwitchPath('/sign-in', '?plan=pro&cycle=annual', undefined),
    '/sign-in?plan=pro&cycle=annual',
  );
  assert.equal(
    buildAuthSwitchPath('/sign-in', '?pack=pack_15', undefined),
    '/sign-in?pack=pack_15',
  );
  assert.equal(
    buildAuthSwitchPath('/sign-up', '?returnTo=//evil.com&pack=pack_50&cycle=annual', undefined),
    '/sign-up?pack=pack_50&cycle=annual',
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
  // Validated pack and cycle params (with uppercase/whitespace normalization)
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      plan: ' PRO ',
      cycle: ' ANNUAL ',
      erf: '1029',
      source: 'pricing',
    }),
    '/sign-up?plan=pro&cycle=annual&erf=1029&source=pricing',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      plan: 'team',
      cycle: 'monthly',
    }),
    '/sign-up?plan=team&cycle=monthly',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      pack: 'pack_5',
    }),
    '/sign-up?pack=pack_5',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      pack: ' PACK_15 ',
    }),
    '/sign-up?pack=pack_15',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-in', {
      pack: 'pack_50',
      erf: 1029,
      source: 'pricing',
    }),
    '/sign-in?pack=pack_50&erf=1029&source=pricing',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      plan: 'pro',
      cycle: 'annual',
      pack: 'pack_15',
    }),
    '/sign-up?plan=pro&cycle=annual&pack=pack_15',
  );
  // Cycle is omitted when no valid paid plan is present
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      cycle: 'annual',
    }),
    '/sign-up',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      plan: 'free',
      cycle: 'annual',
    }),
    '/sign-up',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      pack: 'pack_15',
      cycle: 'annual',
    }),
    '/sign-up?pack=pack_15',
  );
  // Unsafe returnTo and invalid plan/pack/cycle are stripped
  assert.equal(
    buildAuthRouteUrl('/sign-in', {
      returnTo: 'https://evil.com/phish',
      plan: 'free',
      pack: 'invalid',
      cycle: 'weekly',
    }),
    '/sign-in',
  );
  assert.equal(
    buildAuthRouteUrl('/sign-up', {
      plan: 'pro',
      pack: '//evil.com',
      cycle: '//evil.com',
    }),
    '/sign-up?plan=pro',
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

  // Missing from falling back to ?returnTo=, ?plan=/&cycle=, ?pack=, or /app/map
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?returnTo=%2Frates%3Fvalue%3D2500000'),
    { to: '/rates?value=2500000' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?plan=team'),
    { to: '/app/settings?tab=billing&plan=team' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?plan=pro&cycle=annual'),
    { to: '/app/settings?tab=billing&plan=pro&cycle=annual' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?pack=pack_15'),
    { to: '/app/settings?tab=billing&pack=pack_15' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?pack=pack_50'),
    { to: '/app/settings?tab=billing&pack=pack_50' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation({ pathname: '//evil.com', state: leakedState }, '?pack=pack_5'),
    { to: '/app/settings?tab=billing&pack=pack_5' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?returnTo=%2Fapp%2Fplanning&pack=pack_15&cycle=annual'),
    { to: '/app/planning' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?cycle=annual'),
    { to: '/app/map' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, '?pack=//evil.com'),
    { to: '/app/map' },
  );
  assert.deepEqual(
    resolvePostAuthNavigation(undefined, ''),
    { to: '/app/map' },
  );
});
