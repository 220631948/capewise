/**
 * ============================================================
 * FILE: scripts/billing-entitlement-resolver.test.ts
 * PURPOSE:
 *   Unit tests for BillingEntitlementResolver covering per-parcel
 *   HMAC token precedence, 24h commercial_transactions fallback,
 *   active workspace subscription quota checks, quota exhaustion,
 *   free-tier exclusion, and super_admin bypass.
 *
 * RESPONSIBILITIES:
 *   - Verify per-parcel HMAC tokens take precedence over workspace subscriptions
 *   - Verify paid Pro/Team/Enterprise subscriptions unlock dossiers with quota metadata
 *   - Verify exhausted subscription quota returns entitled=false with QUOTA_EXHAUSTED
 *   - Verify free-tier users do not bypass per-parcel commercial checkout
 *
 * ARCHITECTURE ROLE:
 *   Domain regression gate for unified dossier & subscription entitlements.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver.ts';
import type { SubscriptionRecord } from '../src/services/billing/types.ts';

const PARCEL_SG26 = 'C0160000000000010000000000';

function makeSub(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    tenantId: 'tenant-pro',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    exportQuota: 50,
    exportsUsed: 12,
    maxUsers: 5,
    monthlyPriceZar: 299,
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

test('BillingEntitlementResolver: prefers valid bound per-parcel HMAC token over subscription', async () => {
  let subQueried = false;
  const resolver = new BillingEntitlementResolver({
    verifyEntitlementToken: () => ({
      valid: true,
      uid: 'user-1',
      buyerEmail: 'analyst@firm.co.za',
      sg26: PARCEL_SG26,
      profile: 'TIER_2_FEASIBILITY',
      sealId: 'seal-123',
      expiresAt: Date.now() + 3600_000,
    }),
    getSubscription: async () => {
      subQueried = true;
      return makeSub();
    },
  });

  const res = await resolver.resolve({
    uid: 'user-1',
    buyerEmail: 'analyst@firm.co.za',
    tenantId: 'tenant-pro',
    sg26: PARCEL_SG26,
    profile: 'TIER_1_FACTUAL',
    rawToken: 'valid.hmac.token',
  });

  assert.equal(res.entitled, true);
  assert.equal(res.entitlementSource, 'per_parcel_token');
  assert.equal(res.token, 'valid.hmac.token');
  assert.equal(res.sealId, 'seal-123');
  assert.equal(subQueried, false, 'Must not query subscription when per-parcel token matches');
});

test('BillingEntitlementResolver: resolves active paid workspace subscription with remaining quota', async () => {
  const resolver = new BillingEntitlementResolver({
    checkCommercialEntitlement: async () => ({ entitled: false }),
    getSubscription: async () => makeSub({ planId: 'team', exportQuota: 200, exportsUsed: 45 }),
  });

  const res = await resolver.resolve({
    uid: 'user-team',
    buyerEmail: 'member@team.co.za',
    tenantId: 'tenant-team',
    sg26: PARCEL_SG26,
    profile: 'TIER_2_FEASIBILITY',
  });

  assert.equal(res.entitled, true);
  assert.equal(res.entitlementSource, 'subscription');
  assert.equal(res.planId, 'team');
  assert.equal(res.exportsUsed, 45);
  assert.equal(res.exportQuota, 200);
});

test('BillingEntitlementResolver: returns QUOTA_EXHAUSTED when monthly subscription quota is full', async () => {
  const resolver = new BillingEntitlementResolver({
    checkCommercialEntitlement: async () => ({ entitled: false }),
    getSubscription: async () => makeSub({ planId: 'pro', exportQuota: 50, exportsUsed: 50 }),
  });

  const res = await resolver.resolve({
    uid: 'user-pro',
    tenantId: 'tenant-pro',
    sg26: PARCEL_SG26,
    profile: 'TIER_2_FEASIBILITY',
  });

  assert.equal(res.entitled, false);
  assert.equal(res.entitlementSource, 'subscription');
  assert.equal(res.reason, 'QUOTA_EXHAUSTED');
  assert.equal(res.planId, 'pro');
  assert.equal(res.exportsUsed, 50);
  assert.equal(res.exportQuota, 50);
});

test('BillingEntitlementResolver: does not grant subscription entitlement to free-tier workspaces', async () => {
  const resolver = new BillingEntitlementResolver({
    checkCommercialEntitlement: async () => ({ entitled: false }),
    getSubscription: async () => makeSub({ planId: 'free', exportQuota: 5, exportsUsed: 0 }),
  });

  const res = await resolver.resolve({
    uid: 'user-free',
    tenantId: 'tenant-free',
    sg26: PARCEL_SG26,
    profile: 'TIER_1_FACTUAL',
  });

  assert.equal(res.entitled, false);
  assert.equal(res.reason, 'SUBSCRIPTION_REQUIRED');
  assert.equal(res.entitlementSource, undefined);
});

test('BillingEntitlementResolver: falls back to commercial_transactions before subscription', async () => {
  let subQueried = false;
  const resolver = new BillingEntitlementResolver({
    checkCommercialEntitlement: async () => ({
      entitled: true,
      token: 'tx-token-24h',
      expiresAt: '2027-01-01T00:00:00.000Z',
      orderId: 'ord-999',
    }),
    getSubscription: async () => {
      subQueried = true;
      return makeSub();
    },
  });

  const res = await resolver.resolve({
    uid: 'user-1',
    tenantId: 'tenant-pro',
    sg26: PARCEL_SG26,
    profile: 'TIER_1_FACTUAL',
  });

  assert.equal(res.entitled, true);
  assert.equal(res.entitlementSource, 'per_parcel_token');
  assert.equal(res.token, 'tx-token-24h');
  assert.equal(res.orderId, 'ord-999');
  assert.equal(subQueried, false);
});

test('BillingEntitlementResolver: allows super_admin bypass', async () => {
  const resolver = new BillingEntitlementResolver({
    getSubscription: async () => null,
  });

  const res = await resolver.resolve({
    uid: 'super-1',
    role: 'super_admin',
    isSuperAdmin: true,
    sg26: PARCEL_SG26,
    profile: 'TIER_2_FEASIBILITY',
  });

  assert.equal(res.entitled, true);
  assert.equal(res.entitlementSource, 'subscription');
});
