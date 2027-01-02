/**
 * ============================================================
 * FILE: src/services/planning/__tests__/SignageControlAreaService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the Outdoor Advertising & DOOH Siting Workbench
 *   domain services, GIS endpoint registrations, bounded ODP_SPLIT_6/8 road
 *   centerline queries, Turf.js spacing buffers, residential LED light-trespass
 *   setbacks, height-envelope sizing + fail-closed lease yield, and sealed
 *   PDF pre-screen dossier generation.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_ODP_LAYERS.scenicDrives (ODP_SPLIT_12/34) and scenicRoutes
 *     (ODP_SPLIT_6/5) endpoints.
 *   - Verify bounded envelope queries against ODP_SPLIT_6/8 return SANRAL and
 *     arterial road-class attributes with TTL caching and fail-closed timeouts.
 *   - Verify SignageControlAreaService deterministic Maximum/Partial/Minimum
 *     Control classification, HPOZ/coastal/parks/scenic-drive prohibition gates,
 *     static HPOZ fallback provenance, and UNKNOWN_COVERAGE on upstream timeout.
 *   - Verify Null-Island [0,0] rejection across all spatial checks and exact
 *     meter distances for spacing and LED light-trespass violations.
 *   - Verify rooftop/facade sizing aligns with ZoningEnvelopeMassingService and
 *     returns null lease yield + warning when operator rate inputs are absent.
 *   - Verify buildSignagePrescreenDossierPdf emits valid PDF bytes with a
 *     CW-XXXXXXXX cryptographic seal and statutory safe-harbor disclaimer.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../../registry/gisEndpoints
 *   - ../signageSpatialAdapter
 *   - ../SignageControlAreaService
 *   - ../../dossierPdfService
 *   - ../../ZoningEnvelopeMassingService
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
  isCoctHostCircuitOpen,
  resetCoctFailoverState,
} from '../../../registry/gisEndpoints';
import {
  DEGRADED_CACHE_TTL_MS,
  queryCoctOdpLayer,
} from '../../coctOdpQueryClient';
import {
  SIGNAGE_FIELD_PROJECTIONS,
  SIGNAGE_PARKS_OUT_FIELDS,
  SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS,
  SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS,
  SIGNAGE_SCENIC_DRIVES_OUT_FIELDS,
  SIGNAGE_SCENIC_ROUTES_OUT_FIELDS,
  clearSignageSpatialCache,
  queryBoundedNearbyResidentialZones,
  queryBoundedParksOverlay,
  queryBoundedRoadCenterlines,
  queryBoundedScenicOverlays,
  type BoundedQueryResult,
  type ParkOverlayFeature,
  type ResidentialParcelZoneFeature,
  type RoadCenterlineSegment,
  type ScenicOverlayFeature,
} from '../signageSpatialAdapter';
import {
  SignageControlAreaService,
  classifyBaseZoneControlArea,
  estimateSignSizingAndYield,
  evaluateLedLightTrespass,
  evaluateSignageSpacing,
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
} from '../SignageControlAreaService';
import { findExactDmsZoningParams } from '../../ZoningEnvelopeMassingService';
import { buildSignagePrescreenDossierPdf } from '../../dossierPdfService';
import type { HeritageStatusResult } from '../hpozLiveAdapter';

const CAPE_TOWN_INDUSTRIAL_COORD: [number, number] = [18.4915, -33.9212]; // Maitland / GI2
const FALSE_BAY_COASTAL_COORD: [number, number] = [18.475, -34.105]; // Inside False Bay 25yr coastal setback

function makeClearHeritage(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 420,
    provenanceNote: 'Outside mapped HPOZ.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Unverified.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-12-31',
    retrievedAt: '2026-12-31T10:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
  };
}

function makeEmptyLiveResult<T>(endpointUrl: string): BoundedQueryResult<T> {
  return {
    status: 'LIVE',
    records: [],
    endpointUrl,
    envelope: [18.48, -33.93, 18.50, -33.91],
    retrievedAt: '2026-12-31T10:00:00.000Z',
    fromCache: false,
    failureReason: null,
  };
}

describe('Outdoor Advertising & DOOH Siting Workbench', () => {
  beforeEach(() => {
    clearSignageSpatialCache();
    resetCoctFailoverState();
  });

  it('registers verified Scenic Drives (ODP_SPLIT_12/34) and Scenic Routes (ODP_SPLIT_6/5) in gisEndpoints', () => {
    assert.equal(
      COCT_ODP_LAYERS.scenicDrives.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/34',
    );
    assert.equal(
      COCT_ODP_LAYERS.scenicRoutes.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/5',
    );
    assert.equal(
      COCT_ODP_LAYERS.roadCenterline.url,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
    );
  });

  it('runs strictly bounded ODP_SPLIT_6/8 queries, extracts SANRAL & road-class attributes, and caches by TTL', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 901,
                ROAD_NAME: 'N1 National Highway',
                RTE_NR: 'N1',
                MNT_AUTH: 'SANRAL',
                OWNRSHP: 'SANRAL',
                PROW_CLSF_CODE: 'Class 1 Freeway',
                SPD_LMT: 120,
              },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4905, -33.9212],
                  [18.4925, -33.9212],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    };

    const first = await queryBoundedRoadCenterlines(CAPE_TOWN_INDUSTRIAL_COORD, 200, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });

    assert.equal(first.status, 'LIVE');
    assert.equal(first.fromCache, false);
    assert.equal(first.records.length, 1);
    assert.equal(first.records[0].streetName, 'N1 National Highway');
    assert.equal(first.records[0].isSanral, true);
    assert.equal(first.records[0].isArterialOrFreeway, true);
    assert.equal(first.records[0].maintenanceAuthority, 'SANRAL');
    assert.equal(first.records[0].prowClassCode, 'Class 1 Freeway');
    assert.equal(first.records[0].speedLimitKmh, 120);
    assert.equal(first.records[0].routeNumber, 'N1');

    // Verify query parameters enforce bounded envelope + EPSG:4326 + record cap + verified outFields
    const parsedUrl = new URL(requestedUrls[0]);
    assert.equal(parsedUrl.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(parsedUrl.searchParams.get('inSR'), '4326');
    assert.equal(parsedUrl.searchParams.get('outSR'), '4326');
    assert.equal(parsedUrl.searchParams.get('outFields'), SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS);
    assert.ok(parsedUrl.searchParams.get('geometry'), 'geometry envelope must be present');
    assert.equal(parsedUrl.searchParams.get('resultRecordCount'), '150');

    // Second call within TTL hits cache without issuing another network fetch
    const second = await queryBoundedRoadCenterlines(CAPE_TOWN_INDUSTRIAL_COORD, 200, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:05:00.000Z'),
    });
    assert.equal(second.fromCache, true);
    assert.equal(requestedUrls.length, 1);
  });

  it('paginates exceededTransferLimit zoning envelopes via resultOffset and classifies INT_ZONE_CODE with INT_ZONE_DESC fallback', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      const parsed = new URL(url);
      const offset = Number(parsed.searchParams.get('resultOffset') ?? '0');

      if (offset === 0) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            properties: { exceededTransferLimit: true },
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 101,
                  INT_ZONE_CODE: 'SR1',
                  INT_ZONE_DESC: 'Single Residential 1 : Conventional Housing',
                  INT_ZONE_VALUE: 'SR1',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.388, -33.918],
                      [18.389, -33.918],
                      [18.389, -33.917],
                      [18.388, -33.917],
                      [18.388, -33.918],
                    ],
                  ],
                },
              },
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 102,
                  INT_ZONE_CODE: 'GB5',
                  INT_ZONE_DESC: 'General Business 5',
                  INT_ZONE_VALUE: 'GB5',
                },
                geometry: null,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          properties: { exceededTransferLimit: false },
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 201,
                INT_ZONE_CODE: null,
                INT_ZONE_DESC: 'General Residential 4 : Flats',
                INT_ZONE_VALUE: 'GR4',
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.390, -33.918],
                    [18.391, -33.918],
                    [18.391, -33.917],
                    [18.390, -33.917],
                    [18.390, -33.918],
                  ],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    };

    const res = await queryBoundedNearbyResidentialZones([18.389, -33.9175], 150, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });

    assert.equal(res.status, 'LIVE');
    assert.equal(requestedUrls.length, 2);
    const firstUrl = new URL(requestedUrls[0]);
    const secondUrl = new URL(requestedUrls[1]);
    assert.equal(firstUrl.searchParams.get('outFields'), SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS);
    assert.equal(firstUrl.searchParams.get('resultOffset'), null);
    assert.equal(secondUrl.searchParams.get('resultOffset'), '2');
    assert.equal(res.records.length, 2);
    assert.equal(res.records[0].zoningCode, 'SR1');
    assert.equal(res.records[0].zoneCategory, 'SINGLE_RESIDENTIAL');
    assert.equal(res.records[1].zoningCode, 'GR2');
    assert.equal(res.records[1].zoneCategory, 'GENERAL_RESIDENTIAL');
  });

  it('fails closed on truncated zoning envelopes and caches degraded results only for DEGRADED_CACHE_TTL_MS', async () => {
    let fetchCount = 0;
    const truncatedFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: fetchCount,
                INT_ZONE_CODE: 'SR1',
                INT_ZONE_DESC: 'Single Residential 1',
                INT_ZONE_VALUE: 'SR1',
              },
              geometry: null,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    };

    const t0 = new Date('2026-12-31T10:00:00.000Z').getTime();
    const first = await queryBoundedNearbyResidentialZones([18.391, -33.918], 150, {
      fetchImpl: truncatedFetch,
      maxPages: 2,
      now: () => new Date(t0),
    });

    assert.equal(first.status, 'UNKNOWN_COVERAGE');
    assert.equal(first.records.length, 0);
    assert.equal(first.fromCache, false);
    assert.match(first.failureReason ?? '', /truncated|exceeded transfer limit/i);
    assert.equal(fetchCount, 2);

    // Within 30s degraded TTL: returns cached UNKNOWN_COVERAGE without hitting network
    const withinDegradedTtl = await queryBoundedNearbyResidentialZones([18.391, -33.918], 150, {
      fetchImpl: truncatedFetch,
      maxPages: 2,
      now: () => new Date(t0 + DEGRADED_CACHE_TTL_MS - 5_000),
    });
    assert.equal(withinDegradedTtl.status, 'UNKNOWN_COVERAGE');
    assert.equal(withinDegradedTtl.fromCache, true);
    assert.equal(fetchCount, 2);

    // After 30s degraded TTL expires (well before 15m healthy TTL): re-queries upstream
    const afterDegradedTtl = await queryBoundedNearbyResidentialZones([18.391, -33.918], 150, {
      fetchImpl: truncatedFetch,
      maxPages: 2,
      now: () => new Date(t0 + DEGRADED_CACHE_TTL_MS + 1_000),
    });
    assert.equal(afterDegradedTtl.status, 'UNKNOWN_COVERAGE');
    assert.equal(afterDegradedTtl.fromCache, false);
    assert.equal(fetchCount, 4);
  });

  it('routes browser requests through urlTransformer and does not trip host failover on HTTP-200 Esri 400 errors', async () => {
    const seenUrls: string[] = [];
    const proxyFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
      );
    };

    const proxyWrapper = (targetUrl: string) =>
      `/api/proxy?url=${encodeURIComponent(targetUrl)}`;

    const proxied = await queryBoundedRoadCenterlines(CAPE_TOWN_INDUSTRIAL_COORD, 150, {
      fetchImpl: proxyFetch,
      urlTransformer: proxyWrapper,
      bypassCache: true,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });

    assert.equal(proxied.status, 'LIVE');
    assert.equal(seenUrls.length, 1);
    assert.ok(seenUrls[0].startsWith('/api/proxy?url='));
    const decodedTarget = decodeURIComponent(seenUrls[0].slice('/api/proxy?url='.length));
    assert.ok(decodedTarget.startsWith(`${COCT_ODP_LAYERS.roadCenterline.url}/query?`));

    // HTTP-200 Esri code: 400 must NOT trip the host failover circuit breaker
    const t0 = new Date('2026-12-31T10:10:00.000Z').getTime();
    let badParamCalls = 0;
    const esri400Fetch: typeof fetch = async () => {
      badParamCalls += 1;
      return new Response(
        JSON.stringify({
          error: { code: 400, message: 'Unable to complete operation.' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const badRes = await queryCoctOdpLayer({
      hosts: [
        COCT_ODP_LAYERS.roadCenterline.serviceUrl,
        COCT_ODP_LAYERS.roadCenterline.serviceUrl.replace('esapqa', 'citymaps'),
      ],
      layerId: COCT_ODP_LAYERS.roadCenterline.layerId,
      params: new URLSearchParams({ where: '1=1', outFields: 'INVALID_FIELD', f: 'geojson' }),
      fetchImpl: esri400Fetch,
      nowMs: t0,
    });

    assert.equal(badRes.ok, false);
    assert.equal(badParamCalls, 1, '400 client error should not retry mirror host');
    assert.equal(
      isCoctHostCircuitOpen(COCT_AGSEXT_THEME_BASE, t0 + 1_000),
      false,
      'Esri code 400 must not trip esapqa circuit breaker',
    );
  });

  it('maps live Scenic Drives, Scenic Routes, and Parks attributes using explicit outFields projections', async () => {
    const requestedOutFields = new Map<string, string | null>();
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const parsed = new URL(url);
      if (url.includes('ODP_SPLIT_12/FeatureServer/34')) {
        requestedOutFields.set('scenicDrives', parsed.searchParams.get('outFields'));
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 12,
                  SCN_DRV_NM: 'Chapman’s Peak Drive',
                  LYR_NM: 'Scenic Drive S1',
                },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.359, -34.087],
                    [18.361, -34.088],
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_6/FeatureServer/5')) {
        requestedOutFields.set('scenicRoutes', parsed.searchParams.get('outFields'));
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 44,
                  STDY_NAME: 'Atlantic Seaboard Scenic Study',
                  SGMN_NAME: 'Victoria Road',
                  CTGR: 'S1',
                },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.377, -33.951],
                    [18.379, -33.952],
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_2/FeatureServer/3')) {
        requestedOutFields.set('parks', parsed.searchParams.get('outFields'));
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 77,
                  PARK_NAME: 'Green Point Urban Park',
                  LU_PARK_TYPE: 'District Park',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.406, -33.906],
                      [18.408, -33.906],
                      [18.408, -33.904],
                      [18.406, -33.904],
                      [18.406, -33.906],
                    ],
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    };

    const scenicRes = await queryBoundedScenicOverlays([18.378, -33.9515], 150, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });
    assert.equal(scenicRes.status, 'LIVE');
    assert.equal(requestedOutFields.get('scenicDrives'), SIGNAGE_SCENIC_DRIVES_OUT_FIELDS);
    assert.equal(requestedOutFields.get('scenicRoutes'), SIGNAGE_SCENIC_ROUTES_OUT_FIELDS);
    assert.equal(scenicRes.records.length, 2);
    assert.equal(scenicRes.records[0].name, 'Chapman’s Peak Drive');
    assert.equal(scenicRes.records[0].routeClass, 'Scenic Drive S1');
    assert.equal(scenicRes.records[1].name, 'Atlantic Seaboard Scenic Study — Victoria Road');
    assert.equal(scenicRes.records[1].routeClass, 'S1');

    const parksRes = await queryBoundedParksOverlay([18.407, -33.905], 75, {
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    });
    assert.equal(parksRes.status, 'LIVE');
    assert.equal(requestedOutFields.get('parks'), SIGNAGE_PARKS_OUT_FIELDS);
    assert.equal(parksRes.records.length, 1);
    assert.equal(parksRes.records[0].name, 'Green Point Urban Park');
    assert.equal(parksRes.records[0].parkType, 'District Park');

    // Verify all five signage layers are registered in SIGNAGE_FIELD_PROJECTIONS
    assert.equal(SIGNAGE_FIELD_PROJECTIONS.length, 5);
  });

  it('deterministically classifies Maximum, Partial, and Minimum Control zones and fails closed on missing zoning', () => {
    assert.equal(classifyBaseZoneControlArea('SR1').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('OS2').controlArea, 'MAXIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GB2').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('MU2').controlArea, 'PARTIAL_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GI1').controlArea, 'MINIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('GB5').controlArea, 'MINIMUM_CONTROL');
    assert.equal(classifyBaseZoneControlArea('').controlArea, 'UNKNOWN_COVERAGE');
    assert.equal(classifyBaseZoneControlArea('UNMAPPED_ZONE_XYZ').controlArea, 'UNKNOWN_COVERAGE');
  });

  it('triggers prohibition gates for HPOZ, coastal setback, and scenic-drive overlaps', async () => {
    // 1. Coastal setback overlap (False Bay 25yr coastal reach)
    const coastalResult = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '7712',
        suburb: 'Muizenberg',
        coordinates: FALSE_BAY_COASTAL_COORD,
        zoningCode: 'GB5',
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    assert.equal(coastalResult.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(coastalResult.complianceStatus, 'PROHIBITED');
    assert.equal(coastalResult.hasHardProhibition, true);
    assert.ok(
      coastalResult.prohibitionGates.some(
        (g) => g.gateId === 'COASTAL_SETBACK' && g.triggered && g.severity === 'HARD_PROHIBITION',
      ),
    );

    // 2. Scenic drive + HPOZ overlap on an otherwise Minimum Control GI1 site
    const hpozAndScenic = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '8821',
        suburb: 'Camps Bay',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
      },
      {
        prefetched: {
          heritage: {
            ...makeClearHeritage(),
            verdict: 'INSIDE_MAPPED_HPOZ',
            status: 'inside',
            zoneName: 'Bo-Kaap HPOZ',
            distanceMeters: 0,
            permitRequired: true,
          },
          roads: makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
          scenic: {
            ...makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
            records: [
              {
                objectId: 'sd-1',
                name: 'Victoria Road',
                category: 'SCENIC_DRIVE',
                routeClass: 'Scenic Drive',
                sourceUrl: COCT_ODP_LAYERS.scenicDrives.url,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.491, -33.9212],
                    [18.492, -33.9212],
                  ],
                },
              },
            ],
          },
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    assert.equal(hpozAndScenic.controlArea, 'MAXIMUM_CONTROL');
    assert.equal(hpozAndScenic.complianceStatus, 'PROHIBITED');
    assert.ok(hpozAndScenic.prohibitionGates.some((g) => g.gateId === 'HPOZ' && g.triggered));
    assert.ok(
      hpozAndScenic.prohibitionGates.some((g) => g.gateId === 'SCENIC_DRIVE' && g.triggered),
    );
  });

  it('returns UNKNOWN_COVERAGE on upstream GIS timeout and records static HPOZ fallback provenance', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('Upstream ArcGIS timeout after 10000ms');
    };

    const result = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '1234',
        suburb: 'Maitland',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
      },
      {
        spatialDeps: { fetchImpl: failingFetch, bypassCache: true },
        hpozDeps: { fetchImpl: failingFetch, bypassCache: true },
      },
    );

    assert.equal(result.controlArea, 'UNKNOWN_COVERAGE');
    assert.equal(result.complianceStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.roadFrontage.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.ledLightTrespass.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.heritageProvenance.dataSource, 'cct-hpoz-static-seed');
    assert.ok(result.warnings.length > 0);
  });

  it('rejects Null-Island [0, 0] across spatial checks and reports exact meter distances for spacing & LED light-trespass', async () => {
    assert.throws(
      () => evaluateSignageSpacing({ coordinates: [0, 0] }),
      /Null-Island guardrail/i,
    );
    assert.throws(
      () =>
        evaluateLedLightTrespass({
          coordinates: [0, 0],
          residentialZones: [],
          residentialCoverageStatus: 'LIVE',
        }),
      /Null-Island guardrail/i,
    );
    await assert.rejects(
      () => SignageControlAreaService.screenParcel({ coordinates: [0, 0], zoningCode: 'GI1' }),
      /Null-Island guardrail/i,
    );

    // Intersection violation (< 100m on 80km/h road) and sign spacing violation (< 250m)
    const spacing = evaluateSignageSpacing({
      coordinates: [18.4915, -33.9212],
      speedLimitKmh: 80,
      controlArea: 'PARTIAL_CONTROL',
      nearbyIntersections: [[18.4918, -33.9212]], // ~28m east
      existingSigns: [[18.4926, -33.9212]], // ~102m east
    });
    assert.equal(spacing.status, 'VIOLATION');
    assert.equal(spacing.intersectionViolation, true);
    assert.equal(spacing.signSpacingViolation, true);
    assert.ok(
      spacing.nearestIntersectionDistanceMeters !== null &&
        spacing.nearestIntersectionDistanceMeters > 20 &&
        spacing.nearestIntersectionDistanceMeters < 40,
    );
    assert.equal(spacing.intersectionBufferPolygon.geometry.type, 'Polygon');

    // Residential LED light-trespass violation (< 50m to SR1 parcel)
    const ledViolation = evaluateLedLightTrespass({
      coordinates: [18.4915, -33.9212],
      signAzimuthDegrees: 90,
      isIlluminatedLed: true,
      residentialCoverageStatus: 'LIVE',
      residentialZones: [
        {
          objectId: 'sr1-1',
          zoningCode: 'SR1',
          zoneCategory: 'SINGLE_RESIDENTIAL',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.4918, -33.9214],
                [18.4922, -33.9214],
                [18.4922, -33.9210],
                [18.4918, -33.9210],
                [18.4918, -33.9214],
              ],
            ],
          },
        },
      ],
    });
    assert.equal(ledViolation.status, 'VIOLATION');
    assert.equal(ledViolation.nearestResidentialZoneCode, 'SR1');
    assert.ok(
      ledViolation.nearestResidentialDistanceMeters !== null &&
        ledViolation.nearestResidentialDistanceMeters < 50,
    );
  });

  it('aligns rooftop/facade sizing with ZoningEnvelopeMassingService and returns null lease yield when rate inputs are missing', () => {
    const gb5Params = findExactDmsZoningParams('GB5');
    assert.ok(gb5Params);

    const noRate = estimateSignSizingAndYield({
      zoningCode: 'GB5',
      parcelAreaM2: 2500,
      controlArea: 'MINIMUM_CONTROL',
      signFormat: 'rooftop_dooh',
      rateCard: null,
    });
    assert.equal(noRate.envelopeStatus, 'RESOLVED');
    assert.equal(noRate.wallPlateHeightMeters, gb5Params.maxPermissibleHeightMeters);
    assert.equal(noRate.roofHeightMeters, gb5Params.maxPermissibleHeightRoofMeters);
    assert.ok(noRate.maxRooftopSignAreaM2 !== null && noRate.maxRooftopSignAreaM2 > 0);
    assert.ok(noRate.maxFacadeSignAreaM2 !== null && noRate.maxFacadeSignAreaM2 > 0);
    assert.equal(noRate.leaseYieldStatus, 'DATA_NOT_RELEASED');
    assert.equal(noRate.estimatedMonthlyLeaseYieldZar, null);
    assert.equal(noRate.estimatedAnnualLeaseYieldZar, null);
    assert.ok(noRate.missingRateCardWarning);

    const withRate = estimateSignSizingAndYield({
      zoningCode: 'GB5',
      parcelAreaM2: 2500,
      controlArea: 'MINIMUM_CONTROL',
      signFormat: 'rooftop_dooh',
      rateCard: {
        ratePerSqmMonthlyZar: 1200,
        occupancyRatePct: 80,
        landlordRevenueSharePct: 50,
      },
    });
    assert.equal(withRate.leaseYieldStatus, 'CALCULATED');
    assert.equal(
      withRate.estimatedMonthlyLeaseYieldZar,
      Math.round((withRate.recommendedFormatAreaM2 ?? 0) * 1200 * 0.8 * 0.5),
    );
    assert.equal(
      withRate.estimatedAnnualLeaseYieldZar,
      (withRate.estimatedMonthlyLeaseYieldZar ?? 0) * 12,
    );
    assert.equal(withRate.missingRateCardWarning, null);

    // Unknown zoning fails closed
    const unknownZone = estimateSignSizingAndYield({
      zoningCode: 'UNKNOWN_ZONE',
      controlArea: 'MINIMUM_CONTROL',
    });
    assert.equal(unknownZone.envelopeStatus, 'DATA_NOT_RELEASED');
    assert.equal(unknownZone.maxRooftopSignAreaM2, null);
    assert.equal(unknownZone.estimatedMonthlyLeaseYieldZar, null);
  });

  it('exports a sealed PDF pre-screen dossier with CW-XXXXXXXX verification seal and SANRAL notice', async () => {
    const screening = await SignageControlAreaService.screenParcel(
      {
        erfNumber: '16420',
        parcelId: 'cct-16420',
        suburb: 'Paarden Eiland',
        address: 'Marine Drive, Paarden Eiland',
        coordinates: CAPE_TOWN_INDUSTRIAL_COORD,
        zoningCode: 'GI1',
        parcelAreaM2: 2400,
        signFormat: 'rooftop_dooh',
        rateCard: null,
      },
      {
        prefetched: {
          heritage: makeClearHeritage(),
          roads: {
            ...makeEmptyLiveResult<RoadCenterlineSegment>(COCT_ODP_LAYERS.roadCenterline.url),
            records: [
              {
                objectId: 'r-1',
                streetName: 'N1 National Highway',
                routeNumber: 'N1',
                maintenanceAuthority: 'SANRAL',
                ownership: 'SANRAL',
                prowClassCode: 'Class 1 Freeway',
                speedLimitKmh: 120,
                isSanral: true,
                isArterialOrFreeway: true,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4905, -33.9212],
                    [18.4925, -33.9212],
                  ],
                },
              },
            ],
          },
          scenic: makeEmptyLiveResult<ScenicOverlayFeature>(COCT_ODP_LAYERS.scenicDrives.url),
          parks: makeEmptyLiveResult<ParkOverlayFeature>(COCT_ODP_LAYERS.parks.url),
          residential: makeEmptyLiveResult<ResidentialParcelZoneFeature>('zoning'),
        },
      },
    );

    const drawTexts: string[] = [];
    const { pdfBytes, shortCode, cryptographicSealSha256 } =
      await buildSignagePrescreenDossierPdf(screening, {
        extentM2: 2400,
        onLayoutAudit: (records) => {
          for (const rec of records) {
            drawTexts.push(rec.text);
          }
        },
      });

    assert.ok(pdfBytes.length > 1000, 'PDF bytes should be non-empty');
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');
    assert.match(shortCode, /^CW-[A-Z0-9]{8}$/);
    assert.match(cryptographicSealSha256, /^[a-f0-9]{64}$/);

    const joinedText = drawTexts.join('\n');
    assert.ok(joinedText.includes('OUTDOOR ADVERTISING & DOOH PERMIT PRE-SCREEN APPENDIX'));
    assert.ok(joinedText.includes('SANRAL NATIONAL ROAD STATUTORY NOTICE'));
    assert.ok(joinedText.includes('MINIMUM CONTROL'));
    assert.ok(joinedText.includes(shortCode));
    assert.ok(joinedText.includes('City of Cape Town Outdoor Advertising and Signage By-law'));
    assert.equal(screening.statutoryDisclaimer, OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER);
  });
});
