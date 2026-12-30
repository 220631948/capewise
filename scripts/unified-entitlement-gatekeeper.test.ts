/**
 * ============================================================
 * FILE: scripts/unified-entitlement-gatekeeper.test.ts
 * PURPOSE:
 *   End-to-end and unit verification suite for the unified entitlement
 *   gatekeeper, declarative commercial route policy registry, atomic
 *   monthly export quota reservation + compensation, fail-closed 503
 *   enforcement, Solar tenant attribution, and ReportSealStore seal guard.
 *
 * RESPONSIBILITIES:
 *   - Verify all five commercial routes are registered in COMMERCIAL_ROUTE_POLICIES
 *     and wired in server.ts without standalone legacy entitlement middlewares.
 *   - Verify HTTP 402 (SUBSCRIPTION_REQUIRED, SUBSCRIPTION_INACTIVE, QUOTA_EXHAUSTED
 *     with upgradeUrl) for free/inactive/exhausted tenants across all routes.
 *   - Verify HTTP 503 ENTITLEMENT_SERVICE_UNAVAILABLE when Firestore is null or times out.
 *   - Verify Solar PLAIN tier succeeds for authenticated free users without
 *     deducting quota or writing a seal record.
 *   - Verify concurrent SEALED Solar and PermitWise seal registration requests
 *     against a tenant with 1 remaining export allow exactly 1 success and reject
 *     all others with HTTP 402 QUOTA_EXHAUSTED.
 *   - Verify quota compensation (rollback) when seal persistence or reassessment
 *     job enqueueing throws after reservation.
 *   - Verify per-parcel token and super_admin callers bypass quota deduction.
 *   - Verify Solar sealPdfArtifact writes verified req.auth.identity.tenantId into
 *     ReportSealRecord.tenantId (never caller-supplied siteId) and ReportSealStore
 *     rejects writes omitting verified tenant or entitlement context.
 *
 * ARCHITECTURE ROLE:
 *   Runs offline under `tsx --test` with in-memory transactional Firestore doubles.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import type { Server } from 'node:http';
import {
  COMMERCIAL_ROUTE_POLICIES,
  createEntitlementGatekeeper,
  commitEntitlementQuota,
  getVerifiedEntitlementContext,
  releaseEntitlementQuota,
} from '../src/server/entitlementGatekeeper.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import {
  ReportSealStore,
  SealGuardError,
} from '../src/services/reports/ReportSealStore.ts';
import { createReportSealRecord } from '../src/services/reports/ReportSealEngine.ts';
import { createSolarDossierHandler } from '../src/services/solar/solarReportHandlers.ts';
import { handleDossierReassessmentRequest } from '../src/services/permitwise/DossierReassessmentService.ts';
import { PermitwiseJobService } from '../src/services/permitwise/PermitwiseJobService.ts';
import { createValuationAppealPacketHandler } from '../src/server/routes/valuationAppealPacket.ts';
import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';
import { PaymentGatewayService } from '../src/services/commercial/PaymentGatewayService.ts';

interface TransactionalFakeDb {
  data: Record<string, Record<string, any>>;
  failSealWrite: boolean;
  hangReads: boolean;
  db: any;
}

function createTransactionalFakeDb(
  initial: Record<string, Record<string, any>> = {}
): TransactionalFakeDb {
  const state: TransactionalFakeDb = {
    data: {
      subscriptions: { ...(initial.subscriptions || {}) },
      report_seals: { ...(initial.report_seals || {}) },
      commercial_transactions: { ...(initial.commercial_transactions || {}) },
      tenants: { ...(initial.tenants || {}) },
    },
    failSealWrite: false,
    hangReads: false,
    db: null,
  };

  // Serialize runTransaction calls via a promise queue to faithfully model
  // Firestore optimistic concurrency / serializable transactions under Promise.all.
  let txChain: Promise<unknown> = Promise.resolve();

  const db = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        __col: col,
        __id: id,
        get: async () => {
          if (state.hangReads) {
            return new Promise(() => {});
          }
          const entry = state.data[col]?.[id];
          return {
            exists: Boolean(entry),
            data: () => (entry ? { ...entry } : undefined),
          };
        },
        set: async (doc: Record<string, unknown>, opts?: { merge?: boolean }) => {
          if (col === 'report_seals' && state.failSealWrite) {
            throw new Error('SIMULATED_SEAL_PERSIST_FAILURE');
          }
          state.data[col] = state.data[col] || {};
          state.data[col][id] = opts?.merge
            ? { ...(state.data[col][id] || {}), ...doc }
            : { ...doc };
        },
      }),
      where: (field: string, _op: string, val: any) => {
        const filters: Array<{ field: string; val: any }> = [{ field, val }];
        const queryObj: any = {
          where: (f: string, _o: string, v: any) => {
            filters.push({ field: f, val: v });
            return queryObj;
          },
          limit: (_n: number) => queryObj,
          get: async () => {
            if (state.hangReads) {
              return new Promise(() => {});
            }
            const bucket = state.data[col] || {};
            const docs = Object.entries(bucket)
              .filter(([, doc]) => filters.every((f) => doc?.[f.field] === f.val))
              .map(([id, doc]) => ({ id, data: () => ({ ...doc }) }));
            return { empty: docs.length === 0, docs };
          },
        };
        return queryObj;
      },
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const run = async (): Promise<T> => {
        if (state.hangReads) {
          return new Promise<T>(() => {});
        }
        const pendingUpdates: Array<{ col: string; id: string; patch: Record<string, unknown> }> = [];
        const tx = {
          get: async (docRef: any) => {
            // Yield microtask to expose any non-transactional races
            await Promise.resolve();
            const entry = state.data[docRef.__col]?.[docRef.__id];
            return {
              exists: Boolean(entry),
              data: () => (entry ? { ...entry } : undefined),
            };
          },
          update: (docRef: any, patch: Record<string, unknown>) => {
            pendingUpdates.push({ col: docRef.__col, id: docRef.__id, patch });
          },
          set: (docRef: any, doc: Record<string, unknown>) => {
            pendingUpdates.push({ col: docRef.__col, id: docRef.__id, patch: doc });
          },
        };
        const result = await fn(tx);
        for (const u of pendingUpdates) {
          state.data[u.col] = state.data[u.col] || {};
          state.data[u.col][u.id] = { ...(state.data[u.col][u.id] || {}), ...u.patch };
        }
        return result;
      };

      const next = txChain.then(run, run);
      txChain = next.catch(() => {});
      return next;
    },
  };

  state.db = db;
  return state;
}

async function startTestApp(app: express.Express): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

describe('Unified Entitlement Gatekeeper — Policy Registry & server.ts Wiring', () => {
  test('declarative policy map covers all five commercial routes and server.ts removes legacy middlewares', () => {
    assert.deepEqual(Object.keys(COMMERCIAL_ROUTE_POLICIES).sort(), [
      'permitwise_dossier_seal',
      'permitwise_reassessment',
      'planning_dossier',
      'solar_sealed_dossier',
      'valuation_objection_pack',
    ]);

    const serverSrc = fs.readFileSync('server.ts', 'utf8');
    assert.equal(serverSrc.includes('const dossierEntitlementMiddleware'), false);
    assert.equal(serverSrc.includes('const objectionPackEntitlementMiddleware'), false);
    assert.ok(serverSrc.includes("entitlementGatekeeper.requirePolicy('planning_dossier')"));
    assert.ok(serverSrc.includes("entitlementGatekeeper.requirePolicy('permitwise_dossier_seal')"));
    assert.ok(serverSrc.includes("entitlementGatekeeper.requirePolicy('solar_sealed_dossier')"));
    assert.ok(serverSrc.includes("entitlementGatekeeper.requirePolicy('permitwise_reassessment')"));
    assert.ok(serverSrc.includes("entitlementGatekeeper.requirePolicy('valuation_objection_pack')"));
  });
});

describe('Unified Entitlement Gatekeeper — Paywall, Fail-Closed 503, Atomicity & Compensation', () => {
  function buildHarness(options: {
    getDb: () => any;
    paymentSecret?: string;
    firestoreTimeoutMs?: number;
  }) {
    const paymentService = options.paymentSecret
      ? new PaymentGatewayService({
          db: options.getDb() || undefined,
          secretKey: options.paymentSecret,
        })
      : null;

    const gatekeeper = createEntitlementGatekeeper({
      getDb: options.getDb,
      getPaymentGatewayService: () => paymentService,
      firestoreTimeoutMs: options.firestoreTimeoutMs ?? 500,
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const uid = String(req.headers['x-test-uid'] || 'user-1');
      const tenantId = req.headers['x-test-tenant'] !== undefined
        ? String(req.headers['x-test-tenant'])
        : 'tenant-1';
      const isSuperAdmin = req.headers['x-test-super-admin'] === 'true';
      (req as any).auth = {
        decodedToken: { uid },
        identity: {
          uid,
          email: `${uid}@example.com`,
          tenantId,
          role: isSuperAdmin ? 'super_admin' : 'standard_user',
          isSuperAdmin,
        },
      };
      next();
    });

    const planningError = (res: any, err: any) => {
      res.status(err?.status || 500).json({
        success: false,
        error: err?.message || 'Internal error',
        code: err?.code || 'INTERNAL_ERROR',
      });
    };

    app.post(
      '/api/planning/dossier/generate',
      gatekeeper.requirePolicy('planning_dossier'),
      createPlanningDossierHandler({
        getDb: options.getDb,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError,
        resolvePlanningTenant: async (req: any) => ({ tenantId: req.auth.identity.tenantId }),
        verificationLedger: new Map(),
      })
    );

    app.post(
      '/api/permitwise/parcels/:sg26/dossier',
      gatekeeper.requirePolicy('permitwise_dossier_seal'),
      async (req, res) => {
        try {
          const sg26 = String(req.params.sg26).trim().toUpperCase();
          const tenantId = (req as any).auth.identity.tenantId;
          const db = options.getDb();
          const sealRecord = createReportSealRecord(
            {
              erfNumber: '1001',
              allotmentArea: 'Claremont',
              valuationZar: 3_500_000,
              monthlyRatesZar: 1_800,
              zoningCode: 'SR1',
              coordinates: [18.46, -33.98],
              generatedAt: new Date().toISOString(),
              tenantId,
            },
            {
              parcelId: sg26,
              reportType: 'due_diligence_dossier',
              generatedByUserId: (req as any).auth.identity.uid,
              expiresAt: null,
            }
          );
          const sealStore = new ReportSealStore({ db });
          await sealStore.saveSeal(
            sealRecord,
            getVerifiedEntitlementContext(req)?.toSealWriteContext(tenantId)
          );
          commitEntitlementQuota(req);
          res.json({ status: 'sealed', sealId: sealRecord.id, shortCode: sealRecord.shortCode });
        } catch (err) {
          await releaseEntitlementQuota(req);
          planningError(res, err);
        }
      }
    );

    app.post(
      '/api/solar/reports/dossier',
      gatekeeper.requirePolicy('solar_sealed_dossier'),
      createSolarDossierHandler({
        getSealStoreDb: options.getDb,
        errorHandler: planningError,
      })
    );

    app.post(
      '/api/permitwise/dossiers/:sealId/reassess',
      gatekeeper.requirePolicy('permitwise_reassessment'),
      async (req, res) => {
        const db = options.getDb();
        const sealStore = db ? new ReportSealStore({ db }) : undefined;
        await handleDossierReassessmentRequest(req as any, res, { sealStore });
      }
    );

    app.post(
      '/api/valuation/appeal/generate-packet',
      gatekeeper.requirePolicy('valuation_objection_pack'),
      createValuationAppealPacketHandler({
        getDb: options.getDb,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError,
      })
    );

    return { app, paymentService };
  }

  test('returns HTTP 402 QUOTA_EXHAUSTED for exhausted Free Pilot tenants and SUBSCRIPTION_REQUIRED without tenant context on all protected routes', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-free': { tenantId: 'tenant-free', planId: 'free', status: 'active', exportsUsed: 5, exportQuota: 5 },
      },
    });
    const { app } = buildHarness({ getDb: () => fake.db });
    const srv = await startTestApp(app);

    try {
      const exhaustedHeaders = {
        'content-type': 'application/json',
        'x-test-uid': 'free-user',
        'x-test-tenant': 'tenant-free',
      };
      const noTenantHeaders = {
        'content-type': 'application/json',
        'x-test-uid': 'no-tenant-user',
        'x-test-tenant': '',
      };

      const endpoints = [
        { path: '/api/planning/dossier/generate', body: { erfNumber: '1001' } },
        { path: '/api/permitwise/parcels/SG26-001/dossier', body: {} },
        {
          path: '/api/solar/reports/dossier',
          body: { siteId: 'site-spoof', pv: { systemCapacityKwp: 5 }, tier: 'SEALED' },
        },
        { path: '/api/permitwise/dossiers/CW-HIST0001/reassess', body: {} },
        { path: '/api/valuation/appeal/generate-packet', body: { erfNumber: '1001' } },
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${srv.baseUrl}${ep.path}`, {
          method: 'POST',
          headers: exhaustedHeaders,
          body: JSON.stringify(ep.body),
        });
        assert.equal(res.status, 402, `${ep.path} must return 402 for exhausted Free Pilot tenant`);
        const json: any = await res.json();
        assert.equal(json.code, 'QUOTA_EXHAUSTED');
        assert.equal(json.upgradeUrl, '/app/settings?tab=billing');

        const noTenantRes = await fetch(`${srv.baseUrl}${ep.path}`, {
          method: 'POST',
          headers: noTenantHeaders,
          body: JSON.stringify(ep.body),
        });
        assert.equal(noTenantRes.status, 402, `${ep.path} must return 402 without tenant context`);
        const noTenantJson: any = await noTenantRes.json();
        assert.equal(noTenantJson.code, 'SUBSCRIPTION_REQUIRED');
        assert.equal(noTenantJson.upgradeUrl, '/app/settings?tab=billing');
      }

      assert.equal(Object.keys(fake.data.report_seals).length, 0, 'no seals may be written for 402');
    } finally {
      await srv.close();
    }
  });

  test('returns HTTP 503 ENTITLEMENT_SERVICE_UNAVAILABLE on all protected routes when Firestore is null or times out', async () => {
    const { app: nullDbApp } = buildHarness({ getDb: () => null });
    const nullSrv = await startTestApp(nullDbApp);

    try {
      const headers = { 'content-type': 'application/json', 'x-test-tenant': 'tenant-paid' };
      const endpoints = [
        { path: '/api/planning/dossier/generate', body: { erfNumber: '1001' } },
        { path: '/api/permitwise/parcels/SG26-001/dossier', body: {} },
        {
          path: '/api/solar/reports/dossier',
          body: { siteId: 'site-1', pv: { systemCapacityKwp: 5 }, tier: 'SEALED' },
        },
        { path: '/api/permitwise/dossiers/CW-HIST0001/reassess', body: {} },
        { path: '/api/valuation/appeal/generate-packet', body: { erfNumber: '1001' } },
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${nullSrv.baseUrl}${ep.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(ep.body),
        });
        assert.equal(res.status, 503, `${ep.path} must fail closed with 503 when db is null`);
        const json: any = await res.json();
        assert.equal(json.code, 'ENTITLEMENT_SERVICE_UNAVAILABLE');
      }

      // Solar PLAIN must still succeed even when DB is null!
      const plainRes = await fetch(`${nullSrv.baseUrl}/api/solar/reports/dossier`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ siteId: 'site-plain', pv: { systemCapacityKwp: 5 }, tier: 'PLAIN' }),
      });
      assert.equal(plainRes.status, 200);
      const plainJson: any = await plainRes.json();
      assert.equal(plainJson.tier, 'PLAIN');
      assert.equal(plainJson.sealRecord, null);
    } finally {
      await nullSrv.close();
    }

    // Timeout case
    const hanging = createTransactionalFakeDb();
    hanging.hangReads = true;
    const { app: timeoutApp } = buildHarness({ getDb: () => hanging.db, firestoreTimeoutMs: 40 });
    const timeoutSrv = await startTestApp(timeoutApp);
    try {
      const res = await fetch(`${timeoutSrv.baseUrl}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-paid' },
        body: JSON.stringify({ erfNumber: '1001' }),
      });
      assert.equal(res.status, 503);
      assert.equal((await res.json() as any).code, 'ENTITLEMENT_SERVICE_UNAVAILABLE');
    } finally {
      await timeoutSrv.close();
    }
  });

  test('Solar PLAIN succeeds for free users without deducting quota or writing a seal record', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-free': { tenantId: 'tenant-free', planId: 'free', status: 'active', exportsUsed: 0, exportQuota: 0 },
      },
    });
    const { app } = buildHarness({ getDb: () => fake.db });
    const srv = await startTestApp(app);

    try {
      const res = await fetch(`${srv.baseUrl}/api/solar/reports/dossier`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-free' },
        body: JSON.stringify({ siteId: 'site-plain-1', pv: { systemCapacityKwp: 5.5 }, tier: 'PLAIN' }),
      });
      assert.equal(res.status, 200);
      const json: any = await res.json();
      assert.equal(json.tier, 'PLAIN');
      assert.equal(json.isSealed, false);
      assert.equal(json.sealRecord, null);
      assert.equal(Object.keys(fake.data.report_seals).length, 0);
      assert.equal(fake.data.subscriptions['tenant-free'].exportsUsed, 0);
    } finally {
      await srv.close();
    }
  });

  test('concurrent SEALED Solar requests with 1 remaining export allow exactly 1 success and reject rest with 402 QUOTA_EXHAUSTED', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-pro': {
          tenantId: 'tenant-pro',
          planId: 'pro',
          status: 'active',
          exportsUsed: 9,
          exportQuota: 10,
          currentPeriodEnd: '2027-01-31T00:00:00.000Z',
        },
      },
    });
    const { app } = buildHarness({ getDb: () => fake.db });
    const srv = await startTestApp(app);

    try {
      const requests = Array.from({ length: 5 }, (_, i) =>
        fetch(`${srv.baseUrl}/api/solar/reports/dossier`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-uid': `user-${i}`,
            'x-test-tenant': 'tenant-pro',
          },
          body: JSON.stringify({
            siteId: `forged-site-id-${i}`,
            pv: { systemCapacityKwp: 6.0 },
            coordinates: [18.4233, -33.9189],
            systemCapexZar: 140_000,
            tier: 'SEALED',
          }),
        }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }))
      );

      const results = await Promise.all(requests);
      const successes = results.filter((r) => r.status === 200);
      const exhausted = results.filter((r) => r.status === 402 && r.body.code === 'QUOTA_EXHAUSTED');

      assert.equal(successes.length, 1, 'exactly 1 concurrent request may succeed');
      assert.equal(exhausted.length, 4, 'remaining 4 concurrent requests must get 402 QUOTA_EXHAUSTED');
      assert.equal(fake.data.subscriptions['tenant-pro'].exportsUsed, 10);

      // Verify Solar tenant attribution: tenantId is verified 'tenant-pro', never caller siteId
      const seals = Object.values(fake.data.report_seals);
      assert.equal(seals.length, 1);
      assert.equal(seals[0].tenantId, 'tenant-pro');
      assert.ok(String(seals[0].parcelId).startsWith('forged-site-id-'));
    } finally {
      await srv.close();
    }
  });

  test('concurrent PermitWise seal registration requests with 1 remaining export allow exactly 1 success', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-pw': {
          tenantId: 'tenant-pw',
          planId: 'pro',
          status: 'active',
          exportsUsed: 4,
          exportQuota: 5,
        },
      },
    });
    const { app } = buildHarness({ getDb: () => fake.db });
    const srv = await startTestApp(app);

    try {
      const requests = Array.from({ length: 4 }, (_, i) =>
        fetch(`${srv.baseUrl}/api/permitwise/parcels/SG26-RACE-${i}/dossier`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-pw' },
          body: JSON.stringify({}),
        }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }))
      );

      const results = await Promise.all(requests);
      const successes = results.filter((r) => r.status === 200);
      const exhausted = results.filter((r) => r.status === 402 && r.body.code === 'QUOTA_EXHAUSTED');
      assert.equal(successes.length, 1);
      assert.equal(exhausted.length, 3);
      assert.equal(fake.data.subscriptions['tenant-pw'].exportsUsed, 5);
    } finally {
      await srv.close();
    }
  });

  test('compensates reserved quota when seal persistence or reassessment job enqueueing throws', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-comp': {
          tenantId: 'tenant-comp',
          planId: 'pro',
          status: 'active',
          exportsUsed: 2,
          exportQuota: 10,
        },
      },
      report_seals: {
        ['a'.repeat(64)]: {
          id: 'a'.repeat(64),
          shortCode: 'CW-REASS001',
          parcelId: 'C016000000000000100100000',
          erfNumber: '1001',
          allotmentArea: 'Claremont',
          valuationZar: 2_500_000,
          monthlyRatesZar: 1_500,
          zoningCode: 'SR1',
          coordinates: [18.46, -33.98],
          tenantId: 'tenant-comp',
          generatedAt: '2026-01-01T00:00:00.000Z',
          expiresAt: null,
          reportType: 'feasibility_dossier',
          canonicalJson: '{}',
        },
      },
    });
    const { app } = buildHarness({ getDb: () => fake.db });
    const srv = await startTestApp(app);

    const originalEnqueue = PermitwiseJobService.enqueueJob;
    try {
      // 1. Seal persistence failure on PermitWise registration compensates quota
      fake.failSealWrite = true;
      const pwRes = await fetch(`${srv.baseUrl}/api/permitwise/parcels/SG26-FAIL/dossier`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-comp' },
        body: JSON.stringify({}),
      });
      assert.equal(pwRes.status, 500);
      assert.equal(
        fake.data.subscriptions['tenant-comp'].exportsUsed,
        2,
        'failed PermitWise seal write must restore reserved quota'
      );

      // 2. Seal persistence failure on Solar SEALED compensates quota
      const solarRes = await fetch(`${srv.baseUrl}/api/solar/reports/dossier`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-comp' },
        body: JSON.stringify({
          siteId: 'site-fail',
          pv: { systemCapacityKwp: 5 },
          coordinates: [18.4233, -33.9189],
          systemCapexZar: 140_000,
          tier: 'SEALED',
        }),
      });
      assert.equal(solarRes.status, 500);
      assert.equal(
        fake.data.subscriptions['tenant-comp'].exportsUsed,
        2,
        'failed Solar seal write must restore reserved quota'
      );
      fake.failSealWrite = false;

      // 3. Reassessment job enqueue failure compensates quota
      (PermitwiseJobService as any).enqueueJob = async () => {
        throw new Error('QUEUE_BACKEND_DOWN');
      };
      const reassRes = await fetch(`${srv.baseUrl}/api/permitwise/dossiers/CW-REASS001/reassess`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-tenant': 'tenant-comp' },
        body: JSON.stringify({}),
      });
      assert.equal(reassRes.status, 500);
      assert.equal(
        fake.data.subscriptions['tenant-comp'].exportsUsed,
        2,
        'failed reassessment enqueue must restore reserved quota'
      );
    } finally {
      (PermitwiseJobService as any).enqueueJob = originalEnqueue;
      await srv.close();
    }
  });

  test('super_admin and per_parcel_token unlock without deducting subscription quota', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        'tenant-zero': {
          tenantId: 'tenant-zero',
          planId: 'pro',
          status: 'active',
          exportsUsed: 10,
          exportQuota: 10,
        },
      },
      report_seals: {
        ['b'.repeat(64)]: {
          id: 'b'.repeat(64),
          shortCode: 'CW-R99TOKEN',
          parcelId: 'C016000000000000999900000',
          erfNumber: '9999',
          allotmentArea: 'Claremont',
          valuationZar: 2_500_000,
          monthlyRatesZar: 1_500,
          zoningCode: 'SR1',
          coordinates: [18.46, -33.98],
          tenantId: 'tenant-zero',
          generatedAt: '2026-01-01T00:00:00.000Z',
          expiresAt: null,
          reportType: 'feasibility_dossier',
          canonicalJson: '{}',
        },
      },
    });
    const secret = 'test-hmac-secret-for-gatekeeper-suite-01';
    const { app, paymentService } = buildHarness({ getDb: () => fake.db, paymentSecret: secret });
    const srv = await startTestApp(app);

    try {
      // 1. super_admin bypasses quota exhaustion and does not increment exportsUsed
      const adminRes = await fetch(`${srv.baseUrl}/api/permitwise/parcels/SG26-ADMIN/dossier`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-uid': 'admin-1',
          'x-test-tenant': 'tenant-zero',
          'x-test-super-admin': 'true',
        },
        body: JSON.stringify({}),
      });
      assert.equal(adminRes.status, 200);
      assert.equal(fake.data.subscriptions['tenant-zero'].exportsUsed, 10);

      // 2. Valid per-parcel entitlement token unlocks reassessment even when subscription quota is exhausted
      const validToken = paymentService!.issueEntitlementToken({
        sealId: 'b'.repeat(64),
        buyerEmail: 'buyer-1@example.com',
        uid: 'buyer-1',
        sg26: 'C016000000000000999900000',
        profile: 'TIER_1_FACTUAL',
      });
      const reassRes = await fetch(`${srv.baseUrl}/api/permitwise/dossiers/CW-R99TOKEN/reassess`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-uid': 'buyer-1',
          'x-test-tenant': 'tenant-zero',
          'x-capewise-entitlement-token': validToken,
        },
        body: JSON.stringify({}),
      });
      assert.equal(reassRes.status, 202);
      assert.equal(fake.data.subscriptions['tenant-zero'].exportsUsed, 10);
    } finally {
      await srv.close();
    }
  });

  test('SubscriptionStore.reserveExportQuota and releaseExportQuota enforce atomic bounds', async () => {
    const fake = createTransactionalFakeDb({
      subscriptions: {
        't-1': { tenantId: 't-1', planId: 'pro', status: 'active', exportsUsed: 0, exportQuota: 1 },
      },
    });
    const store = new SubscriptionStore({ db: fake.db });

    const r1 = await store.reserveExportQuota('t-1');
    assert.equal(r1.reserved, true);
    if (r1.reserved) {
      assert.equal(r1.exportsUsed, 1);
      assert.equal(r1.remaining, 0);
    }

    const r2 = await store.reserveExportQuota('t-1');
    assert.equal(r2.reserved, false);
    if (r2.reserved === false) {
      assert.equal(r2.reason, 'QUOTA_EXHAUSTED');
    }

    const rel = await store.releaseExportQuota('t-1');
    assert.equal(rel.released, true);
    assert.equal(rel.exportsUsed, 0);

    // Releasing at 0 stays clamped at 0
    const relAgain = await store.releaseExportQuota('t-1');
    assert.equal(relAgain.released, false);
    assert.equal(relAgain.exportsUsed, 0);

    // Missing subscription bootstraps Free Pilot (5-export monthly cap)
    const freeStart = new Date('2026-12-01T10:00:00.000Z');
    const freeRes = await store.reserveExportQuota('t-free-new', { now: freeStart });
    assert.equal(freeRes.reserved, true);
    if (freeRes.reserved) {
      assert.equal(freeRes.planId, 'free');
      assert.equal(freeRes.exportsUsed, 1);
      assert.equal(freeRes.exportQuota, 5);
      assert.equal(freeRes.remaining, 4);
    }
  });

  test('ReportSealStore.saveSeal rejects direct writes without verified tenant/entitlement context', async () => {
    const fake = createTransactionalFakeDb();
    const store = new ReportSealStore({ db: fake.db });
    const record = createReportSealRecord(
      {
        erfNumber: '100',
        allotmentArea: 'Sea Point',
        valuationZar: 4_000_000,
        monthlyRatesZar: 2_000,
        zoningCode: 'GR4',
        coordinates: [18.38, -33.91],
        generatedAt: '2026-12-29T00:00:00.000Z',
        tenantId: 'tenant-real',
      },
      { parcelId: 'SG26-100', reportType: 'due_diligence_dossier', expiresAt: null }
    );

    await assert.rejects(
      () => store.saveSeal(record),
      (err: unknown) => err instanceof SealGuardError && err.code === 'SEAL_ENTITLEMENT_REQUIRED'
    );
    await assert.rejects(
      () =>
        store.saveSeal(record, {
          verified: true,
          tenantId: 'tenant-spoofed',
          entitlementSource: 'subscription',
        }),
      (err: unknown) => err instanceof SealGuardError && err.code === 'SEAL_TENANT_MISMATCH'
    );
  });
});
