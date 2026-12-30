/**
 * ============================================================
 * FILE: scripts/pbi050.solarReportRoutes.test.ts
 * PURPOSE:
 *   Behavioural (in-process) test suite for the PBI-050 solar report Express
 *   handlers. Calls the extracted handler factories with fake req/res objects
 *   instead of grepping server.ts source text, so the shipped HTTP contract
 *   (status codes, `code` values, response shapes, sealing side effects) is
 *   exercised without booting Express or Firebase.
 *
 * RESPONSIBILITIES:
 *   - Validate request guards: MISSING_SITE_ID, INVALID_PV_SPEC, INVALID_NOW.
 *   - Prove PLAIN tier returns an unsealed PDF payload and writes no seal.
 *   - Prove SEALED tier writes one seal record bound to the returned PDF
 *     digest (SHA-256 of the exact bytes in `pdfBase64`).
 *   - Prove the staleness handler returns the documented structure for the
 *     current date and for a simulated future date.
 *
 * ARCHITECTURE ROLE:
 *   Companion to scripts/pbi050.solarReportPilot.test.ts. Runs under
 *   `tsx --test`; no emulator, no credentials, no network.
 *
 * KEY ELEMENTS:
 *   - createFakeRes(): minimal Express-compatible response double.
 *   - Dossier/staleness handler factories under test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto
 *   - src/services/solar/solarReportHandlers
 *
 * DATA FLOW:
 *   Input:  fake req.body / req.query, fake seal store db.
 *   Output: node:test pass/fail; assertions on captured status + JSON body.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 verification wiring (replaces source-grep proofs).
 *   - The dossier handler synthesises an 8760-interval series when the caller
 *     omits `intervals`, matching the shipped endpoint.
 *
 * AI AGENT NOTES:
 *   - Assert behaviour, not source text: never add readFileSync here.
 *   - Status codes and `code` strings are the public contract; do not loosen
 *     assertions to make a refactor pass.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createSolarDossierEntitlementMiddleware,
  createSolarDossierHandler,
  createTariffStalenessHandler,
} from '../src/services/solar/solarReportHandlers';
import type { SubscriptionRecord } from '../src/services/billing/types';
import type { SolarSite } from '../src/types/solar';

interface CapturedResponse {
  status: number;
  body: any;
}

function createFakeRes(): { res: any; captured: CapturedResponse } {
  const captured: CapturedResponse = { status: 200, body: undefined };
  const res: any = {
    status(code: number) {
      captured.status = code;
      return res;
    },
    json(body: any) {
      captured.body = body;
      return res;
    },
  };
  return { res, captured };
}

/** Mirrors server.ts planningError so the error path is not a no-op. */
function errorHandler(res: any, err: any): void {
  const status = err?.status || 500;
  res.status(status).json({
    success: false,
    error: err?.message || 'Planning request failed',
    code: err?.code || 'PLANNING_ERROR',
  });
}

function createCapturingSealStore(subscriptions: Record<string, SubscriptionRecord> = {}): {
  saved: any[];
  subscriptions: Record<string, SubscriptionRecord>;
  db: any;
} {
  const saved: any[] = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        set: async (data: any) => {
          if (name === 'subscriptions') {
            subscriptions[id] = { ...(subscriptions[id] || {}), ...data };
            return;
          }
          saved.push(data);
        },
        get: async () => {
          if (name === 'subscriptions' && subscriptions[id]) {
            return { exists: true, data: () => ({ ...subscriptions[id] }) };
          }
          return { exists: false, data: () => undefined };
        },
        _collection: name,
        _id: id,
      }),
      where: () => ({}),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        update: (docRef: any, patch: any) => {
          if (docRef._collection === 'subscriptions' && subscriptions[docRef._id]) {
            subscriptions[docRef._id] = { ...subscriptions[docRef._id], ...patch };
          }
        },
      };
      return fn(tx);
    },
  };
  return { saved, subscriptions, db };
}

const PLAIN_BODY = {
  siteId: 'route-site-1',
  pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
  tier: 'PLAIN',
};

const VALID_SEALED_BODY = {
  siteId: 'route-site-1',
  pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
  coordinates: [18.4233, -33.9189] as [number, number],
  systemCapexZar: 140_000,
  tier: 'SEALED',
};

const ACTIVE_PRO_SUB: SubscriptionRecord = {
  tenantId: 'tenant-pro-1',
  planId: 'pro',
  status: 'active',
  exportQuota: 25,
  exportsUsed: 3,
  maxUsers: 5,
  monthlyPriceZar: 1499,
  currentPeriodStart: '2026-12-01T00:00:00.000Z',
  currentPeriodEnd: '2027-01-01T00:00:00.000Z',
  cancelAtPeriodEnd: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('PBI-050 routes: POST /api/solar/reports/dossier entitlement middleware', () => {
  test('PLAIN tier bypasses entitlement checks even on free tier or when Firestore is unavailable', async () => {
    const middleware = createSolarDossierEntitlementMiddleware({
      getDb: () => null,
    });
    const { res, captured } = createFakeRes();
    let nextCalled = false;

    await middleware(
      {
        body: PLAIN_BODY,
        auth: { identity: { uid: 'u-free', tenantId: 'tenant-free', role: 'standard_user' } },
      } as any,
      res,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(nextCalled, true);
    assert.equal(captured.status, 200);
  });

  test('SEALED tier fails closed with 503 when Firestore is unavailable', async () => {
    const middleware = createSolarDossierEntitlementMiddleware({
      getDb: () => null,
    });
    const { res, captured } = createFakeRes();
    let nextCalled = false;

    await middleware(
      {
        body: VALID_SEALED_BODY,
        auth: { identity: { uid: 'u-1', tenantId: 'tenant-pro-1', role: 'standard_user' } },
      } as any,
      res,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(nextCalled, false);
    assert.equal(captured.status, 503);
    assert.equal(captured.body.code, 'ENTITLEMENT_SERVICE_UNAVAILABLE');
  });

  test('SEALED tier returns 402 SUBSCRIPTION_REQUIRED for free-tier user with no subscription and writes no seal', async () => {
    const store = createCapturingSealStore({});
    const middleware = createSolarDossierEntitlementMiddleware({ getDb: () => store.db });
    const handler = createSolarDossierHandler({ errorHandler, getSealStoreDb: () => store.db });
    const { res, captured } = createFakeRes();
    let handlerCalled = false;

    await middleware(
      {
        body: VALID_SEALED_BODY,
        auth: { identity: { uid: 'u-free', tenantId: 'tenant-free', role: 'standard_user' } },
      } as any,
      res,
      async () => {
        handlerCalled = true;
        await handler({ body: VALID_SEALED_BODY } as any, res);
      }
    );

    assert.equal(handlerCalled, false);
    assert.equal(captured.status, 402);
    assert.equal(captured.body.code, 'SUBSCRIPTION_REQUIRED');
    assert.equal(store.saved.length, 0);
  });

  test('SEALED tier returns 402 QUOTA_EXHAUSTED when exportsUsed >= exportQuota and writes no seal', async () => {
    const store = createCapturingSealStore({
      'tenant-exhausted': {
        ...ACTIVE_PRO_SUB,
        tenantId: 'tenant-exhausted',
        exportsUsed: 25,
        exportQuota: 25,
      },
    });
    const middleware = createSolarDossierEntitlementMiddleware({ getDb: () => store.db });
    const { res, captured } = createFakeRes();
    let nextCalled = false;

    await middleware(
      {
        body: VALID_SEALED_BODY,
        auth: { identity: { uid: 'u-pro', tenantId: 'tenant-exhausted', role: 'standard_user' } },
      } as any,
      res,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(nextCalled, false);
    assert.equal(captured.status, 402);
    assert.equal(captured.body.code, 'QUOTA_EXHAUSTED');
    assert.equal(store.saved.length, 0);
  });

  test('SEALED tier allows super_admin without subscription', async () => {
    const store = createCapturingSealStore({});
    const middleware = createSolarDossierEntitlementMiddleware({ getDb: () => store.db });
    const { res } = createFakeRes();
    let nextCalled = false;

    await middleware(
      {
        body: VALID_SEALED_BODY,
        auth: { identity: { uid: 'u-admin', tenantId: 'tenant-admin', role: 'super_admin', isSuperAdmin: true } },
      } as any,
      res,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(nextCalled, true);
  });
});

describe('PBI-050 routes: POST /api/solar/reports/dossier', () => {
  test('unknown tier returns 400 INVALID_TIER', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler({ body: { ...PLAIN_BODY, tier: 'ENTERPRISE_GOLD' }, query: {} }, res);

    assert.equal(captured.status, 400);
    assert.equal(captured.body.code, 'INVALID_TIER');
  });

  test('missing siteId returns 400 MISSING_SITE_ID', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler({ body: { pv: { systemCapacityKwp: 5.0 } }, query: {} }, res);

    assert.equal(captured.status, 400);
    assert.equal(captured.body.code, 'MISSING_SITE_ID');
    assert.equal(typeof captured.body.error, 'string');
  });

  test('malformed pv returns 400 INVALID_PV_SPEC', async () => {
    const handler = createSolarDossierHandler({ errorHandler });

    const missingPv = createFakeRes();
    await handler({ body: { siteId: 'route-site-1' }, query: {} }, missingPv.res);
    assert.equal(missingPv.captured.status, 400);
    assert.equal(missingPv.captured.body.code, 'INVALID_PV_SPEC');

    const badCapacity = createFakeRes();
    await handler(
      { body: { siteId: 'route-site-1', pv: { systemCapacityKwp: '5.0' } }, query: {} },
      badCapacity.res
    );
    assert.equal(badCapacity.captured.status, 400);
    assert.equal(badCapacity.captured.body.code, 'INVALID_PV_SPEC');
  });

  test('SEALED request fails closed with 400 on missing, [0,0], or out-of-bounds coordinates and writes no seal', async () => {
    const store = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db,
    });
    const auth = {
      decodedToken: { uid: 'verified-principal-1' },
      identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro-1', role: 'standard_user' },
    };

    const missingCoords = createFakeRes();
    await handler(
      { body: { ...PLAIN_BODY, tier: 'SEALED', systemCapexZar: 140_000 }, query: {}, auth },
      missingCoords.res
    );
    assert.equal(missingCoords.captured.status, 400);
    assert.equal(missingCoords.captured.body.code, 'MISSING_SITE_COORDINATES');

    const originCoords = createFakeRes();
    await handler(
      { body: { ...VALID_SEALED_BODY, coordinates: [0, 0] }, query: {}, auth },
      originCoords.res
    );
    assert.equal(originCoords.captured.status, 400);
    assert.equal(originCoords.captured.body.code, 'NULL_ISLAND_REJECTED');

    const outOfBounds = createFakeRes();
    await handler(
      { body: { ...VALID_SEALED_BODY, coordinates: [28.0473, -26.2041] }, query: {}, auth },
      outOfBounds.res
    );
    assert.equal(outOfBounds.captured.status, 400);
    assert.equal(outOfBounds.captured.body.code, 'OUT_OF_BOUNDS');

    assert.equal(store.saved.length, 0, 'Failed validation must not persist any seal');
    assert.equal(store.subscriptions['tenant-pro-1'].exportsUsed, 3, 'Failed validation must not consume export quota');
  });

  test('SEALED request fails closed with 400 on missing or invalid systemCapexZar and writes no seal', async () => {
    const store = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db,
    });
    const auth = {
      decodedToken: { uid: 'verified-principal-1' },
      identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro-1', role: 'standard_user' },
    };

    const missingCapex = createFakeRes();
    await handler(
      { body: { ...PLAIN_BODY, tier: 'SEALED', coordinates: [18.4233, -33.9189] }, query: {}, auth },
      missingCapex.res
    );
    assert.equal(missingCapex.captured.status, 400);
    assert.equal(missingCapex.captured.body.code, 'MISSING_SYSTEM_CAPEX');

    const invalidCapex = createFakeRes();
    await handler(
      { body: { ...VALID_SEALED_BODY, systemCapexZar: -5000 }, query: {}, auth },
      invalidCapex.res
    );
    assert.equal(invalidCapex.captured.status, 400);
    assert.equal(invalidCapex.captured.body.code, 'INVALID_SYSTEM_CAPEX');

    assert.equal(store.saved.length, 0);
    assert.equal(store.subscriptions['tenant-pro-1'].exportsUsed, 3);
  });

  test('PLAIN request returns an unsealed PDF payload and writes no seal record', async () => {
    const store = createCapturingSealStore();
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
    });
    const { res, captured } = createFakeRes();

    await handler({ body: PLAIN_BODY, query: {} }, res);

    assert.equal(captured.status, 200);
    assert.equal(captured.body.status, 'ok');
    assert.equal(captured.body.tier, 'PLAIN');
    assert.equal(captured.body.isSealed, false);
    assert.equal(captured.body.sealRecord, null);
    assert.equal(captured.body.dataQuality.status, 'DEMO_FIXTURE');
    assert.equal(typeof captured.body.dataQuality.notice, 'string');
    assert.deepEqual(captured.body.dataQuality.siteInputs.coordinates, [18.4629, -33.9591]);
    assert.equal(captured.body.dossierId, 'dossier-route-site-1');
    assert.equal(captured.body.manifestId, 'manifest-route-site-1');
    assert.match(captured.body.sha256Digest, /^[0-9a-f]{64}$/);
    assert.equal(typeof captured.body.generatedAt, 'string');
    assert.ok(!Number.isNaN(new Date(captured.body.generatedAt).getTime()));

    const pdfBytes = Buffer.from(captured.body.pdfBase64, 'base64');
    assert.equal(String.fromCharCode(...pdfBytes.subarray(0, 5)), '%PDF-');
    assert.ok(pdfBytes.length > 1000);
    assert.equal(store.saved.length, 0, 'PLAIN tier must not persist a seal');
  });

  test('SEALED request seals real coordinates, consumes 1 export quota unit, and does not label DEMO_FIXTURE', async () => {
    const store = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
    });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: { ...VALID_SEALED_BODY, generatedByUserId: 'spoofed-body-user' },
        query: {},
        auth: {
          decodedToken: { uid: 'verified-principal-1' },
          identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro-1', role: 'standard_user' },
        },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.tier, 'SEALED');
    assert.equal(captured.body.isSealed, true);
    assert.equal(captured.body.dataQuality.status, 'CALLER_SUPPLIED');
    assert.equal(captured.body.dataQuality.notice, null);
    assert.deepEqual(captured.body.dataQuality.siteInputs.coordinates, [18.4233, -33.9189]);
    assert.equal(captured.body.dataQuality.siteInputs.systemCapexZar, 140_000);
    assert.ok(captured.body.sealRecord, 'SEALED tier must return a seal record');
    assert.ok(String(captured.body.sealRecord.shortCode).startsWith('CW-'));
    assert.equal(
      store.saved[0].generatedByUserId,
      'verified-principal-1',
      'attribution must come from the verified principal, never the request body'
    );
    assert.deepEqual(
      store.saved[0].coordinates,
      [18.4233, -33.9189],
      'sealed record must persist real site coordinates, not SOLAR_DEMO_FIXTURE'
    );
    assert.equal(
      store.subscriptions['tenant-pro-1'].exportsUsed,
      4,
      'SEALED generation must increment exportsUsed by 1'
    );
    assert.ok(
      Object.values(store.saved[0]).every((value) => value !== undefined),
      'Firestore rejects undefined document values'
    );

    const pdfBytes = Buffer.from(captured.body.pdfBase64, 'base64');
    const expectedDigest = crypto.createHash('sha256').update(pdfBytes).digest('hex').toLowerCase();

    assert.equal(store.saved.length, 1, 'SEALED tier must persist exactly one seal record');
    assert.equal(store.saved[0].id, captured.body.sealRecord.id);
    assert.equal(store.saved[0].pdfBinarySha256, expectedDigest);
    assert.equal(captured.body.sealRecord.pdfBinarySha256, expectedDigest);
  });

  test('battery capacity > 0 applies default year-10 battery replacement in dossier financing', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const noBatteryRes = createFakeRes();
    await handler({ body: PLAIN_BODY, query: {} }, noBatteryRes.res);

    const withBatteryRes = createFakeRes();
    await handler(
      {
        body: {
          ...PLAIN_BODY,
          battery: {
            capacityKwh: 10,
            maxContinuousPowerKw: 5,
            roundTripEfficiency: 0.9,
            minSocPercent: 10,
            maxSocPercent: 95,
            initialSocPercent: 50,
          },
        },
        query: {},
      },
      withBatteryRes.res
    );

    assert.equal(noBatteryRes.captured.status, 200);
    assert.equal(withBatteryRes.captured.status, 200);
    assert.equal(noBatteryRes.captured.body.financingMetrics.assumptions.batteryReplacementIncluded, false);
    assert.equal(withBatteryRes.captured.body.financingMetrics.assumptions.batteryReplacementIncluded, true);

    const year10Flow = withBatteryRes.captured.body.financingMetrics.cashFlows.find(
      (flow: any) => flow.year === 10
    );
    assert.ok(year10Flow, 'Year 10 cash flow item must exist');
    assert.equal(year10Flow.replacementCostZar, 65000, 'Default 10 kWh battery replacement must deduct R 65,000 in year 10');
  });

  test('caller-supplied batteryReplacement overrides default year and cost in dossier financing', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: {
          ...PLAIN_BODY,
          battery: {
            capacityKwh: 10,
            maxContinuousPowerKw: 5,
            roundTripEfficiency: 0.9,
            minSocPercent: 10,
            maxSocPercent: 95,
            initialSocPercent: 50,
          },
          batteryReplacement: {
            replacementYear: 8,
            replacementCostZar: 52000,
          },
        },
        query: {},
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.financingMetrics.assumptions.batteryReplacementIncluded, true);
    const year8Flow = captured.body.financingMetrics.cashFlows.find((flow: any) => flow.year === 8);
    const year10Flow = captured.body.financingMetrics.cashFlows.find((flow: any) => flow.year === 10);
    assert.equal(year8Flow.replacementCostZar, 52000, 'Caller-supplied replacement cost must be deducted in year 8');
    assert.equal(year10Flow.replacementCostZar, 0, 'Year 10 must have no duplicate replacement deduction');
  });

  test('SEALED request resolves tenant-owned persisted siteId server-side and rejects cross-tenant siteId without coordinates', async () => {
    const ownedSite: SolarSite = {
      id: 'solar_site_owned',
      tenantId: 'tenant-pro-1',
      name: 'Sea Point Roof',
      erfNumber: 'ERF-1234',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.3891, -33.9175],
      roofCaptures: [],
      totalRoofAreaM2: 64,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const store = createCapturingSealStore({
      'tenant-pro-1': { ...ACTIVE_PRO_SUB },
      'tenant-other': { ...ACTIVE_PRO_SUB, tenantId: 'tenant-other' },
    });
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      getSite: async (tenantId, siteId) =>
        tenantId === ownedSite.tenantId && siteId === ownedSite.id ? ownedSite : null,
    });

    // Owned tenant succeeds without passing coordinates in body
    const ownedRes = createFakeRes();
    await handler(
      {
        body: {
          siteId: 'solar_site_owned',
          pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
          systemCapexZar: 140_000,
          tier: 'SEALED',
        },
        query: {},
        auth: {
          decodedToken: { uid: 'u-owner' },
          identity: { uid: 'u-owner', tenantId: 'tenant-pro-1', role: 'standard_user' },
        },
      },
      ownedRes.res
    );
    assert.equal(ownedRes.captured.status, 200);
    assert.equal(ownedRes.captured.body.dataQuality.status, 'VERIFIED_SITE');
    assert.deepEqual(store.saved[0].coordinates, [18.3891, -33.9175]);

    // Cross-tenant caller cannot resolve another tenant's site geometry
    const crossTenantRes = createFakeRes();
    await handler(
      {
        body: {
          siteId: 'solar_site_owned',
          pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
          systemCapexZar: 140_000,
          tier: 'SEALED',
        },
        query: {},
        auth: {
          decodedToken: { uid: 'u-other' },
          identity: { uid: 'u-other', tenantId: 'tenant-other', role: 'standard_user' },
        },
      },
      crossTenantRes.res
    );
    assert.equal(crossTenantRes.captured.status, 400);
    assert.equal(crossTenantRes.captured.body.code, 'MISSING_SITE_COORDINATES');
    assert.equal(store.saved.length, 1);
  });

  test('SEALED request from super_admin succeeds without consuming subscription export quota', async () => {
    const store = createCapturingSealStore({ 'tenant-admin': { ...ACTIVE_PRO_SUB, tenantId: 'tenant-admin', exportsUsed: 0 } });
    let usageCalled = false;
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      recordExportUsage: async () => {
        usageCalled = true;
        return { allowed: true, remaining: 99 };
      },
    });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: VALID_SEALED_BODY,
        query: {},
        auth: {
          decodedToken: { uid: 'u-super' },
          identity: { uid: 'u-super', tenantId: 'tenant-admin', role: 'super_admin', isSuperAdmin: true },
        },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(usageCalled, false, 'super_admin must retain quota bypass');
    assert.equal(store.saved.length, 1);
  });
});

describe('PBI-050 routes: GET /api/solar/tariffs/staleness', () => {
  test('current date returns the documented staleness structure', async () => {
    const handler = createTariffStalenessHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    const before = Date.now();
    await handler({ query: {} }, res);
    const after = Date.now();

    assert.equal(captured.status, 200);
    assert.equal(captured.body.status, 'ok');
    assert.equal(typeof captured.body.checkedAt, 'string');

    const checkedAtMs = new Date(captured.body.checkedAt).getTime();
    assert.ok(checkedAtMs >= before && checkedAtMs <= after, 'checkedAt must reflect the handler clock');

    assert.ok(Array.isArray(captured.body.warnings));
    assert.equal(captured.body.warningCount, captured.body.warnings.length);
    assert.ok(captured.body.warnings.length > 0, 'shipped FY2024/2025 plans are past effectiveTo today');

    for (const warning of captured.body.warnings) {
      assert.equal(typeof warning.tariffPlanId, 'string');
      assert.ok(['CITY_OF_CAPE_TOWN', 'ESKOM_DIRECT'].includes(warning.distributor));
      assert.ok(['FRESH', 'STALE_SOON', 'STALE_EXPIRED'].includes(warning.severity));
      assert.equal(typeof warning.message, 'string');
    }
    assert.ok(
      captured.body.warnings.every((w: any) => w.severity === 'STALE_EXPIRED'),
      'every shipped plan expired on 2025-06-30'
    );
  });

  test('simulated future date surfaces expired warnings', async () => {
    const handler = createTariffStalenessHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler({ query: { now: '2027-07-01T00:00:00Z' } }, res);

    assert.equal(captured.status, 200);
    assert.equal(captured.body.checkedAt, '2027-07-01T00:00:00.000Z');
    assert.ok(captured.body.warnings.length > 0);
    assert.equal(captured.body.warningCount, captured.body.warnings.length);
    for (const warning of captured.body.warnings) {
      assert.equal(warning.severity, 'STALE_EXPIRED');
      assert.ok(warning.daysUntilExpiry === null || warning.daysUntilExpiry < 0);
      assert.ok(warning.message.includes('expired'));
    }
  });

  test('unparseable now returns 400 INVALID_NOW', async () => {
    const handler = createTariffStalenessHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler({ query: { now: 'not-a-date' } }, res);

    assert.equal(captured.status, 400);
    assert.equal(captured.body.code, 'INVALID_NOW');
  });
});
