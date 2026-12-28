/**
 * ============================================================
 * FILE: scripts/entitlement-middleware.test.ts
 * PURPOSE:
 *   Test suite for createRequireEntitlement middleware: fail-closed auth,
 *   decodedToken fast-path, ordered tier hierarchy (free < pro < team < enterprise),
 *   quota enforcement, and fail-closed unavailable DB behavior.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequireEntitlement, meetsRequiredTier } from '../src/server/requireEntitlement.js';
import type { EntitlementDeps } from '../src/server/requireEntitlement.js';
import type { PlanTier, SubscriptionRecord } from '../src/services/billing/types.js';

function createMockReqRes(options: {
  auth?: {
    identity?: { tenantId?: string; uid?: string; role?: string; isSuperAdmin?: boolean };
    decodedToken?: { plan?: string; tenantId?: string };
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

function makeActiveSub(tenantId: string, planId: PlanTier, overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    tenantId,
    planId,
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: '2026-11-15T00:00:00Z',
    exportQuota: 20,
    exportsUsed: 5,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

test('requireEntitlement fails closed with 401 UNAUTHENTICATED when req.auth is missing', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
    },
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({});

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(storeCalled, false);
  assert.equal(getStatus(), 401);
  assert.equal(getPayload().code, 'UNAUTHENTICATED');
});

test('requireEntitlement fails closed with 401 UNAUTHENTICATED when req.auth.identity is missing', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => null,
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      decodedToken: { plan: 'enterprise', tenantId: 'tenant-1' },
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

test('requireEntitlement authorizes immediately when decodedToken has active plan tier meeting default pro requirement', async () => {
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
      decodedToken: { plan: 'pro', tenantId: 'tenant-fast' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(storeCalled, false, 'Should not query Firestore if decodedToken has pro plan');
});

test('requireEntitlement ignores dead req.auth.token and falls back to store', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
    },
  };
  const middleware = createRequireEntitlement(deps, 'spatial-analytics');
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-dead-prop', uid: 'user-1' },
      token: { plan: 'enterprise', tenantId: 'tenant-dead-prop' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(storeCalled, true, 'Must not fast-path on dead req.auth.token property');
  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 402);
  assert.equal(getPayload().code, 'SUBSCRIPTION_REQUIRED');
});

test('requireEntitlement fast-path enforces requiredTier and denies pro token on team and enterprise routes', async () => {
  for (const requiredTier of ['team', 'enterprise'] as const) {
    let storeCalled = false;
    const deps: EntitlementDeps = {
      getSubscription: async (tId) => {
        storeCalled = true;
        return makeActiveSub(tId, 'pro');
      },
    };
    const middleware = createRequireEntitlement(deps, 'commercial-feature', { requiredTier });
    const { req, res, getStatus, getPayload } = createMockReqRes({
      auth: {
        identity: { tenantId: 'tenant-pro', uid: 'user-pro' },
        decodedToken: { plan: 'pro', tenantId: 'tenant-pro' },
      },
    });

    let nextCalled = false;
    await middleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(storeCalled, true, `pro decodedToken must not fast-path on ${requiredTier} route`);
    assert.equal(nextCalled, false);
    assert.equal(getStatus(), 402);
    assert.equal(getPayload().code, 'TIER_UPGRADE_REQUIRED');
    assert.equal(getPayload().currentTier, 'pro');
    assert.equal(getPayload().requiredTier, requiredTier);
  }
});

test('requireEntitlement fast-path allows decodedToken plan at or above requiredTier', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
    },
  };
  const middleware = createRequireEntitlement(deps, 'team-analytics', { requiredTier: 'team' });
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-ent', uid: 'user-ent' },
      decodedToken: { plan: 'enterprise', tenantId: 'tenant-ent' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(storeCalled, false);
});

test('requireEntitlement enforces full ordered tier hierarchy (free < pro < team < enterprise) on store check', async () => {
  const cases: Array<{ current: PlanTier; required: PlanTier; allowed: boolean }> = [
    { current: 'free', required: 'pro', allowed: false },
    { current: 'free', required: 'team', allowed: false },
    { current: 'free', required: 'enterprise', allowed: false },
    { current: 'pro', required: 'pro', allowed: true },
    { current: 'pro', required: 'team', allowed: false },
    { current: 'pro', required: 'enterprise', allowed: false },
    { current: 'team', required: 'pro', allowed: true },
    { current: 'team', required: 'team', allowed: true },
    { current: 'team', required: 'enterprise', allowed: false },
    { current: 'enterprise', required: 'pro', allowed: true },
    { current: 'enterprise', required: 'team', allowed: true },
    { current: 'enterprise', required: 'enterprise', allowed: true },
  ];

  for (const c of cases) {
    assert.equal(meetsRequiredTier(c.current, c.required), c.allowed);
    const deps: EntitlementDeps = {
      getSubscription: async (tId) => makeActiveSub(tId, c.current),
    };
    const middleware = createRequireEntitlement(deps, 'tiered-feature', { requiredTier: c.required });
    const { req, res, getStatus, getPayload } = createMockReqRes({
      auth: {
        identity: { tenantId: `tenant-${c.current}`, uid: 'user-tier' },
        decodedToken: { tenantId: `tenant-${c.current}` },
      },
    });

    let nextCalled = false;
    await middleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, c.allowed, `${c.current} vs ${c.required} should be allowed=${c.allowed}`);
    if (!c.allowed) {
      assert.equal(getStatus(), 402);
      assert.equal(getPayload().code, 'TIER_UPGRADE_REQUIRED');
      assert.equal(getPayload().currentTier, c.current);
      assert.equal(getPayload().requiredTier, c.required);
    }
  }
});

test('requireEntitlement allows verified super_admin identity to bypass commercial checks', async () => {
  let storeCalled = false;
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      storeCalled = true;
      return null;
    },
  };
  const middleware = createRequireEntitlement(deps, 'enterprise-feature', {
    requiredTier: 'enterprise',
    enforceQuota: true,
  });
  const { req, res } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-admin', uid: 'admin-1', role: 'super_admin', isSuperAdmin: true },
      decodedToken: {},
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(storeCalled, false);
});

test('requireEntitlement falls back to Firestore store when decodedToken lacks plan claim', async () => {
  const subRecord = makeActiveSub('tenant-fallback', 'pro');

  const deps: EntitlementDeps = {
    getSubscription: async (tId: string) => (tId === 'tenant-fallback' ? subRecord : null),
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
  const subRecord = makeActiveSub('tenant-pastdue', 'pro', {
    status: 'past_due',
    exportsUsed: 2,
  });

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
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

test('requireEntitlement returns 402 with QUOTA_EXHAUSTED when export quota is full', async () => {
  const subRecord = makeActiveSub('tenant-maxed', 'pro', {
    exportQuota: 10,
    exportsUsed: 10,
  });

  const deps: EntitlementDeps = {
    getSubscription: async () => subRecord,
  };
  const middleware = createRequireEntitlement(deps, 'dossier-export', { enforceQuota: true });
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-maxed', uid: 'user-5' },
      decodedToken: { tenantId: 'tenant-maxed' },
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

test('requireEntitlement fails closed with 500 when subscription store throws', async () => {
  const deps: EntitlementDeps = {
    getSubscription: async () => {
      throw new Error('Firestore unavailable');
    },
  };
  const middleware = createRequireEntitlement(deps, 'objection-pack', { enforceQuota: true });
  const { req, res, getStatus, getPayload } = createMockReqRes({
    auth: {
      identity: { tenantId: 'tenant-outage', uid: 'user-6' },
      decodedToken: { plan: 'enterprise', tenantId: 'tenant-outage' },
    },
  });

  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 500);
  assert.equal(getPayload().code, 'ENTITLEMENT_CHECK_FAILED');
});

test('objectionPackEntitlementMiddleware fails closed with 500 when getDb() is null', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  const match = serverSrc.match(
    /const objectionPackEntitlementMiddleware[\s\S]*?const db = getDb\(\);\s*if \(!db\) \{([\s\S]*?)\}/
  );
  assert.ok(match, 'objectionPackEntitlementMiddleware must check !db');
  assert.match(match[1], /res\.status\(500\)/, 'objectionPackEntitlementMiddleware must return HTTP 500 when db is null');
  assert.doesNotMatch(
    match[1],
    /return next\(\)/,
    'objectionPackEntitlementMiddleware must not fail open by calling next() when db is null'
  );
});
