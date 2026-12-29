/**
 * ============================================================
 * FILE: src/services/planning/__tests__/ptZoneLiveAdapter.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying Standard, PT1, PT2, fail-closed unknown coverage,
 *   TTL caching, and [0, 0] coordinate rejection in ptZoneLiveAdapter.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify [0, 0] and out-of-range coordinates are rejected before fetch
 *   - Verify PT2, PT1, and Standard spatial classification against GeoJSON
 *   - Verify fail-closed unknown state on HTTP error, network throw, or empty features
 *   - Verify bounded TTL cache avoids redundant fetches within TTL window
 *
 * ARCHITECTURE ROLE:
 *   Hermetic domain unit test auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../ptZoneLiveAdapter
 * ============================================================
 */

import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearLivePtZoneCache,
  evaluatePtZoneLive,
} from '../ptZoneLiveAdapter';

const SAMPLE_PT_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 1,
        PT_ZONE: 'PT2',
        AREA_NAME: 'Woodstock Voortrekker Corridor',
        GZT_NMBR: 'PG 8201',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.44, -33.93],
            [18.46, -33.93],
            [18.46, -33.92],
            [18.44, -33.92],
            [18.44, -33.93],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        OBJECTID: 2,
        PT_ZONE: 'PT1',
        AREA_NAME: 'Claremont Main Road',
        GZT_NMBR: 'PG 8201',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.46, -33.99],
            [18.48, -33.99],
            [18.48, -33.97],
            [18.46, -33.97],
            [18.46, -33.99],
          ],
        ],
      },
    },
  ],
};

function makeMockFetch(body: unknown, status = 200): typeof fetch {
  return (async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    }) as Response) as typeof fetch;
}

afterEach(() => {
  clearLivePtZoneCache();
});

test('Rejects [0, 0] and out-of-range coordinates before calling fetch', async () => {
  let fetchCalled = false;
  const fetchImpl = (async () => {
    fetchCalled = true;
    throw new Error('Should not be called');
  }) as unknown as typeof fetch;

  const zeroResult = await evaluatePtZoneLive([0, 0], { fetchImpl });
  assert.equal(fetchCalled, false, 'fetch must not be called for [0, 0]');
  assert.equal(zeroResult.zone, 'unknown');
  assert.equal(zeroResult.coverageStatus, 'unknown');
  assert.equal(zeroResult.parkingWaiverVerified, false);

  const invalidResult = await evaluatePtZoneLive([210, -33.9], { fetchImpl });
  assert.equal(fetchCalled, false, 'fetch must not be called for out-of-range coordinates');
  assert.equal(invalidResult.zone, 'unknown');
});

test('Resolves PT2, PT1, and Standard zones accurately from EPSG:4326 [lng, lat]', async () => {
  let fetchCount = 0;
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    fetchCount += 1;
    return makeMockFetch(SAMPLE_PT_GEOJSON)(...args);
  }) as typeof fetch;

  const fixedNow = () => new Date('2026-12-28T10:00:00.000Z');

  // Inside PT2 polygon (Woodstock)
  const pt2 = await evaluatePtZoneLive([18.45, -33.925], { fetchImpl, now: fixedNow });
  assert.equal(pt2.zone, 'PT2');
  assert.equal(pt2.coverageStatus, 'verified');
  assert.equal(pt2.parkingWaiverVerified, true);
  assert.equal(pt2.areaName, 'Woodstock Voortrekker Corridor');

  // Inside PT1 polygon (Claremont) — served from TTL cache
  const pt1 = await evaluatePtZoneLive([18.47, -33.98], { fetchImpl, now: fixedNow });
  assert.equal(pt1.zone, 'PT1');
  assert.equal(pt1.coverageStatus, 'verified');
  assert.equal(pt1.parkingWaiverVerified, true);

  // Outside both PT1 and PT2 (Constantia) — verified Standard
  const std = await evaluatePtZoneLive([18.41, -34.03], { fetchImpl, now: fixedNow });
  assert.equal(std.zone, 'Standard');
  assert.equal(std.coverageStatus, 'verified');
  assert.equal(std.parkingWaiverVerified, true);

  assert.equal(fetchCount, 1, 'TTL cache should serve subsequent lookups without re-fetching');
});

test('Fails closed to unknown coverage on HTTP error, network failure, or empty dataset', async () => {
  const httpErr = await evaluatePtZoneLive([18.45, -33.925], {
    fetchImpl: makeMockFetch('Upstream unavailable', 503),
    bypassCache: true,
  });
  assert.equal(httpErr.zone, 'unknown');
  assert.equal(httpErr.coverageStatus, 'unknown');
  assert.equal(httpErr.parkingWaiverVerified, false);

  const netErr = await evaluatePtZoneLive([18.45, -33.925], {
    fetchImpl: (async () => {
      throw new Error('ETIMEDOUT');
    }) as unknown as typeof fetch,
    bypassCache: true,
  });
  assert.equal(netErr.zone, 'unknown');
  assert.equal(netErr.coverageStatus, 'unknown');
  assert.equal(netErr.parkingWaiverVerified, false);

  const emptyErr = await evaluatePtZoneLive([18.45, -33.925], {
    fetchImpl: makeMockFetch({ type: 'FeatureCollection', features: [] }),
    bypassCache: true,
  });
  assert.equal(emptyErr.zone, 'unknown');
  assert.equal(emptyErr.coverageStatus, 'unknown');
  assert.equal(emptyErr.parkingWaiverVerified, false);
});
