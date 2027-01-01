/**
 * ============================================================
 * FILE: src/services/corridor/__tests__/corridorWayleaveService.unit.test.ts
 * PURPOSE:
 *   Unit tests for linear corridor trench geometry, homes-passed density,
 *   CoCT wayleave conflict screening, fail-closed unverified layer semantics,
 *   EPSG:4326 Null-Island coordinate guards, and LLM payload PII scrubbing.
 *
 * RESPONSIBILITIES:
 *   - Verify geodesic trench length and buffered corridor polygon computation.
 *   - Verify Null-Island [0, 0], out-of-bounds, non-finite, and < 2 vertex rejection.
 *   - Verify homes passed count and homes passed per km calculation.
 *   - Verify conflict detection across railway, wetlands, heritage, and electricitySubstations.
 *   - Verify upstream timeouts and HTTP/ArcGIS errors mark layers 'unverified' (never 'clear').
 *   - Verify bounded resultOffset pagination, fail-closed 'truncated' statuses,
 *     esapqa -> citymaps HTTP 503 failover (direct and proxied), and polygon boundary distance.
 *   - Verify scrubCorridorSummaryForLlm removes sensitive PII keys via scrubParcelData.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../corridorWayleaveService
 *   - ../../../registry/gisEndpoints (resetCoctFailoverState)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added AABB pruning equivalence tests (intersecting, non-intersecting,
 *     diagonal, MultiPolygon, 25-marker cap, malformed) and a deterministic 200-polygon
 *     benchmark regression test verifying exact equivalence and >10x speedup.
 *   - 2026-12-31: Added pagination, fail-closed truncation, CoCT failover, and
 *     polygon boundary distance unit tests.
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfDistance from '@turf/distance';
import { lineString as turfLineString, point as turfPoint } from '@turf/helpers';
import turfPointOnFeature from '@turf/point-on-feature';
import turfPointToLineDistance from '@turf/point-to-line-distance';
import turfPointToPolygonDistance from '@turf/point-to-polygon-distance';
import turfPolygonToLine from '@turf/polygon-to-line';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  Polygon,
  Position,
} from 'geojson';
import { resetCoctFailoverState } from '../../../registry/gisEndpoints';
import { NULL_ISLAND_EPSILON_1E4, isValidLngLat } from '../../../utils/coordinateGuards';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  MAX_ARCGIS_PAGES_PER_LAYER,
  WAYLEAVE_CONFLICT_LAYER_SPECS,
  computeCorridorGeometry,
  screenCorridorWayleave,
  scrubCorridorSummaryForLlm,
  validateCorridorLineString,
  type CorridorConflictMarker,
  type CorridorGeometryResult,
  type WayleaveConflictLayerKey,
  type WayleaveLayerStatus,
} from '../corridorWayleaveService';

// ~1.0 km north-south residential street trench in Rondebosch / Claremont, Cape Town (WGS84 [lng, lat])
const CAPE_TOWN_CORRIDOR: ReadonlyArray<readonly [number, number]> = [
  [18.4700, -33.9600],
  [18.4700, -33.9645],
  [18.4700, -33.9690],
];

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('corridorWayleaveService — geometry & coordinate guards', () => {
  it('computes geodesic trench length (~1 km) and buffered corridor polygon', () => {
    const geom = computeCorridorGeometry(CAPE_TOWN_CORRIDOR, 20);
    assert.ok(geom.trenchLengthMeters > 950 && geom.trenchLengthMeters < 1050);
    assert.ok(geom.trenchLengthKm > 0.95 && geom.trenchLengthKm < 1.05);
    assert.equal(geom.halfWidthMeters, 20);
    assert.equal(geom.bufferFeature.geometry.type, 'Polygon');
    assert.equal(geom.bbox.length, 4);
    assert.ok(geom.bbox[0] < 18.47 && geom.bbox[2] > 18.47);
  });

  it('rejects Null-Island [0, 0], non-finite, out-of-bounds, and < 2 vertex routes', () => {
    assert.throws(
      () => validateCorridorLineString([[18.47, -33.96], [0, 0]]),
      /Null-Island/i,
    );
    assert.throws(
      () => validateCorridorLineString([[18.47, -33.96], [Number.NaN, -33.97]]),
      /finite/i,
    );
    assert.throws(
      () => validateCorridorLineString([[18.47, -33.96], [200, -33.97]]),
      /EPSG:4326/i,
    );
    assert.throws(
      () => validateCorridorLineString([[18.47, -33.96]]),
      /at least 2/i,
    );
    assert.throws(
      () => computeCorridorGeometry(CAPE_TOWN_CORRIDOR, 0),
      /positive finite/i,
    );
  });
});

describe('corridorWayleaveService — homes passed & wayleave conflict screening', () => {
  beforeEach(() => {
    resetCoctFailoverState();
  });

  afterEach(() => {
    resetCoctFailoverState();
  });

  it('counts homes passed per km and flags railway/wetlands/heritage/substation conflicts', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      // Address points (ODP_SPLIT_6/1): 3 inside corridor, 1 far outside
      if (url.includes('ODP_SPLIT_6') && url.includes('/1/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9610] }, properties: { OBJECTID: 1 } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.46995, -33.9640] }, properties: { OBJECTID: 2 } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47002, -33.9680] }, properties: { OBJECTID: 3 } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.49000, -33.9680] }, properties: { OBJECTID: 4 } },
          ],
        });
      }
      // Road centerline (ODP_SPLIT_6/8)
      if (url.includes('ODP_SPLIT_6') && url.includes('/8/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4700, -33.9600],
                  [18.4700, -33.9690],
                ],
              },
              properties: { STR_NAME: 'Main Road' },
            },
          ],
        });
      }
      // Railway (ODP_SPLIT_12/5) — crosses trench centerline
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4680, -33.9650],
                  [18.4720, -33.9650],
                ],
              },
              properties: { LINE_NAME: 'Southern Line' },
            },
          ],
        });
      }
      // Wetlands (AGOL Wetlands/0) — clear
      if (url.includes('Wetlands/FeatureServer/0/query')) {
        return makeJsonResponse({ type: 'FeatureCollection', features: [] });
      }
      // Heritage (ODP_SPLIT_3/3) — clear
      if (url.includes('ODP_SPLIT_3') && url.includes('/3/query')) {
        return makeJsonResponse({ type: 'FeatureCollection', features: [] });
      }
      // Electricity Substations (ODP_SPLIT_1/0) — point inside corridor buffer
      if (url.includes('ODP_SPLIT_1') && url.includes('/0/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.47005, -33.9620] },
              properties: { SUB_NAME: 'Claremont 11kV Sub' },
            },
          ],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 25, corridorName: 'Main Rd FTTH' },
      { fetchImpl: mockFetch, useProxy: false, nowMs: Date.parse('2026-12-30T10:00:00Z') },
    );

    assert.equal(res.homesPassedStatus, 'verified');
    assert.equal(res.homesPassedCount, 3);
    assert.ok(res.homesPassedPerKm !== null && res.homesPassedPerKm > 2.5 && res.homesPassedPerKm < 3.5);
    assert.equal(res.roadStatus, 'verified');
    assert.equal(res.roadSegmentCount, 1);
    assert.equal(res.hasAnyConflict, true);
    assert.equal(res.hasUnverifiedLayers, false);
    assert.equal(res.disclaimer, CORRIDOR_WAYLEAVE_DISCLAIMER);

    const rail = res.conflicts.find((c) => c.key === 'railway');
    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    const heritage = res.conflicts.find((c) => c.key === 'heritage');
    const sub = res.conflicts.find((c) => c.key === 'electricitySubstations');

    assert.equal(rail?.status, 'conflict');
    assert.equal(rail?.overlapCount, 1);
    assert.equal(rail?.nearestDistanceMeters, 0);
    assert.equal(wetlands?.status, 'clear');
    assert.equal(heritage?.status, 'clear');
    assert.equal(sub?.status, 'conflict');
    assert.equal(sub?.overlapCount, 1);
    assert.equal(res.conflictMarkers.length, 2);
  });

  it('marks failing or timed-out conflict layers as unverified rather than clear', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Wetlands/FeatureServer/0/query')) {
        return makeJsonResponse({ error: { code: 500, message: 'ArcGIS service unavailable' } }, 200);
      }
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        return makeJsonResponse({ message: 'Gateway timeout' }, 504);
      }
      if (url.includes('ODP_SPLIT_3') && url.includes('/3/query')) {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 15 },
      { fetchImpl: mockFetch, useProxy: false, timeoutMs: 250 },
    );

    assert.equal(res.hasUnverifiedLayers, true);
    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    const rail = res.conflicts.find((c) => c.key === 'railway');
    const heritage = res.conflicts.find((c) => c.key === 'heritage');
    const sub = res.conflicts.find((c) => c.key === 'electricitySubstations');

    assert.equal(wetlands?.status, 'unverified');
    assert.match(wetlands?.errorReason ?? '', /ArcGIS service unavailable/);
    assert.equal(rail?.status, 'unverified');
    assert.match(rail?.errorReason ?? '', /504/);
    assert.equal(heritage?.status, 'unverified');
    assert.match(heritage?.errorReason ?? '', /timed out/i);
    assert.equal(sub?.status, 'clear');
  });

  it('scrubs PII fields before LLM summarization via scrubParcelData', async () => {
    const mockFetch: typeof fetch = async () =>
      makeJsonResponse({ type: 'FeatureCollection', features: [] });

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 15 },
      { fetchImpl: mockFetch, useProxy: false },
    );

    const scrubbed = scrubCorridorSummaryForLlm(res, {
      owner: 'Jane Doe',
      ownerName: 'Jane Doe',
      idNumber: '8001015009087',
      titleDeedNumber: 'T12345/2020',
      safeTag: 'corridor-review',
    });

    assert.equal('owner' in scrubbed, false);
    assert.equal('ownerName' in scrubbed, false);
    assert.equal('idNumber' in scrubbed, false);
    assert.equal('titleDeedNumber' in scrubbed, false);
    assert.equal(scrubbed.safeTag, 'corridor-review');
    assert.equal(scrubbed.disclaimer, CORRIDOR_WAYLEAVE_DISCLAIMER);
  });

  it('paginates multi-page resultOffset responses for both top-level and properties.exceededTransferLimit', async () => {
    const addressOffsets: number[] = [];
    const wetlandOffsets: number[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get('resultOffset') ?? '0');

      // Address points: 2 pages using top-level exceededTransferLimit
      if (url.href.includes('ODP_SPLIT_6') && url.href.includes('/1/query')) {
        addressOffsets.push(offset);
        if (offset === 0) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9610] }, properties: { OBJECTID: 1 } },
              { type: 'Feature', geometry: { type: 'Point', coordinates: [18.46995, -33.9640] }, properties: { OBJECTID: 2 } },
            ],
          });
        }
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47002, -33.9680] }, properties: { OBJECTID: 3 } },
          ],
        });
      }

      // Wetlands: 2 pages using nested properties.exceededTransferLimit; conflict appears on page 2
      if (url.href.includes('Wetlands/FeatureServer/0/query')) {
        wetlandOffsets.push(offset);
        if (offset === 0) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            properties: { exceededTransferLimit: true },
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4900, -33.9650] }, properties: { WETLAND_NAME: 'Far Wetland' } },
            ],
          });
        }
        return makeJsonResponse({
          type: 'FeatureCollection',
          properties: { exceededTransferLimit: false },
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9650] }, properties: { WETLAND_NAME: 'Corridor Wetland' } },
          ],
        });
      }

      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 25 },
      { fetchImpl: mockFetch, useProxy: false },
    );

    assert.deepEqual(addressOffsets, [0, 2]);
    assert.deepEqual(wetlandOffsets, [0, 1]);
    assert.equal(res.homesPassedStatus, 'verified');
    assert.equal(res.homesPassedCount, 3);
    assert.equal(res.hasUnverifiedLayers, false);

    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    assert.equal(wetlands?.status, 'conflict');
    assert.equal(wetlands?.truncated, false);
    assert.equal(wetlands?.overlapCount, 1);
  });

  it('fails closed with truncated status when exceededTransferLimit persists past the page cap or returns zero features', async () => {
    const pageCounts: Record<string, number> = {
      address: 0,
      road: 0,
      railway: 0,
      wetlands: 0,
      heritage: 0,
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);

      // Address points: always exceeds transfer limit across all pages
      if (url.includes('ODP_SPLIT_6') && url.includes('/1/query')) {
        pageCounts.address += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9620] }, properties: { OBJECTID: pageCounts.address } },
          ],
        });
      }

      // Road centerline: always exceeds transfer limit across all pages
      if (url.includes('ODP_SPLIT_6') && url.includes('/8/query')) {
        pageCounts.road += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.4700, -33.9600],
                  [18.4700, -33.9690],
                ],
              },
              properties: { STR_NAME: 'Main Road' },
            },
          ],
        });
      }

      // Railway: non-overlapping features + exceededTransferLimit past cap -> must be 'truncated', never 'clear'
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        pageCounts.railway += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4900, -33.9650] }, properties: { LINE_NAME: 'Far Rail' } },
          ],
        });
      }

      // Wetlands: overlapping feature + exceededTransferLimit past cap -> status 'conflict' with truncated: true
      if (url.includes('Wetlands/FeatureServer/0/query')) {
        pageCounts.wetlands += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          properties: { exceededTransferLimit: true },
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9640] }, properties: { WETLAND_NAME: 'Wetland Overlap' } },
          ],
        });
      }

      // Heritage: 0 features despite exceededTransferLimit: true -> must stop after 1 page and mark 'truncated'
      if (url.includes('ODP_SPLIT_3') && url.includes('/3/query')) {
        pageCounts.heritage += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [],
        });
      }

      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 25 },
      { fetchImpl: mockFetch, useProxy: false },
    );

    assert.equal(pageCounts.address, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(pageCounts.road, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(pageCounts.railway, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(pageCounts.wetlands, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(pageCounts.heritage, 1);

    assert.equal(res.homesPassedStatus, 'truncated');
    assert.equal(res.homesPassedCount, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(res.roadStatus, 'truncated');
    assert.equal(res.roadSegmentCount, MAX_ARCGIS_PAGES_PER_LAYER);
    assert.equal(res.hasUnverifiedLayers, true);

    const rail = res.conflicts.find((c) => c.key === 'railway');
    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    const heritage = res.conflicts.find((c) => c.key === 'heritage');
    const sub = res.conflicts.find((c) => c.key === 'electricitySubstations');

    assert.equal(rail?.status, 'truncated');
    assert.equal(rail?.truncated, true);
    assert.equal(wetlands?.status, 'conflict');
    assert.equal(wetlands?.truncated, true);
    assert.equal(heritage?.status, 'truncated');
    assert.equal(heritage?.truncated, true);
    assert.equal(sub?.status, 'clear');
    assert.equal(sub?.truncated, false);
  });

  it('fails over from esapqa.capetown.gov.za to citymaps.capetown.gov.za on HTTP 503 (direct and proxied)', async () => {
    const directRequestedUrls: string[] = [];
    const mockDirectFetch: typeof fetch = async (input) => {
      const url = String(input);
      directRequestedUrls.push(url);
      if (url.startsWith('https://esapqa.capetown.gov.za/')) {
        return makeJsonResponse({ message: 'Service Unavailable' }, 503);
      }
      if (url.startsWith('https://citymaps.capetown.gov.za/') && url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47005, -33.9640] }, properties: { LINE_NAME: 'Failover Line' } },
          ],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const directRes = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 25 },
      { fetchImpl: mockDirectFetch, useProxy: false, nowMs: Date.parse('2026-12-31T10:00:00Z') },
    );

    assert.ok(directRequestedUrls.some((u) => u.startsWith('https://esapqa.capetown.gov.za/')));
    assert.ok(directRequestedUrls.some((u) => u.startsWith('https://citymaps.capetown.gov.za/')));
    const directRail = directRes.conflicts.find((c) => c.key === 'railway');
    assert.equal(directRail?.status, 'conflict');
    assert.equal(directRail?.overlapCount, 1);
    assert.equal(directRes.hasUnverifiedLayers, false);

    // Reset circuit breaker and verify proxy-encoded failover
    resetCoctFailoverState();
    const proxiedUrls: string[] = [];
    const mockProxiedFetch: typeof fetch = async (input) => {
      const url = String(input);
      proxiedUrls.push(url);
      if (url.includes(encodeURIComponent('https://esapqa.capetown.gov.za/'))) {
        return makeJsonResponse({ message: 'Service Unavailable' }, 503);
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const proxiedRes = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 25 },
      { fetchImpl: mockProxiedFetch, useProxy: true, nowMs: Date.parse('2026-12-31T10:10:00Z') },
    );

    assert.ok(
      proxiedUrls.some(
        (u) =>
          u.includes('/api/proxy?url=') &&
          u.includes(encodeURIComponent('https://esapqa.capetown.gov.za/')),
      ),
    );
    assert.ok(
      proxiedUrls.some(
        (u) =>
          u.includes('/api/proxy?url=') &&
          u.includes(encodeURIComponent('https://citymaps.capetown.gov.za/')),
      ),
    );
    assert.equal(proxiedRes.hasUnverifiedLayers, false);
  });

  it('computes accurate polygon boundary distance (~20 m) for a large wetland polygon near the centerline', async () => {
    // At latitude -33.9645, 1 degree longitude ≈ 92,430 m, so 20 m ≈ 0.0002164 deg.
    // Construct a ~1 km x 1 km wetland polygon whose western edge sits ~20 m east of the
    // corridor centerline (18.4700), while its interior centroid is ~520 m east.
    const westEdgeLng = 18.4702164;
    const eastEdgeLng = 18.4810;
    const largeWetlandPolygon = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [westEdgeLng, -33.9590],
            [eastEdgeLng, -33.9590],
            [eastEdgeLng, -33.9700],
            [westEdgeLng, -33.9700],
            [westEdgeLng, -33.9590],
          ],
        ],
      },
      properties: { WETLAND_NAME: 'Large Adjacent Wetland' },
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Wetlands/FeatureServer/0/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [largeWetlandPolygon],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 15 },
      { fetchImpl: mockFetch, useProxy: false },
    );

    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    assert.equal(wetlands?.status, 'clear');
    assert.ok(
      wetlands?.nearestDistanceMeters !== null &&
        wetlands.nearestDistanceMeters >= 18 &&
        wetlands.nearestDistanceMeters <= 22,
      `Expected nearestDistanceMeters ~20 m, got ${wetlands?.nearestDistanceMeters}`,
    );
  });
});

// ---------------------------------------------------------------------------
// Unpruned reference oracle for exact AABB-pruning equivalence & speedup tests
// ---------------------------------------------------------------------------

function refCollectLinePositions(
  converted:
    | Feature<LineString | MultiLineString>
    | FeatureCollection<LineString | MultiLineString>,
): Position[] {
  const positions: Position[] = [];
  const pushGeometry = (geom: LineString | MultiLineString | null | undefined) => {
    if (!geom) return;
    if (geom.type === 'LineString') {
      for (const coord of geom.coordinates) positions.push(coord);
    } else if (geom.type === 'MultiLineString') {
      for (const segment of geom.coordinates) {
        for (const coord of segment) positions.push(coord);
      }
    }
  };
  if (converted.type === 'FeatureCollection') {
    for (const item of converted.features) pushGeometry(item.geometry);
  } else {
    pushGeometry(converted.geometry);
  }
  return positions;
}

function refComputeLineToLineDistanceMeters(
  coords: readonly Position[],
  lineFeature: Feature<LineString>,
): number | null {
  let minMeters = Infinity;
  for (const coord of coords) {
    const d = turfPointToLineDistance(turfPoint(coord), lineFeature, { units: 'meters' });
    if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
  }
  if (coords.length >= 2) {
    const otherLine = turfLineString(coords as Position[]);
    for (const vertex of lineFeature.geometry.coordinates) {
      const d = turfPointToLineDistance(turfPoint(vertex), otherLine, { units: 'meters' });
      if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
    }
  }
  return Number.isFinite(minMeters) ? minMeters : null;
}

function refComputeGeometryDistanceMeters(
  geometry: Geometry,
  lineFeature: Feature<LineString>,
): number | null {
  switch (geometry.type) {
    case 'Point': {
      const d = turfPointToLineDistance(turfPoint(geometry.coordinates), lineFeature, {
        units: 'meters',
      });
      return Number.isFinite(d) && d >= 0 ? d : null;
    }
    case 'MultiPoint': {
      let minMeters = Infinity;
      for (const coord of geometry.coordinates) {
        const d = turfPointToLineDistance(turfPoint(coord), lineFeature, { units: 'meters' });
        if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'LineString':
      return refComputeLineToLineDistanceMeters(geometry.coordinates, lineFeature);
    case 'MultiLineString': {
      let minMeters = Infinity;
      for (const segment of geometry.coordinates) {
        const d = refComputeLineToLineDistanceMeters(segment, lineFeature);
        if (d !== null && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'Polygon':
    case 'MultiPolygon': {
      let minMeters = Infinity;
      const boundary = turfPolygonToLine(geometry);
      for (const pos of refCollectLinePositions(boundary)) {
        const d = turfPointToLineDistance(turfPoint(pos), lineFeature, { units: 'meters' });
        if (Number.isFinite(d) && d >= 0 && d < minMeters) minMeters = d;
      }
      for (const vertex of lineFeature.geometry.coordinates) {
        const d = turfPointToPolygonDistance(turfPoint(vertex), geometry, { units: 'meters' });
        if (Number.isFinite(d)) {
          const clamped = Math.max(0, d);
          if (clamped < minMeters) minMeters = clamped;
        }
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    case 'GeometryCollection': {
      let minMeters = Infinity;
      for (const child of geometry.geometries) {
        const d = refComputeGeometryDistanceMeters(child, lineFeature);
        if (d !== null && d < minMeters) minMeters = d;
      }
      return Number.isFinite(minMeters) ? minMeters : null;
    }
    default:
      return null;
  }
}

function refComputeDistanceToCenterlineMeters(
  feature: Feature<Geometry>,
  lineFeature: Feature<LineString>,
): number | null {
  try {
    if (turfBooleanIntersects(feature, lineFeature)) {
      return 0;
    }
    const exactMeters = refComputeGeometryDistanceMeters(feature.geometry, lineFeature);
    if (exactMeters !== null && Number.isFinite(exactMeters) && exactMeters >= 0) {
      return Math.round(exactMeters);
    }
    const anchor = turfPointOnFeature(feature).geometry.coordinates;
    if (!isValidLngLat(anchor[0], anchor[1], NULL_ISLAND_EPSILON_1E4)) return null;
    const distMeters = turfPointToLineDistance(turfPoint([anchor[0], anchor[1]]), lineFeature, {
      units: 'meters',
    });
    if (Number.isFinite(distMeters) && distMeters >= 0) {
      return Math.round(distMeters);
    }
    let minKm = Infinity;
    for (const vertex of lineFeature.geometry.coordinates) {
      const d = turfDistance(turfPoint([anchor[0], anchor[1]]), turfPoint(vertex), {
        units: 'kilometers',
      });
      if (d < minKm) minKm = d;
    }
    return Number.isFinite(minKm) ? Math.round(minKm * 1000) : null;
  } catch {
    return null;
  }
}

function runUnprunedLayerReference(
  features: Feature<Geometry>[],
  geometry: CorridorGeometryResult,
  layerKey: WayleaveConflictLayerKey,
): {
  overlapCount: number;
  nearestDistanceMeters: number | null;
  status: WayleaveLayerStatus;
  markers: CorridorConflictMarker[];
} {
  const spec = WAYLEAVE_CONFLICT_LAYER_SPECS.find((s) => s.key === layerKey)!;
  let overlapCount = 0;
  let nearestDistanceMeters: number | null = null;
  const markers: CorridorConflictMarker[] = [];

  for (let fIdx = 0; fIdx < features.length; fIdx += 1) {
    const feature = features[fIdx];
    let intersects = false;
    try {
      intersects = turfBooleanIntersects(geometry.bufferFeature, feature);
    } catch {
      intersects = false;
    }

    const distanceMeters = refComputeDistanceToCenterlineMeters(feature, geometry.lineFeature);
    if (
      distanceMeters !== null &&
      (nearestDistanceMeters === null || distanceMeters < nearestDistanceMeters)
    ) {
      nearestDistanceMeters = distanceMeters;
    }

    if (intersects) {
      overlapCount += 1;
      let anchor: [number, number] | null = null;
      try {
        const coords = turfPointOnFeature(feature).geometry.coordinates;
        if (isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
          anchor = [coords[0], coords[1]];
        }
      } catch {
        anchor = null;
      }
      if (anchor && markers.length < 25) {
        const props = (feature.properties ?? {}) as Record<string, unknown>;
        let label = `${spec.label} #${fIdx + 1}`;
        for (const field of spec.labelFields) {
          const raw = props[field];
          if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
            label = String(raw).trim();
            break;
          }
        }
        markers.push({
          layerKey: spec.key,
          layerLabel: spec.label,
          label,
          coordinates: anchor,
          distanceMeters: distanceMeters ?? 0,
        });
      }
    }
  }

  return {
    overlapCount,
    nearestDistanceMeters,
    status: overlapCount > 0 ? 'conflict' : 'clear',
    markers,
  };
}

function makeRegularPolygon(
  centerLng: number,
  centerLat: number,
  radiusDegLng: number,
  radiusDegLat: number,
  sides: number,
  name: string,
): Feature<Polygon> {
  const ring: Position[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (2 * Math.PI * i) / sides;
    ring.push([
      centerLng + Math.cos(angle) * radiusDegLng,
      centerLat + Math.sin(angle) * radiusDegLat,
    ]);
  }
  ring.push(ring[0]);
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring] },
    properties: { WETLAND_NAME: name },
  };
}

function makeMockFetchForLayer(
  layerPattern: string,
  features: Feature<Geometry>[],
): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.includes(layerPattern)) {
      return makeJsonResponse({ type: 'FeatureCollection', features });
    }
    return makeJsonResponse({ type: 'FeatureCollection', features: [] });
  };
}

describe('corridorWayleaveService — AABB pruning equivalence & benchmark regression', () => {
  beforeEach(() => {
    resetCoctFailoverState();
  });

  afterEach(() => {
    resetCoctFailoverState();
  });

  it('matches unpruned reference exactly across intersecting, buffer-only, non-intersecting, MultiPolygon, and malformed fixtures', async () => {
    const halfWidthMeters = 30;
    const geometry = computeCorridorGeometry(CAPE_TOWN_CORRIDOR, halfWidthMeters);

    const features: Feature<Geometry>[] = [
      // 1. Crosses centerline -> distance 0, sets nearestDistanceMeters = 0
      makeRegularPolygon(18.4700, -33.9620, 0.00015, 0.00015, 8, 'Centerline Crossing'),
      // 2. Intersects 30m buffer (~12m east of centerline) but NOT centerline -> marker must still keep exact distance (~12m)
      makeRegularPolygon(18.47024, -33.9640, 0.00011, 0.00011, 8, 'Buffer-Only Overlap'),
      // 3. Non-intersecting nearby polygon (~60m east)
      makeRegularPolygon(18.47080, -33.9650, 0.00015, 0.00015, 12, 'Nearby Non-Intersecting'),
      // 4. Non-intersecting MultiPolygon (one part far, one part ~120m west)
      {
        type: 'Feature',
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            makeRegularPolygon(18.4685, -33.9660, 0.00015, 0.00015, 8, 'MP-Near').geometry.coordinates,
            makeRegularPolygon(18.4900, -33.9750, 0.0002, 0.0002, 8, 'MP-Far').geometry.coordinates,
          ],
        },
        properties: { WETLAND_NAME: 'MultiPolygon Wetland' },
      },
      // 5. Malformed geometries that must fall back cleanly without throwing
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [] } as unknown as Geometry,
        properties: { WETLAND_NAME: 'Empty Polygon' },
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [Number.NaN, -33.965] } as unknown as Geometry,
        properties: { WETLAND_NAME: 'NaN Point' },
      },
      // 6. Far disjoint polygon
      makeRegularPolygon(18.5000, -33.9800, 0.0003, 0.0003, 12, 'Far Disjoint'),
    ];

    const expected = runUnprunedLayerReference(features, geometry, 'wetlands');
    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters },
      { fetchImpl: makeMockFetchForLayer('Wetlands/FeatureServer/0/query', features), useProxy: false },
    );
    const actual = res.conflicts.find((c) => c.key === 'wetlands');

    assert.ok(actual);
    assert.equal(actual.overlapCount, expected.overlapCount);
    assert.equal(actual.nearestDistanceMeters, expected.nearestDistanceMeters);
    assert.equal(actual.status, expected.status);
    assert.deepStrictEqual(actual.markers, expected.markers);
    assert.ok(
      actual.markers[1].distanceMeters > 0,
      `Expected buffer-only marker to retain exact non-zero distance, got ${actual.markers[1].distanceMeters}`,
    );
  });

  it('matches unpruned reference on a diagonal multi-segment corridor with segment-AABB pruning and MultiPolygon features', async () => {
    // 10-segment diagonal corridor SW -> NE across Cape Town
    const diagonalCorridor: Array<[number, number]> = [];
    for (let i = 0; i <= 10; i += 1) {
      diagonalCorridor.push([18.4500 + i * 0.003, -33.9800 + i * 0.003]);
    }
    const halfWidthMeters = 20;
    const geometry = computeCorridorGeometry(diagonalCorridor, halfWidthMeters);

    const features: Feature<Geometry>[] = [
      // Inside overall corridor AABB (NW corner) but far from every diagonal segment
      makeRegularPolygon(18.4520, -33.9520, 0.0003, 0.0003, 16, 'NW Corner Far'),
      // Inside overall corridor AABB (SE corner) but far from every diagonal segment
      makeRegularPolygon(18.4780, -33.9780, 0.0003, 0.0003, 16, 'SE Corner Far'),
      // Close non-intersecting polygon (~50m from segment 5)
      makeRegularPolygon(18.4658, -33.9650, 0.00012, 0.00012, 16, 'Mid-Corridor Near'),
      // MultiPolygon with one part closer (~35m from segment 7) and one part far
      {
        type: 'Feature',
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            makeRegularPolygon(18.4716, -33.9590, 0.0001, 0.0001, 12, 'MP-Close').geometry.coordinates,
            makeRegularPolygon(18.4510, -33.9510, 0.0002, 0.0002, 12, 'MP-Corner').geometry.coordinates,
          ],
        },
        properties: { WETLAND_NAME: 'Diagonal MultiPolygon' },
      },
      // Closer still (~25m from segment 3) after farther ones — verifies lower bound never falsely prunes
      makeRegularPolygon(18.45945, -33.9710, 0.0001, 0.0001, 12, 'Closest Non-Intersecting'),
    ];

    const expected = runUnprunedLayerReference(features, geometry, 'wetlands');
    const res = await screenCorridorWayleave(
      { coordinates: diagonalCorridor, halfWidthMeters },
      { fetchImpl: makeMockFetchForLayer('Wetlands/FeatureServer/0/query', features), useProxy: false },
    );
    const actual = res.conflicts.find((c) => c.key === 'wetlands');

    assert.ok(actual);
    assert.equal(actual.overlapCount, expected.overlapCount);
    assert.equal(actual.nearestDistanceMeters, expected.nearestDistanceMeters);
    assert.equal(actual.status, expected.status);
    assert.deepStrictEqual(actual.markers, expected.markers);
  });

  it('matches unpruned reference under the 25-marker cap with >25 intersecting features', async () => {
    const halfWidthMeters = 30;
    const geometry = computeCorridorGeometry(CAPE_TOWN_CORRIDOR, halfWidthMeters);

    const features: Feature<Geometry>[] = [];
    // 25 features intersecting buffer at ~12m east (NOT centerline)
    for (let i = 0; i < 25; i += 1) {
      const lat = -33.9605 - i * 0.00032;
      features.push(
        makeRegularPolygon(18.47024, lat, 0.00011, 0.00008, 8, `Buffer Hit #${i + 1}`),
      );
    }
    // Feature #26 (past 25-marker cap) crosses centerline -> must still update nearestDistanceMeters to 0!
    features.push(
      makeRegularPolygon(18.4700, -33.9650, 0.00012, 0.00012, 8, 'Post-Cap Centerline Hit'),
    );
    // Features #27..#35 (past 25-marker cap, after nearestDistanceMeters === 0) intersect buffer
    for (let i = 0; i < 9; i += 1) {
      const lat = -33.9610 - i * 0.0007;
      features.push(
        makeRegularPolygon(18.47022, lat, 0.00011, 0.00008, 8, `Post-Cap Buffer Hit #${i + 1}`),
      );
    }
    // 10 non-intersecting polygons
    for (let i = 0; i < 10; i += 1) {
      features.push(
        makeRegularPolygon(18.4730 + i * 0.0005, -33.9650, 0.00015, 0.00015, 8, `Far #${i + 1}`),
      );
    }

    const expected = runUnprunedLayerReference(features, geometry, 'wetlands');
    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters },
      { fetchImpl: makeMockFetchForLayer('Wetlands/FeatureServer/0/query', features), useProxy: false },
    );
    const actual = res.conflicts.find((c) => c.key === 'wetlands');

    assert.ok(actual);
    assert.equal(actual.overlapCount, 35);
    assert.equal(actual.markers.length, 25);
    assert.equal(actual.nearestDistanceMeters, 0);
    assert.equal(actual.overlapCount, expected.overlapCount);
    assert.equal(actual.nearestDistanceMeters, expected.nearestDistanceMeters);
    assert.equal(actual.status, expected.status);
    assert.deepStrictEqual(actual.markers, expected.markers);
  });

  it('achieves >10x speedup with exact distance equivalence on a deterministic 200-polygon fixture', async () => {
    // 12-vertex corridor in Cape Town
    const corridor: Array<[number, number]> = [];
    for (let i = 0; i < 12; i += 1) {
      corridor.push([18.4650 + i * 0.001, -33.9700 + i * 0.001]);
    }
    const halfWidthMeters = 15;
    const geometry = computeCorridorGeometry(corridor, halfWidthMeters);

    // Deterministic 200-polygon fixture (32 vertices each):
    // - Polygon 0 is ~30m away (non-intersecting), setting nearestDistanceMeters ~30m
    // - Polygons 1..199 are distributed 150m..2500m away (all skippable by AABB lower bound)
    const polygons: Feature<Geometry>[] = [
      makeRegularPolygon(18.4705, -33.9650, 0.0001, 0.0001, 32, 'Closest Wetland'),
    ];
    for (let i = 1; i < 200; i += 1) {
      const side = i % 2 === 0 ? 1 : -1;
      const offsetDeg = 0.003 + (i % 25) * 0.0006;
      const t = (i % 11) / 10;
      const baseLng = 18.4650 + t * 0.011;
      const baseLat = -33.9700 + t * 0.011;
      polygons.push(
        makeRegularPolygon(
          baseLng + side * offsetDeg,
          baseLat - side * offsetDeg,
          0.00025,
          0.00025,
          32,
          `Wetland #${i}`,
        ),
      );
    }

    const mockFetch = makeMockFetchForLayer('Wetlands/FeatureServer/0/query', polygons);

    // Warm up JIT once on a tiny subset
    await screenCorridorWayleave(
      { coordinates: corridor, halfWidthMeters },
      { fetchImpl: makeMockFetchForLayer('Wetlands/FeatureServer/0/query', polygons.slice(0, 2)), useProxy: false },
    );

    const unprunedStart = performance.now();
    const expected = runUnprunedLayerReference(polygons, geometry, 'wetlands');
    const unprunedMs = performance.now() - unprunedStart;

    const prunedStart = performance.now();
    const res = await screenCorridorWayleave(
      { coordinates: corridor, halfWidthMeters },
      { fetchImpl: mockFetch, useProxy: false },
    );
    const prunedMs = performance.now() - prunedStart;

    const actual = res.conflicts.find((c) => c.key === 'wetlands');
    assert.ok(actual);
    assert.equal(actual.overlapCount, expected.overlapCount);
    assert.equal(actual.nearestDistanceMeters, expected.nearestDistanceMeters);
    assert.equal(actual.status, expected.status);
    assert.deepStrictEqual(actual.markers, expected.markers);

    const speedup = unprunedMs / Math.max(prunedMs, 0.01);
    assert.ok(
      speedup > 10,
      `Expected >10x speedup on 200-polygon fixture, got ${speedup.toFixed(1)}x (unpruned=${unprunedMs.toFixed(1)}ms, pruned=${prunedMs.toFixed(1)}ms)`,
    );
  });
});
