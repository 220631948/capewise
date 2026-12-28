/**
 * ============================================================
 * FILE: scripts/entitlement-middleware.test.ts
 * PURPOSE:
 *   Unit tests for createRequireEntitlement middleware: fail-closed 401
 *   auth checks, req.auth.decodedToken plan checks, ordered tier enforcement
 *   (free < pro < team < enterprise), bounded per-tenant LRU TTL caching,
 *   explicit invalidation, fail-closed 500 on upstream errors, and
 *   enforceQuota cache bypass.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearEntitlementCache,
  createEntitlementCache,
  createRequireEntitlement,
  invalidateEntitlementCache,
  isPlanTierAtLeast,
  type EntitlementDeps,
} from '../src/server/requireEntitlement.ts';
import type { PlanTier, SubscriptionRecord } from '../src/services/billing/types.ts';

function createMockReqRes(options: {
  auth?: {
    identity?: { tenantId?: string; uid?: string; role?: string; isSuperAdmin?: boolean };
    decodedToken?: { plan?: string; tenantId?: string };
  };
}) {
  const req: any = {
    auth: options.auth,
  };

  let statusCode = 200;
  let jsonPayload: any = null;

  const res: any = {
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: (payload: any) => {
      jsonPayload = payload;
      return res;
    },
  };

  return {
    req,
    res,
    getStatus: () => statusCode,
    getPayload: () => jsonPayload,
  };
}

function makeSub(
  tenantId: string,
  planId: PlanTier,
  overrides: Partial<SubscriptionRecord> = {},
): SubscriptionRecord {
  return {
    tenantId,
    planId,
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: '2026-11-15T00:00:00Z',
    exportQuota: 20,
    exportsUsed: 5,
    updatedAt: '2026-10-15T00:00:00Z',
    ...overrides,
  };
}

test('requireEntitlement returns 401 UNAUTHENTICATED when req.auth is missing', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({});

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 401);
  assert.equal(getPayload().code, 'UNAUTHENTICATED');
});

test('requireEntitlement returns 401 UNAUTHENTICATED when req.auth.identity is missing', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      decodedToken: { plan: 'pro', tenantId: 'tenant-no-identity' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 401);
  assert.equal(getPayload().code, 'UNAUTHENTICATED');
});

test('requireEntitlement authorizes immediately when decodedToken has sufficient active plan tier', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
    },
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-fast', uid: 'user-1' },
      decodedToken: { plan: 'pro', tenantId: 'tenant-fast' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(storeCalled, false, 'Should not query Firestore if decodedToken satisfies tier');
});

test('requireEntitlement does not fast-path when decodedToken plan is below requiredTier', async () => {
  let storeCalls = 0;
  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      return makeSub(tId, 'pro');
    },
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'team-analytics', { requiredTier: 'team' });
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-pro-only', uid: 'user-1b' },
      decodedToken: { plan: 'pro', tenantId: 'tenant-pro-only' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(storeCalls, 1);
  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'TIER_UPGRADE_REQUIRED');
  assert.equal(getPayload().currentTier, 'pro');
  assert.equal(getPayload().requiredTier, 'team');
});

test('requireEntitlement falls back to Firestore store when decodedToken lacks plan claim', async () => {
  const subRecord = makeSub('tenant-fallback', 'pro');
  const deps: EntitlementDeps = {
    getSubscription: async (tId: string) => (tId === 'tenant-fallback' ? subRecord : null),
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-fallback', uid: 'user-2' },
      decodedToken: { tenantId: 'tenant-fallback' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
});

test('requireEntitlement returns 402 with SUBSCRIPTION_REQUIRED when no subscription exists', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-free', uid: 'user-3' },
      decodedToken: { tenantId: 'tenant-free' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'SUBSCRIPTION_REQUIRED');
});

test('requireEntitlement returns 402 with SUBSCRIPTION_INACTIVE when subscription is past_due', async () => {
  const subRecord = makeSub('tenant-pastdue', 'pro', { status: 'past_due' });
  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
    cache: createEntitlementCache({ ttlMs: 45_000 }),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-pastdue', uid: 'user-4' },
      decodedToken: { tenantId: 'tenant-pastdue' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'SUBSCRIPTION_INACTIVE');
});

test('isPlanTierAtLeast enforces canonical free < pro < team < enterprise ordering', () => {
  assert.equal(isPlanTierAtLeast('free', 'free'), true);
  assert.equal(isPlanTierAtLeast('free', 'pro'), false);
  assert.equal(isPlanTierAtLeast('pro', 'pro'), true);
  assert.equal(isPlanTierAtLeast('pro', 'team'), false);
  assert.equal(isPlanTierAtLeast('team', 'pro'), true);
  assert.equal(isPlanTierAtLeast('team', 'enterprise'), false);
  assert.equal(isPlanTierAtLeast('enterprise', 'free'), true);
  assert.equal(isPlanTierAtLeast('enterprise', 'enterprise'), true);
});

test('requireEntitlement enforces ordered plan tiers for both live and cached records', async () => {
  let storeCalls = 0;
  const cache = createEntitlementCache({ ttlMs: 45_000 });
  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      if (tId === 'tenant-team') return makeSub(tId, 'team');
      if (tId === 'tenant-ent') return makeSub(tId, 'enterprise');
      return makeSub(tId, 'free');
    },
    cache,
  };

  const requireEnterprise = createRequireEntitlement(deps, 'enterprise-api', {
    requiredTier: 'enterprise',
  });
  const requirePro = createRequireEntitlement(deps, 'pro-api', {
    requiredTier: 'pro',
  });

  // Live lookup: team < enterprise -> 402
  const first = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-team', uid: 'u1' }, decodedToken: {} },
  });
  let nextCalled = false;
  await requireEnterprise(first.req, first.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(first.getStatus(), 402);
  assert.equal(first.getPayload().code, 'TIER_UPGRADE_REQUIRED');
  assert.equal(storeCalls, 1);

  // Cached lookup: team < enterprise -> still 402 without extra store call
  const second = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-team', uid: 'u2' }, decodedToken: {} },
  });
  await requireEnterprise(second.req, second.res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(second.getStatus(), 402);
  assert.equal(storeCalls, 1);

  // Cached lookup: team >= pro -> allowed without extra store call
  const third = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-team', uid: 'u3' }, decodedToken: {} },
  });
  let thirdNext = false;
  await requirePro(third.req, third.res, () => {
    thirdNext = true;
  });
  assert.equal(thirdNext, true);
  assert.equal(storeCalls, 1);

  // Enterprise >= enterprise -> allowed
  const fourth = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-ent', uid: 'u4' }, decodedToken: {} },
  });
  let fourthNext = false;
  await requireEnterprise(fourth.req, fourth.res, () => {
    fourthNext = true;
  });
  assert.equal(fourthNext, true);
  assert.equal(storeCalls, 2);
});

test('requireEntitlement caches non-quota lookups until TTL expiration and never serves expired entries on error', async () => {
  let nowMs = 1_000_000;
  let storeCalls = 0;
  let shouldFail = false;

  const cache = createEntitlementCache({
    ttlMs: 30_000,
    maxEntries: 10,
    now: () => nowMs,
  });

  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      if (shouldFail) {
        throw new Error('Firestore unavailable');
      }
      return makeSub(tId, 'team');
    },
    cache,
  };

  const middleware = createRequireEntitlement(deps, 'team-feature', { requiredTier: 'team' });

  // 1. Initial call populates cache
  const r1 = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-ttl', uid: 'u1' }, decodedToken: {} },
  });
  let n1 = false;
  await middleware(r1.req, r1.res, () => {
    n1 = true;
  });
  assert.equal(n1, true);
  assert.equal(storeCalls, 1);

  // 2. Within TTL -> cache hit, 0 extra store calls
  nowMs += 29_999;
  const r2 = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-ttl', uid: 'u1' }, decodedToken: {} },
  });
  let n2 = false;
  await middleware(r2.req, r2.res, () => {
    n2 = true;
  });
  assert.equal(n2, true);
  assert.equal(storeCalls, 1);

  // 3. Past TTL with upstream error -> fails closed with 500 (never serves expired entry)
  nowMs += 1;
  shouldFail = true;
  const r3 = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-ttl', uid: 'u1' }, decodedToken: {} },
  });
  let n3 = false;
  await middleware(r3.req, r3.res, () => {
    n3 = true;
  });
  assert.equal(n3, false);
  assert.equal(r3.getStatus(), 500);
  assert.equal(r3.getPayload().code, 'ENTITLEMENT_CHECK_FAILED');
  assert.equal(storeCalls, 2);
});

test('invalidateEntitlementCache evicts tenant immediately so plan downgrade takes effect', async () => {
  clearEntitlementCache();
  let currentPlan: PlanTier = 'team';
  let storeCalls = 0;

  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      return makeSub(tId, currentPlan);
    },
  };

  const middleware = createRequireEntitlement(deps, 'team-feature', { requiredTier: 'team' });

  // Populate default shared cache with 'team'
  const r1 = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-inv', uid: 'u1' }, decodedToken: {} },
  });
  let n1 = false;
  await middleware(r1.req, r1.res, () => {
    n1 = true;
  });
  assert.equal(n1, true);
  assert.equal(storeCalls, 1);

  // Downgrade tenant and invalidate local cache (as billing webhook does)
  currentPlan = 'pro';
  invalidateEntitlementCache('tenant-inv');

  const r2 = createMockReqRes({
    auth: { identity: { tenantId: 'tenant-inv', uid: 'u1' }, decodedToken: {} },
  });
  let n2 = false;
  await middleware(r2.req, r2.res, () => {
    n2 = true;
  });
  assert.equal(n2, false);
  assert.equal(r2.getStatus(), 402);
  assert.equal(r2.getPayload().code, 'TIER_UPGRADE_REQUIRED');
  assert.equal(storeCalls, 2);

  clearEntitlementCache();
});

test('requireEntitlement always bypasses cache when enforceQuota is true and returns 402 on exhaustion', async () => {
  let exportsUsed = 9;
  let storeCalls = 0;
  const cache = createEntitlementCache({ ttlMs: 60_000 });

  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      return makeSub(tId, 'pro', { exportQuota: 10, exportsUsed });
    },
    cache,
  };

  const middleware = createRequireEntitlement(deps, 'dossier-export', { enforceQuota: true });

  // First call: 9/10 used -> allowed
  const r1 = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-maxed', uid: 'user-5' },
      decodedToken: { plan: 'pro', tenantId: 'tenant-maxed' },
    },
  });
  let n1 = false;
  await middleware(r1.req, r1.res, () => {
    n1 = true;
  });
  assert.equal(n1, true);
  assert.equal(storeCalls, 1);

  // Second call: quota reaches 10/10 -> must bypass cache and reject with 402 QUOTA_EXHAUSTED
  exportsUsed = 10;
  const r2 = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-maxed', uid: 'user-5' },
      decodedToken: { plan: 'pro', tenantId: 'tenant-maxed' },
    },
  });
  let n2 = false;
  await middleware(r2.req, r2.res, () => {
    n2 = true;
  });

  assert.equal(n2, false);
  assert.equal(r2.getStatus(), 402);
  assert.equal(r2.getPayload().code, 'QUOTA_EXHAUSTED');
  assert.equal(storeCalls, 2);
  assert.equal(cache.size, 0, 'Quota-enforced checks should not read or rely on cached entries');
});

test('entitlement cache enforces bounded LRU capacity', async () => {
  let storeCalls = 0;
  const cache = createEntitlementCache({ ttlMs: 60_000, maxEntries: 2 });
  const deps: EntitlementDeps = {
    getSubscription: async (tId) => {
      storeCalls += 1;
      return makeSub(tId, 'pro');
    },
    cache,
  };

  const middleware = createRequireEntitlement(deps, 'pro-feature', { requiredTier: 'pro' });

  for (const tId of ['t1', 't2', 't3']) {
    const r = createMockReqRes({
      auth: { identity: { tenantId: tId, uid: 'u' }, decodedToken: {} },
    });
    await middleware(r.req, r.res, () => {});
  }
  assert.equal(cache.size, 2);
  assert.equal(storeCalls, 3);

  // t1 was evicted as LRU, so accessing t1 triggers a live lookup
  const rAgain = createMockReqRes({
    auth: { identity: { tenantId: 't1', uid: 'u' }, decodedToken: {} },
  });
  await middleware(rAgain.req, rAgain.res, () => {});
  assert.equal(storeCalls, 4);
  assert.equal(cache.size, 2);
});
