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
 *   - 2026-12-29: Added coverage for 3x3 sensitivity rendering, 4-block diurnal
 *     dispatch table reconciliation, validated optional permissions inputs, and
 *     fail-closed tri-state heritage advisory behaviour.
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
import zlib from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  createSolarDossierHandler,
  createTariffStalenessHandler,
} from '../src/services/solar/solarReportHandlers';
import { TwoBranchComparisonService } from '../src/services/solar/twoBranchComparisonService';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine';
import { assessPermissions } from '../src/services/solar/solarPermissionsService';
import { generateDossierPdf } from '../src/services/solar/solarDossierPdfService';
import { generateManifest } from '../src/services/solar/solarManifestGenerator';
import type { PdfDrawRecord } from '../src/services/pdf/pdfDocumentEngine';
import type { SolarScreeningDossier } from '../src/types/solarReport';

/** Extracts decoded PDF content stream text across all pages for end-to-end route assertions. */
async function extractPdfPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pageTexts: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    const streams: PDFRawStream[] = [];
    if (contents) {
      const resolved = doc.context.lookup(contents);
      if (resolved instanceof PDFRawStream) {
        streams.push(resolved);
      } else if (resolved && typeof (resolved as any).asArray === 'function') {
        for (const ref of (resolved as any).asArray()) {
          const s = doc.context.lookup(ref);
          if (s instanceof PDFRawStream) streams.push(s);
        }
      }
    }
    const decoded = streams
      .map((s) => {
        let raw: string;
        try {
          raw = zlib.inflateSync(Buffer.from(s.contents)).toString('latin1');
        } catch {
          raw = Buffer.from(s.contents).toString('latin1');
        }
        return raw.replace(/<([0-9A-Fa-f]{2,})>/g, (_, hex: string) =>
          Buffer.from(hex, 'hex').toString('latin1')
        );
      })
      .join('\n');
    pageTexts.push(decoded);
  }
  return pageTexts;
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

  test('validates optional permissions fields and returns 400 INVALID_PERMISSIONS_INPUT on malformed inputs', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const invalidPayloads = [
      { ...PLAIN_BODY, suburb: '   ' },
      { ...PLAIN_BODY, suburb: 123 },
      { ...PLAIN_BODY, inverterCapacityKva: 0 },
      { ...PLAIN_BODY, inverterCapacityKva: -5 },
      { ...PLAIN_BODY, inverterCapacityKva: '5' },
      { ...PLAIN_BODY, mainCircuitBreakerRatingKva: 0 },
      { ...PLAIN_BODY, exportIntended: 'yes' },
      { ...PLAIN_BODY, offGrid: 'no' },
      { ...PLAIN_BODY, heritageProtectionZone: 'true' },
      { ...PLAIN_BODY, structureAgeYears: -1 },
      { ...PLAIN_BODY, structureAgeYears: '65' },
    ];

    for (const payload of invalidPayloads) {
      const { res, captured } = createFakeRes();
      await handler({ body: payload, query: {} }, res);
      assert.equal(captured.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
      assert.equal(captured.body.code, 'INVALID_PERMISSIONS_INPUT');
    }
  });

  test('omitting heritage inputs renders diurnal table, 9 sensitivity rows, and explicit unverified heritage advisory', async () => {
    const handler = createSolarDossierHandler({ errorHandler });
    const { res, captured } = createFakeRes();

    await handler({ body: PLAIN_BODY, query: {} }, res);

    assert.equal(captured.status, 200);
    const pdfBytes = Buffer.from(captured.body.pdfBase64, 'base64');
    const pages = await extractPdfPageTexts(pdfBytes);
    assert.equal(pages.length, 4, 'Dossier should render 4 pages');

    // Page 2: diurnal dispatch table present, no bracketed placeholder
    assert.ok(pages[1].includes('Diurnal Dispatch Summary'), 'Page 2 must include diurnal summary heading');
    assert.ok(pages[1].includes('Night Off-Peak'), 'Page 2 must include Night Off-Peak block');
    assert.ok(pages[1].includes('Morning Ramp'), 'Page 2 must include Morning Ramp block');
    assert.ok(pages[1].includes('Solar Midday'), 'Page 2 must include Solar Midday block');
    assert.ok(pages[1].includes('Evening Peak'), 'Page 2 must include Evening Peak block');
    assert.ok(
      !pages[1].includes('[Diurnal dispatch heatmap'),
      'Page 2 must not contain raw bracketed heatmap placeholder'
    );

    // Page 3: 3x3 sensitivity table rendered, never stub fallback
    assert.ok(pages[2].includes('Adjusted Capex'), 'Page 3 must render sensitivity table headers');
    assert.ok(pages[2].includes('8.0'), 'Page 3 must include -2% escalation scenario');
    assert.ok(pages[2].includes('10.0'), 'Page 3 must include base escalation scenario');
    assert.ok(pages[2].includes('12.0'), 'Page 3 must include +2% escalation scenario');
    assert.ok(pages[2].includes('0.90'), 'Page 3 must include 0.90 capex multiplier');
    assert.ok(pages[2].includes('1.10'), 'Page 3 must include 1.10 capex multiplier');
    assert.ok(
      !pages[2].includes('not included in this summary'),
      'Page 3 must not fall back to the sensitivity stub sentence'
    );

    // Page 4: omitted heritageProtectionZone & structureAgeYears => explicit unverified advisory
    assert.ok(
      pages[3].includes('Unverified'),
      'Page 4 must explicitly label omitted heritage inputs as Unverified'
    );
    assert.ok(
      pages[3].includes('Heritage Advisory'),
      'Page 4 must include Heritage Advisory row for unverified heritage'
    );
    assert.ok(
      pages[3].includes('Section 34'),
      'Page 4 must advise manual HPOZ and Section 34 verification'
    );
  });

  test('explicit offGrid, exportIntended, heritageProtectionZone, and structureAgeYears classify Page 4 accurately', async () => {
    const handler = createSolarDossierHandler({ errorHandler });

    // Case 1: offGrid: true + heritageProtectionZone: true
    const offGridRes = createFakeRes();
    await handler(
      {
        body: {
          ...PLAIN_BODY,
          suburb: 'Bo-Kaap',
          inverterCapacityKva: 5.0,
          mainCircuitBreakerRatingKva: 10.0,
          offGrid: true,
          exportIntended: false,
          heritageProtectionZone: true,
        },
        query: {},
      },
      offGridRes.res
    );
    assert.equal(offGridRes.captured.status, 200);
    const offGridPages = await extractPdfPageTexts(
      Buffer.from(offGridRes.captured.body.pdfBase64, 'base64')
    );
    assert.ok(offGridPages[0].includes('Bo-Kaap'), 'Page 1 must reflect caller-supplied suburb');
    assert.ok(offGridPages[3].includes('OFF_GRID'), 'Page 4 must classify offGrid: true as OFF_GRID');
    assert.ok(
      offGridPages[3].includes('Heritage Protection Overlay Zone'),
      'Page 4 must include HPOZ heritage reason'
    );
    assert.ok(
      offGridPages[3].includes('Section 34'),
      'Page 4 must include Section 34 notice and link'
    );

    // Case 2: exportIntended: false + structureAgeYears: 65
    const noExportOldRes = createFakeRes();
    await handler(
      {
        body: {
          ...PLAIN_BODY,
          suburb: 'Wynberg',
          exportIntended: false,
          offGrid: false,
          structureAgeYears: 65,
        },
        query: {},
      },
      noExportOldRes.res
    );
    assert.equal(noExportOldRes.captured.status, 200);
    const noExportOldPages = await extractPdfPageTexts(
      Buffer.from(noExportOldRes.captured.body.pdfBase64, 'base64')
    );
    assert.ok(
      noExportOldPages[3].includes('GRID_TIED_NO_FEED_IN'),
      'Page 4 must classify exportIntended: false as GRID_TIED_NO_FEED_IN'
    );
    assert.ok(
      noExportOldPages[3].includes('65 years old'),
      'Page 4 must include structureAgeYears > 60 Section 34 reason'
    );
    assert.ok(
      !noExportOldPages[3].includes('NERSA'),
      'GRID_TIED_NO_FEED_IN must not include NERSA feed-in registration link'
    );
  });
});

describe('PBI-050 dossier unit invariants: diurnal summary, 3x3 sensitivity, and tri-state permissions', () => {
  test('TwoBranchComparisonService.compareBranches diurnalSummary reconciles with CoCT causal summary', () => {
    const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'diurnal-reconcile-site',
      intervals,
      pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
      battery: {
        capacityKwh: 10.0,
        maxContinuousPowerKw: 5.0,
        roundTripEfficiency: 0.9,
        minSocPercent: 10,
        maxSocPercent: 95,
        initialSocPercent: 50,
      },
      tariffClass: 'RESIDENTIAL',
      seed: 42,
    });

    assert.ok(Array.isArray(comparison.diurnalSummary), 'diurnalSummary must be populated');
    assert.equal(comparison.diurnalSummary.length, 4, 'diurnalSummary must have 4 time blocks');
    assert.deepEqual(
      comparison.diurnalSummary.map((b) => b.hourRange),
      ['00:00-05:59', '06:00-09:59', '10:00-15:59', '16:00-23:59']
    );

    const sum = (getter: (b: (typeof comparison.diurnalSummary)[number]) => number) =>
      comparison.diurnalSummary!.reduce((acc, b) => acc + getter(b), 0);

    const summary = comparison.coctBranch.causalSummary;
    assert.equal(sum((b) => b.intervalCount), comparison.simulationIntervalCount);
    assert.ok(Math.abs(sum((b) => b.pvYieldKwh) - summary.totalPvYieldKwh) < 0.1);
    assert.ok(Math.abs(sum((b) => b.loadKwh) - summary.totalLoadKwh) < 0.1);
    assert.ok(Math.abs(sum((b) => b.pvToLoadKwh) - summary.totalPvToLoadKwh) < 0.1);
    assert.ok(
      Math.abs(sum((b) => b.batteryDischargeKwh) - summary.totalBatteryDischargeKwh) < 0.1
    );
    assert.ok(Math.abs(sum((b) => b.pvExportKwh) - summary.totalPvExportKwh) < 0.1);
    assert.ok(Math.abs(sum((b) => b.gridImportKwh) - summary.totalGridImportKwh) < 0.1);
  });

  test('assessPermissions supports tri-state heritage input and keeps all links PROPOSED_REFERENCE', () => {
    const omitted = assessPermissions({
      siteId: 'perm-unverified',
      suburb: 'unknown',
      inverterCapacityKva: 5.0,
      mainCircuitBreakerRatingKva: 6.0,
      exportIntended: true,
      offGrid: false,
      distributor: 'CITY_OF_CAPE_TOWN',
    });
    assert.equal(omitted.heritageStatus, 'UNVERIFIED');
    assert.equal(omitted.heritageReviewTriggered, false);
    assert.ok(omitted.heritageReason?.includes('Unverified'));
    assert.ok(omitted.recommendedNextSteps.some((s) => s.includes('HPOZ') && s.includes('Section 34')));
    assert.ok(
      omitted.officialReferences.some((r) => r.regulatoryAuthority === 'HERITAGE_WESTERN_CAPE')
    );
    assert.ok(omitted.officialReferences.every((r) => r.status === 'PROPOSED_REFERENCE'));

    const explicitFalse = assessPermissions({
      siteId: 'perm-false',
      suburb: 'Rondebosch',
      inverterCapacityKva: 5.0,
      mainCircuitBreakerRatingKva: 6.0,
      exportIntended: false,
      offGrid: false,
      heritageProtectionZone: false,
      structureAgeYears: 30,
      distributor: 'CITY_OF_CAPE_TOWN',
    });
    assert.equal(explicitFalse.heritageStatus, 'NOT_TRIGGERED');
    assert.equal(explicitFalse.heritageReviewTriggered, false);
    assert.equal(explicitFalse.heritageReason, undefined);
    assert.equal(explicitFalse.ssegCategory, 'GRID_TIED_NO_FEED_IN');

    const offGrid = assessPermissions({
      siteId: 'perm-offgrid',
      suburb: 'Noordhoek',
      inverterCapacityKva: 8.0,
      mainCircuitBreakerRatingKva: 10.0,
      exportIntended: false,
      offGrid: true,
      heritageProtectionZone: false,
      distributor: 'CITY_OF_CAPE_TOWN',
    });
    assert.equal(offGrid.ssegCategory, 'OFF_GRID');
    assert.equal(offGrid.ssegApplicationRequired, false);
    assert.equal(offGrid.requiresCityApproval, false);
  });

  test('generateDossierPdf draws all 9 sensitivity rows via drawWrappedTable and stays deterministic for SEALED tier', async () => {
    const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'pdf-det-site',
      intervals,
      pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
      tariffClass: 'RESIDENTIAL',
      seed: 42,
    });
    const sensitivity = SolarFinancingEngine.runSensitivityAnalysis({
      systemCapexZar: 95_000,
      year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
      systemLifespanYears: 20,
    });
    assert.equal(sensitivity.scenarios.length, 9);

    const manifest = generateManifest({
      manifestId: 'manifest-pdf-det-site',
      siteId: 'pdf-det-site',
      suburb: 'Rondebosch',
      coordinates: [18.4629, -33.9591],
      projectedCrs: 'EPSG:32734',
      createdAt: '2026-12-29T00:00:00.000Z',
      pvSystem: {
        capacityKwp: 5.0,
        azimuthDegrees: 180,
        tiltDegrees: 30,
        moduleAreaM2: 25.0,
        provenance: 'USER_AUTHORED',
      },
      weatherSource: {
        datasetRange: '2005-2020',
        solarRadiationKwhM2Year: 1850,
        sourceHash: 'sha256:pvgis-tmy-sarah2-2005-2020',
      },
      tariffsApplied: {
        coctTariffPlanId: comparison.coctBranch.tariffPlan.id,
        eskomTariffPlanId: comparison.eskomBranch.tariffPlan.id,
        effectiveFiscalYear: comparison.coctBranch.tariffPlan.effectiveFiscalYear,
        discrepancyFlagged: false,
      },
      simulationHash: 'sha256:det-test',
      datasetLicences: [
        { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
      ],
    });

    const dossier: SolarScreeningDossier = {
      dossierId: 'dossier-pdf-det-site',
      manifest,
      twoBranchComparison: comparison,
      financingMetrics: sensitivity.baseMetrics,
      sensitivityScenarios: sensitivity.scenarios,
      permissionsChecklist: assessPermissions({
        siteId: 'pdf-det-site',
        suburb: 'Rondebosch',
        inverterCapacityKva: 5.0,
        mainCircuitBreakerRatingKva: 6.0,
        exportIntended: true,
        offGrid: false,
        distributor: comparison.coctBranch.tariffPlan.distributor,
      }),
      isSealed: true,
      generatedAt: '2026-12-29T00:00:00.000Z',
      provenance: 'MODELLED',
    };

    let records: readonly PdfDrawRecord[] = [];
    const run1 = await generateDossierPdf(dossier, {
      tier: 'SEALED',
      onDrawRecords: (r) => {
        records = r;
      },
    });
    const run2 = await generateDossierPdf(dossier, { tier: 'SEALED' });

    assert.equal(
      run1.sealRecord.pdfBinarySha256,
      run2.sealRecord.pdfBinarySha256,
      'Identical dossier inputs and generatedAt must produce identical SEALED SHA-256'
    );

    const page3Texts = records.filter((r) => r.pageIndex === 2).map((r) => r.text);
    const escalationMatches = page3Texts.filter((t) => t === '8.0' || t === '10.0' || t === '12.0');
    assert.equal(escalationMatches.length, 9, 'Page 3 must render all 9 sensitivity rows');
    assert.ok(
      !page3Texts.some((t) => t.includes('not included in this summary')),
      'Page 3 must not render sensitivity stub text'
    );

    const page2Texts = records.filter((r) => r.pageIndex === 1).map((r) => r.text);
    assert.ok(page2Texts.some((t) => t.includes('Night Off-Peak (00:00-05:59)')));
    assert.ok(page2Texts.some((t) => t.includes('Morning Ramp (06:00-09:59)')));
    assert.ok(page2Texts.some((t) => t.includes('Solar Midday (10:00-15:59)')));
    assert.ok(page2Texts.some((t) => t.includes('Evening Peak (16:00-23:59)')));
    assert.ok(!page2Texts.some((t) => t.includes('[Diurnal dispatch heatmap')));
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
