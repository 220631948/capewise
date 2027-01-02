/**
 * ============================================================
 * FILE: src/services/planning/__tests__/transportSpatialAdapter.unit.test.ts
 * PURPOSE:
 *   Unit tests for transportSpatialAdapter.ts and the PRK_ZONE fix in
 *   municipalDisposalService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 [lng, lat] validation and Null Island [0, 0] rejection
 *   - Verify live PT1, PT2, and Standard resolution via upstream PRK_ZONE
 *   - Verify fail-closed UNKNOWN_COVERAGE on HTTP 500, timeout, and oversized response
 *   - Verify 15-minute TTL cache reuse and bypassCache behavior
 *   - Verify municipalDisposalService.resolveParkingZoneFromFeatures parses PRK_ZONE
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:all.
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Feature } from 'geojson';
import {
  TRANSPORT_MAX_RESPONSE_BYTES,
  buildTransportEnvelopeAroundPoint,
  classifyPrkZoneAttribute,
  clearTransportSpatialCache,
  queryBoundedParkingZone,
  queryTransportSpatialContext,
} from '../transportSpatialAdapter';
import { resolveParkingZoneFromFeatures } from '../municipalDisposalService';

const CAPE_TOWN_CBD: [number, number] = [18.4241, -33.9249];

function makePolygonAround(lng: number, lat: number, delta = 0.002) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [lng - delta, lat - delta],
        [lng + delta, lat - delta],
        [lng + delta, lat + delta],
        [lng - delta, lat + delta],
        [lng - delta, lat - delta],
      ],
    ],
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('transportSpatialAdapter', () => {
  beforeEach(() => {
    clearTransportSpatialCache();
  });

  test('rejects Null Island [0, 0] and out-of-range coordinates before issuing queries', () => {
    assert.throws(
      () => buildTransportEnvelopeAroundPoint([0, 0], 100),
      /Null-Island guardrail/i,
    );
    assert.throws(
      () => buildTransportEnvelopeAroundPoint([185, -33.9], 100),
      /out of EPSG:4326 bounds/i,
    );
    assert.throws(
      () => buildTransportEnvelopeAroundPoint([Number.NaN, -33.9], 100),
      /finite numbers/i,
    );
  });

  test('classifies upstream PRK_ZONE strings into PT2, PT1, or Standard', () => {
    assert.strictEqual(classifyPrkZoneAttribute('PT2'), 'PT2');
    assert.strictEqual(classifyPrkZoneAttribute('PT 2 Area'), 'PT2');
    assert.strictEqual(classifyPrkZoneAttribute('PT1'), 'PT1');
    assert.strictEqual(classifyPrkZoneAttribute('PT 1 Zone'), 'PT1');
    assert.strictEqual(classifyPrkZoneAttribute('Standard'), 'Standard');
    assert.strictEqual(classifyPrkZoneAttribute(null), 'Standard');
  });

  test('resolves live PT1 and PT2 polygons from PRK_ZONE attribute', async () => {
    const pt2Fetch: typeof fetch = async () =>
      makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 42,
              PRK_ZONE: 'PT2',
              AREA_HCTR: 12.5,
              ST: 'ACTIVE',
              CMT: 'Cape Town CBD PT2',
            },
            geometry: makePolygonAround(CAPE_TOWN_CBD[0], CAPE_TOWN_CBD[1]),
          },
        ],
      });

    const pt2Result = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: pt2Fetch,
      bypassCache: true,
    });
    assert.strictEqual(pt2Result.coverageStatus, 'LIVE');
    assert.strictEqual(pt2Result.zone, 'PT2');
    assert.strictEqual(pt2Result.rawPrkZone, 'PT2');
    assert.strictEqual(pt2Result.failureReason, null);

    const pt1Fetch: typeof fetch = async () =>
      makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 43,
              PRK_ZONE: 'PT1',
              CMT: 'Claremont PT1',
            },
            geometry: makePolygonAround(18.464, -33.981),
          },
        ],
      });

    const pt1Result = await queryBoundedParkingZone([18.464, -33.981], {
      fetchImpl: pt1Fetch,
      bypassCache: true,
    });
    assert.strictEqual(pt1Result.coverageStatus, 'LIVE');
    assert.strictEqual(pt1Result.zone, 'PT1');
    assert.strictEqual(pt1Result.rawPrkZone, 'PT1');
  });

  test('fails closed with UNKNOWN_COVERAGE and zone=null on HTTP 500, timeout, or oversized payload', async () => {
    const error500 = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: async () => new Response('Server Error', { status: 500 }),
      bypassCache: true,
    });
    assert.strictEqual(error500.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.strictEqual(error500.zone, null);
    assert.ok(error500.failureReason?.includes('500'));

    const timeoutErr = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: async () => {
        throw new Error('The operation was aborted due to timeout');
      },
      bypassCache: true,
    });
    assert.strictEqual(timeoutErr.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.strictEqual(timeoutErr.zone, null);
    assert.ok(timeoutErr.failureReason?.toLowerCase().includes('timeout'));

    const oversized = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: async () => new Response('x'.repeat(TRANSPORT_MAX_RESPONSE_BYTES + 100), { status: 200 }),
      bypassCache: true,
    });
    assert.strictEqual(oversized.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.strictEqual(oversized.zone, null);
    assert.ok(oversized.failureReason?.includes('size budget'));
  });

  test('uses 15-minute TTL cache for repeated queries within the same envelope', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { OBJECTID: 1, PRK_ZONE: 'PT1' },
            geometry: makePolygonAround(CAPE_TOWN_CBD[0], CAPE_TOWN_CBD[1]),
          },
        ],
      });
    };

    const t0 = new Date('2027-01-01T10:00:00Z');
    const first = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: mockFetch,
      now: () => t0,
    });
    assert.strictEqual(first.fromCache, false);
    assert.strictEqual(calls, 1);

    const second = await queryBoundedParkingZone(CAPE_TOWN_CBD, {
      fetchImpl: mockFetch,
      now: () => new Date(t0.getTime() + 5 * 60 * 1000),
    });
    assert.strictEqual(second.fromCache, true);
    assert.strictEqual(second.zone, 'PT1');
    assert.strictEqual(calls, 1);
  });

  test('queryTransportSpatialContext aggregates all 5 layers and collects fail-closed warnings', async () => {
    const context = await queryTransportSpatialContext(CAPE_TOWN_CBD, {
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/6/query')) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { OBJECTID: 1, PRK_ZONE: 'PT2' },
                geometry: makePolygonAround(CAPE_TOWN_CBD[0], CAPE_TOWN_CBD[1]),
              },
            ],
          });
        }
        if (url.includes('/8/query')) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  OBJECTID: 10,
                  STR_NAME: 'Buitengracht Street',
                  RTE_NR: 'M62',
                  PROW_CLSF_CODE: 'Class 2',
                  SPD_LMT: 60,
                },
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [18.4239, -33.925],
                    [18.4243, -33.9248],
                  ],
                },
              },
            ],
          });
        }
        if (url.includes('/10/query')) {
          return makeJsonResponse({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { OBJECTID: 20, STOP_NAME: 'Civic Centre Station', STOP_TYPE: 'Trunk' },
                geometry: { type: 'Point', coordinates: [18.426, -33.923] },
              },
            ],
          });
        }
        return makeJsonResponse({ type: 'FeatureCollection', features: [] });
      },
      bypassCache: true,
    });

    assert.strictEqual(context.parkingZone.coverageStatus, 'LIVE');
    assert.strictEqual(context.parkingZone.zone, 'PT2');
    assert.strictEqual(context.hasArterialFrontage, true);
    assert.strictEqual(context.nearestArterialRoad?.streetName, 'Buitengracht Street');
    assert.strictEqual(context.nearestMycitiStop?.name, 'Civic Centre Station');
    assert.strictEqual(context.warnings.length, 0);
  });

  test('municipalDisposalService.resolveParkingZoneFromFeatures reads upstream PRK_ZONE attribute', () => {
    const pt2Feature: Feature = {
      type: 'Feature',
      properties: { PRK_ZONE: 'PT2', CMT: 'CBD Public Transport Area 2' },
      geometry: null as unknown as Feature['geometry'],
    };
    const pt2 = resolveParkingZoneFromFeatures([pt2Feature]);
    assert.strictEqual(pt2.status, 'available');
    assert.strictEqual(pt2.zone, 'PT2');
    assert.strictEqual(pt2.matchedZoneName, 'PT2');

    const pt1Feature: Feature = {
      type: 'Feature',
      properties: { PRK_ZONE: 'PT1', ST: 'ACTIVE' },
      geometry: null as unknown as Feature['geometry'],
    };
    const pt1 = resolveParkingZoneFromFeatures([pt1Feature]);
    assert.strictEqual(pt1.zone, 'PT1');
    assert.strictEqual(pt1.matchedZoneName, 'PT1');
  });
});
