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
 *   - Verify scrubCorridorSummaryForLlm removes sensitive PII keys via scrubParcelData.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../corridorWayleaveService
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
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
});
