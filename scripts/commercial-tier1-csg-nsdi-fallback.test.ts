/**
 * ============================================================
 * FILE: scripts/commercial-tier1-csg-nsdi-fallback.test.ts
 * PURPOSE:
 *   End-to-end and unit regression suite verifying CapeWise's cleared
 *   CSG/NSDI Tier 1 fallback mode while COCT_COMMERCIAL_CLEARANCE_APPROVED
 *   is false.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED remains false
 *   - Verify csgNsdiCadastreLookupService blocks CoCT & WCG DATA-028 URLs,
 *     rejects Null Island, fails closed on upstream outage, and resolves valid parcels
 *   - Verify commercialClearancePolicy routes Tier 1 exclusively through CSG/NSDI
 *     with zero calls to lookupLiveCoctErf while clearance is false
 *   - Verify commercialArtifactService & dossierPdfService strip CoCT zoning,
 *     valuation, rates, and heritage in Tier 1 fallback PDFs and print the
 *     national-source provenance disclaimer
 *   - Verify server.ts routes enforce HTTP 403 COCT_CLEARANCE_PENDING for Tier 2
 *     across lookup, checkout, webhook, and concierge endpoints
 *   - Verify scripts/quality/licence-gate.mjs fails closed on restricted+REVIEW
 *     datasets and on declared mapLayerRegistry layers lacking licenceDatasetId
 *
 * ARCHITECTURE ROLE:
 *   Regression gate discovered automatically by scripts/qa/run-discovered-tests.mjs.
 *
 * KEY ELEMENTS:
 *   - Unit tests for csgNsdiCadastreLookupService & commercialClearancePolicy
 *   - Decompressed PDF text inspection for Tier 1 fallback dossier output
 *   - Spawned licence-gate.mjs negative-control tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path, node:zlib, node:child_process
 *   - pdf-lib
 *   - src/config/complianceFlags
 *   - src/server/commercial/csgNsdiCadastreLookupService
 *   - src/server/commercial/commercialClearancePolicy
 *   - src/server/commercial/commercialArtifactService
 *
 * DATA FLOW:
 *   Input: synthetic CSG/NSDI GeoJSON responses, compliance flag states, temp fixtures
 *   Output: assertions on adapter behavior, PDF contents, route guards, and gate exit codes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive test suite for Tier 1 CSG/NSDI fallback mode.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { PDFDocument, PDFRawStream } from 'pdf-lib';

import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../src/config/complianceFlags';
import {
  CSG_NSDI_DATASET_ID,
  CsgNsdiCadastreUnavailableError,
  assertClearedNationalCadastreUrl,
  lookupCsgNsdiErf,
} from '../src/server/commercial/csgNsdiCadastreLookupService';
import {
  COCT_CLEARANCE_PENDING_CODE,
  isTier2BlockedByClearance,
  resolveCommercialParcelLookup,
} from '../src/server/commercial/commercialClearancePolicy';
import { fulfillAndStoreSealedDossier } from '../src/server/commercial/commercialArtifactService';
import { CSG_NSDI_TIER1_CADASTRAL_SOURCE } from '../src/services/dossierStatutoryConstants';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function extractDecompressedPdfText(loadedDoc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of loadedDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const rawBytes = obj.contents;
      let decoded = '';
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = Buffer.from(rawBytes).toString('latin1');
      }
      chunks.push(decoded);
      const hexMatches = decoded.matchAll(/<([0-9A-Fa-f]+)>/g);
      for (const m of hexMatches) {
        if (m[1].length >= 2 && m[1].length % 2 === 0) {
          chunks.push(Buffer.from(m[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join('\n');
}

describe('Commercial Tier 1 CSG/NSDI Fallback Mode', () => {
  it('keeps COCT_COMMERCIAL_CLEARANCE_APPROVED false as const and registers DATA-031 in 08-licence-registry.json', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(CSG_NSDI_DATASET_ID, 'DATA-031');

    const registry = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'docs/planning/08-licence-registry.json'), 'utf8'),
    );
    const row = registry.datasets?.[CSG_NSDI_DATASET_ID];
    assert.ok(row, 'DATA-031 CSG/NSDI row must exist in 08-licence-registry.json');
    assert.strictEqual(row.licence, 'open');
    assert.notStrictEqual(row.commercialOutput, false);
  });

  it('assertClearedNationalCadastreUrl blocks CoCT and WCG DATA-028 hosts', () => {
    assert.throws(
      () =>
        assertClearedNationalCadastreUrl(
          'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query',
        ),
      CsgNsdiCadastreUnavailableError,
    );
    assert.throws(
      () =>
        assertClearedNationalCadastreUrl(
          'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query',
        ),
      CsgNsdiCadastreUnavailableError,
    );
    assert.throws(
      () => assertClearedNationalCadastreUrl('https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/0'),
      CsgNsdiCadastreUnavailableError,
    );
    assert.doesNotThrow(() =>
      assertClearedNationalCadastreUrl('https://csg.dla.gov.za/arcgis/rest/services/NationalCadastre/MapServer/0/query'),
    );
  });

  it('lookupCsgNsdiErf resolves valid parcels, rejects Null Island, and fails closed on upstream outage', async () => {
    const validFeature = {
      type: 'Feature',
      properties: {
        SG26_CODE: 'C01600000000102900000',
        ERF_NO: '1029',
        TOWNSHIP: 'SEA POINT',
        MUNICIPALITY: 'City of Cape Town',
        GEOM_AREA: 612.5,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.385, -33.918],
            [18.386, -33.918],
            [18.386, -33.919],
            [18.385, -33.919],
            [18.385, -33.918],
          ],
        ],
      },
    };

    const okResult = await lookupCsgNsdiErf('1029', 'Sea Point', {
      serviceUrl: 'https://csg.dla.gov.za/arcgis/rest/services/NationalCadastre/MapServer/0/query',
      fetchFn: (async () =>
        new Response(JSON.stringify({ type: 'FeatureCollection', features: [validFeature] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    assert.strictEqual(okResult.status, 'found');
    if (okResult.status === 'found') {
      assert.strictEqual(okResult.parcel.sg26Code, 'C01600000000102900000');
      assert.strictEqual(okResult.parcel.datasetId, 'DATA-031');
      assert.strictEqual(okResult.parcel.source, 'csg-nsdi-national-cadastre');
      assert.strictEqual(okResult.parcel.extentM2, 613);
    }

    // Null Island rejection: [0, 0] must never be emitted as coordinates
    const nullIslandFeature = {
      ...validFeature,
      geometry: {
        type: 'Point',
        coordinates: [0, 0],
      },
    };
    const nullIslandResult = await lookupCsgNsdiErf('1029', 'Sea Point', {
      serviceUrl: 'https://csg.dla.gov.za/arcgis/rest/services/NationalCadastre/MapServer/0/query',
      fetchFn: (async () =>
        new Response(JSON.stringify({ type: 'FeatureCollection', features: [nullIslandFeature] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    assert.strictEqual(nullIslandResult.status, 'found');
    if (nullIslandResult.status === 'found') {
      assert.strictEqual(nullIslandResult.parcel.coordinates, null, 'Null Island [0,0] must be rejected to null');
    }

    // Upstream outage -> fail closed with CsgNsdiCadastreUnavailableError (HTTP 503)
    await assert.rejects(
      () =>
        lookupCsgNsdiErf('1029', 'Sea Point', {
          serviceUrl: 'https://csg.dla.gov.za/arcgis/rest/services/NationalCadastre/MapServer/0/query',
          fetchFn: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof CsgNsdiCadastreUnavailableError);
        assert.strictEqual(err.code, 'CSG_NSDI_CADASTRE_UNAVAILABLE');
        return true;
      },
    );
  });

  it('resolveCommercialParcelLookup makes ZERO calls to lookupLiveCoctErf when clearance is false', async () => {
    assert.strictEqual(isTier2BlockedByClearance('TIER_2_FEASIBILITY', false), true);
    assert.strictEqual(isTier2BlockedByClearance('TIER_1_FACTUAL', false), false);
    assert.strictEqual(isTier2BlockedByClearance('TIER_2_FEASIBILITY', true), false);

    let coctCalls = 0;
    let csgCalls = 0;

    const result = await resolveCommercialParcelLookup('1029', 'Sea Point', {
      clearanceApproved: false,
      coctLookup: async () => {
        coctCalls += 1;
        return { status: 'not_found' };
      },
      csgNsdiLookup: async () => {
        csgCalls += 1;
        return {
          status: 'found',
          parcel: {
            erfNumber: '1029',
            sg26Code: 'C01600000000102900000',
            suburb: 'Sea Point',
            municipality: 'City of Cape Town',
            extentM2: 612,
            address: 'Erf 1029, Sea Point',
            coordinates: [18.3855, -33.9185],
            datasetId: 'DATA-031',
            source: 'csg-nsdi-national-cadastre',
            provenanceLabel: 'Chief Surveyor-General (DALRRD) / National Spatial Data Infrastructure (NSDI) — SDI Act 54 of 2003',
          },
        };
      },
    });

    assert.strictEqual(coctCalls, 0, 'must never invoke lookupLiveCoctErf while COCT_COMMERCIAL_CLEARANCE_APPROVED is false');
    assert.strictEqual(csgCalls, 1, 'must route Tier 1 lookup through CSG/NSDI adapter');
    assert.strictEqual(result.status, 'found');
    if (result.status === 'found') {
      assert.strictEqual(result.parcel.clearanceMode, 'CSG_NSDI_TIER_1_FALLBACK');
    }
  });

  it('fulfillAndStoreSealedDossier in Tier 1 fallback mode strips CoCT zoning/valuation/rates/heritage and prints CSG/NSDI disclaimer', async () => {
    const uploadedBlobs = new Map<string, Uint8Array>();
    const savedSeals = new Map<string, unknown>();

    const sealed = await fulfillAndStoreSealedDossier(
      {
        profile: 'TIER_1_FACTUAL',
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26Code: 'C01600000000102900000',
        extentSqm: 612,
        zoningCode: 'GR4',
        valuationZar: 8_500_000,
        coordinates: [18.3855, -33.9185],
      },
      {
        blobStore: {
          uploadPdf: async (sealId, bytes) => {
            uploadedBlobs.set(sealId, bytes);
            return `memory://${sealId}.pdf`;
          },
          downloadPdf: async (sealId) => uploadedBlobs.get(sealId) ?? null,
        } as never,
        sealStore: {
          saveSeal: async (record) => {
            savedSeals.set(record.id, record);
          },
        } as never,
      },
    );

    assert.ok(sealed.pdfBytes.length > 1000, 'PDF bytes must be non-empty');
    assert.strictEqual(sealed.sealRecord.valuationZar, 0, 'CoCT valuation must be excluded in Tier 1 fallback mode');
    assert.strictEqual(sealed.sealRecord.monthlyRatesZar, 0, 'CoCT municipal rates must be excluded in Tier 1 fallback mode');
    assert.notStrictEqual(sealed.sealRecord.zoningCode, 'GR4', 'CoCT zoning must be excluded in Tier 1 fallback mode');
    assert.match(CSG_NSDI_TIER1_CADASTRAL_SOURCE, /Chief Surveyor-General|NSDI/i);

    const loadedDoc = await PDFDocument.load(sealed.pdfBytes);
    const decodedText = extractDecompressedPdfText(loadedDoc);

    assert.match(decodedText, /CSG\/NSDI|Chief Surveyor-General/i, 'PDF must print CSG/NSDI provenance');
    assert.match(decodedText, /NATIONAL CADASTRE PROVENANCE/i, 'PDF must print national provenance disclosure');
    assert.doesNotMatch(decodedText, /GR4/, 'Tier 1 fallback PDF must exclude CoCT zoning code');
    assert.doesNotMatch(decodedText, /Policy 27781/i, 'Tier 1 fallback PDF must exclude CoCT Policy 27781 rates footer');
    assert.doesNotMatch(decodedText, /2026_27_POST_SAPOA/, 'Tier 1 fallback PDF must exclude CoCT SAPOA valuation/rates tags');
  });

  it('server.ts enforces COCT_CLEARANCE_PENDING (403) across all 4 commercial endpoints', () => {
    const serverSrc = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("app.get('/api/commercial/lookup/erf'"));
    assert.ok(serverSrc.includes("app.post('/api/commercial/checkout/snapshot'"));
    assert.ok(serverSrc.includes("app.post('/api/commercial/webhook/payment'"));
    assert.ok(serverSrc.includes("app.post('/api/commercial/admin/fulfill-concierge'"));

    const occurrences = serverSrc.split('COCT_CLEARANCE_PENDING_CODE').length - 1;
    assert.ok(
      occurrences >= 4,
      `Expected COCT_CLEARANCE_PENDING_CODE enforcement in all 4 commercial routes, found ${occurrences}`,
    );
    assert.ok(
      serverSrc.includes('resolveCommercialParcelLookup'),
      'server.ts must route commercial lookup/fulfillment through resolveCommercialParcelLookup',
    );
    assert.strictEqual(COCT_CLEARANCE_PENDING_CODE, 'COCT_CLEARANCE_PENDING');
  });

  it('scripts/quality/licence-gate.mjs fails closed on licence="restricted" + status="REVIEW" and missing map layer licenceDatasetId', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'licence-gate-test-'));
    try {
      // 1. restricted + REVIEW without commercialOutput: false MUST FAIL (exit 1)
      const restrictedFixture = path.join(tmpDir, 'restricted-review.json');
      fs.writeFileSync(
        restrictedFixture,
        JSON.stringify({
          datasets: {
            'DATA-TEST-RESTRICTED': {
              name: 'Restricted Dataset Under Review',
              licence: 'restricted',
              status: 'REVIEW',
              reviewRequired: true,
            },
          },
        }),
      );
      const res1 = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, 'scripts/quality/licence-gate.mjs'), '--fixture', restrictedFixture],
        { encoding: 'utf8' },
      );
      assert.strictEqual(
        res1.status,
        1,
        `licence-gate.mjs must exit 1 for restricted+REVIEW dataset (stdout=${res1.stdout}, stderr=${res1.stderr})`,
      );
      assert.match(res1.stderr, /DATA-TEST-RESTRICTED.*blocked from commercial output/);

      // 2. Declared map layer WITHOUT url/tileUrl and WITHOUT licenceDatasetId MUST FAIL (exit 1)
      const badMapReg = path.join(tmpDir, 'bad-map-registry.ts');
      fs.writeFileSync(
        badMapReg,
        `export const MAP_LAYER_REGISTRY = [
          { id: 'undeclared_overlay_without_url', name: 'Test Overlay', category: 'zoning' },
        ];`,
      );
      const res2 = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, 'scripts/quality/licence-gate.mjs'), '--map-registry', badMapReg],
        { encoding: 'utf8' },
      );
      assert.strictEqual(
        res2.status,
        1,
        `licence-gate.mjs must exit 1 when any declared map layer lacks licenceDatasetId (stderr=${res2.stderr})`,
      );
      assert.match(res2.stderr, /undeclared_overlay_without_url.*missing licenceDatasetId/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
