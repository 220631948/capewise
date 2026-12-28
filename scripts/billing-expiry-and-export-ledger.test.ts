/**
 * ============================================================
 * FILE: scripts/billing-expiry-and-export-ledger.test.ts
 * PURPOSE:
 *   End-to-end unit and integration test suite covering:
 *   1. SubscriptionWebhookProcessor token matching on CANCELLED ITNs,
 *      tenant maxUsers reset to 2, and entitlement cache invalidation.
 *   2. Webhook response sanitization and invalid resume guards in server.ts.
 *   3. SubscriptionExpirySweeper transitioning expired active subscriptions
 *      to canceled, resetting maxUsers to 2, syncing Firebase Auth custom
 *      claims, releasing expired pending export reservations, and remaining
 *      idempotent across overlapping runs.
 *   4. BillingEntitlementResolver and createRequireEntitlement enforcing
 *      currentPeriodEnd > now and bounded <= 30s cache TTL.
 *   5. Live tenant member counting and active-subscription seat cap
 *      enforcement (seatLimitService).
 *   6. Transactional export_reservations ledger: concurrent reserve requests
 *      never exceeding exportQuota, idempotent retries, commit on success,
 *      and automatic void on render failure or validation error.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Server } from 'node:http';

import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import {
  SubscriptionStore,
  sanitizeSubscriptionForClient,
} from '../src/services/billing/SubscriptionStore.ts';
import {
  SubscriptionEntitlementCache,
  MAX_ENTITLEMENT_CACHE_TTL_MS,
} from '../src/services/billing/SubscriptionEntitlementCache.ts';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver.ts';
import { SubscriptionExpirySweeper } from '../src/services/billing/SubscriptionExpirySweeper.ts';
import {
  countLiveTenantMembers,
  resolveEffectiveSeatCap,
} from '../src/services/billing/seatLimitService.ts';
import { createRequireEntitlement } from '../src/server/requireEntitlement.ts';
import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes.ts';
import { createValuationAppealPacketHandler } from '../src/server/routes/valuationAppealPacket.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';

/**
 * Serialized in-memory Firestore fake supporting subcollections, where queries,
 * collectionGroup queries, and serialized runTransaction semantics for
 * concurrency testing.
 */
function createTransactionalFakeFirestore() {
  const docs = new Map<string, Record<string, any>>();
  let txQueue = Promise.resolve();

  const makeDocRef = (docPath: string) => ({
    id: docPath.split('/').pop() || '',
    path: docPath,
    get: async () => ({
      exists: docs.has(docPath),
      id: docPath.split('/').pop() || '',
      data: () => (docs.has(docPath) ? { ...docs.get(docPath) } : undefined),
    }),
    set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
      if (options?.merge && docs.has(docPath)) {
        docs.set(docPath, { ...docs.get(docPath), ...data });
      } else {
        docs.set(docPath, { ...data });
      }
    },
    update: async (patch: Record<string, any>) => {
      if (!docs.has(docPath)) {
        throw new Error(`NOT_FOUND: ${docPath}`);
      }
      docs.set(docPath, { ...docs.get(docPath), ...patch });
    },
    collection: (subName: string) => makeCollectionRef(`${docPath}/${subName}`),
  });

  const applyFilter = (
    entries: Array<{ path: string; id: string; data: Record<string, any> }>,
    filters: Array<{ field: string; op: string; val: any }>,
    limitCount?: number
  ) => {
    let filtered = entries.filter((entry) =>
      filters.every(({ field, op, val }) => {
        const v = entry.data[field];
        if (op === '==') return v === val;
        if (op === '<=') return typeof v === 'string' && typeof val === 'string' ? v <= val : v <= val;
        if (op === '<') return v < val;
        if (op === '>=') return v >= val;
        if (op === '>') return v > val;
        return false;
      })
    );
    if (typeof limitCount === 'number') {
      filtered = filtered.slice(0, limitCount);
    }
    return {
      empty: filtered.length === 0,
      docs: filtered.map((e) => ({
        id: e.id,
        ref: makeDocRef(e.path),
        data: () => ({ ...e.data }),
      })),
    };
  };

  const makeQuery = (
    sourceFn: () => Array<{ path: string; id: string; data: Record<string, any> }>,
    filters: Array<{ field: string; op: string; val: any }> = [],
    limitCount?: number
  ): any => ({
    where: (field: string, op: string, val: any) =>
      makeQuery(sourceFn, [...filters, { field, op, val }], limitCount),
    limit: (n: number) => makeQuery(sourceFn, filters, n),
    get: async () => applyFilter(sourceFn(), filters, limitCount),
  });

  const makeCollectionRef = (collPath: string) => ({
    doc: (docId: string) => makeDocRef(`${collPath}/${docId}`),
    where: (field: string, op: string, val: any) =>
      makeQuery(() => {
        const prefix = `${collPath}/`;
        const out: Array<{ path: string; id: string; data: Record<string, any> }> = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            out.push({ path: k, id: k.slice(prefix.length), data: v });
          }
        }
        return out;
      }, [{ field, op, val }]),
  });

  return {
    collection: (name: string) => makeCollectionRef(name),
    collectionGroup: (groupName: string) =>
      makeQuery(() => {
        const out: Array<{ path: string; id: string; data: Record<string, any> }> = [];
        for (const [k, v] of docs.entries()) {
          const parts = k.split('/');
          if (parts.length >= 2 && parts[parts.length - 2] === groupName) {
            out.push({ path: k, id: parts[parts.length - 1], data: v });
          }
        }
        return out;
      }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      let resolveOuter!: (v: T) => void;
      let rejectOuter!: (e: unknown) => void;
      const resultPromise = new Promise<T>((resolve, reject) => {
        resolveOuter = resolve;
        rejectOuter = reject;
      });

      txQueue = txQueue.then(async () => {
        const stagedWrites: Array<() => void> = [];
        const tx = {
          get: async (ref: any) => ref.get(),
          set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => {
            stagedWrites.push(() => {
              if (options?.merge && docs.has(ref.path)) {
                docs.set(ref.path, { ...docs.get(ref.path), ...data });
              } else {
                docs.set(ref.path, { ...data });
              }
            });
          },
          update: (ref: any, patch: Record<string, any>) => {
            stagedWrites.push(() => {
              if (!docs.has(ref.path)) {
                throw new Error(`NOT_FOUND: ${ref.path}`);
              }
              docs.set(ref.path, { ...docs.get(ref.path), ...patch });
            });
          },
        };
        try {
          const res = await updateFn(tx);
          for (const w of stagedWrites) w();
          resolveOuter(res);
        } catch (err) {
          rejectOuter(err);
        }
      });

      return resultPromise;
    },
    _docs: docs,
  };
}

describe('Requirement 1 & 2: Webhook token matching, maxUsers reset, and response sanitization', () => {
  test('ignores stale-mandate CANCELLED ITN and preserves upgraded active subscription and maxUsers', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    const cache = new SubscriptionEntitlementCache();
    const subStore = new SubscriptionStore({ db: fakeDb as any, entitlementCache: cache });

    await subStore.upsertSubscription({
      tenantId: 'tenant-upgraded',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 10,
      maxUsers: 15,
      gatewaySubscriptionToken: 'mandate-new-team-002',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await fakeDb.collection('tenants').doc('tenant-upgraded').set({
      id: 'tenant-upgraded',
      maxUsers: 15,
      tier: 'standard',
    });

    const processor = new SubscriptionWebhookProcessor({
      db: fakeDb as any,
      entitlementCache: cache,
    });

    const res = await processor.process({
      tenantId: 'tenant-upgraded',
      planId: 'pro',
      gatewayPaymentId: 'pf_cancel_old_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'mandate-old-pro-001',
    });

    assert.equal(res.success, true);
    assert.equal(res.ignored, true);
    assert.equal(res.message, 'STALE_MANDATE_TOKEN_IGNORED');

    const storedSub = await subStore.getSubscription('tenant-upgraded');
    assert.equal(storedSub?.status, 'active');
    assert.equal(storedSub?.planId, 'team');
    assert.equal(storedSub?.maxUsers, 15);
    const tenantSnap = await fakeDb.collection('tenants').doc('tenant-upgraded').get();
    assert.equal(tenantSnap.data()?.maxUsers, 15);
  });

  test('cancels active subscription, resets tenant maxUsers to 2, and invalidates cache when mandate matches', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    const cache = new SubscriptionEntitlementCache();
    const subStore = new SubscriptionStore({ db: fakeDb as any, entitlementCache: cache });

    const initialSub = {
      tenantId: 'tenant-cancel-match',
      planId: 'enterprise' as const,
      status: 'active' as const,
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 1000,
      exportsUsed: 5,
      maxUsers: 50,
      gatewaySubscriptionToken: 'mandate-ent-active-001',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    await subStore.upsertSubscription(initialSub);
    await fakeDb.collection('tenants').doc('tenant-cancel-match').set({
      id: 'tenant-cancel-match',
      maxUsers: 50,
      tier: 'enterprise',
    });
    cache.set('tenant-cancel-match', initialSub);
    assert.ok(cache.get('tenant-cancel-match'));

    const processor = new SubscriptionWebhookProcessor({
      db: fakeDb as any,
      entitlementCache: cache,
    });

    const res = await processor.process({
      tenantId: 'tenant-cancel-match',
      planId: 'enterprise',
      gatewayPaymentId: 'pf_cancel_match_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'mandate-ent-active-001',
    });

    assert.equal(res.success, true);
    assert.equal(res.ignored, undefined);
    assert.equal(res.subscription?.status, 'canceled');
    assert.equal(res.subscription?.maxUsers, 2);

    const tenantSnap = await fakeDb.collection('tenants').doc('tenant-cancel-match').get();
    assert.equal(tenantSnap.data()?.maxUsers, 2);
    assert.equal(tenantSnap.data()?.tier, 'standard');
    assert.equal(cache.get('tenant-cancel-match'), undefined, 'Cache must be invalidated on cancellation');

    const sanitized = sanitizeSubscriptionForClient(res.subscription);
    assert.equal('gatewaySubscriptionToken' in (sanitized || {}), false);
    assert.equal(sanitized?.hasGatewayMandate, true);
  });

  test('server.ts sanitizes webhook responses, blocks invalid resumes, and declares composite indexes', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(
      serverSrc.includes('subscription: sanitizeSubscriptionForClient(subResult.subscription)'),
      'POST /api/billing/webhook must sanitize subscription before returning'
    );
    assert.ok(
      serverSrc.includes('code: "SUBSCRIPTION_NOT_RESUMABLE"'),
      'POST /api/billing/subscription/resume must reject non-active subscriptions'
    );
    assert.ok(
      serverSrc.includes('code: "MISSING_GATEWAY_MANDATE"'),
      'POST /api/billing/subscription/resume must reject tokenless subscriptions'
    );
    assert.ok(
      serverSrc.includes('"/api/internal/billing/sweep-expired"'),
      'server.ts must mount internal scheduled expiry sweeper route'
    );

    const indexes = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')
    );
    const hasSubExpiryIndex = indexes.indexes.some(
      (idx: any) =>
        idx.collectionGroup === 'subscriptions' &&
        idx.fields?.some((f: any) => f.fieldPath === 'status') &&
        idx.fields?.some((f: any) => f.fieldPath === 'currentPeriodEnd')
    );
    const hasReservationIndex = indexes.indexes.some(
      (idx: any) =>
        idx.collectionGroup === 'export_reservations' &&
        idx.queryScope === 'COLLECTION_GROUP' &&
        idx.fields?.some((f: any) => f.fieldPath === 'status') &&
        idx.fields?.some((f: any) => f.fieldPath === 'expiresAt')
    );
    assert.equal(hasSubExpiryIndex, true, 'firestore.indexes.json must declare subscriptions(status, currentPeriodEnd)');
    assert.equal(hasReservationIndex, true, 'firestore.indexes.json must declare export_reservations(status, expiresAt)');
  });
});

describe('Requirement 3: SubscriptionExpirySweeper', () => {
  test('transitions expired subscriptions to canceled, resets maxUsers to 2, syncs member custom claims, voids stale pending reservations, and is idempotent across overlapping runs', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    const cache = new SubscriptionEntitlementCache();
    const subStore = new SubscriptionStore({ db: fakeDb as any, entitlementCache: cache });

    const sweepNow = new Date('2026-12-28T12:00:00.000Z');

    // Expired active subscription
    await subStore.upsertSubscription({
      tenantId: 'tenant-expired',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-11-28T00:00:00.000Z',
      currentPeriodEnd: '2026-12-28T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 12,
      maxUsers: 15,
      cancelAtPeriodEnd: true,
      updatedAt: '2026-11-28T00:00:00.000Z',
    });
    await fakeDb.collection('tenants').doc('tenant-expired').set({
      id: 'tenant-expired',
      maxUsers: 15,
      tier: 'standard',
    });
    await fakeDb.collection('users').doc('uid-member-1').set({
      uid: 'uid-member-1',
      tenantId: 'tenant-expired',
      role: 'tenant_admin',
    });
    await fakeDb.collection('users').doc('uid-member-2').set({
      uid: 'uid-member-2',
      tenantId: 'tenant-expired',
      role: 'standard_user',
    });

    // Unexpired active subscription with an abandoned pending reservation
    await subStore.upsertSubscription({
      tenantId: 'tenant-active',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-15T00:00:00.000Z',
      currentPeriodEnd: '2027-01-15T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 1,
      maxUsers: 5,
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
    await subStore.reserveExportQuota({
      tenantId: 'tenant-active',
      reservationId: 'res-abandoned-1',
      route: '/api/planning/dossier/generate',
      requestedByUid: 'uid-active-1',
      ttlMs: 60_000,
      now: new Date('2026-12-28T11:50:00.000Z'), // expires at 11:51:00Z <= 12:00:00Z
    });
    assert.equal((await subStore.getSubscription('tenant-active'))?.exportsUsed, 2);

    const claimsWritten: Array<{ uid: string; claims: Record<string, unknown> }> = [];
    const fakeAuth = {
      getUser: async (uid: string) => ({
        customClaims: {
          role: uid === 'uid-member-1' ? 'tenant_admin' : 'standard_user',
          tenantId: 'tenant-expired',
          plan: 'team',
        },
      }),
      setCustomUserClaims: async (uid: string, claims: Record<string, unknown>) => {
        claimsWritten.push({ uid, claims });
      },
    };

    const sweeper = new SubscriptionExpirySweeper({
      db: fakeDb as any,
      auth: fakeAuth,
      entitlementCache: cache,
    });

    // Run two overlapping sweeps concurrently to verify strict idempotency
    const [run1, run2] = await Promise.all([
      sweeper.runSweep({ now: sweepNow }),
      sweeper.runSweep({ now: sweepNow }),
    ]);

    assert.equal(run1.expiredSubscriptions + run2.expiredSubscriptions, 1);
    assert.equal(run1.voidedReservations + run2.voidedReservations, 1);
    assert.equal(claimsWritten.length, 2);
    for (const entry of claimsWritten) {
      assert.equal(entry.claims.plan, 'free');
      assert.equal(entry.claims.tenantId, 'tenant-expired');
    }

    const expiredSub = await subStore.getSubscription('tenant-expired');
    assert.equal(expiredSub?.status, 'canceled');
    assert.equal(expiredSub?.maxUsers, 2);
    const expiredTenant = await fakeDb.collection('tenants').doc('tenant-expired').get();
    assert.equal(expiredTenant.data()?.maxUsers, 2);

    // Active subscription remains active and its abandoned reservation quota is released exactly once
    const activeSub = await subStore.getSubscription('tenant-active');
    assert.equal(activeSub?.status, 'active');
    assert.equal(activeSub?.exportsUsed, 1);
    const resSnap = await fakeDb
      .collection('subscriptions')
      .doc('tenant-active')
      .collection('export_reservations')
      .doc('res-abandoned-1')
      .get();
    assert.equal(resSnap.data()?.status, 'voided');
    assert.equal(resSnap.data()?.voidReason, 'RESERVATION_EXPIRED');
  });
});

describe('Requirement 4: BillingEntitlementResolver expiry & bounded 30s cache TTL', () => {
  test('BillingEntitlementResolver rejects active subscription once currentPeriodEnd <= now', async () => {
    const fixedNow = Date.parse('2026-12-28T12:00:00.000Z');
    const resolver = new BillingEntitlementResolver({
      now: () => fixedNow,
      getSubscription: async () => ({
        tenantId: 'tenant-overtime',
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-11-28T00:00:00.000Z',
        currentPeriodEnd: '2026-12-28T12:00:00.000Z',
        exportQuota: 50,
        exportsUsed: 0,
        updatedAt: '2026-11-28T00:00:00.000Z',
      }),
    });

    const result = await resolver.resolve({
      uid: 'u1',
      tenantId: 'tenant-overtime',
      sg26: 'C0160000000000010000000000',
    });

    assert.equal(result.entitled, false);
    assert.equal(result.reason, 'SUBSCRIPTION_INACTIVE');
    assert.equal(result.expired, true);
  });

  test('SubscriptionEntitlementCache clamps requested TTL to <= 30 seconds', () => {
    const cache = new SubscriptionEntitlementCache({ ttlMs: 120_000 });
    assert.equal(cache.getTtlMs(), MAX_ENTITLEMENT_CACHE_TTL_MS);
  });
});

describe('Requirement 5: Live member counts and effective seat caps', () => {
  test('countLiveTenantMembers counts active unique members and ignores disabled/alias docs', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    await fakeDb.collection('users').doc('u1').set({ uid: 'u1', tenantId: 't-seats', role: 'tenant_admin' });
    await fakeDb.collection('users').doc('u2').set({ uid: 'u2', tenantId: 't-seats', role: 'standard_user' });
    await fakeDb.collection('users').doc('u3').set({ uid: 'u3', tenantId: 't-seats', role: 'standard_user' });
    await fakeDb.collection('users').doc('u4-disabled').set({ uid: 'u4', tenantId: 't-seats', disabled: true });
    await fakeDb.collection('users').doc('u1-alias').set({ uid: 'u1', tenantId: 't-seats', aliasFor: 'u1' });
    await fakeDb.collection('users').doc('other').set({ uid: 'other', tenantId: 't-other', role: 'standard_user' });

    const count = await countLiveTenantMembers(fakeDb as any, 't-seats');
    assert.equal(count, 3);
  });

  test('resolveEffectiveSeatCap returns 2 when subscription is canceled or expired', () => {
    const nowMs = Date.parse('2026-12-28T12:00:00.000Z');
    assert.equal(resolveEffectiveSeatCap(null, nowMs), 2);
    assert.equal(
      resolveEffectiveSeatCap(
        {
          tenantId: 't1',
          planId: 'team',
          status: 'active',
          currentPeriodStart: '2026-11-01T00:00:00.000Z',
          currentPeriodEnd: '2026-12-01T00:00:00.000Z',
          exportQuota: 200,
          exportsUsed: 0,
          maxUsers: 15,
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
        nowMs
      ),
      2
    );
    assert.equal(
      resolveEffectiveSeatCap(
        {
          tenantId: 't1',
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
      ),
      15
    );
  });
});

describe('Requirement 6: Concurrent export_reservations ledger and PDF route lifecycle', () => {
  test('concurrent reserveExportQuota calls never exceed exportQuota and idempotent retries do not double-charge', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-concurrent',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 3,
      exportsUsed: 0,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    // Fire 10 concurrent reservation requests against a quota of 3
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        subStore.reserveExportQuota({
          tenantId: 'tenant-concurrent',
          reservationId: `req-burst-${idx}`,
          route: '/api/planning/dossier/generate',
          requestedByUid: `user-${idx}`,
          now: new Date('2026-12-28T12:00:00.000Z'),
        })
      )
    );

    const reserved = results.filter((r) => r.reserved);
    const rejected = results.filter((r) => !r.reserved && r.reason === 'QUOTA_EXHAUSTED');
    assert.equal(reserved.length, 3);
    assert.equal(rejected.length, 7);
    assert.equal((await subStore.getSubscription('tenant-concurrent'))?.exportsUsed, 3);

    // Retry with an existing reservationId is idempotent and does not increment exportsUsed
    const retry = await subStore.reserveExportQuota({
      tenantId: 'tenant-concurrent',
      reservationId: reserved[0].reservationId,
      route: '/api/planning/dossier/generate',
      requestedByUid: 'user-0',
      now: new Date('2026-12-28T12:00:00.000Z'),
    });
    assert.equal(retry.reserved, true);
    assert.equal(retry.alreadyReserved, true);
    assert.equal((await subStore.getSubscription('tenant-concurrent'))?.exportsUsed, 3);
  });

  test('planning dossier and valuation appeal handlers commit reservations on success and void them on 400 Null Island', async () => {
    const fakeDb = createTransactionalFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-pdf',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 2,
      exportsUsed: 0,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).auth = {
        identity: { uid: 'uid-pdf', tenantId: 'tenant-pdf', role: 'standard_user', isSuperAdmin: false },
      };
      next();
    });

    const reserveMiddleware = createRequireEntitlement(
      {
        getSubscription: (tId) => subStore.getSubscription(tId),
        reserveExportQuota: (input) => subStore.reserveExportQuota(input),
        now: () => Date.parse('2026-12-28T12:00:00.000Z'),
      },
      'pdf-export',
      { enforceQuota: true }
    );

    app.post(
      '/api/planning/dossier/generate',
      reserveMiddleware,
      createPlanningDossierHandler({
        getDb: () => fakeDb,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => res.status(err?.status || 500).json({ success: false, error: err?.message }),
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-pdf' }),
        verificationLedger: new Map(),
      })
    );

    app.post(
      '/api/valuation/appeal/generate-packet',
      reserveMiddleware,
      createValuationAppealPacketHandler({
        getDb: () => fakeDb,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => res.status(err?.status || 500).json({ success: false, error: err?.message }),
      })
    );

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Null Island dossier request must void reservation so exportsUsed stays 0
      const failRes = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'res-null-island-1' },
        body: JSON.stringify({ erfNumber: '1042', coordinates: [0, 0] }),
      });
      assert.equal(failRes.status, 400);
      assert.equal((await subStore.getSubscription('tenant-pdf'))?.exportsUsed, 0);
      const voidedSnap = await fakeDb
        .collection('subscriptions')
        .doc('tenant-pdf')
        .collection('export_reservations')
        .doc('res-null-island-1')
        .get();
      assert.equal(voidedSnap.data()?.status, 'voided');

      // 2. Valid planning dossier commits reservation (exportsUsed -> 1)
      const ok1 = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'res-dossier-ok-1' },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
      });
      assert.equal(ok1.status, 200);
      assert.equal((await subStore.getSubscription('tenant-pdf'))?.exportsUsed, 1);
      const committed1 = await fakeDb
        .collection('subscriptions')
        .doc('tenant-pdf')
        .collection('export_reservations')
        .doc('res-dossier-ok-1')
        .get();
      assert.equal(committed1.data()?.status, 'committed');
      assert.ok(committed1.data()?.sealHash);

      // 3. Valid valuation appeal packet commits reservation (exportsUsed -> 2)
      const ok2 = await fetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'res-appeal-ok-2' },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
      });
      assert.equal(ok2.status, 200);
      assert.equal((await subStore.getSubscription('tenant-pdf'))?.exportsUsed, 2);
      const committed2 = await fakeDb
        .collection('subscriptions')
        .doc('tenant-pdf')
        .collection('export_reservations')
        .doc('res-appeal-ok-2')
        .get();
      assert.equal(committed2.data()?.status, 'committed');

      // 4. Third request is rejected with 402 QUOTA_EXHAUSTED before PDF rendering
      const exhausted = await fetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'res-appeal-over-3' },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
      });
      assert.equal(exhausted.status, 402);
      const exhaustedJson: any = await exhausted.json();
      assert.equal(exhaustedJson.code, 'QUOTA_EXHAUSTED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
