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

function createMockReqRes(options: {
  auth?: {
    identity?: { tenantId?: string; uid?: string; role?: string };
    token?: { plan?: string; tenantId?: string };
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

test('requireEntitlement passes unauthenticated request to requireAuth (letting it handle 401)', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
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

const FUTURE_PERIOD_END = '2099-01-01T00:00:00Z';
const PAST_PERIOD_END = '2020-01-01T00:00:00Z';

test('requireEntitlement rejects stale paid JWT plan claim when SubscriptionStore reports canceled or expired subscription', async () => {
  let storeCalls = 0;
  const expiredSub: SubscriptionRecord = {
    tenantId: 'tenant-stale-jwt',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2019-12-01T00:00:00Z',
    currentPeriodEnd: PAST_PERIOD_END,
    exportQuota: 50,
    exportsUsed: 1,
    updatedAt: '2019-12-01T00:00:00Z',
  };
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalls += 1;
      return expiredSub;
    },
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

  assert.equal(storeCalls, 1, 'Must always query SubscriptionStore even when JWT has pro plan');
  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'SUBSCRIPTION_INACTIVE');

  // Also reject when SubscriptionStore reports a hard-canceled subscription
  const canceledMiddleware = createRequireEntitlement(
    {
      getSubscription: async () => ({
        ...expiredSub,
        status: 'canceled',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: FUTURE_PERIOD_END,
      }),
    },
    'spatial-analytics'
  );
  const canceledReqRes = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-stale-jwt', uid: 'user-1' },
      token: { plan: 'enterprise', tenantId: 'tenant-stale-jwt' },
    },
  });
  let canceledNextCalled = false;
  await canceledMiddleware(canceledReqRes.req, canceledReqRes.res, () => {
    canceledNextCalled = true;
  });
  assert.equal(canceledNextCalled, false);
  assert.equal(canceledReqRes.getStatus(), 402);
  assert.equal(canceledReqRes.getPayload().code, 'SUBSCRIPTION_INACTIVE');
});

test('requireEntitlement queries Firestore store and authorizes unexpired active subscription', async () => {
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-fallback',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: FUTURE_PERIOD_END,
    exportQuota: 20,
    exportsUsed: 5,
    updatedAt: new Date().toISOString(),
  };

  const deps: EntitlementDeps = {
    getSubscription: async (tId: string) => (tId === 'tenant-fallback' ? subRecord : null),
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-fallback', uid: 'user-2' },
      token: { tenantId: 'tenant-fallback' }, // No plan in JWT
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
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-pastdue',
    planId: 'pro',
    status: 'past_due',
    currentPeriodStart: '2026-09-15T00:00:00Z',
    currentPeriodEnd: '2026-10-15T00:00:00Z',
    exportQuota: 20,
    exportsUsed: 2,
    updatedAt: new Date().toISOString(),
  };

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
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
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-maxed',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: FUTURE_PERIOD_END,
    exportQuota: 10,
    exportsUsed: 10,
    updatedAt: new Date().toISOString(),
  };

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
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
