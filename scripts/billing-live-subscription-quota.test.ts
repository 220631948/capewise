/**
 * ============================================================
 * FILE: scripts/billing-live-subscription-quota.test.ts
 * PURPOSE:
 *   End-to-end unit & concurrency test suite verifying live subscription
 *   lifecycle enforcement, mandate-token-matched cancellation, webhook
 *   sanitization, live member seat caps, and atomic export quota reservation
 *   with transactional refund on PDF render failure.
 *
 * RESPONSIBILITIES:
 *   - Verify CANCELLED ITN token matching, maxUsers reset to 2, and idempotency
 *   - Verify BillingEntitlementResolver & createRequireEntitlement expiry checks
 *   - Verify live active member counting & effective maxUsers on plan expiry
 *   - Verify concurrent PDF export reservation (1 remaining unit -> one 200, one 402)
 *   - Verify transactional quota refund on PDF render crash & non-negative floor
 *   - Verify super_admin and per-parcel token bypasses do not deduct tenant quota
 *   - Verify static route contracts in server.ts (webhook sanitization & resume guards)
 *
 * RUN:
 *   npx tsx --test scripts/billing-live-subscription-quota.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import type { Server } from 'node:http';

import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import {
  SubscriptionStore,
  countActiveTenantMembers,
  resolveEffectiveMaxUsers,
  sanitizeSubscriptionForClient,
} from '../src/services/billing/SubscriptionStore.ts';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver.ts';
import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes.ts';
import { createValuationAppealPacketHandler } from '../src/server/routes/valuationAppealPacket.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';

function createSerializedFakeFirestore() {
  const store = new Map<string, Record<string, any>>();
  // Serialize runTransaction calls to model Firestore optimistic concurrency / atomicity
  let txQueue: Promise<unknown> = Promise.resolve();

  const makeDocRef = (collName: string, docId: string) => {
    const key = `${collName}/${docId}`;
    return {
      _key: key,
      id: docId,
      get: async () => ({
        exists: store.has(key),
        id: docId,
        data: () => (store.has(key) ? { ...store.get(key) } : null),
      }),
      set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
    };
  };

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => makeDocRef(collName, docId),
      where: (field: string, _op: string, val: any) => ({
        get: async () => {
          const docs: Array<{ id: string; data: () => Record<string, any> }> = [];
          for (const [key, doc] of store.entries()) {
            if (key.startsWith(`${collName}/`) && doc[field] === val) {
              docs.push({
                id: key.slice(collName.length + 1),
                data: () => ({ ...doc }),
              });
            }
          }
          return { docs, empty: docs.length === 0 };
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const execute = async () => {
        const pendingWrites: Array<{ ref: any; data: any; options?: any }> = [];
        const tx = {
          get: async (ref: any) => ref.get(),
          set: (ref: any, data: any, options?: any) => {
            pendingWrites.push({ ref, data, options });
          },
          update: (ref: any, data: any) => {
            pendingWrites.push({ ref, data, options: { merge: true } });
          },
        };
        const result = await fn(tx);
        for (const w of pendingWrites) {
          await w.ref.set(w.data, w.options);
        }
        return result;
      };
      const next = txQueue.then(execute, execute);
      txQueue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    _store: store,
  };
}

describe('SubscriptionWebhookProcessor — Token-matched CANCELLED ITN & maxUsers reset', () => {
  test('ignores stale CANCELLED ITN carrying previousGatewaySubscriptionToken and preserves upgraded Team plan', async () => {
    const db = createSerializedFakeFirestore();
    await db.collection('tenants').doc('tenant-upgrade').set({
      id: 'tenant-upgrade',
      name: 'Upgrade Co',
      maxUsers: 15,
    });
    await db.collection('subscriptions').doc('tenant-upgrade').set({
      tenantId: 'tenant-upgrade',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-20T00:00:00.000Z',
      currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 3,
      maxUsers: 15,
      monthlyPriceZar: 660,
      gatewaySubscriptionToken: 'tok_new_team',
      updatedAt: '2026-12-20T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: db as any });
    const staleResult = await processor.process({
      tenantId: 'tenant-upgrade',
      planId: 'pro',
      gatewayPaymentId: 'pf_cancel_old_pro',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_old_pro',
      now: new Date('2026-12-28T08:00:00.000Z'),
    });

    assert.equal(staleResult.success, true);
    assert.equal(staleResult.message, 'STALE_MANDATE_TOKEN_IGNORED');
    assert.equal(staleResult.subscription?.planId, 'team');
    assert.equal(staleResult.subscription?.status, 'active');

    const subAfter = (await db.collection('subscriptions').doc('tenant-upgrade').get()).data();
    const tenantAfter = (await db.collection('tenants').doc('tenant-upgrade').get()).data();
    assert.equal(subAfter?.status, 'active');
    assert.equal(subAfter?.planId, 'team');
    assert.equal(subAfter?.gatewaySubscriptionToken, 'tok_new_team');
    assert.equal(tenantAfter?.maxUsers, 15);
  });

  test('cancels active mandate on matching token, resets tenants/{tenantId}.maxUsers to 2, and is idempotent on retry', async () => {
    const db = createSerializedFakeFirestore();
    await db.collection('tenants').doc('tenant-cancel-match').set({
      id: 'tenant-cancel-match',
      name: 'Cancel Match Co',
      maxUsers: 15,
    });
    await db.collection('subscriptions').doc('tenant-cancel-match').set({
      tenantId: 'tenant-cancel-match',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 10,
      maxUsers: 15,
      monthlyPriceZar: 660,
      gatewaySubscriptionToken: 'tok_active_team',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: db as any });
    const first = await processor.process({
      tenantId: 'tenant-cancel-match',
      planId: 'team',
      gatewayPaymentId: 'pf_cancel_active_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_active_team',
      now: new Date('2026-12-28T09:00:00.000Z'),
    });

    assert.equal(first.success, true);
    assert.equal(first.alreadyProcessed, false);
    assert.equal(first.subscription?.status, 'canceled');
    assert.equal(first.subscription?.maxUsers, 2);

    const tenantAfter = (await db.collection('tenants').doc('tenant-cancel-match').get()).data();
    assert.equal(tenantAfter?.maxUsers, 2);

    // Webhook response sanitization strips gatewaySubscriptionToken and exposes hasGatewayMandate
    const sanitized = sanitizeSubscriptionForClient(first.subscription!);
    assert.equal(sanitized.hasGatewayMandate, true);
    assert.equal('gatewaySubscriptionToken' in sanitized, false);

    // Retry must be idempotent
    const retry = await processor.process({
      tenantId: 'tenant-cancel-match',
      planId: 'team',
      gatewayPaymentId: 'pf_cancel_active_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_active_team',
      now: new Date('2026-12-28T09:05:00.000Z'),
    });
    assert.equal(retry.success, true);
    assert.equal(retry.alreadyProcessed, true);
  });
});

describe('BillingEntitlementResolver — Live currentPeriodEnd expiry', () => {
  test('denies with SUBSCRIPTION_INACTIVE once currentPeriodEnd <= now even when status is active and cancelAtPeriodEnd is true', async () => {
    const db = createSerializedFakeFirestore();
    const subStore = new SubscriptionStore({ db: db as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-expiring',
      planId: 'team',
      status: 'active',
      cancelAtPeriodEnd: true,
      currentPeriodStart: '2026-11-28T00:00:00.000Z',
      currentPeriodEnd: '2026-12-28T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 4,
      maxUsers: 15,
      updatedAt: '2026-11-28T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
      now: () => new Date('2026-12-28T00:00:00.000Z'),
    });

    const result = await resolver.resolve({
      uid: 'user-1',
      tenantId: 'tenant-expiring',
      sg26: 'C0160000000000010000000000',
    });

    assert.equal(result.entitled, false);
    assert.equal(result.reason, 'SUBSCRIPTION_INACTIVE');
  });
});

describe('Live seat counting & effective maxUsers', () => {
  test('countActiveTenantMembers counts only active non-alias tenant users and resolveEffectiveMaxUsers drops to 2 on expiry', async () => {
    const db = createSerializedFakeFirestore();
    await db.collection('users').doc('u1').set({ tenantId: 'tenant-seats', status: 'active' });
    await db.collection('users').doc('u2').set({ tenantId: 'tenant-seats', status: 'active' });
    await db.collection('users').doc('u3').set({ tenantId: 'tenant-seats', status: 'active' });
    await db.collection('users').doc('u4-disabled').set({ tenantId: 'tenant-seats', status: 'disabled' });
    await db.collection('users').doc('u5-alias').set({ tenantId: 'tenant-seats', status: 'active', aliasFor: 'u1' });
    await db.collection('users').doc('u6-other').set({ tenantId: 'other-tenant', status: 'active' });

    const activeCount = await countActiveTenantMembers(db as any, 'tenant-seats');
    assert.equal(activeCount, 3);

    const nowMs = Date.parse('2026-12-28T12:00:00.000Z');
    const activeTeamMax = resolveEffectiveMaxUsers(
      {
        tenantId: 'tenant-seats',
        planId: 'team',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 200,
        exportsUsed: 0,
        maxUsers: 15,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      nowMs
    );
    assert.equal(activeTeamMax, 15);

    const expiredTeamMax = resolveEffectiveMaxUsers(
      {
        tenantId: 'tenant-seats',
        planId: 'team',
        status: 'active',
        cancelAtPeriodEnd: true,
        currentPeriodStart: '2026-11-01T00:00:00.000Z',
        currentPeriodEnd: '2026-12-01T00:00:00.000Z',
        exportQuota: 200,
        exportsUsed: 0,
        maxUsers: 15,
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
      nowMs
    );
    assert.equal(expiredTeamMax, 2);
  });
});

describe('Atomic export quota reservation, concurrency & render-crash refund', () => {
  test('two parallel planning dossier requests with 1 remaining unit yield exactly one 200 and one 402 QUOTA_EXHAUSTED', async () => {
    const db = createSerializedFakeFirestore();
    const subStore = new SubscriptionStore({ db: db as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-race',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
      currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
      exportQuota: 50,
      exportsUsed: 49, // Exactly 1 unit remaining
      maxUsers: 5,
      updatedAt: new Date().toISOString(),
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).auth = {
        identity: { uid: 'user-race', tenantId: 'tenant-race', role: 'standard_user', isSuperAdmin: false },
      };
      next();
    });
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-race' }),
        verificationLedger: new Map(),
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const url = `http://127.0.0.1:${addr.port}/api/planning/dossier/generate`;

    try {
      const [r1, r2] = await Promise.all([
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ erfNumber: '1001', suburb: 'Claremont' }),
        }),
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ erfNumber: '1002', suburb: 'Claremont' }),
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 402]);

      const failedResp = r1.status === 402 ? r1 : r2;
      const failedBody = (await failedResp.json()) as { code?: string };
      assert.equal(failedBody.code, 'QUOTA_EXHAUSTED');

      const finalSub = await subStore.getSubscription('tenant-race');
      assert.equal(finalSub?.exportsUsed, 50);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('simulated PDF render crash refunds the reserved export unit transactionally and never drops below 0', async () => {
    const db = createSerializedFakeFirestore();
    const subStore = new SubscriptionStore({ db: db as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-crash',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
      currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
      exportQuota: 50,
      exportsUsed: 10,
      maxUsers: 5,
      updatedAt: new Date().toISOString(),
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).auth = {
        identity: { uid: 'user-crash', tenantId: 'tenant-crash', role: 'standard_user', isSuperAdmin: false },
      };
      next();
    });
    app.post(
      '/api/valuation/appeal/generate-packet',
      createValuationAppealPacketHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        loadPdfLib: async () => {
          throw new Error('SIMULATED_PDF_RENDER_CRASH');
        },
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '2001', suburb: 'Retreat' }),
      });
      assert.equal(res.status, 500);

      const afterCrash = await subStore.getSubscription('tenant-crash');
      assert.equal(afterCrash?.exportsUsed, 10, 'Reserved export unit must be refunded after PDF render crash');

      // Verify refundExportUsage floor at 0
      await subStore.upsertSubscription({
        ...afterCrash!,
        exportsUsed: 0,
      });
      const zeroRefund = await subStore.refundExportUsage('tenant-crash');
      assert.equal(zeroRefund.refunded, false);
      assert.equal(zeroRefund.exportsUsed, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('super_admin and per-parcel token requests bypass tenant subscription quota deductions', async () => {
    const db = createSerializedFakeFirestore();
    const subStore = new SubscriptionStore({ db: db as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-bypass',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: new Date(Date.now() - 86_400_000).toISOString(),
      currentPeriodEnd: new Date(Date.now() + 29 * 86_400_000).toISOString(),
      exportQuota: 5,
      exportsUsed: 5, // Exhausted
      maxUsers: 5,
      updatedAt: new Date().toISOString(),
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const mode = req.headers['x-test-mode'];
      if (mode === 'super_admin') {
        (req as any).auth = {
          identity: { uid: 'sa-1', tenantId: 'tenant-bypass', role: 'super_admin', isSuperAdmin: true },
        };
      } else {
        (req as any).auth = {
          identity: { uid: 'u-1', tenantId: 'tenant-bypass', role: 'standard_user', isSuperAdmin: false },
        };
        (req as any).isTokenEntitled = true;
      }
      next();
    });
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-bypass' }),
        verificationLedger: new Map(),
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const url = `http://127.0.0.1:${addr.port}/api/planning/dossier/generate`;

    try {
      const saRes = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-mode': 'super_admin' },
        body: JSON.stringify({ erfNumber: '3001', suburb: 'Newlands' }),
      });
      assert.equal(saRes.status, 200);

      const tokRes = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-mode': 'token' },
        body: JSON.stringify({ erfNumber: '3002', suburb: 'Newlands' }),
      });
      assert.equal(tokRes.status, 200);

      const sub = await subStore.getSubscription('tenant-bypass');
      assert.equal(sub?.exportsUsed, 5, 'Tenant quota must remain unchanged for super_admin and token unlocks');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Server route static invariants for webhook sanitization & resume guards', () => {
  test('POST /api/billing/webhook applies sanitizeSubscriptionForClient and resume rejects canceled/tokenless mandates', () => {
    const serverSrc = fs.readFileSync('server.ts', 'utf8');

    // Webhook must sanitize subscription before returning
    assert.match(
      serverSrc,
      /subscription:\s*subResult\.subscription\s*\?\s*sanitizeSubscriptionForClient\(subResult\.subscription\)\s*:\s*undefined/,
      'POST /api/billing/webhook must apply sanitizeSubscriptionForClient'
    );

    // Resume must reject permanently canceled subscriptions and missing gateway tokens
    const resumeBlockMatch = serverSrc.match(
      /app\.post\(\s*"\/api\/billing\/subscription\/resume"[\s\S]*?subStore\.resumeSubscription\(tenantId\)/
    );
    assert.ok(resumeBlockMatch, 'Resume route block must exist');
    assert.match(resumeBlockMatch[0], /existing\.status === 'canceled'/, 'Resume must reject canceled status');
    assert.match(resumeBlockMatch[0], /if \(!token\)/, 'Resume must reject missing gatewaySubscriptionToken');

    // change-plan and invites must use live member counts & live effective maxUsers
    assert.match(serverSrc, /countActiveTenantMembers\(db,\s*tenantId\)/, 'change-plan must count active members live');
    assert.match(serverSrc, /countActiveTenantMembers\(db,\s*resolvedTenantId\)/, 'invites must count active members live');
    assert.match(serverSrc, /resolveEffectiveMaxUsers\(subscription\)/, 'invites must resolve effective maxUsers from live subscription');
  });
});
