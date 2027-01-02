/**
 * ============================================================
 * FILE: src/services/planning/__tests__/ParcelSignageScreenerService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for ParcelSignageScreenerService and the CoCT Scenic
 *   Drives / Scenic Routes / Road Centerline GIS endpoint contracts.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_ODP_LAYERS exports scenicDrives (ODP_SPLIT_12/34) and
 *     scenicRoutes (ODP_SPLIT_6/5) alongside roadCenterline (ODP_SPLIT_6/8)
 *   - Verify EPSG:4326 coordinate validation and Null-Island [0, 0] rejection
 *   - Verify DMS 2015 base zone -> Area of Control mapping (Maximum, Partial,
 *     Minimum, and fail-closed UNKNOWN_COVERAGE)
 *   - Verify overlay escalations (HPOZ, coastal setback, Scenic Drives,
 *     Scenic Routes) and bounded single-parcel road centerline SANRAL detection
 *   - Verify upstream timeouts/errors degrade honestly to UNKNOWN_COVERAGE
 *     with static HPOZ fallback provenance and no false-positive clearances
 *   - Verify short-TTL caching avoids redundant upstream calls
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import {
  classifyBaseZoningControlArea,
  clearSignageQueryCache,
  evaluateCoastalSignageOverlay,
  evaluateParcelSignageControl,
  queryNearestRoadFrontage,
  SIGNAGE_STATUTORY_DISCLAIMER,
} from '@/services/planning/ParcelSignageScreenerService';
import {
  classifyBaseZoneControlArea,
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
} from '@/services/planning/SignageControlAreaService';
import { SIGNAGE_MAX_ROAD_RECORDS } from '@/services/planning/signageSpatialAdapter';
import { clearLiveHpozCache, type HeritageStatusResult } from '@/services/planning/hpozLiveAdapter';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeClearLiveHeritage(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 250,
    provenanceNote: 'Outside mapped live HPOZ extent.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Structure age unverified.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-12-31',
    retrievedAt: '2026-12-31T00:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
    liveFallbackReason: null,
  };
}

describe('ParcelSignageScreenerService & GIS Endpoint Registry', () => {
  beforeEach(() => {
    clearSignageQueryCache();
    clearLiveHpozCache();
  });

  it('registers CoCT Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5) in gisEndpoints.ts', () => {
    assert.strictEqual(
      COCT_ODP_LAYERS.scenicDrives.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/34',
    );
    assert.strictEqual(COCT_ODP_LAYERS.scenicDrives.layerId, 34);

    assert.strictEqual(
      COCT_ODP_LAYERS.scenicRoutes.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/5',
    );
    assert.strictEqual(COCT_ODP_LAYERS.scenicRoutes.layerId, 5);

    assert.strictEqual(
      COCT_ODP_LAYERS.roadCenterline.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
    );
  });

  it('maps DMS 2015 base zones accurately to Maximum, Partial, Minimum, and UNKNOWN_COVERAGE', () => {
    assert.strictEqual(classifyBaseZoningControlArea('SR1').controlArea, 'MAXIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('GR4').controlArea, 'MAXIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('OS2').controlArea, 'MAXIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('CO1').controlArea, 'MAXIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('Agricultural').controlArea, 'MAXIMUM');

    assert.strictEqual(classifyBaseZoningControlArea('LB1').controlArea, 'PARTIAL');
    assert.strictEqual(classifyBaseZoningControlArea('MU2').controlArea, 'PARTIAL');
    assert.strictEqual(classifyBaseZoningControlArea('GB2').controlArea, 'PARTIAL');
    assert.strictEqual(classifyBaseZoningControlArea('GB4').controlArea, 'PARTIAL');

    assert.strictEqual(classifyBaseZoningControlArea('GB5').controlArea, 'MINIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('GB7').controlArea, 'MINIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('GI1').controlArea, 'MINIMUM');
    assert.strictEqual(classifyBaseZoningControlArea('GI2').controlArea, 'MINIMUM');

    // Fail-closed on missing or unrecognized zoning
    assert.strictEqual(classifyBaseZoningControlArea(null).controlArea, 'UNKNOWN_COVERAGE');
    assert.strictEqual(classifyBaseZoningControlArea('').controlArea, 'UNKNOWN_COVERAGE');
    assert.strictEqual(classifyBaseZoningControlArea('XYZ-UNKNOWN-99').controlArea, 'UNKNOWN_COVERAGE');
  });

  it('rejects Null-Island [0, 0] and out-of-bounds EPSG:4326 coordinates with UNKNOWN_COVERAGE', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const nullIslandResult = await evaluateParcelSignageControl(
      { lngLat: [0, 0], zoningCode: 'GB7' },
      { fetchImpl: mockFetch },
    );
    assert.strictEqual(nullIslandResult.controlArea, 'UNKNOWN_COVERAGE');
    assert.strictEqual(nullIslandResult.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(nullIslandResult.coordinates, null);
    assert.strictEqual(fetchCalls, 0, 'Must never query upstream GIS for Null-Island [0, 0]');

    const outOfBoundsResult = await evaluateParcelSignageControl(
      { lngLat: [200, -33.9], zoningCode: 'GB7' },
      { fetchImpl: mockFetch },
    );
    assert.strictEqual(outOfBoundsResult.controlArea, 'UNKNOWN_COVERAGE');
    assert.strictEqual(outOfBoundsResult.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(fetchCalls, 0);
  });

  it('detects promulgated coastal setback polygon overlap and escalates GB7 to MAXIMUM Control', async () => {
    // Sea Point / Atlantic Seaboard 100-Yr Coastal Risk Line polygon: [18.375..18.390, -33.920..-33.910]
    const coastalCoords: [number, number] = [18.382, -33.915];
    const coastalOnly = evaluateCoastalSignageOverlay(coastalCoords);
    assert.strictEqual(coastalOnly.triggered, true);
    assert.ok(coastalOnly.matchedHazards.length >= 1);

    const mockFetch: typeof fetch = async () =>
      makeJsonResponse({ type: 'FeatureCollection', features: [] });

    const res = await evaluateParcelSignageControl(
      { lngLat: coastalCoords, zoningCode: 'GB7' },
      { fetchImpl: mockFetch, precomputedHeritage: makeClearLiveHeritage() },
    );

    assert.strictEqual(res.baseControlArea, 'MINIMUM');
    assert.strictEqual(res.controlArea, 'MAXIMUM');
    assert.strictEqual(res.escalatedByOverlay, true);
    assert.strictEqual(res.overallVerdict, 'PROHIBITED_OR_RESTRICTED');
    assert.ok(res.blockers.some((b) => b.code === 'COASTAL_SETBACK_PROHIBITION'));
    assert.strictEqual(res.statutoryDisclaimer, SIGNAGE_STATUTORY_DISCLAIMER);
  });

  it('escalates GB7 to MAXIMUM Control when inside HPOZ or within 100m of a Scenic Drive', async () => {
    const cbdCoords: [number, number] = [18.423, -33.925];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_12/FeatureServer/34')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 1,
              properties: { NAME: 'Kloofnek Road Scenic Drive' },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4228, -33.925],
                  [18.4235, -33.925],
                ],
              },
            },
          ],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const insideHpoz: HeritageStatusResult = {
      ...makeClearLiveHeritage(),
      verdict: 'INSIDE_MAPPED_HPOZ',
      status: 'inside',
      zoneName: 'City Bowl HPOZ',
      proclamationGazette: 'Provincial Gazette 7500',
    };

    const res = await evaluateParcelSignageControl(
      { lngLat: cbdCoords, zoningCode: 'GB7' },
      { fetchImpl: mockFetch, precomputedHeritage: insideHpoz },
    );

    assert.strictEqual(res.controlArea, 'MAXIMUM');
    assert.strictEqual(res.escalatedByOverlay, true);
    assert.ok(res.blockers.some((b) => b.code === 'HPOZ_PROHIBITION'));
    assert.ok(res.blockers.some((b) => b.code === 'SCENIC_DRIVE_PROHIBITION'));
    assert.strictEqual(res.scenicMatches.length, 1);
    assert.strictEqual(res.scenicMatches[0].name, 'Kloofnek Road Scenic Drive');
  });

  it('executes bounded envelope query on ODP_SPLIT_6/8 and flags SANRAL maintenance authority', async () => {
    const parcelCoords: [number, number] = [18.51, -33.93];
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 101,
              properties: {
                OBJECTID: 101,
                RD_NAME: 'N2 Settlers Way',
                PROW_CLSF_CODE: 'Class 1 Freeway',
                SPD_LMT: 120,
                MNT_AUTH: 'SANRAL',
                OWNRSHP: 'National',
              },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.5095, -33.9301],
                  [18.5105, -33.9301],
                ],
              },
            },
          ],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const road = await queryNearestRoadFrontage(parcelCoords, { fetchImpl: mockFetch });
    assert.strictEqual(road.status, 'VERIFIED');
    assert.strictEqual(road.roadName, 'N2 Settlers Way');
    assert.strictEqual(road.roadClassCode, 'Class 1 Freeway');
    assert.strictEqual(road.speedLimitKmh, 120);
    assert.strictEqual(road.maintenanceAuthority, 'SANRAL');
    assert.strictEqual(road.isSanral, true);
    assert.strictEqual(road.isFreewayOrNational, true);

    // Verify bounded spatial query parameters (no bulk proxy!)
    assert.strictEqual(requestedUrls.length, 1);
    const parsedUrl = new URL(requestedUrls[0]);
    assert.strictEqual(parsedUrl.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.strictEqual(parsedUrl.searchParams.get('inSR'), '4326');
    assert.strictEqual(parsedUrl.searchParams.get('outSR'), '4326');
    assert.strictEqual(parsedUrl.searchParams.get('resultRecordCount'), String(SIGNAGE_MAX_ROAD_RECORDS));
    assert.ok(parsedUrl.searchParams.get('outFields')?.includes('PROW_CLSF_CODE'));
    assert.ok(parsedUrl.searchParams.get('outFields')?.includes('MNT_AUTH'));

    // Full evaluation surfaces SANRAL_ROAD_FRONTAGE blocker and uses cached road result
    const evalRes = await evaluateParcelSignageControl(
      { lngLat: parcelCoords, zoningCode: 'GI1' },
      { fetchImpl: mockFetch, precomputedHeritage: makeClearLiveHeritage() },
    );
    assert.strictEqual(evalRes.overallVerdict, 'PROHIBITED_OR_RESTRICTED');
    assert.ok(evalRes.blockers.some((b) => b.code === 'SANRAL_ROAD_FRONTAGE'));
    // Road query should have hit cache on second call (only scenicDrives + scenicRoutes fetched)
    const roadFetchCount = requestedUrls.filter((u) =>
      u.includes('ODP_SPLIT_6/FeatureServer/8'),
    ).length;
    assert.strictEqual(roadFetchCount, 1, 'Expected bounded TTL cache to reuse road query result');
  });

  it('degrades gracefully to UNKNOWN_COVERAGE with static HPOZ fallback on upstream timeout', async () => {
    const parcelCoords: [number, number] = [18.52, -33.95];
    const failingFetch: typeof fetch = async () => {
      throw new Error('upstream timeout');
    };

    const res = await evaluateParcelSignageControl(
      { lngLat: parcelCoords, zoningCode: 'GB7' },
      { fetchImpl: failingFetch, bypassCache: true },
    );

    // Must fail closed — never claim CONDITIONAL_REVIEW when overlays timed out
    assert.strictEqual(res.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.strictEqual(res.hasUnverifiedOverlays, true);
    assert.strictEqual(res.hpozDataSource, 'cct-hpoz-static-seed');
    assert.ok(res.hpozFallbackReason?.includes('upstream timeout'));
    assert.strictEqual(res.roadFrontage.status, 'UNKNOWN_COVERAGE');
    assert.ok(
      res.overlayChecks.some(
        (c) => c.id === 'scenicDrives' && c.status === 'UNKNOWN_COVERAGE',
      ),
    );
    assert.ok(
      res.overlayChecks.some(
        (c) => c.id === 'scenicRoutes' && c.status === 'UNKNOWN_COVERAGE',
      ),
    );
    assert.ok(
      res.overlayChecks.some(
        (c) => c.id === 'hpoz' && c.status === 'STATIC_FALLBACK',
      ),
    );
  });

  it('maintains 100% Schedule 1 parity with SignageControlAreaService across GR4-GR6, MU3, TR1, TR2, UT, and RI and enforces unified 100m scenic & 15m park buffers', async () => {
    assert.strictEqual(SIGNAGE_STATUTORY_DISCLAIMER, OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER);

    const toShort = (c: string) =>
      c === 'MAXIMUM_CONTROL'
        ? 'MAXIMUM'
        : c === 'PARTIAL_CONTROL'
          ? 'PARTIAL'
          : c === 'MINIMUM_CONTROL'
            ? 'MINIMUM'
            : 'UNKNOWN_COVERAGE';

    const disputedZones: Array<[string, 'MAXIMUM' | 'PARTIAL' | 'MINIMUM']> = [
      ['GR4', 'MAXIMUM'],
      ['GR5', 'MAXIMUM'],
      ['GR6', 'MAXIMUM'],
      ['MU3', 'PARTIAL'],
      ['TR1', 'PARTIAL'],
      ['TR2', 'PARTIAL'],
      ['UT', 'PARTIAL'],
      ['RI', 'MINIMUM'],
    ];

    for (const [zone, expected] of disputedZones) {
      const adapterRes = classifyBaseZoningControlArea(zone);
      const engineRes = classifyBaseZoneControlArea(zone);
      assert.strictEqual(adapterRes.controlArea, expected, `Adapter mismatch for ${zone}`);
      assert.strictEqual(
        toShort(engineRes.controlArea),
        adapterRes.controlArea,
        `Cross-service divergence for ${zone}`,
      );
    }

    // Verify 15m public park hard prohibition triggers identically in ParcelSignageScreenerService
    const parkCoords: [number, number] = [18.4915, -33.9212];
    const mockParkFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_2/FeatureServer/3')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 77,
              properties: { OBJECTID: 77, PARK_NAME: 'Green Point Urban Park' },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4914, -33.9213],
                    [18.4917, -33.9213],
                    [18.4917, -33.9211],
                    [18.4914, -33.9211],
                    [18.4914, -33.9213],
                  ],
                ],
              },
            },
          ],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const parkEval = await evaluateParcelSignageControl(
      { lngLat: parkCoords, zoningCode: 'GI1' },
      { fetchImpl: mockParkFetch, precomputedHeritage: makeClearLiveHeritage(), bypassCache: true },
    );
    assert.strictEqual(parkEval.controlArea, 'MAXIMUM');
    assert.strictEqual(parkEval.escalatedByOverlay, true);
    assert.strictEqual(parkEval.overallVerdict, 'PROHIBITED_OR_RESTRICTED');
    assert.ok(parkEval.blockers.some((b) => b.code === 'PARK_OPEN_SPACE_PROHIBITION'));
    assert.ok(parkEval.overlayChecks.some((c) => c.id === 'parks' && c.status === 'TRIGGERED'));
  });
});
