/**
 * ============================================================
 * FILE: src/server/guestEntitlementCookie.test.ts
 * PURPOSE:
 *   Unit tests for src/server/guestEntitlementCookie.ts verifying HMAC
 *   signing, tamper rejection, expiry pruning, entry bounding, exact
 *   (sg26, profile) and sealId matching, and HttpOnly Set-Cookie formatting.
 *
 * RESPONSIBILITIES:
 *   - Verify round-trip sign and verify for valid guest purchases
 *   - Verify tampered payload, tampered signature, wrong secret, and
 *     malformed cookies fail closed returning []
 *   - Verify expired entries are pruned automatically
 *   - Verify upsert deduplicates by (sg26, profile) or sealId and caps
 *     entries at MAX_GUEST_COOKIE_ENTRIES
 *   - Verify Set-Cookie header includes HttpOnly, SameSite=Lax, Path=/api,
 *     Max-Age, and Secure when requested
 *
 * ARCHITECTURE ROLE:
 *   Offline security and contract regression suite for guest cookie sessions.
 *
 * KEY ELEMENTS:
 *   - node:test cases exercising all exported helpers in guestEntitlementCookie.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./guestEntitlementCookie.ts
 *
 * DATA FLOW:
 *   Input:  Synthetic guest entitlement entries and cookie headers
 *   Output: Assertions on signed cookies, verification results, and Set-Cookie headers
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial test suite for signed guest entitlement cookie session.
 *   - 2026-12-27: Added parseCookieHeader prototype-pollution resistance regression test.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_ENTITLEMENT_COOKIE_NAME,
  MAX_GUEST_COOKIE_ENTRIES,
  parseCookieHeader,
  signGuestEntitlementCookie,
  verifyGuestEntitlementCookie,
  upsertGuestEntitlementEntry,
  findMatchingGuestEntitlement,
  findGuestEntitlementBySealId,
  formatGuestEntitlementSetCookie,
  isSecureCookieRequest,
} from './guestEntitlementCookie.ts';

const SECRET = 'unit_test_strong_secret_key_for_guest_cookie_verification';
const NOW = 1_760_000_000_000;
const ONE_HOUR = 3600 * 1000;

test('sign and verify round-trip returns matching (sg26, profile) and sealId entries', () => {
  const cookieVal = signGuestEntitlementCookie(
    [
      {
        sg26: 'C0160000000000010000000000',
        profile: 'TIER_2_FEASIBILITY',
        sealId: 'seal_abc_123',
        shortCode: 'CW-ABC12345',
        expiresAt: NOW + 24 * ONE_HOUR,
      },
    ],
    SECRET,
    NOW
  );

  const header = `other=1; ${GUEST_ENTITLEMENT_COOKIE_NAME}=${cookieVal}`;
  const entries = verifyGuestEntitlementCookie(header, SECRET, NOW);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].sg26, 'C0160000000000010000000000');
  assert.equal(entries[0].profile, 'TIER_2_FEASIBILITY');
  assert.equal(entries[0].sealId, 'seal_abc_123');
  assert.equal(entries[0].shortCode, 'CW-ABC12345');

  // Exact (sg26, profile) match succeeds; different tier or parcel fails closed
  const exact = findMatchingGuestEntitlement(entries, 'C0160000000000010000000000', 'TIER_2_FEASIBILITY', NOW);
  assert.ok(exact);
  assert.equal(exact.sealId, 'seal_abc_123');

  assert.equal(
    findMatchingGuestEntitlement(entries, 'C0160000000000010000000000', 'TIER_1_FACTUAL', NOW),
    null,
    'unpaid tier must not match'
  );
  assert.equal(
    findMatchingGuestEntitlement(entries, 'C0160000000000999999999999', 'TIER_2_FEASIBILITY', NOW),
    null,
    'different parcel must not match'
  );

  // Seal ID lookup matches only exact sealId
  assert.equal(findGuestEntitlementBySealId(entries, 'seal_abc_123', NOW)?.sealId, 'seal_abc_123');
  assert.equal(findGuestEntitlementBySealId(entries, 'seal_other', NOW), null);
});

test('tampered, malformed, wrong-secret, and expired cookies fail closed', () => {
  const cookieVal = signGuestEntitlementCookie(
    [
      {
        sg26: 'C0160000000000010000000000',
        profile: 'TIER_1_FACTUAL',
        sealId: 'seal_1',
        expiresAt: NOW + ONE_HOUR,
      },
    ],
    SECRET,
    NOW
  );

  const [payload, sig] = cookieVal.split('.');
  // Tamper payload
  const tamperedPayload = `${payload.slice(0, -1)}${payload.endsWith('A') ? 'B' : 'A'}.${sig}`;
  assert.deepEqual(
    verifyGuestEntitlementCookie(`${GUEST_ENTITLEMENT_COOKIE_NAME}=${tamperedPayload}`, SECRET, NOW),
    []
  );

  // Tamper signature
  const tamperedSig = `${payload}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
  assert.deepEqual(
    verifyGuestEntitlementCookie(`${GUEST_ENTITLEMENT_COOKIE_NAME}=${tamperedSig}`, SECRET, NOW),
    []
  );

  // Wrong secret
  assert.deepEqual(
    verifyGuestEntitlementCookie(`${GUEST_ENTITLEMENT_COOKIE_NAME}=${cookieVal}`, 'wrong_secret', NOW),
    []
  );

  // Malformed value
  assert.deepEqual(
    verifyGuestEntitlementCookie(`${GUEST_ENTITLEMENT_COOKIE_NAME}=not-a-valid-cookie`, SECRET, NOW),
    []
  );

  // Expired timestamp
  assert.deepEqual(
    verifyGuestEntitlementCookie(`${GUEST_ENTITLEMENT_COOKIE_NAME}=${cookieVal}`, SECRET, NOW + 2 * ONE_HOUR),
    []
  );
});

test('upsert deduplicates by (sg26, profile) and bounds cookie entries to MAX_GUEST_COOKIE_ENTRIES', () => {
  let cookieHeader = '';
  for (let i = 0; i < MAX_GUEST_COOKIE_ENTRIES + 4; i++) {
    const res = upsertGuestEntitlementEntry(
      cookieHeader,
      {
        sg26: `SG26-${i}`,
        profile: 'TIER_1_FACTUAL',
        sealId: `seal-${i}`,
        shortCode: `CW-${i}`,
        expiresAt: NOW + 12 * ONE_HOUR,
      },
      SECRET,
      NOW
    );
    cookieHeader = `${GUEST_ENTITLEMENT_COOKIE_NAME}=${res.cookieValue}`;
    assert.ok(res.entries.length <= MAX_GUEST_COOKIE_ENTRIES);
  }

  const verified = verifyGuestEntitlementCookie(cookieHeader, SECRET, NOW);
  assert.equal(verified.length, MAX_GUEST_COOKIE_ENTRIES);
  assert.equal(verified[0].sg26, `SG26-${MAX_GUEST_COOKIE_ENTRIES + 3}`, 'most recent purchase stays first');
  assert.equal(
    verified.some((e) => e.sg26 === 'SG26-0'),
    false,
    'oldest entries beyond cap are evicted'
  );

  // Upsert same (sg26, profile) replaces previous sealId without duplicating
  const updated = upsertGuestEntitlementEntry(
    cookieHeader,
    {
      sg26: `SG26-${MAX_GUEST_COOKIE_ENTRIES + 3}`,
      profile: 'TIER_1_FACTUAL',
      sealId: 'seal-replacement',
      shortCode: 'CW-NEW',
      expiresAt: NOW + 20 * ONE_HOUR,
    },
    SECRET,
    NOW
  );
  assert.equal(updated.entries.length, MAX_GUEST_COOKIE_ENTRIES);
  assert.equal(updated.entries[0].sealId, 'seal-replacement');
  assert.equal(
    updated.entries.filter((e) => e.sg26 === `SG26-${MAX_GUEST_COOKIE_ENTRIES + 3}`).length,
    1
  );
});

test('formatGuestEntitlementSetCookie emits HttpOnly, SameSite=Lax, Path=/api, Max-Age, and Secure', () => {
  const secureHeader = formatGuestEntitlementSetCookie('payload.sig', {
    maxAgeSeconds: 86400,
    secure: true,
  });
  assert.equal(
    secureHeader,
    `${GUEST_ENTITLEMENT_COOKIE_NAME}=payload.sig; Path=/api; HttpOnly; SameSite=Lax; Max-Age=86400; Secure`
  );

  const devHeader = formatGuestEntitlementSetCookie('payload.sig', {
    maxAgeSeconds: 3600,
    secure: false,
  });
  assert.equal(
    devHeader,
    `${GUEST_ENTITLEMENT_COOKIE_NAME}=payload.sig; Path=/api; HttpOnly; SameSite=Lax; Max-Age=3600`
  );

  assert.equal(isSecureCookieRequest({ secure: false, headers: {} }, 'production'), true);
  assert.equal(isSecureCookieRequest({ secure: false, headers: { 'x-forwarded-proto': 'https' } }, 'development'), true);
  assert.equal(isSecureCookieRequest({ secure: false, headers: {} }, 'development'), false);
});

test('parseCookieHeader returns a Map and handles prototype-related cookie names safely', () => {
  const parsed = parseCookieHeader('__proto__=polluted; constructor="bad"; prototype=x; cw_guest_entitlements="abc.def"');
  assert.ok(parsed instanceof Map);
  assert.equal(parsed.get('cw_guest_entitlements'), 'abc.def');
  assert.equal(parsed.get('__proto__'), 'polluted');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
