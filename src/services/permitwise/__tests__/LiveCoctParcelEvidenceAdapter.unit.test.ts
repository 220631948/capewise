/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/LiveCoctParcelEvidenceAdapter.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for LiveCoctParcelEvidenceAdapter covering
 *   live CoCT SG26 FeatureServer resolution, SQL literal validation/escaping,
 *   short-TTL in-memory caching, bounded timeout/error fail-closed degradation,
 *   Null Island rejection, and end-to-end orchestrator + route integration.
 *
 * RESPONSIBILITIES:
 *   - Verify valid SG26 resolves Polygon geometry, WGS84 centroid, zoningCode,
 *     areaSqm, and SERVER_VERIFIED_SPATIAL provenance
 *   - Verify optional Zoning FeatureServer fallback when Property ZONING is blank
 *   - Verify short-TTL in-memory cache hit, expiry, and no caching of errors
 *   - Verify invalid SG26 / injection attempts are rejected before fetch
 *   - Verify timeout/abort, HTTP 5xx, ArcGIS error payloads, empty features,
 *     and Null Island geometry return null
 *   - Verify end-to-end POST /blockers and POST /departure-eval integration
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - LiveCoctParcelEvidenceAdapter, createLiveCoctParcelEvidenceAdapter
 *   - PermitWiseScreeningOrchestrator
 *   - handleStatutoryBlockerRequest, handleDepartureEvaluationRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../LiveCoctParcelEvidenceAdapter
 *   - ../PermitWiseScreeningOrchestrator
 *   - ../StatutoryHardBlockerService
 *   - ../DepartureDeltaService
 *
 * DATA FLOW:
 *   Input:  Mocked CoCT ArcGIS FeatureServer GeoJSON responses and error modes
 *   Output: Assertions on AdaptedParcelRecord, AttestedSpatialEvidence,
 *           StatutoryBlockerAssessment, and DepartureEvaluationResult
 *
 * CHANGE NOTES:
 *   - Created alongside LiveCoctParcelEvidenceAdapter.
 *
 * AI AGENT NOTES:
 *   - Purely deterministic; uses injected fetchFn and never performs real network I/O.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LiveCoctParcelEvidenceAdapter,
  createLiveCoctParcelEvidenceAdapter,
} from '../LiveCoctParcelEvidenceAdapter';
import { computeGeodesicAreaSqm } from '../../../utils/geodesicArea';
import { PermitWiseScreeningOrchestrator } from '../PermitWiseScreeningOrchestrator';
import { handleStatutoryBlockerRequest } from '../StatutoryHardBlockerService';
import { handleDepartureEvaluationRequest } from '../DepartureDeltaService';
import type { HeritageStatusResult } from '../../planning/HeritageService';
import type { EnvironmentalHazardResult } from '../../../types/environmentalHazard';

const REAL_SG26 = 'C01600070000102900000';

const CAPE_TOWN_POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.4105, -33.9085],
      [18.4115, -33.9085],
      [18.4115, -33.9075],
      [18.4105, -33.9075],
      [18.4105, -33.9085],
    ],
  ],
};

function makeGeoJsonResponse(features: unknown[], status = 200): Response {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features,
    }),
    {
      status,
      headers: { 'content-type': 'application/json' },
    }
  );
}

function makeRes() {
  return {
    statusCode: 200,
    body: undefined as Record<string, unknown> | undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      this.body = body;
      return this;
    },
  };
}

function makeCleanHeritageResult(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 500,
    provenanceNote: 'Outside mapped HPOZ.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'NHRA §34 applies.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2025-06-30',
    retrievedAt: '2026-10-01T00:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
  };
}

function makeCleanEnvironmentalResult(): EnvironmentalHazardResult {
  return {
    verdict: 'NO_MAPPED_INTERSECTION',
    hazardIntersects: false,
    bufferProximity: false,
    primaryHazard: null,
    allHazards: [],
    nearestDistanceMeters: 800,
    statutoryNotice: 'No mapped intersection.',
    citations: [],
    evaluatedAt: '2026-10-01T00:00:00.000Z',
  };
}

describe('LiveCoctParcelEvidenceAdapter', () => {
  it('queries CoCT Property FeatureServer by SG26_CODE with returnGeometry=true, outSR=4326 and emits SERVER_VERIFIED_SPATIAL', async () => {
    let capturedUrl = '';
    const fetchFn: typeof fetch = async (input) => {
      capturedUrl = String(input);
      return makeGeoJsonResponse([
        {
          type: 'Feature',
          geometry: CAPE_TOWN_POLYGON,
          properties: {
            OBJECTID: 42,
            SG26_CODE: REAL_SG26,
            ZONING: 'GR4',
            Shape__Area: 685.5,
          },
        },
      ]);
    };

    const adapter = createLiveCoctParcelEvidenceAdapter({ fetchFn });
    const record = await adapter.resolveParcel(`  ${REAL_SG26.toLowerCase()}  `);

    assert.ok(record, 'Expected resolved parcel record');
    assert.equal(record.sg26, REAL_SG26);
    assert.equal(record.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(record.zoningCode, 'GR4');
    const expectedGeodesicArea = Math.round((computeGeodesicAreaSqm(CAPE_TOWN_POLYGON) ?? 0) * 100) / 100;
    assert.equal(record.areaSqm, expectedGeodesicArea);
    assert.notEqual(record.areaSqm, 685.5, 'Must ignore inflated Shape__Area and compute geodesic WGS84 area');
    assert.ok(record.coordinates, 'Expected validated WGS84 centroid coordinates');
    assert.equal(record.coordinates[0], 18.411);
    assert.equal(record.coordinates[1], -33.908);
    assert.equal(record.geometry?.geometry.type, 'Polygon');
    assert.deepEqual(record.spatialFlags, {});
    assert.equal(Object.isFrozen(record), true);

    const parsedUrl = new URL(capturedUrl);
    assert.equal(parsedUrl.searchParams.get('f'), 'geojson');
    assert.equal(parsedUrl.searchParams.get('where'), `SG26_CODE = '${REAL_SG26}'`);
    assert.equal(parsedUrl.searchParams.get('returnGeometry'), 'true');
    assert.equal(parsedUrl.searchParams.get('outSR'), '4326');
  });

  it('enriches blank Property ZONING from CoCT Zoning FeatureServer via SL_LAND_PRCL_KEY', async () => {
    const urls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/Property/FeatureServer')) {
        return makeGeoJsonResponse([
          {
            type: 'Feature',
            geometry: CAPE_TOWN_POLYGON,
            properties: {
              SG26_CODE: REAL_SG26,
              SL_LAND_PRCL_KEY: 'LPK-9911',
              ZONING: '',
              Shape__Area: 500,
            },
          },
        ]);
      }
      return makeGeoJsonResponse([
        {
          type: 'Feature',
          properties: {
            SL_LAND_PRCL_KEY: 'LPK-9911',
            INT_ZONE_CODE: 'SR1',
          },
        },
      ]);
    };

    const adapter = new LiveCoctParcelEvidenceAdapter({ fetchFn });
    const record = await adapter.resolveParcel(REAL_SG26);

    assert.ok(record);
    assert.equal(record.zoningCode, 'SR1');
    assert.equal(urls.length, 2);
    assert.ok(urls[1].includes('/Zoning/FeatureServer'));
  });

  it('caches verified hits for the configured TTL and re-queries after expiry', async () => {
    let nowMs = 1_000_000;
    let fetchCalls = 0;

    const fetchFn: typeof fetch = async () => {
      fetchCalls++;
      return makeGeoJsonResponse([
        {
          type: 'Feature',
          geometry: CAPE_TOWN_POLYGON,
          properties: {
            SG26_CODE: REAL_SG26,
            ZONING: 'SR1',
            Shape__Area: 512,
          },
        },
      ]);
    };

    const adapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn,
      cacheTtlMs: 30_000,
      now: () => nowMs,
    });

    const first = await adapter.resolveParcel(REAL_SG26);
    nowMs += 10_000;
    const second = await adapter.resolveParcel(REAL_SG26);
    assert.equal(fetchCalls, 1, 'Second lookup within TTL should hit cache');
    assert.equal(first, second);

    nowMs += 25_000; // Past 30s TTL
    const third = await adapter.resolveParcel(REAL_SG26);
    assert.equal(fetchCalls, 2, 'Lookup after TTL expiry should re-query upstream');
    assert.ok(third);
  });

  it('rejects malformed or SQL-injection SG26 strings before calling fetch', async () => {
    let fetchCalls = 0;
    const fetchFn: typeof fetch = async () => {
      fetchCalls++;
      return makeGeoJsonResponse([]);
    };

    const adapter = createLiveCoctParcelEvidenceAdapter({ fetchFn });
    for (const bad of ['', 'SHORT', "C0160007' OR '1'='1", 'C01600070000102900000; DROP TABLE']) {
      const result = await adapter.resolveParcel(bad);
      assert.equal(result, null, `Malformed SG26 "${bad}" must return null`);
    }
    assert.equal(fetchCalls, 0, 'Malformed SG26 must never trigger upstream HTTP requests');
  });

  it('returns null on misses, HTTP errors, ArcGIS errors, timeouts, and Null Island geometry without caching errors', async () => {
    let mode: 'empty' | 'http500' | 'arcgisError' | 'timeout' | 'nullIsland' | 'ok' = 'empty';
    let calls = 0;

    const fetchFn: typeof fetch = async (_input, init) => {
      calls++;
      if (mode === 'empty') {
        return makeGeoJsonResponse([]);
      }
      if (mode === 'http500') {
        return new Response('Upstream error', { status: 500 });
      }
      if (mode === 'arcgisError') {
        return new Response(JSON.stringify({ error: { code: 400, message: 'Bad query' } }), {
          status: 200,
        });
      }
      if (mode === 'timeout') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Timed out', 'AbortError'));
          });
        });
      }
      if (mode === 'nullIsland') {
        return makeGeoJsonResponse([
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [0, 0],
                  [0.00001, 0],
                  [0.00001, 0.00001],
                  [0, 0.00001],
                  [0, 0],
                ],
              ],
            },
            properties: { SG26_CODE: REAL_SG26, ZONING: 'SR1' },
          },
        ]);
      }
      return makeGeoJsonResponse([
        {
          type: 'Feature',
          geometry: CAPE_TOWN_POLYGON,
          properties: { SG26_CODE: REAL_SG26, ZONING: 'SR1', Shape__Area: 450 },
        },
      ]);
    };

    const adapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn,
      timeoutMs: 25,
      cacheTtlMs: 60_000,
    });

    assert.equal(await adapter.resolveParcel(REAL_SG26), null);
    mode = 'http500';
    assert.equal(await adapter.resolveParcel(REAL_SG26), null);
    mode = 'arcgisError';
    assert.equal(await adapter.resolveParcel(REAL_SG26), null);
    mode = 'timeout';
    assert.equal(await adapter.resolveParcel(REAL_SG26), null);
    mode = 'nullIsland';
    assert.equal(await adapter.resolveParcel(REAL_SG26), null);

    // Subsequent recovery succeeds immediately (errors were not cached)
    mode = 'ok';
    const recovered = await adapter.resolveParcel(REAL_SG26);
    assert.ok(recovered);
    assert.equal(recovered.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(calls, 6);
  });

  it('integrates end-to-end with /blockers and /departure-eval for live verified parcels and unreachable parcels', async () => {
    let heritageCalls = 0;
    let envCalls = 0;

    const liveAdapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () =>
        makeGeoJsonResponse([
          {
            type: 'Feature',
            geometry: CAPE_TOWN_POLYGON,
            properties: {
              SG26_CODE: REAL_SG26,
              ZONING: 'SR1',
              Shape__Area: 600,
            },
          },
        ]),
    });

    const liveOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: liveAdapter,
      screenHeritage: async () => {
        heritageCalls++;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls++;
        return makeCleanEnvironmentalResult();
      },
    });

    // 1. Live /blockers request resolves geometry, runs live sub-screeners, returns SERVER_VERIFIED_SPATIAL
    const blockerRes = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {},
      },
      blockerRes,
      { orchestrator: liveOrchestrator }
    );
    assert.equal(blockerRes.statusCode, 200);
    const blockerBody = blockerRes.body as {
      assessment: { evidenceStatus: string; verdict: string };
    };
    assert.equal(blockerBody.assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(blockerBody.assessment.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);

    // 2. Unreachable /departure-eval request fails closed: no LOW, no score 100, no administrative clearance
    const unreachableAdapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () => new Response('Service Unavailable', { status: 503 }),
    });
    const unreachableOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: unreachableAdapter,
      screenHeritage: async () => makeCleanHeritageResult(),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {
          zoneCode: 'SR1',
          proposal: {
            proposedHeightM: 8,
            proposedFloorFactor: 0.8,
            proposedCoveragePct: 40,
            proposedStreetSetbackM: 4,
            proposedCommonSetbackM: 3.5,
            proposedParkingBays: 2,
            expectedUnits: 1,
          },
        },
      },
      departureRes,
      { orchestrator: unreachableOrchestrator }
    );
    assert.equal(departureRes.statusCode, 200);
    const depBody = departureRes.body as {
      data: {
        riskCategory: string;
        feasibilityScore: number;
        approvalPathway: string;
        blockerVerdict: string;
        evidenceStatus: string;
      };
    };
    assert.equal(depBody.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(depBody.data.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(depBody.data.riskCategory, 'UNVERIFIED');
    assert.notEqual(depBody.data.riskCategory, 'LOW');
    assert.notEqual(depBody.data.feasibilityScore, 100);
    assert.ok(depBody.data.feasibilityScore <= 50);
    assert.ok(
      !depBody.data.approvalPathway.includes('Conforms to Permissible Rights — Administrative Clearance')
    );
  });
});
