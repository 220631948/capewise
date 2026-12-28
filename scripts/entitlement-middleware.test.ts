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

test('requireEntitlement always queries live SubscriptionStore even when JWT token carries a paid plan claim', async () => {
  let storeCalled = false;
  const futureEnd = new Date(Date.now() + 86_400_000).toISOString();
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return {
        tenantId: 'tenant-fast',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
        currentPeriodEnd: futureEnd,
        exportQuota: 50,
        exportsUsed: 0,
        updatedAt: new Date().toISOString(),
      };
    },
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-fast', uid: 'user-1' },
      token: { plan: 'pro', tenantId: 'tenant-fast' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(storeCalled, true, 'Must always query live SubscriptionStore regardless of JWT plan claim');
  assert.equal(nextCalled, true);
});

test('requireEntitlement rejects with 402 when cancelAtPeriodEnd is true and currentPeriodEnd has elapsed even if JWT holds paid plan claim', async () => {
  const pastEnd = new Date(Date.now() - 60_000).toISOString();
  const deps: EntitlementDeps = {
    getSubscription: async () => ({
      tenantId: 'tenant-expired',
      planId: 'team',
      status: 'active',
      cancelAtPeriodEnd: true,
      currentPeriodStart: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      currentPeriodEnd: pastEnd,
      exportQuota: 200,
      exportsUsed: 5,
      updatedAt: new Date().toISOString(),
    }),
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-expired', uid: 'user-exp' },
      token: { plan: 'team', tenantId: 'tenant-expired' },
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

test('requireEntitlement falls back to Firestore store when token lacks plan claim', async () => {
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-fallback',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
    currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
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
    currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
    currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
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

test('requireEntitlement uses atomic reserveExportUsage when provided with enforceQuota and marks req.quotaReserved', async () => {
  let reservedTenant: string | null = null;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      throw new Error('getSubscription should not be called when reserveExportUsage is used');
    },
    reserveExportUsage: async (tenantId) => {
      reservedTenant = tenantId;
      return {
        allowed: true,
        planId: 'pro',
        status: 'active',
        exportsUsed: 4,
        exportQuota: 20,
        currentPeriodEnd: new Date(Date.now() + 86_400_000).toISOString(),
      };
    },
  };
  const middleware = createRequireEntitlement(deps, 'objection-pack', { enforceQuota: true });
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-atomic', uid: 'user-6' },
      token: { tenantId: 'tenant-atomic' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(reservedTenant, 'tenant-atomic');
  assert.equal((req as any).quotaReserved, true);
  assert.equal((req as any).quotaReservedTenantId, 'tenant-atomic');
  assert.equal((req as any).entitlementSource, 'subscription');
});

