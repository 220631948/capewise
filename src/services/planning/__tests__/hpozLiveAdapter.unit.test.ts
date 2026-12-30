/**
 * ============================================================
 * FILE: src/services/planning/__tests__/hpozLiveAdapter.unit.test.ts
 * PURPOSE:
 *   Unit, equivalence, single-flight coalescing, and regression tests
 *   for src/services/planning/hpozLiveAdapter.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify single-flight promise coalescing for 10 concurrent cold and
 *     expired-cache callers to fetchLiveHpozFeatures()
 *   - Verify clean retry after upstream error and cache-generation
 *     invalidation when clearLiveHpozCache() runs during an in-flight fetch
 *   - Verify exact output parity (verdict, status, zoneId, distanceMeters,
 *     section34) against an unpruned Turf baseline oracle across inside,
 *     on-boundary, within-50m, outside-50m, MultiPolygon, tie-break,
 *     empty-feature, and invalid-coordinate fixtures
 *   - Enforce regression guards asserting both fetch call count and
 *     AABB-pruned polygon check counts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite verified by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @turf/boolean-point-in-polygon, @turf/point-to-polygon-distance, @turf/helpers
 *   - ../hpozLiveAdapter
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial suite for pre-indexed AABB pruning and single-flight cache.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { MultiPolygon, Polygon } from 'geojson';
import {
  clearLiveHpozCache,
  evaluateHeritageAgainstFeatures,
  evaluateSection34,
  fetchLiveHpozFeatures,
  getLastHpozEvalMetrics,
  normalizeStaticHpozFeatures,
  type HeritageCheckOptions,
  type HeritageStatusResult,
  type NormalizedHpozFeature,
} from '../hpozLiveAdapter';

const FIXED_NOW = new Date('2026-12-30T10:00:00.000Z');
const BASE_META = {
  datasetId: 'DATA-022',
  datasetVersionDate: '2026-12-30',
  retrievedAt: FIXED_NOW.toISOString(),
  dataSource: 'cct-odp-split3-live' as const,
};

function makeSquareRing(
  centerLng: number,
  centerLat: number,
  halfLng: number,
  halfLat: number
): [number, number][] {
  return [
    [centerLng - halfLng, centerLat - halfLat],
    [centerLng + halfLng, centerLat - halfLat],
    [centerLng + halfLng, centerLat + halfLat],
    [centerLng - halfLng, centerLat + halfLat],
    [centerLng - halfLng, centerLat - halfLat],
  ];
}

function makeNormalizedFeature(
  id: string,
  name: string,
  geometry: Polygon | MultiPolygon
): NormalizedHpozFeature {
  return {
    type: 'Feature',
    id,
    properties: {
      zoneId: id,
      zoneName: name,
      grading: 'Grade 3A',
      proclamationGazette: 'Gazette 4899 · 1994-09-12 · Declared',
      protectionTier: 'Local',
      regulatoryNotice: 'Promulgated CoCT HPOZ.',
      managementLevel: 'Local',
      statementOfSignificance: null,
      specialProvisions: null,
      planNumber: null,
      fileNumber: null,
    },
    geometry,
  };
}

function makeSyntheticGridFeatures(count: number): NormalizedHpozFeature[] {
  const features: NormalizedHpozFeature[] = [];
  const cols = 15;
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const centerLng = 18.35 + col * 0.025;
    const centerLat = -34.15 + row * 0.02;
    const halfLng = 0.003;
    const halfLat = 0.0025;

    if (i % 10 === 0) {
      features.push(
        makeNormalizedFeature(`syn-multi-${i}`, `Synthetic Multi ${i}`, {
          type: 'MultiPolygon',
          coordinates: [
            [makeSquareRing(centerLng, centerLat, halfLng, halfLat)],
            [makeSquareRing(centerLng + 0.008, centerLat + 0.005, 0.0015, 0.0015)],
          ],
        })
      );
    } else {
      features.push(
        makeNormalizedFeature(`syn-poly-${i}`, `Synthetic Poly ${i}`, {
          type: 'Polygon',
          coordinates: [makeSquareRing(centerLng, centerLat, halfLng, halfLat)],
        })
      );
    }
  }
  return features;
}

function makeLiveGeoJsonPayload(objectId: number, name: string) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          OBJECTID: objectId,
          CNSR_AREA: name,
          GZT_NMBR: '4899',
          GZT_DATE: 779328000000,
          STTS: 'Declared',
          GRD: 'Grade 2',
          ML: 'Local',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [makeSquareRing(18.41, -33.91, 0.004, 0.003)],
        },
      },
    ],
  };
}

/**
 * Unpruned Turf baseline oracle mirroring the original two-pass implementation
 * of evaluateHeritageAgainstFeatures for strict equivalence testing.
 */
function baselineEvaluateOracle(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  features: NormalizedHpozFeature[],
  options?: HeritageCheckOptions
): Pick<HeritageStatusResult, 'verdict' | 'status' | 'zoneId' | 'distanceMeters' | 'section34'> {
  const section34 = evaluateSection34(options, FIXED_NOW);
  let coords: [number, number] | null = null;
  if (Array.isArray(lngLat) && lngLat.length >= 2) {
    const [lng, lat] = lngLat;
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90 &&
      !(Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
    ) {
      coords = [lng, lat];
    }
  } else if (lngLat && typeof lngLat === 'object' && !Array.isArray(lngLat)) {
    const { lng, lat } = lngLat;
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90 &&
      !(Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
    ) {
      coords = [lng, lat];
    }
  }

  if (!coords) {
    return {
      verdict: 'UNKNOWN_COVERAGE',
      status: 'unknown',
      zoneId: null,
      distanceMeters: -1,
      section34,
    };
  }

  const evalPt = point(coords);

  for (const feature of features) {
    const inside =
      feature.geometry.type === 'Polygon'
        ? booleanPointInPolygon(evalPt, polygon(feature.geometry.coordinates))
        : booleanPointInPolygon(evalPt, multiPolygon(feature.geometry.coordinates));
    if (inside) {
      return {
        verdict: 'INSIDE_MAPPED_HPOZ',
        status: 'inside',
        zoneId: feature.properties.zoneId,
        distanceMeters: 0,
        section34,
      };
    }
  }

  if (features.length === 0) {
    return {
      verdict: 'OUTSIDE_MAPPED_EXTENT',
      status: 'clear',
      zoneId: null,
      distanceMeters: -1,
      section34,
    };
  }

  let minDistanceMeters = Infinity;
  let nearestFeature = features[0];

  for (const feature of features) {
    let d: number;
    if (feature.geometry.type === 'Polygon') {
      d = pointToPolygonDistance(evalPt, polygon(feature.geometry.coordinates), { units: 'meters' });
    } else {
      d = Infinity;
      for (const rings of feature.geometry.coordinates) {
        const partD = pointToPolygonDistance(evalPt, polygon(rings), { units: 'meters' });
        if (partD < d) d = partD;
      }
    }
    if (d <= 0) {
      return {
        verdict: 'INSIDE_MAPPED_HPOZ',
        status: 'inside',
        zoneId: feature.properties.zoneId,
        distanceMeters: 0,
        section34,
      };
    }
    if (d < minDistanceMeters) {
      minDistanceMeters = d;
      nearestFeature = feature;
    }
  }

  const rounded = Math.round(minDistanceMeters);
  if (rounded <= 50) {
    return {
      verdict: 'WITHIN_50M_BUFFER',
      status: 'buffer_50m',
      zoneId: nearestFeature.properties.zoneId,
      distanceMeters: Math.max(1, rounded),
      section34,
    };
  }

  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    distanceMeters: Math.max(51, rounded),
    section34,
  };
}

describe('hpozLiveAdapter — Single-flight live cache coalescing', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('coalesces 10 concurrent cold callers into exactly 1 upstream fetch with identical results', async () => {
    let fetchCalls = 0;
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const mockFetch = (async () => {
      fetchCalls += 1;
      await gate;
      return new Response(JSON.stringify(makeLiveGeoJsonPayload(101, 'Green Point HPOZ')), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const fixedNow = () => new Date('2026-12-30T12:00:00.000Z');
    const pending = Array.from({ length: 10 }, () =>
      fetchLiveHpozFeatures({ fetchImpl: mockFetch, now: fixedNow })
    );

    releaseFetch();
    const results = await Promise.all(pending);

    assert.equal(fetchCalls, 1, '10 concurrent cold callers must trigger exactly 1 upstream fetch');
    for (let i = 1; i < results.length; i++) {
      assert.strictEqual(results[i].features, results[0].features);
      assert.equal(results[i].retrievedAt, results[0].retrievedAt);
    }
  });

  it('recovers cleanly on retry after an upstream fetch failure', async () => {
    let fetchCalls = 0;
    const flakyFetch = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify(makeLiveGeoJsonPayload(202, 'Bo-Kaap Live')), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    await assert.rejects(
      () => fetchLiveHpozFeatures({ fetchImpl: flakyFetch }),
      /HPOZ live upstream HTTP 503/
    );

    const recovered = await fetchLiveHpozFeatures({ fetchImpl: flakyFetch });
    assert.equal(fetchCalls, 2, 'subsequent call after error must retry upstream');
    assert.equal(recovered.features[0].properties.zoneName, 'Bo-Kaap Live');
  });

  it('prevents an older in-flight fetch from overwriting cache after clearLiveHpozCache()', async () => {
    let fetchCalls = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const mockFetch = (async () => {
      fetchCalls += 1;
      const callNum = fetchCalls;
      if (callNum === 1) {
        await firstGate;
        return new Response(JSON.stringify(makeLiveGeoJsonPayload(1, 'Stale Generation Zone')), {
          status: 200,
        });
      }
      return new Response(JSON.stringify(makeLiveGeoJsonPayload(2, 'Fresh Generation Zone')), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const firstPromise = fetchLiveHpozFeatures({ fetchImpl: mockFetch });
    clearLiveHpozCache();
    releaseFirst();

    const staleResult = await firstPromise;
    assert.equal(staleResult.features[0].properties.zoneName, 'Stale Generation Zone');

    const freshResult = await fetchLiveHpozFeatures({ fetchImpl: mockFetch });
    assert.equal(fetchCalls, 2, 'cleared cache must not be populated by stale in-flight completion');
    assert.equal(freshResult.features[0].properties.zoneName, 'Fresh Generation Zone');
  });

  it('bypasses shared in-flight cache when bypassCache or custom endpoint is specified', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify(makeLiveGeoJsonPayload(fetchCalls, `Zone ${fetchCalls}`)), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    await fetchLiveHpozFeatures({ fetchImpl: mockFetch });
    await fetchLiveHpozFeatures({ fetchImpl: mockFetch, bypassCache: true });
    await fetchLiveHpozFeatures({
      fetchImpl: mockFetch,
      endpoint: 'https://example.invalid/hpoz/query',
    });

    assert.equal(fetchCalls, 3);
  });
});

describe('hpozLiveAdapter — Equivalence against unpruned baseline oracle', () => {
  const grid120 = makeSyntheticGridFeatures(120);

  const equivalenceCases: Array<{
    name: string;
    coord: [number, number] | { lat: number; lng: number } | null | undefined;
    features: NormalizedHpozFeature[];
    options?: HeritageCheckOptions;
  }> = [
    {
      name: 'inside Polygon',
      coord: [18.375, -34.15],
      features: grid120,
      options: { yearBuilt: 1945 },
    },
    {
      name: 'inside MultiPolygon secondary ring',
      coord: [18.358, -34.145],
      features: grid120,
    },
    {
      name: 'on Polygon boundary edge',
      coord: [18.378, -34.15],
      features: grid120,
    },
    {
      name: 'on Polygon boundary corner vertex',
      coord: [18.378, -34.1475],
      features: grid120,
    },
    {
      name: 'within 50m buffer of Polygon',
      coord: [18.37825, -34.15],
      features: grid120,
      options: { structureAgeYears: 65 },
    },
    {
      name: 'within 50m buffer of MultiPolygon ring',
      coord: [18.3597, -34.145],
      features: grid120,
    },
    {
      name: 'outside 50m (just beyond buffer)',
      coord: [18.379, -34.15],
      features: grid120,
    },
    {
      name: 'outside 50m (distant Durbanville point)',
      coord: [18.648, -33.834],
      features: grid120,
      options: { yearBuilt: 1998 },
    },
    {
      name: 'empty feature dataset',
      coord: [18.42, -33.92],
      features: [],
    },
    {
      name: 'Null Island [0, 0]',
      coord: [0, 0],
      features: grid120,
    },
    {
      name: 'null coordinate input',
      coord: null,
      features: grid120,
    },
    {
      name: 'out-of-bounds coordinate',
      coord: [220, -33.92],
      features: grid120,
    },
    {
      name: 'object { lng, lat } coordinate',
      coord: { lng: 18.37825, lat: -34.15 },
      features: grid120,
    },
  ];

  for (const tc of equivalenceCases) {
    it(`matches baseline exactly: ${tc.name}`, () => {
      const actual = evaluateHeritageAgainstFeatures(
        tc.coord,
        tc.features,
        tc.options,
        BASE_META,
        FIXED_NOW
      );
      const expected = baselineEvaluateOracle(tc.coord, tc.features, tc.options);

      assert.equal(actual.verdict, expected.verdict);
      assert.equal(actual.status, expected.status);
      assert.equal(actual.zoneId, expected.zoneId);
      assert.equal(actual.distanceMeters, expected.distanceMeters);
      assert.deepEqual(actual.section34, expected.section34);
    });
  }

  it('preserves exact array-order tie-breaking for equidistant polygons', () => {
    const westSquare = makeNormalizedFeature('tie-first', 'West HPOZ', {
      type: 'Polygon',
      coordinates: [makeSquareRing(18.40, -33.92, 0.001, 0.001)],
    });
    const eastSquare = makeNormalizedFeature('tie-second', 'East HPOZ', {
      type: 'Polygon',
      coordinates: [makeSquareRing(18.4024, -33.92, 0.001, 0.001)],
    });
    const midpoint: [number, number] = [18.4012, -33.92];

    const actual = evaluateHeritageAgainstFeatures(
      midpoint,
      [westSquare, eastSquare],
      undefined,
      BASE_META,
      FIXED_NOW
    );
    const expected = baselineEvaluateOracle(midpoint, [westSquare, eastSquare]);

    assert.equal(actual.verdict, expected.verdict);
    assert.equal(actual.zoneId, expected.zoneId);
    assert.equal(actual.distanceMeters, expected.distanceMeters);
  });
});

describe('hpozLiveAdapter — Regression guards for AABB pruning and static memoization', () => {
  it('prunes nearly all polygon checks on a 120-polygon outside-HPOZ query', () => {
    const grid120 = makeSyntheticGridFeatures(120);
    // Warm WeakMap index
    evaluateHeritageAgainstFeatures([18.648, -33.834], grid120, undefined, BASE_META, FIXED_NOW);
    const metrics = getLastHpozEvalMetrics();

    assert.equal(metrics.totalFeatures, 120);
    assert.equal(
      metrics.pointInPolygonCalls,
      0,
      'Pass 1 AABB pruning must skip booleanPointInPolygon for all outside-AABB polygons'
    );
    assert.equal(metrics.aabbPrunedPass1, 120);
    assert.ok(
      metrics.distanceCalls <= 5,
      `Pass 2 AABB lower-bound pruning must evaluate <= 5 polygons instead of 120 (got ${metrics.distanceCalls})`
    );
    assert.ok(
      metrics.aabbPrunedPass2 >= 115,
      `Pass 2 must prune at least 115 of 120 polygons (pruned ${metrics.aabbPrunedPass2})`
    );
  });

  it('prunes distant constituent rings inside a MultiPolygon using sub-AABBs', () => {
    const multi = makeNormalizedFeature('multi-4-rings', 'Multi 4 Rings', {
      type: 'MultiPolygon',
      coordinates: [
        [makeSquareRing(18.41, -33.92, 0.001, 0.001)],
        [makeSquareRing(18.51, -33.92, 0.001, 0.001)],
        [makeSquareRing(18.61, -33.92, 0.001, 0.001)],
        [makeSquareRing(18.71, -33.92, 0.001, 0.001)],
      ],
    });

    const result = evaluateHeritageAgainstFeatures(
      [18.4112, -33.92],
      [multi],
      undefined,
      BASE_META,
      FIXED_NOW
    );
    const metrics = getLastHpozEvalMetrics();

    assert.equal(result.verdict, 'WITHIN_50M_BUFFER');
    assert.equal(
      metrics.distanceCalls,
      1,
      'Only the nearest MultiPolygon ring should be evaluated via pointToPolygonDistance'
    );
  });

  it('memoizes normalizeStaticHpozFeatures() so repeated calls reuse the cached array and WeakMap index', () => {
    const first = normalizeStaticHpozFeatures();
    const second = normalizeStaticHpozFeatures();
    assert.strictEqual(first, second);
    assert.ok(first.length >= 5);
  });
});
