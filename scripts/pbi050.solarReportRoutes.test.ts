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
  createSolarDossierHandler,
  createTariffStalenessHandler,
} from '../src/services/solar/solarReportHandlers';
import {
  DEFAULT_SYSTEM_CAPEX_ZAR,
  SOLAR_DEMO_FIXTURE,
  SOLAR_DEMO_FIXTURE_NOTICE,
} from '../src/services/solar/solarReportDefaults';
import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver';
import { generateDossierPdf } from '../src/services/solar/solarDossierPdfService';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine';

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

function createCapturingSealStore(): {
  saved: any[];
  db: { collection: () => { doc: () => { set: (data: any) => Promise<void> }; where: () => any } };
} {
  const saved: any[] = [];
  const db = {
    collection: () => ({
      doc: () => ({
        set: async (data: any) => {
          saved.push(data);
        },
      }),
      where: () => ({}),
    }),
  };
  return { saved, db };
}

const PLAIN_BODY = {
  siteId: 'route-site-1',
  pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
  tier: 'PLAIN',
};

describe('PBI-050 routes: POST /api/solar/reports/dossier', () => {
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

  test('PLAIN request returns an unsealed PDF payload, skips billing checks, and writes no seal record', async () => {
    const store = createCapturingSealStore();
    let entitlementChecked = false;
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      checkSealedEntitlement: async () => {
        entitlementChecked = true;
        return { entitled: false, reason: 'SUBSCRIPTION_REQUIRED' };
      },
    });
    const { res, captured } = createFakeRes();

    await handler({ body: PLAIN_BODY, query: {} }, res);

    assert.equal(entitlementChecked, false, 'PLAIN preview must never trigger billing checks');
    assert.equal(captured.status, 200);
    assert.equal(captured.body.status, 'ok');
    assert.equal(captured.body.tier, 'PLAIN');
    assert.equal(captured.body.isSealed, false);
    assert.equal(captured.body.sealRecord, null);
    assert.equal(captured.body.dataQuality.status, 'DEMO_FIXTURE');
    assert.equal(captured.body.dataQuality.notice, SOLAR_DEMO_FIXTURE_NOTICE);
    assert.deepEqual(captured.body.dataQuality.siteInputs.coordinates, SOLAR_DEMO_FIXTURE.coordinates);
    assert.equal(captured.body.dataQuality.siteInputs.systemCapexZar, DEFAULT_SYSTEM_CAPEX_ZAR);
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

  test('SEALED request for entitled paid tenant embeds supplied coordinates & CapEx and seals exact PDF bytes', async () => {
    const store = createCapturingSealStore();
    const capturedDossiers: any[] = [];
    const capturedPdfOptions: any[] = [];
    const clientCoords: [number, number] = [18.4241, -33.9249];
    const clientCapexZar = 140_000;

    const resolver = new BillingEntitlementResolver({
      getSubscription: async (tenantId) =>
        tenantId === 'tenant-pro'
          ? {
              tenantId: 'tenant-pro',
              planId: 'pro',
              status: 'active',
              exportsUsed: 2,
              exportQuota: 25,
              currentPeriodEnd: '2027-01-31T00:00:00Z',
              updatedAt: '2026-12-01T00:00:00Z',
            }
          : null,
    });

    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      checkSealedEntitlement: (input) => resolver.resolve(input),
      generatePdf: async (dossier, options) => {
        capturedDossiers.push(dossier);
        capturedPdfOptions.push(options);
        return generateDossierPdf(dossier, options);
      },
    });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: {
          ...PLAIN_BODY,
          tier: 'SEALED',
          coordinates: clientCoords,
          systemCapexZar: clientCapexZar,
          generatedByUserId: 'spoofed-body-user',
        },
        query: {},
        auth: {
          decodedToken: { uid: 'verified-principal-1' },
          identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro', role: 'standard_user' },
        },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.tier, 'SEALED');
    assert.equal(captured.body.isSealed, true);
    assert.equal(captured.body.dataQuality.status, 'CLIENT_SUPPLIED');
    assert.equal(captured.body.dataQuality.notice, null);
    assert.deepEqual(captured.body.dataQuality.siteInputs.coordinates, clientCoords);
    assert.equal(captured.body.dataQuality.siteInputs.systemCapexZar, clientCapexZar);
    assert.equal(capturedPdfOptions[0].assumptionsNotice, undefined);
    assert.deepEqual(capturedDossiers[0].manifest.coordinates, clientCoords);
    const year1Savings = Math.max(
      0,
      capturedDossiers[0].twoBranchComparison.coctBranch.causalSummary.totalSavingsZar
    );
    const expectedFinancing = SolarFinancingEngine.calculateFinancingMetrics({
      systemCapexZar: clientCapexZar,
      year1SavingsZar: year1Savings,
      systemLifespanYears: 20,
    });
    const defaultCapexFinancing = SolarFinancingEngine.calculateFinancingMetrics({
      systemCapexZar: DEFAULT_SYSTEM_CAPEX_ZAR,
      year1SavingsZar: year1Savings,
      systemLifespanYears: 20,
    });
    assert.deepEqual(capturedDossiers[0].financingMetrics, expectedFinancing);
    assert.notEqual(
      capturedDossiers[0].financingMetrics.netPresentValueZar,
      defaultCapexFinancing.netPresentValueZar,
      'financingMetrics must reflect caller-supplied systemCapexZar, not DEFAULT_SYSTEM_CAPEX_ZAR'
    );
    assert.ok(captured.body.sealRecord, 'SEALED tier must return a seal record');
    assert.deepEqual(captured.body.sealRecord.coordinates, clientCoords);
    assert.ok(String(captured.body.sealRecord.shortCode).startsWith('CW-'));
    assert.equal(
      store.saved[0].generatedByUserId,
      'verified-principal-1',
      'attribution must come from the verified principal, never the request body'
    );
    assert.deepEqual(store.saved[0].coordinates, clientCoords);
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

  test('SEALED request for unentitled, inactive, or quota-exhausted tenant returns 402 and never invokes generatePdf or ReportSealStore', async () => {
    const scenarios: Array<{
      name: string;
      tenantId?: string;
      sub: {
        tenantId: string;
        planId: 'free' | 'pro';
        status: 'active' | 'past_due';
        exportsUsed: number;
        exportQuota: number;
        currentPeriodEnd: string;
        updatedAt: string;
      } | null;
      expectedCode: string;
    }> = [
      {
        name: 'missing tenant subscription context (SUBSCRIPTION_REQUIRED)',
        tenantId: undefined,
        sub: null,
        expectedCode: 'SUBSCRIPTION_REQUIRED',
      },
      {
        name: 'exhausted free pilot quota (QUOTA_EXHAUSTED)',
        tenantId: 't-free',
        sub: { tenantId: 't-free', planId: 'free', status: 'active', exportsUsed: 5, exportQuota: 5, currentPeriodEnd: '2027-01-31T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
        expectedCode: 'QUOTA_EXHAUSTED',
      },
      {
        name: 'inactive subscription (SUBSCRIPTION_INACTIVE)',
        tenantId: 't-pastdue',
        sub: { tenantId: 't-pastdue', planId: 'pro', status: 'past_due', exportsUsed: 1, exportQuota: 25, currentPeriodEnd: '2027-01-31T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
        expectedCode: 'SUBSCRIPTION_INACTIVE',
      },
      {
        name: 'exhausted monthly quota (QUOTA_EXHAUSTED)',
        tenantId: 't-exhausted',
        sub: { tenantId: 't-exhausted', planId: 'pro', status: 'active', exportsUsed: 25, exportQuota: 25, currentPeriodEnd: '2027-01-31T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
        expectedCode: 'QUOTA_EXHAUSTED',
      },
    ];

    for (const scenario of scenarios) {
      const store = createCapturingSealStore();
      let pdfCalled = false;
      const resolver = new BillingEntitlementResolver({
        getSubscription: async () => scenario.sub,
      });
      const handler = createSolarDossierHandler({
        errorHandler,
        getSealStoreDb: () => store.db as any,
        checkSealedEntitlement: (input) => resolver.resolve(input),
        generatePdf: async (...args) => {
          pdfCalled = true;
          return generateDossierPdf(...args);
        },
      });
      const { res, captured } = createFakeRes();

      await handler(
        {
          body: {
            ...PLAIN_BODY,
            tier: 'SEALED',
            coordinates: [18.4241, -33.9249],
            systemCapexZar: 140_000,
          },
          query: {},
          auth: {
            decodedToken: { uid: 'user-1' },
            identity: { uid: 'user-1', tenantId: scenario.tenantId, role: 'standard_user' },
          },
        },
        res
      );

      assert.equal(captured.status, 402, `${scenario.name} must return HTTP 402`);
      assert.equal(captured.body.code, scenario.expectedCode, `${scenario.name} must return ${scenario.expectedCode}`);
      assert.equal(pdfCalled, false, `${scenario.name} must not invoke generateDossierPdf`);
      assert.equal(store.saved.length, 0, `${scenario.name} must write zero records to ReportSealStore`);
    }
  });

  test('SEALED request fails closed with 503 when entitlement store is unavailable', async () => {
    const store = createCapturingSealStore();
    let pdfCalled = false;

    const throwingHandler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      checkSealedEntitlement: async () => {
        throw new Error('FIRESTORE_TIMEOUT');
      },
      generatePdf: async (...args) => {
        pdfCalled = true;
        return generateDossierPdf(...args);
      },
    });
    const r1 = createFakeRes();
    await throwingHandler(
      {
        body: { ...PLAIN_BODY, tier: 'SEALED', coordinates: [18.4241, -33.9249], systemCapexZar: 140_000 },
        query: {},
        auth: { decodedToken: { uid: 'user-1' }, identity: { uid: 'user-1', tenantId: 't-1', role: 'standard_user' } },
      },
      r1.res
    );
    assert.equal(r1.captured.status, 503);
    assert.equal(r1.captured.body.code, 'ENTITLEMENT_STORE_UNAVAILABLE');
    assert.equal(pdfCalled, false);
    assert.equal(store.saved.length, 0);

    const missingCheckerHandler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
    });
    const r2 = createFakeRes();
    await missingCheckerHandler(
      {
        body: { ...PLAIN_BODY, tier: 'SEALED', coordinates: [18.4241, -33.9249], systemCapexZar: 140_000 },
        query: {},
        auth: { decodedToken: { uid: 'user-1' }, identity: { uid: 'user-1', tenantId: 't-1', role: 'standard_user' } },
      },
      r2.res
    );
    assert.equal(r2.captured.status, 503);
    assert.equal(r2.captured.body.code, 'ENTITLEMENT_STORE_UNAVAILABLE');
    assert.equal(store.saved.length, 0);
  });

  test('SEALED request bypasses billing check for super_admin matching createRequireEntitlement', async () => {
    const store = createCapturingSealStore();
    let entitlementChecked = false;
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      checkSealedEntitlement: async () => {
        entitlementChecked = true;
        return { entitled: false, reason: 'SUBSCRIPTION_REQUIRED' };
      },
    });

    for (const identity of [
      { uid: 'admin-1', tenantId: 't-admin', role: 'super_admin' },
      { uid: 'admin-2', tenantId: 't-admin', isSuperAdmin: true },
    ]) {
      const { res, captured } = createFakeRes();
      await handler(
        {
          body: { ...PLAIN_BODY, tier: 'SEALED', coordinates: [18.4241, -33.9249], systemCapexZar: 140_000 },
          query: {},
          auth: { decodedToken: { uid: identity.uid }, identity },
        },
        res
      );
      assert.equal(captured.status, 200);
      assert.equal(captured.body.isSealed, true);
    }

    assert.equal(entitlementChecked, false, 'super_admin must bypass checkSealedEntitlement');
    assert.equal(store.saved.length, 2);
  });

  test('invalid or Null-Island [0, 0] coordinates and invalid systemCapexZar return 400', async () => {
    const handler = createSolarDossierHandler({ errorHandler });

    for (const badCoords of [[0, 0], [181, -33.9], [18.4, -95], [18.4], '18.4,-33.9', [NaN, -33.9]]) {
      const { res, captured } = createFakeRes();
      await handler({ body: { ...PLAIN_BODY, coordinates: badCoords }, query: {} }, res);
      assert.equal(captured.status, 400, `coordinates ${JSON.stringify(badCoords)} must return 400`);
      assert.equal(captured.body.code, 'INVALID_COORDINATES');
    }

    for (const badCapex of [0, -5000, '140000', Number.POSITIVE_INFINITY]) {
      const { res, captured } = createFakeRes();
      await handler({ body: { ...PLAIN_BODY, systemCapexZar: badCapex }, query: {} }, res);
      assert.equal(captured.status, 400, `systemCapexZar ${String(badCapex)} must return 400`);
      assert.equal(captured.body.code, 'INVALID_SYSTEM_CAPEX');
    }
  });

  test('SEALED request cannot fall back to SOLAR_DEMO_FIXTURE when coordinates or systemCapexZar are omitted', async () => {
    const store = createCapturingSealStore();
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      checkSealedEntitlement: async () => ({ entitled: true, entitlementSource: 'subscription', planId: 'pro' }),
    });

    const missingCoords = createFakeRes();
    await handler(
      {
        body: { ...PLAIN_BODY, tier: 'SEALED', systemCapexZar: 140_000 },
        query: {},
        auth: { decodedToken: { uid: 'u-1' }, identity: { uid: 'u-1', tenantId: 't-pro', role: 'standard_user' } },
      },
      missingCoords.res
    );
    assert.equal(missingCoords.captured.status, 400);
    assert.equal(missingCoords.captured.body.code, 'MISSING_COORDINATES');

    const missingCapex = createFakeRes();
    await handler(
      {
        body: { ...PLAIN_BODY, tier: 'SEALED', coordinates: [18.4241, -33.9249] },
        query: {},
        auth: { decodedToken: { uid: 'u-1' }, identity: { uid: 'u-1', tenantId: 't-pro', role: 'standard_user' } },
      },
      missingCapex.res
    );
    assert.equal(missingCapex.captured.status, 400);
    assert.equal(missingCapex.captured.body.code, 'MISSING_SYSTEM_CAPEX');
    assert.equal(store.saved.length, 0);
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
