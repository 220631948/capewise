/**
 * ============================================================
 * FILE: scripts/entitlement-middleware.test.ts
 * PURPOSE:
 *   Test suite for Task 5: createRequireEntitlement middleware with store fallback.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequireEntitlement } from '../src/server/requireEntitlement.js';
import type { EntitlementDeps } from '../src/server/requireEntitlement.js';
import type { SubscriptionRecord } from '../src/services/billing/types.js';
import { SubscriptionEntitlementCache } from '../src/services/billing/SubscriptionEntitlementCache.js';

function createMockReqRes(options: {
  auth?: {
    identity?: { tenantId?: string; uid?: string; role?: string };
    token?: { plan?: string; tenantId?: string };
  };
  headers?: Record<string, string>;
  path?: string;
}) {
  const req: any = {
    auth: options.auth,
    headers: options.headers || {},
    path: options.path || '/api/test',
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

test('requireEntitlement passes unauthenticated request to requireAuth (letting it handle 401)', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
    cache: new SubscriptionEntitlementCache(),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus } = createMockReqRes({});

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(getStatus(), 200);
});

test('requireEntitlement rejects stale paid JWT plan claim when store subscription is canceled or expired', async () => {
  let storeCalls = 0;
  const fixedNow = Date.parse('2026-12-28T12:00:00.000Z');
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalls += 1;
      return {
        tenantId: 'tenant-stale-jwt',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-11-28T00:00:00.000Z',
        currentPeriodEnd: '2026-12-27T23:59:59.000Z',
        exportQuota: 50,
        exportsUsed: 3,
        updatedAt: '2026-11-28T00:00:00.000Z',
      };
    },
    cache: new SubscriptionEntitlementCache({ now: () => fixedNow }),
    now: () => fixedNow,
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-stale-jwt', uid: 'user-1' },
      token: { plan: 'pro', tenantId: 'tenant-stale-jwt' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(storeCalls, 1, 'Must query store instead of trusting JWT plan claim');
  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'SUBSCRIPTION_EXPIRED');
});

test('requireEntitlement caches non-metered subscription reads for up to 30 seconds and re-fetches after TTL or invalidation', async () => {
  let nowMs = Date.parse('2026-12-28T12:00:00.000Z');
  let storeCalls = 0;
  let currentStatus: SubscriptionRecord['status'] = 'active';
  const cache = new SubscriptionEntitlementCache({ ttlMs: 30_000, now: () => nowMs });

  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalls += 1;
      return {
        tenantId: 'tenant-cached',
        planId: 'pro',
        status: currentStatus,
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 50,
        exportsUsed: 5,
        updatedAt: '2026-12-01T00:00:00.000Z',
      };
    },
    cache,
    now: () => nowMs,
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');

  // 1st call populates cache
  let next1 = false;
  await middleware(
    createMockReqRes({ auth: { identity: { tenantId: 'tenant-cached', uid: 'u1' } } }).req,
    createMockReqRes({}).res,
    () => { next1 = true; }
  );
  assert.equal(next1, true);
  assert.equal(storeCalls, 1);

  // 2nd call within 30s hits cache
  nowMs += 15_000;
  let next2 = false;
  await middleware(
    createMockReqRes({ auth: { identity: { tenantId: 'tenant-cached', uid: 'u1' } } }).req,
    createMockReqRes({}).res,
    () => { next2 = true; }
  );
  assert.equal(next2, true);
  assert.equal(storeCalls, 1);

  // After 30s TTL expires, store is queried again
  nowMs += 16_000;
  currentStatus = 'canceled';
  const call3 = createMockReqRes({ auth: { identity: { tenantId: 'tenant-cached', uid: 'u1' } } });
  let next3 = false;
  await middleware(call3.req, call3.res, () => { next3 = true; });
  assert.equal(storeCalls, 2);
  assert.equal(next3, false);
  assert.equal(call3.getStatus(), 402);
  assert.equal(call3.getPayload().code, 'SUBSCRIPTION_INACTIVE');
});

test('requireEntitlement authorizes active unexpired subscription from store when token lacks plan claim', async () => {
  const fixedNow = Date.parse('2026-12-28T12:00:00.000Z');
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-fallback',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-15T00:00:00Z',
    exportQuota: 20,
    exportsUsed: 5,
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const deps: EntitlementDeps = {
    getSubscription: async (tId: string) => (tId === 'tenant-fallback' ? subRecord : null),
    cache: new SubscriptionEntitlementCache({ now: () => fixedNow }),
    now: () => fixedNow,
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-fallback', uid: 'user-2' },
      token: { tenantId: 'tenant-fallback' },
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
    cache: new SubscriptionEntitlementCache(),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-free', uid: 'user-3' },
      token: { tenantId: 'tenant-free' },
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
  const fixedNow = Date.parse('2026-12-28T12:00:00.000Z');
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-pastdue',
    planId: 'pro',
    status: 'past_due',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-15T00:00:00Z',
    exportQuota: 20,
    exportsUsed: 2,
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
    cache: new SubscriptionEntitlementCache({ now: () => fixedNow }),
    now: () => fixedNow,
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-pastdue', uid: 'user-4' },
      token: { tenantId: 'tenant-pastdue' },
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

test('requireEntitlement returns 402 with QUOTA_EXHAUSTED when export quota is full', async () => {
  const fixedNow = Date.parse('2026-12-28T12:00:00.000Z');
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-maxed',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-15T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 10,
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
    cache: new SubscriptionEntitlementCache({ now: () => fixedNow }),
    now: () => fixedNow,
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export', { enforceQuota: true });
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-maxed', uid: 'user-5' },
      token: { tenantId: 'tenant-maxed' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'QUOTA_EXHAUSTED');
});
