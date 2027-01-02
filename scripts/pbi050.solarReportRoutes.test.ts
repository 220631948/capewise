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
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  createSolarDossierEntitlementMiddleware,
  createSolarDossierHandler,
  createTariffStalenessHandler,
} from '../src/services/solar/solarReportHandlers';
import { SOLAR_DEMO_FIXTURE_NOTICE } from '../src/services/solar/solarReportDefaults';
import type { SubscriptionRecord } from '../src/services/billing/types';
import type { SolarSite } from '../src/types/solar';

async function extractAllPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams: PDFRawStream[] = [];
    if (contents instanceof PDFRawStream) {
      streams.push(contents);
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const item = doc.context.lookup(contents.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }
    for (const st of streams) {
      const filter = st.dict.lookup(PDFName.of('Filter'));
      const raw = st.contents;
      const buf = filter && String(filter).includes('FlateDecode') ? inflateSync(raw) : Buffer.from(raw);
      const text = buf.toString('latin1');
      for (const line of text.split('\n')) {
        const hexTj = /<([0-9A-Fa-f]+)>\s*Tj/.exec(line);
        if (hexTj) {
          chunks.push(Buffer.from(hexTj[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join(' ');
}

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
  solarRadiationKwhM2Year: 1920,
  mainCircuitBreakerRatingKva: 13.8,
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
  currentPeriodEnd: '2099-01-01T00:00:00.000Z',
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
    assert.equal(captured.body.dataQuality.siteInputs.solarRadiationKwhM2Year, 1920);
    assert.equal(captured.body.dataQuality.siteInputs.mainCircuitBreakerRatingKva, 13.8);
    assert.ok(captured.body.sealRecord, 'SEALED tier must return a seal record');
    assert.ok(String(captured.body.sealRecord.shortCode).startsWith('CW-'));
    assert.equal(
      captured.body.sha256Digest,
      captured.body.sealRecord.id,
      'SEALED response sha256Digest must return the seal record digest'
    );
    assert.match(captured.body.manifestSha256Digest, /^[0-9a-f]{64}$/);
    assert.notEqual(
      captured.body.sha256Digest,
      captured.body.manifestSha256Digest,
      'seal digest and manifestSha256Digest must be exposed separately'
    );
    assert.equal(
      store.saved[0].tenantId,
      'tenant-pro-1',
      'report_seals record must store the authenticated caller tenantId, not manifest.siteId'
    );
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
    assert.equal(store.saved[0].tenantId, 'tenant-pro-1', 'seal record must store authenticated tenantId, not siteId');
    assert.equal(captured.body.sha256Digest, captured.body.sealRecord.id, 'SEALED response sha256Digest must be the seal record digest');
    assert.match(captured.body.manifestSha256Digest, /^[0-9a-f]{64}$/);
    assert.notEqual(captured.body.sha256Digest, captured.body.manifestSha256Digest);
    assert.equal(store.saved[0].pdfBinarySha256, expectedDigest);
    assert.equal(captured.body.sealRecord.pdfBinarySha256, expectedDigest);

    // Verify canonical JSON hashes solar metrics
    const canonical = JSON.parse(store.saved[0].canonicalJson);
    assert.equal(canonical.tenantId, 'tenant-pro-1');
    assert.equal(canonical.solarMetrics.manifestSha256Digest, captured.body.manifestSha256Digest);
    assert.equal(canonical.solarMetrics.pvCapacityKwp, 5.0);
    assert.equal(canonical.solarMetrics.systemCapexZar, 140_000);
    assert.equal(canonical.solarMetrics.solarRadiationKwhM2Year, 1920);
    assert.equal(canonical.solarMetrics.mainCircuitBreakerRatingKva, 13.8);
    assert.match(canonical.solarMetrics.simulationHash, /^[0-9a-f]{64}$/);

    // Verify rendered PDF prints exact shortCode and full seal id
    const pdfText = await extractAllPdfText(new Uint8Array(pdfBytes));
    assert.ok(pdfText.includes(captured.body.sealRecord.shortCode), 'SEALED solar PDF must print exact shortCode');
    assert.ok(
      pdfText.replace(/\s+/g, '').includes(captured.body.sealRecord.id),
      'SEALED solar PDF must print exact full seal id'
    );
  });

  test('SEALED request fails closed with 400 on missing or invalid solarRadiationKwhM2Year and mainCircuitBreakerRatingKva', async () => {
    const store = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db,
      fetchPvgisTmy: async () => {
        throw new Error('NO_METEOROLOGICAL_DATA: offline');
      },
    });
    const auth = {
      decodedToken: { uid: 'verified-principal-1' },
      identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro-1', role: 'standard_user' },
    };

    const missingRad = createFakeRes();
    const { solarRadiationKwhM2Year: _r, ...withoutRad } = VALID_SEALED_BODY;
    await handler({ body: withoutRad, query: {}, auth }, missingRad.res);
    assert.equal(missingRad.captured.status, 400);
    assert.equal(missingRad.captured.body.code, 'MISSING_SOLAR_RADIATION');

    const badRad = createFakeRes();
    await handler({ body: { ...VALID_SEALED_BODY, solarRadiationKwhM2Year: -10 }, query: {}, auth }, badRad.res);
    assert.equal(badRad.captured.status, 400);
    assert.equal(badRad.captured.body.code, 'INVALID_SOLAR_RADIATION');

    const missingBreaker = createFakeRes();
    const { mainCircuitBreakerRatingKva: _b, ...withoutBreaker } = VALID_SEALED_BODY;
    await handler({ body: withoutBreaker, query: {}, auth }, missingBreaker.res);
    assert.equal(missingBreaker.captured.status, 400);
    assert.equal(missingBreaker.captured.body.code, 'MISSING_BREAKER_RATING');

    const badBreaker = createFakeRes();
    await handler({ body: { ...VALID_SEALED_BODY, mainCircuitBreakerRatingKva: 0 }, query: {}, auth }, badBreaker.res);
    assert.equal(badBreaker.captured.status, 400);
    assert.equal(badBreaker.captured.body.code, 'INVALID_BREAKER_RATING');

    assert.equal(store.saved.length, 0);
    assert.equal(store.subscriptions['tenant-pro-1'].exportsUsed, 3);
  });

  test('SEALED request derives solarRadiationKwhM2Year from PVGIS when omitted and seals without DEMO_FIXTURE', async () => {
    const store = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const pvgisCalls: Array<{ lat: number; lon: number }> = [];
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
      fetchPvgisTmy: async (coords) => {
        pvgisCalls.push(coords);
        return { annualGhKwhM2: 1894.5 };
      },
    });
    const auth = {
      decodedToken: { uid: 'verified-principal-1' },
      identity: { uid: 'verified-principal-1', tenantId: 'tenant-pro-1', role: 'standard_user' },
    };

    const { solarRadiationKwhM2Year: _r, ...withoutRad } = VALID_SEALED_BODY;
    const { res, captured } = createFakeRes();
    await handler({ body: withoutRad, query: {}, auth }, res);

    assert.equal(captured.status, 200);
    assert.equal(captured.body.isSealed, true);
    assert.equal(captured.body.dataQuality.status, 'CALLER_SUPPLIED');
    assert.equal(captured.body.dataQuality.notice, null);
    assert.equal(captured.body.dataQuality.siteInputs.solarRadiationKwhM2Year, 1894.5);
    assert.deepEqual(pvgisCalls, [{ lat: -33.9189, lon: 18.4233 }]);
    assert.equal(store.saved.length, 1);
  });

  test('PLAIN request omitting radiation/breaker defaults reports DEMO_FIXTURE with SOLAR_DEMO_FIXTURE_NOTICE', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();
    await handler(
      {
        body: {
          siteId: 'plain-partial-1',
          pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
          coordinates: [18.4233, -33.9189],
          systemCapexZar: 140_000,
          tier: 'PLAIN',
        },
        query: {},
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.dataQuality.status, 'DEMO_FIXTURE');
    assert.equal(captured.body.dataQuality.notice, SOLAR_DEMO_FIXTURE_NOTICE);
    assert.equal(captured.body.dataQuality.siteInputs.solarRadiationKwhM2Year, 1850);
    assert.equal(captured.body.dataQuality.siteInputs.mainCircuitBreakerRatingKva, 6.0);
  });

  test('two concurrent SEALED solar requests with 1 remaining quota unit yield 1 HTTP 200 and 1 HTTP 402 with exportsUsed incremented once', async () => {
    const subscriptions: Record<string, SubscriptionRecord> = {
      'tenant-concurrent': {
        ...ACTIVE_PRO_SUB,
        tenantId: 'tenant-concurrent',
        exportQuota: 5,
        exportsUsed: 4,
      },
    };
    const saved: any[] = [];
    let txLock: Promise<void> = Promise.resolve();
    const serializedDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          set: async (data: any, opts?: { merge?: boolean }) => {
            if (name === 'subscriptions') {
              subscriptions[id] = opts?.merge && subscriptions[id] ? { ...subscriptions[id], ...data } : { ...data };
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
        const prev = txLock;
        let release!: () => void;
        txLock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          const tx = {
            get: async (docRef: any) => docRef.get(),
            set: (docRef: any, data: any, opts?: any) => docRef.set(data, opts),
            update: (docRef: any, patch: any) => docRef.set(patch, { merge: true }),
          };
          return await fn(tx);
        } finally {
          release();
        }
      },
    };

    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => serializedDb as any,
    });
    const auth = {
      decodedToken: { uid: 'u-conc' },
      identity: { uid: 'u-conc', tenantId: 'tenant-concurrent', role: 'standard_user' },
    };

    const r1 = createFakeRes();
    const r2 = createFakeRes();
    await Promise.all([
      handler({ body: VALID_SEALED_BODY, query: {}, auth }, r1.res),
      handler({ body: VALID_SEALED_BODY, query: {}, auth }, r2.res),
    ]);

    const statuses = [r1.captured.status, r2.captured.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 402]);
    assert.equal(subscriptions['tenant-concurrent'].exportsUsed, 5);
    assert.deepEqual(subscriptions['tenant-concurrent'].activeReservations, {});
    assert.equal(saved.length, 1);
  });

  test('forced error during ReportSealStore.saveSeal or PDF render releases solar quota reservation and leaves exportsUsed unchanged', async () => {
    const store = createCapturingSealStore({
      'tenant-pro-1': { ...ACTIVE_PRO_SUB, exportsUsed: 3, exportQuota: 25 },
    });
    const failingSealDb = {
      ...store.db,
      collection: (name: string) => {
        if (name === 'report_seals') {
          return {
            doc: () => ({
              set: async () => {
                throw new Error('Forced Firestore seal write failure');
              },
            }),
            where: () => ({}),
          };
        }
        return store.db.collection(name);
      },
    };

    const auth = {
      decodedToken: { uid: 'u-fail' },
      identity: { uid: 'u-fail', tenantId: 'tenant-pro-1', role: 'standard_user' },
    };

    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => failingSealDb as any,
    });
    const { res, captured } = createFakeRes();

    await handler({ body: VALID_SEALED_BODY, query: {}, auth }, res);

    assert.equal(captured.status, 500);
    assert.equal(store.subscriptions['tenant-pro-1'].exportsUsed, 3, 'exportsUsed must remain unchanged on saveSeal failure');
    assert.deepEqual(store.subscriptions['tenant-pro-1'].activeReservations, {});

    // Case B: PDF generation throws
    const pdfFailStore = createCapturingSealStore({ 'tenant-pro-1': { ...ACTIVE_PRO_SUB } });
    const pdfFailHandler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => pdfFailStore.db as any,
      generatePdf: async () => {
        throw new Error('Simulated PDF render failure');
      },
    });
    const pdfFailRes = createFakeRes();
    await pdfFailHandler({ body: VALID_SEALED_BODY, query: {}, auth }, pdfFailRes.res);

    assert.equal(pdfFailRes.captured.status, 500);
    assert.equal(
      pdfFailStore.subscriptions['tenant-pro-1'].exportsUsed,
      3,
      'PDF generation failure must leave exportsUsed unchanged'
    );
    assert.deepEqual(pdfFailStore.subscriptions['tenant-pro-1'].activeReservations, {});
    assert.equal(pdfFailStore.saved.length, 0);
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
      solarRadiationKwhM2Year: 1890,
      mainCircuitBreakerRatingKva: 10.0,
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
          solarRadiationKwhM2Year: 1920,
          mainCircuitBreakerRatingKva: 13.8,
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
          solarRadiationKwhM2Year: 1920,
          mainCircuitBreakerRatingKva: 13.8,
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
