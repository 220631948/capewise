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
 *   - 2026-12-31: Added pagination, fail-closed truncation, CoCT failover, and
 *     polygon boundary distance unit tests.
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resetCoctFailoverState } from '../../../registry/gisEndpoints';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  MAX_ARCGIS_PAGES_PER_LAYER,
  MAX_ARCGIS_TOTAL_REQUESTS_PER_LAYER,
  MAX_CORRIDOR_QUERY_CHUNKS,
  buildCorridorQueryBboxes,
  computeCorridorGeometry,
  screenCorridorWayleave,
  scrubCorridorSummaryForLlm,
  validateCorridorLineString,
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

  it('computes accurate nearest boundary distance (~25 m) for a non-intersecting railway polyline', async () => {
    // At latitude -33.9645, 1 degree longitude ≈ 92,430 m, so 25 m ≈ 0.0002705 deg.
    // Construct a long railway polyline whose closest vertex sits ~25 m east of the
    // centerline while its midpoint is ~500 m east.
    const nearLng = 18.4702705;
    const farLng = 18.4810;
    const railPolyline = {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [nearLng, -33.9645],
          [farLng, -33.9645],
          [farLng, -33.9720],
        ],
      },
      properties: { LINE_NAME: 'Cape Flats Branch' },
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [railPolyline],
        });
      }
      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: CAPE_TOWN_CORRIDOR, halfWidthMeters: 15 },
      { fetchImpl: mockFetch, useProxy: false },
    );

    const rail = res.conflicts.find((c) => c.key === 'railway');
    assert.equal(rail?.status, 'clear');
    assert.ok(
      rail?.nearestDistanceMeters !== null &&
        rail.nearestDistanceMeters >= 24 &&
        rail.nearestDistanceMeters <= 26,
      `Expected nearestDistanceMeters ~25 m, got ${rail?.nearestDistanceMeters}`,
    );
  });

  it('splits multi-kilometer corridors into overlapping chunk bboxes, sends orderByFields, deduplicates overlaps, and bounds total requests', async () => {
    // ~3.5 km diagonal corridor across Cape Town
    const longDiagonalCorridor: ReadonlyArray<readonly [number, number]> = [
      [18.4500, -33.9500],
      [18.4650, -33.9620],
      [18.4800, -33.9740],
    ];
    const geom = computeCorridorGeometry(longDiagonalCorridor, 25);
    const bboxes = buildCorridorQueryBboxes(geom.lineFeature, geom.halfWidthMeters);
    assert.ok(bboxes.length >= 3 && bboxes.length <= MAX_CORRIDOR_QUERY_CHUNKS);
    // Adjacent chunk bboxes must overlap so features near split points are not missed
    for (let i = 0; i < bboxes.length - 1; i += 1) {
      const a = bboxes[i];
      const b = bboxes[i + 1];
      const overlapsLng = a[0] <= b[2] && a[2] >= b[0];
      const overlapsLat = a[1] <= b[3] && a[3] >= b[1];
      assert.ok(overlapsLng && overlapsLat, `Expected chunk ${i} and ${i + 1} bboxes to overlap`);
    }

    const addressGeometriesSeen = new Set<string>();
    const orderByValues = new Set<string>();
    let railRequests = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const orderBy = url.searchParams.get('orderByFields');
      if (orderBy) orderByValues.add(orderBy);
      const geomParam = url.searchParams.get('geometry') ?? '';
      const offset = Number(url.searchParams.get('resultOffset') ?? '0');

      // Address points: each chunk returns an overlapping OBJECTID=100 + a chunk-unique point
      if (url.href.includes('ODP_SPLIT_6') && url.href.includes('/1/query')) {
        addressGeometriesSeen.add(geomParam);
        const chunkIdx = addressGeometriesSeen.size;
        if (chunkIdx === 1 && offset === 0) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4500, -33.9500] }, properties: { OBJECTID: 100 } },
              { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4550, -33.9540] }, properties: { OBJECTID: 101 } },
            ],
          });
        }
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [
            // Repeated OBJECTID=100 across chunks/pages must be deduplicated
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4500, -33.9500] }, properties: { OBJECTID: 100 } },
            // Unique point per chunk
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.4650, -33.9620] }, properties: { OBJECTID: 200 + chunkIdx } },
          ],
        });
      }

      // Wetlands: duplicate feature with NO OBJECTID/FID/id across adjacent chunks -> geometry fallback dedup
      if (url.href.includes('Wetlands/FeatureServer/0/query')) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4650, -33.9620] },
              properties: { WETLAND_NAME: 'Shared Boundary Wetland' },
            },
          ],
        });
      }

      // Railway: always exceeds transfer limit to verify bounded total request cap & fail-closed truncation
      if (url.href.includes('ODP_SPLIT_12') && url.href.includes('/5/query')) {
        railRequests += 1;
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [18.5000, -33.9500] }, properties: { OBJECTID: railRequests } },
          ],
        });
      }

      return makeJsonResponse({ type: 'FeatureCollection', features: [] });
    };

    const res = await screenCorridorWayleave(
      { coordinates: longDiagonalCorridor, halfWidthMeters: 25, corridorName: 'Diagonal Trunk' },
      { fetchImpl: mockFetch, useProxy: false },
    );

    assert.equal(addressGeometriesSeen.size, bboxes.length);
    assert.ok(orderByValues.has('OBJECTID ASC'), 'Expected deterministic orderByFields=OBJECTID ASC');
    // 1 shared OBJECTID=100 + 1 OBJECTID=101 + bboxes.length unique points (201..200+n)
    assert.equal(res.homesPassedStatus, 'verified');
    assert.equal(res.homesPassedCount, 2 + bboxes.length);

    // Geometry-only duplicate wetland across all chunks must count once
    const wetlands = res.conflicts.find((c) => c.key === 'wetlands');
    assert.equal(wetlands?.status, 'conflict');
    assert.equal(wetlands?.overlapCount, 1);

    // Railway must be capped by MAX_ARCGIS_TOTAL_REQUESTS_PER_LAYER and never reported 'clear'
    assert.ok(railRequests <= MAX_ARCGIS_TOTAL_REQUESTS_PER_LAYER);
    const rail = res.conflicts.find((c) => c.key === 'railway');
    assert.equal(rail?.status, 'truncated');
    assert.equal(rail?.truncated, true);
    assert.equal(res.hasUnverifiedLayers, true);
  });
});
