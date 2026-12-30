/**
 * ============================================================
 * FILE: src/services/planning/__tests__/hpozLiveAdapter.cellCache.test.ts
 * PURPOSE:
 *   Unit and regression test suite for cell-scoped ArcGIS spatial queries,
 *   per-cell single-flight coalescing, bounded LRU TTL cache eviction,
 *   cross-cell-boundary 50 m buffer exactness, explicit empty-cell handling,
 *   and AABB-pruned geometry evaluation in hpozLiveAdapter.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify 10 concurrent cold requests in one grid cell issue exactly 1
 *     upstream ArcGIS spatial envelope query.
 *   - Verify inside-HPOZ and within-50m-buffer verdicts across a 0.05-degree
 *     grid cell boundary match the citywide baseline exactly.
 *   - Verify empty cells return OUTSIDE_MAPPED_EXTENT with documented
 *     minimum cell-margin distance and Section 34 provenance without throwing.
 *   - Verify LRU entry/byte caps, TTL expiry, and clearLiveHpozCache()
 *     resets (including in-flight epoch protection).
 *   - Verify AABB pruning equivalence and sub-1ms warm-cell evaluation.
 *   - Verify fail-soft static fallback and Null-Island short-circuiting.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit/regression test suite executed via `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:perf_hooks
 *   - ../hpozLiveAdapter
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for cell-scoped ArcGIS HPOZ adapter & LRU cache.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { multiPolygon, point, polygon } from '@turf/helpers';

import {
  HPOZ_CELL_BUFFER_METERS,
  HpozCellLruCache,
  clearLiveHpozCache,
  distanceToBufferedEnvelopeEdgeMeters,
  evaluateHeritageAgainstFeatures,
  evaluateHeritageLive,
  getLiveHpozCacheStats,
  parseLiveHpozGeoJson,
  resolveHpozGridCell,
  type NormalizedHpozFeature,
} from '../hpozLiveAdapter';

interface RawFeatureSpec {
  objectId: number;
  name: string;
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
  multi?: boolean;
}

function makeGeoJsonFeature(spec: RawFeatureSpec) {
  const ring = [
    [spec.minLng, spec.minLat],
    [spec.maxLng, spec.minLat],
    [spec.maxLng, spec.maxLat],
    [spec.minLng, spec.maxLat],
    [spec.minLng, spec.minLat],
  ];
  return {
    type: 'Feature',
    properties: {
      OBJECTID: spec.objectId,
      CNSR_AREA: spec.name,
      GZT_NMBR: `48${spec.objectId}`,
      GZT_DATE: 779328000000,
      STTS: 'Declared',
      GRD: 'Grade 2',
      ML: 'Local',
      PLAN_NMBR: `TPZ${spec.objectId}`,
      FILE_NMBR: `TP/${spec.objectId}`,
    },
    geometry: spec.multi
      ? {
          type: 'MultiPolygon',
          coordinates: [
            [ring],
            [
              [
                [spec.minLng + 0.008, spec.minLat],
                [spec.maxLng + 0.008, spec.minLat],
                [spec.maxLng + 0.008, spec.maxLat],
                [spec.minLng + 0.008, spec.maxLat],
                [spec.minLng + 0.008, spec.minLat],
              ],
            ],
          ],
        }
      : {
          type: 'Polygon',
          coordinates: [ring],
        },
  };
}

function featureIntersectsEnvelope(
  feature: NormalizedHpozFeature,
  env: { xmin: number; ymin: number; xmax: number; ymax: number }
): boolean {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  const rings =
    feature.geometry.type === 'Polygon'
      ? feature.geometry.coordinates
      : feature.geometry.coordinates.flat();
  for (const ring of rings) {
    for (const [lng, lat] of ring) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  return !(maxLng < env.xmin || minLng > env.xmax || maxLat < env.ymin || minLat > env.ymax);
}

function unprunedReferenceEvaluate(
  coords: [number, number],
  features: NormalizedHpozFeature[]
): { verdict: string; zoneId: string | null; distanceMeters: number } {
  const pt = point(coords);
  for (const f of features) {
    const inside =
      f.geometry.type === 'Polygon'
        ? booleanPointInPolygon(pt, polygon(f.geometry.coordinates))
        : booleanPointInPolygon(pt, multiPolygon(f.geometry.coordinates));
    if (inside) {
      return { verdict: 'INSIDE_MAPPED_HPOZ', zoneId: f.properties.zoneId, distanceMeters: 0 };
    }
  }
  let minDist = Infinity;
  let nearest: NormalizedHpozFeature | null = null;
  for (const f of features) {
    let d = Infinity;
    if (f.geometry.type === 'Polygon') {
      d = pointToPolygonDistance(pt, polygon(f.geometry.coordinates), { units: 'meters' });
    } else {
      for (const rings of f.geometry.coordinates) {
        const partD = pointToPolygonDistance(pt, polygon(rings), { units: 'meters' });
        if (partD < d) d = partD;
      }
    }
    if (d <= 0) {
      return { verdict: 'INSIDE_MAPPED_HPOZ', zoneId: f.properties.zoneId, distanceMeters: 0 };
    }
    if (d < minDist) {
      minDist = d;
      nearest = f;
    }
  }
  const rounded = Math.round(minDist);
  if (rounded <= 50 && nearest) {
    return {
      verdict: 'WITHIN_50M_BUFFER',
      zoneId: nearest.properties.zoneId,
      distanceMeters: Math.max(1, rounded),
    };
  }
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    zoneId: null,
    distanceMeters: Math.max(51, rounded),
  };
}

describe('hpozLiveAdapter — Cell-scoped ArcGIS queries, single-flight LRU cache & AABB pruning', () => {
  beforeEach(() => {
    clearLiveHpozCache();
  });

  it('coalesces 10 concurrent cold requests in the same grid cell into 1 spatial envelope fetch', async () => {
    const payload = {
      type: 'FeatureCollection',
      features: [
        makeGeoJsonFeature({
          objectId: 101,
          name: 'Bo-Kaap Live Precinct',
          minLng: 18.410,
          minLat: -33.924,
          maxLng: 18.417,
          maxLat: -33.918,
        }),
      ],
    };

    const requestedUrls: string[] = [];
    let releaseFetch: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      await gate;
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;

    const coordsInSameCell: Array<[number, number]> = Array.from({ length: 10 }, (_, idx) => [
      18.411 + idx * 0.0005,
      -33.921,
    ]);
    const expectedCell = resolveHpozGridCell(coordsInSameCell[0]);
    for (const c of coordsInSameCell) {
      assert.equal(resolveHpozGridCell(c).cellId, expectedCell.cellId);
    }

    const pending = coordsInSameCell.map((c) =>
      evaluateHeritageLive(c, { yearBuilt: 1935 }, { fetchImpl: mockFetch })
    );

    // Wait a microtask so all 10 callers register against the single in-flight promise.
    await Promise.resolve();
    assert.equal(requestedUrls.length, 1, 'Expected exactly 1 in-flight upstream fetch for 10 concurrent callers');
    assert.equal(getLiveHpozCacheStats().inFlight, 1);

    releaseFetch!();
    const results = await Promise.all(pending);

    assert.equal(requestedUrls.length, 1, '10 concurrent cold callers must trigger exactly 1 fetchImpl call');
    assert.equal(getLiveHpozCacheStats().inFlight, 0);
    assert.equal(getLiveHpozCacheStats().entries, 1);

    const parsedUrl = new URL(requestedUrls[0]);
    assert.equal(parsedUrl.searchParams.get('geometryType'), 'esriGeometryEnvelope');
    assert.equal(parsedUrl.searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
    assert.equal(parsedUrl.searchParams.get('inSR'), '4326');
    assert.equal(parsedUrl.searchParams.get('where'), null, 'Cell query must not send where=1=1');

    const envelope = JSON.parse(parsedUrl.searchParams.get('geometry') ?? '{}');
    assert.equal(envelope.xmin, expectedCell.bufferedEnvelope.xmin);
    assert.equal(envelope.ymin, expectedCell.bufferedEnvelope.ymin);
    assert.equal(envelope.xmax, expectedCell.bufferedEnvelope.xmax);
    assert.equal(envelope.ymax, expectedCell.bufferedEnvelope.ymax);
    assert.equal(envelope.spatialReference?.wkid, 4326);

    for (const res of results) {
      assert.equal(res.verdict, 'INSIDE_MAPPED_HPOZ');
      assert.equal(res.zoneId, 'odp-hpoz-101');
      assert.equal(res.dataSource, 'cct-odp-split3-live');
      assert.equal(res.section34.section34Triggered, true);
    }
  });

  it('matches citywide baseline exactly for inside-HPOZ and within-50m-buffer across a 0.05-degree cell edge', async () => {
    // Cell boundary lies at lng = 18.4500 (col 368 ends at 18.45, col 369 starts at 18.45).
    // Place an HPOZ polygon strictly inside col 369, ~18.5 m east of the cell edge (18.4502).
    const rawDataset = {
      type: 'FeatureCollection',
      features: [
        makeGeoJsonFeature({
          objectId: 201,
          name: 'Cross-Edge East HPOZ',
          minLng: 18.4502,
          minLat: -33.9230,
          maxLng: 18.4540,
          maxLat: -33.9190,
        }),
        makeGeoJsonFeature({
          objectId: 202,
          name: 'Straddling HPOZ',
          minLng: 18.4480,
          minLat: -33.9150,
          maxLng: 18.4520,
          maxLat: -33.9110,
        }),
      ],
    };
    const allFeatures = parseLiveHpozGeoJson(rawDataset);

    // Spatial-envelope-filtering mock server simulating ArcGIS esriSpatialRelIntersects.
    const spatialMockFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const env = JSON.parse(url.searchParams.get('geometry') ?? '{}');
      const matchingRaw = rawDataset.features.filter((_, i) =>
        featureIntersectsEnvelope(allFeatures[i], env)
      );
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: matchingRaw }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const nowDate = new Date('2026-12-30T10:00:00Z');
    const baselineMeta = {
      datasetId: 'DATA-022',
      datasetVersionDate: '2026-12-30',
      retrievedAt: nowDate.toISOString(),
      dataSource: 'cct-odp-split3-live' as const,
    };

    // Parcel in col 368 (west of 18.4500), ~27 m west of Cross-Edge East HPOZ in col 369.
    const crossEdgeBufferCoord: [number, number] = [18.4499, -33.9210];
    assert.equal(resolveHpozGridCell(crossEdgeBufferCoord).col, 368);
    assert.equal(resolveHpozGridCell([18.4505, -33.9210]).col, 369);

    // Parcel inside the straddling HPOZ on the west side of the boundary.
    const straddlingInsideCoord: [number, number] = [18.4495, -33.9130];

    for (const coord of [crossEdgeBufferCoord, straddlingInsideCoord]) {
      const baseline = evaluateHeritageAgainstFeatures(coord, allFeatures, undefined, baselineMeta, nowDate);
      const live = await evaluateHeritageLive(coord, undefined, {
        fetchImpl: spatialMockFetch,
        now: () => nowDate,
      });
      assert.equal(live.verdict, baseline.verdict);
      assert.equal(live.zoneId, baseline.zoneId);
      assert.equal(live.distanceMeters, baseline.distanceMeters);
    }

    // Confirm the cross-edge buffer parcel specifically hit WITHIN_50M_BUFFER for zone 201.
    const bufferCheck = await evaluateHeritageLive(crossEdgeBufferCoord, undefined, {
      fetchImpl: spatialMockFetch,
      now: () => nowDate,
    });
    assert.equal(bufferCheck.verdict, 'WITHIN_50M_BUFFER');
    assert.equal(bufferCheck.zoneId, 'odp-hpoz-201');
    assert.ok(bufferCheck.distanceMeters > 0 && bufferCheck.distanceMeters <= 50);
  });

  it('handles empty live cells explicitly without throwing and preserves Section 34 provenance', async () => {
    let calls = 0;
    const emptyFetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const durbanville: [number, number] = [18.6480, -33.8340];
    const expectedCell = resolveHpozGridCell(durbanville);
    const expectedMinClearance = distanceToBufferedEnvelopeEdgeMeters(durbanville, expectedCell);

    const first = await evaluateHeritageLive(
      durbanville,
      { yearBuilt: 1950 },
      { fetchImpl: emptyFetch }
    );
    assert.equal(first.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal(first.status, 'clear');
    assert.equal(first.zoneId, null);
    assert.equal(first.dataSource, 'cct-odp-split3-live');
    assert.equal(first.datasetId, 'DATA-022');
    assert.equal(first.liveFallbackReason, null);
    assert.ok(first.distanceMeters >= HPOZ_CELL_BUFFER_METERS);
    assert.equal(first.distanceMeters, expectedMinClearance);
    assert.equal(first.section34.section34Triggered, true);
    assert.match(first.provenanceNote, /local buffered search cell/i);
    assert.match(first.provenanceNote, /Outside mapped HPOZ does not mean heritage-clear/i);

    // Repeat call in the same empty cell must be served from cache.
    const second = await evaluateHeritageLive(durbanville, undefined, { fetchImpl: emptyFetch });
    assert.equal(second.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal(calls, 1, 'Empty cell must be cached to prevent repeated upstream misses');
  });

  it('enforces LRU entry/byte caps, 15-minute TTL expiry, and clearLiveHpozCache() resets', async () => {
    const smallCache = new HpozCellLruCache({
      maxEntries: 2,
      maxTotalBytes: 1024 * 1024,
      ttlMs: 15 * 60 * 1000,
    });

    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    let clockMs = Date.parse('2026-12-30T10:00:00Z');
    const now = () => new Date(clockMs);

    const cellACoord: [number, number] = [18.41, -33.92];
    const cellBCoord: [number, number] = [18.51, -33.92];
    const cellCCoord: [number, number] = [18.61, -33.92];

    await evaluateHeritageLive(cellACoord, undefined, { fetchImpl: mockFetch, now, cache: smallCache });
    await evaluateHeritageLive(cellBCoord, undefined, { fetchImpl: mockFetch, now, cache: smallCache });
    assert.equal(calls, 2);
    assert.equal(smallCache.size, 2);

    // Touch cell A so cell B becomes the least-recently-used entry.
    await evaluateHeritageLive(cellACoord, undefined, { fetchImpl: mockFetch, now, cache: smallCache });
    assert.equal(calls, 2);

    // Insert cell C -> must evict cell B, keeping A and C.
    await evaluateHeritageLive(cellCCoord, undefined, { fetchImpl: mockFetch, now, cache: smallCache });
    assert.equal(calls, 3);
    assert.equal(smallCache.size, 2);
    assert.deepEqual(Array.from(smallCache.keys()), [
      resolveHpozGridCell(cellACoord).cellId,
      resolveHpozGridCell(cellCCoord).cellId,
    ]);

    // Advance past 15-minute TTL -> cell A must expire and refetch.
    clockMs += 15 * 60 * 1000 + 1;
    await evaluateHeritageLive(cellACoord, undefined, { fetchImpl: mockFetch, now, cache: smallCache });
    assert.equal(calls, 4, 'Expired cell must refetch after 15-minute TTL');

    // Byte-cap eviction test.
    const tightByteCache = new HpozCellLruCache({
      maxEntries: 10,
      maxTotalBytes: 700,
    });
    const payloadStr = JSON.stringify({ type: 'FeatureCollection', features: [] });
    const byteFetch = (async () => new Response(payloadStr, { status: 200 })) as unknown as typeof fetch;
    await evaluateHeritageLive(cellACoord, undefined, { fetchImpl: byteFetch, cache: tightByteCache });
    await evaluateHeritageLive(cellBCoord, undefined, { fetchImpl: byteFetch, cache: tightByteCache });
    await evaluateHeritageLive(cellCCoord, undefined, { fetchImpl: byteFetch, cache: tightByteCache });
    assert.ok(tightByteCache.bytes <= 700, `Cache bytes ${tightByteCache.bytes} exceeded 700 byte cap`);

    // clearLiveHpozCache clears both cached entries and in-flight promises, and prevents stale write-back.
    let releaseStale: (() => void) | null = null;
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    const slowFetch = (async () => {
      await staleGate;
      return new Response(payloadStr, { status: 200 });
    }) as unknown as typeof fetch;

    const stalePromise = evaluateHeritageLive(cellACoord, undefined, {
      fetchImpl: slowFetch,
      cache: smallCache,
    });
    await Promise.resolve();
    assert.equal(getLiveHpozCacheStats(smallCache).inFlight, 1);

    clearLiveHpozCache(smallCache);
    assert.equal(getLiveHpozCacheStats(smallCache).entries, 0);
    assert.equal(getLiveHpozCacheStats(smallCache).inFlight, 0);

    releaseStale!();
    await stalePromise;
    assert.equal(
      getLiveHpozCacheStats(smallCache).entries,
      0,
      'Stale in-flight fetch started before clearLiveHpozCache must not repopulate cleared cache'
    );
  });

  it('prunes polygons via precomputed AABBs with exact baseline equivalence and sub-1ms warm lookups', async () => {
    // Build 60 HPOZ features (mix of Polygon and MultiPolygon) across Cape Town.
    const rawFeatures = Array.from({ length: 60 }, (_, idx) => {
      const colOffset = (idx % 10) * 0.012;
      const rowOffset = Math.floor(idx / 10) * 0.012;
      return makeGeoJsonFeature({
        objectId: 500 + idx,
        name: `Synthetic HPOZ ${idx}`,
        minLng: 18.38 + colOffset,
        minLat: -33.98 + rowOffset,
        maxLng: 18.384 + colOffset,
        maxLat: -33.976 + rowOffset,
        multi: idx % 5 === 0,
      });
    });

    const normalized = parseLiveHpozGeoJson({ type: 'FeatureCollection', features: rawFeatures });
    const nowDate = new Date('2026-12-30T10:00:00Z');
    const meta = {
      datasetId: 'DATA-022',
      datasetVersionDate: '2026-12-30',
      retrievedAt: nowDate.toISOString(),
      dataSource: 'cct-odp-split3-live' as const,
    };

    const probeCoords: Array<[number, number]> = [
      [18.382, -33.978], // inside Polygon #0
      [18.390, -33.978], // inside MultiPolygon #0 second part
      [18.3842, -33.978], // within 50m buffer of Polygon #0 (~18.5m)
      [18.386, -33.978], // outside 50m buffer (~185m)
      [18.450, -33.930], // far from #0, near middle of grid
    ];

    for (const coord of probeCoords) {
      const pruned = evaluateHeritageAgainstFeatures(coord, normalized, undefined, meta, nowDate);
      const oracle = unprunedReferenceEvaluate(coord, normalized);
      assert.equal(pruned.verdict, oracle.verdict, `Verdict mismatch at ${coord.join(',')}`);
      assert.equal(pruned.zoneId, oracle.zoneId, `Zone mismatch at ${coord.join(',')}`);
      assert.equal(pruned.distanceMeters, oracle.distanceMeters, `Distance mismatch at ${coord.join(',')}`);
    }

    // Warm-cell performance check (< 1 ms average per lookup).
    const warmFetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: rawFeatures.slice(0, 12) }), {
        status: 200,
      })) as unknown as typeof fetch;

    await evaluateHeritageLive([18.386, -33.978], undefined, { fetchImpl: warmFetch });
    const iterations = 100;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      await evaluateHeritageLive([18.386, -33.978], undefined, { fetchImpl: warmFetch });
    }
    const avgMs = (performance.now() - start) / iterations;
    assert.ok(avgMs < 1.0, `Expected warm-cell lookup < 1 ms, got ${avgMs.toFixed(3)} ms`);
  });

  it('falls back fail-soft to static boundaries on upstream errors and skips fetch for Null-Island', async () => {
    let fetchCalls = 0;
    const countingFetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: { code: 400, message: 'Bad envelope' } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    // Null-Island must return UNKNOWN_COVERAGE without invoking fetchImpl.
    const nullRes = await evaluateHeritageLive([0, 0], undefined, { fetchImpl: countingFetch });
    assert.equal(nullRes.verdict, 'UNKNOWN_COVERAGE');
    assert.equal(fetchCalls, 0, 'Invalid coordinates must not issue upstream ArcGIS queries');

    // ArcGIS HTTP 200 error payload must trigger static seed fallback.
    const fallbackRes = await evaluateHeritageLive([18.4135, -33.9210], undefined, {
      fetchImpl: countingFetch,
    });
    assert.equal(fetchCalls, 1);
    assert.equal(fallbackRes.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(fallbackRes.zoneName, 'Bo-Kaap Historic Precinct');
    assert.equal(fallbackRes.dataSource, 'cct-hpoz-static-seed');
    assert.ok(fallbackRes.liveFallbackReason && fallbackRes.liveFallbackReason.length > 0);
  });
});
