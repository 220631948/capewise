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

test('requireEntitlement authorizes immediately when JWT token has active plan tier', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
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

  assert.equal(nextCalled, true);
  assert.equal(storeCalled, false, 'Should not query Firestore if token has pro plan');
});

test('requireEntitlement falls back to Firestore store when token lacks plan claim', async () => {
  const subRecord: SubscriptionRecord = {
    tenantId: 'tenant-fallback',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: '2026-11-15T00:00:00Z',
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
    currentPeriodEnd: '2026-11-15T00:00:00Z',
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
