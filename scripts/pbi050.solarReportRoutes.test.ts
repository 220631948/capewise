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
  createSolarPermissionsHandler,
  createTariffStalenessHandler,
} from '../src/services/solar/solarReportHandlers';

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

  test('SEALED request seals the exact returned PDF bytes', async () => {
    const store = createCapturingSealStore();
    const handler = createSolarDossierHandler({
      errorHandler,
      getSealStoreDb: () => store.db as any,
    });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: { ...PLAIN_BODY, tier: 'SEALED', generatedByUserId: 'spoofed-body-user' },
        query: {},
        auth: { decodedToken: { uid: 'verified-principal-1' } },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.tier, 'SEALED');
    assert.equal(captured.body.isSealed, true);
    assert.ok(captured.body.sealRecord, 'SEALED tier must return a seal record');
    assert.ok(String(captured.body.sealRecord.shortCode).startsWith('CW-'));
    assert.equal(
      store.saved[0].generatedByUserId,
      'verified-principal-1',
      'attribution must come from the verified principal, never the request body'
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

  test('propagates installer-supplied permissionsInput into dossier permissionsChecklist', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: {
          ...PLAIN_BODY,
          siteId: 'site-heritage-commercial-1',
          tariffClass: 'COMMERCIAL_SMALL',
          permissionsInput: {
            suburb: 'Gardens',
            inverterCapacityKva: 15,
            mainCircuitBreakerRatingKva: 25,
            exportIntended: false,
            offGrid: false,
            heritageProtectionZone: true,
            structureAgeYears: 75,
            distributor: 'CITY_OF_CAPE_TOWN',
          },
        },
        query: {},
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.ok(captured.body.permissionsChecklist, 'dossier response must include permissionsChecklist');
    assert.equal(captured.body.permissionsChecklist.ssegCategory, 'GRID_TIED_NO_FEED_IN');
    assert.equal(captured.body.permissionsChecklist.ssegApplicationRequired, true);
    assert.equal(captured.body.permissionsChecklist.requiresCityApproval, true);
    assert.equal(captured.body.permissionsChecklist.heritageReviewTriggered, true);
    assert.ok(
      captured.body.permissionsChecklist.officialReferences.every(
        (ref: any) => ref.status === 'PROPOSED_REFERENCE'
      ),
      'all dossier permission references must remain PROPOSED_REFERENCE'
    );
  });
});

describe('Solar permissions route: POST /api/solar/permissions/assess', () => {
  test('rejects missing siteId, invalid inverter/breaker ratings, invalid distributor, and negative age', async () => {
    const handler = createSolarPermissionsHandler({ errorHandler });

    const missingSite = createFakeRes();
    await handler({ body: { inverterCapacityKva: 5, mainCircuitBreakerRatingKva: 13.8, distributor: 'CITY_OF_CAPE_TOWN' } }, missingSite.res);
    assert.equal(missingSite.captured.status, 400);
    assert.equal(missingSite.captured.body.code, 'MISSING_SITE_ID');

    const badInverter = createFakeRes();
    await handler({ body: { siteId: 's1', inverterCapacityKva: 0, mainCircuitBreakerRatingKva: 13.8, distributor: 'CITY_OF_CAPE_TOWN' } }, badInverter.res);
    assert.equal(badInverter.captured.status, 400);
    assert.equal(badInverter.captured.body.code, 'INVALID_INVERTER_CAPACITY');

    const badBreaker = createFakeRes();
    await handler({ body: { siteId: 's1', inverterCapacityKva: 5, mainCircuitBreakerRatingKva: -1, distributor: 'CITY_OF_CAPE_TOWN' } }, badBreaker.res);
    assert.equal(badBreaker.captured.status, 400);
    assert.equal(badBreaker.captured.body.code, 'INVALID_BREAKER_RATING');

    const badDist = createFakeRes();
    await handler({ body: { siteId: 's1', inverterCapacityKva: 5, mainCircuitBreakerRatingKva: 13.8, distributor: 'OTHER' } }, badDist.res);
    assert.equal(badDist.captured.status, 400);
    assert.equal(badDist.captured.body.code, 'INVALID_DISTRIBUTOR');

    const badAge = createFakeRes();
    await handler({ body: { siteId: 's1', inverterCapacityKva: 5, mainCircuitBreakerRatingKva: 13.8, distributor: 'CITY_OF_CAPE_TOWN', structureAgeYears: -5 } }, badAge.res);
    assert.equal(badAge.captured.status, 400);
    assert.equal(badAge.captured.body.code, 'INVALID_STRUCTURE_AGE');
  });

  test('assesses CoCT grid-tied feed-in with HPOZ and returns PROPOSED_REFERENCE links', async () => {
    const handler = createSolarPermissionsHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: {
          siteId: 'site-coct-1',
          suburb: 'Bo-Kaap',
          inverterCapacityKva: 10,
          mainCircuitBreakerRatingKva: 13.8,
          exportIntended: true,
          offGrid: false,
          heritageProtectionZone: true,
          structureAgeYears: 80,
          distributor: 'CITY_OF_CAPE_TOWN',
        },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.status, 'ok');
    assert.equal(captured.body.siteId, 'site-coct-1');
    assert.equal(captured.body.checklist.ssegCategory, 'GRID_TIED_FEED_IN');
    assert.equal(captured.body.checklist.ssegApplicationRequired, true);
    assert.equal(captured.body.checklist.requiresCityApproval, true);
    assert.equal(captured.body.checklist.heritageReviewTriggered, true);
    assert.ok(captured.body.checklist.officialReferences.length >= 3);
    assert.ok(
      captured.body.checklist.officialReferences.every((r: any) => r.status === 'PROPOSED_REFERENCE')
    );
  });

  test('assesses Eskom off-grid without triggering CoCT approval or heritage review', async () => {
    const handler = createSolarPermissionsHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler(
      {
        body: {
          siteId: 'site-eskom-1',
          inverterCapacityKva: 8,
          mainCircuitBreakerRatingKva: 13.8,
          exportIntended: false,
          offGrid: true,
          heritageProtectionZone: false,
          distributor: 'ESKOM_DIRECT',
        },
      },
      res
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.checklist.ssegCategory, 'OFF_GRID');
    assert.equal(captured.body.checklist.ssegApplicationRequired, false);
    assert.equal(captured.body.checklist.requiresCityApproval, false);
    assert.equal(captured.body.checklist.heritageReviewTriggered, false);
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
