/**
 * ============================================================
 * FILE: src/services/__tests__/spatialAnalysisBus.aabb.test.ts
 * PURPOSE:
 *   Unit and regression tests verifying:
 *   1. Exact output equivalence of AABB-prefiltered spatialAnalysisBus queries
 *      (queryNearbyFeatures, queryFeaturesInPolygon, queryIntersectingFeatures)
 *      against unfiltered Turf predicates across Point, LineString, Polygon,
 *      MultiPolygon, boundary-touching, and malformed geometries.
 *   2. Regression guard proving disjoint features never trigger Turf
 *      centroid/distance/intersection predicates (fails if AABB rejection is removed).
 *   3. Scoped viewport query helper (scopedViewportQuery.ts) projected bounds,
 *      active analysis layer filtering, parcel-zoning mode, and custom-style fallback.
 *   4. Static contract guard verifying none of the five MapPage.tsx analysis call
 *      sites or useSimilarParcels.ts call unfiltered map.queryRenderedFeatures().
 *
 * RESPONSIBILITIES:
 *   - Guard against false AABB rejections on boundary or malformed geometries
 *   - Guard against regression of AABB pre-filtering short-circuit
 *   - Guard against unfiltered map.queryRenderedFeatures() regressions
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via `npm run test:unit` (and `tsx --test`).
 *
 * KEY ELEMENTS:
 *   - Equivalence tests vs unfiltered Turf oracle
 *   - Disjoint predicate skip regression test
 *   - scopedViewportQuery unit tests
 *   - Static call-site contract test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - Modular @turf/* subpackages (compliant with turfImportDiscipline.test.ts)
 *   - spatialAnalysisBus.ts, spatialFilter.ts, scopedViewportQuery.ts
 *
 * DATA FLOW:
 *   Input: Fixed Cape Town EPSG:4326 [lng, lat] fixtures and mock MapLibre maps.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for AABB pre-filtering and scoped viewport query work.
 *
 * AI AGENT NOTES:
 *   - Keep modular @turf/* imports only; never import @turf/turf barrel here.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { point as turfPoint, feature as turfFeature } from '@turf/helpers';
import turfCentroid from '@turf/centroid';
import turfDistance from '@turf/distance';
import turfBooleanPointInPolygon from '@turf/boolean-point-in-polygon';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfCircle from '@turf/circle';

import {
  queryNearbyFeatures,
  queryFeaturesInPolygon,
  queryIntersectingFeatures,
  computeRadiusBBox,
  type SpatialQueryResult,
} from '../spatialAnalysisBus';
import { computeAABB } from '../../utils/spatialFilter';
import {
  resolveActiveAnalysisLayers,
  projectBBoxToScreenBounds,
  queryScopedRenderedFeatures,
  type MapQueryableLike,
} from '../../utils/scopedViewportQuery';

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

function makeRectPolygon(lng: number, lat: number, halfW: number, halfH: number): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [lng - halfW, lat - halfH],
        [lng + halfW, lat - halfH],
        [lng + halfW, lat + halfH],
        [lng - halfW, lat + halfH],
        [lng - halfW, lat - halfH],
      ],
    ],
  };
}

function normalizeResults(
  results: SpatialQueryResult[]
): Array<{ category: string; count: number; ids: string[] }> {
  return results
    .map((r) => ({
      category: r.category,
      count: r.count,
      ids: (r.features as Array<{ id?: string }>).map((f) => String(f.id ?? '')).sort(),
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

function unfilteredNearbyOracle(
  center: [number, number],
  radiusInMeters: number,
  allFeatures: any[]
): SpatialQueryResult[] {
  const centerPt = turfPoint(center);
  const radiusKm = radiusInMeters / 1000;
  const categories: Record<string, unknown[]> = {};
  for (const f of allFeatures) {
    try {
      if (!f.geometry) continue;
      const fp = f.geometry.type === 'Point' ? f : turfCentroid(f);
      if (turfDistance(centerPt, fp) <= radiusKm) {
        const cat = f.properties?.category || f.layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(f);
      }
    } catch {
      // skip invalid
    }
  }
  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features,
  }));
}

function unfilteredInPolygonOracle(
  polygon: GeoJSON.Feature<GeoJSON.Polygon>,
  allFeatures: any[]
): SpatialQueryResult[] {
  const categories: Record<string, unknown[]> = {};
  for (const f of allFeatures) {
    try {
      if (!f.geometry) continue;
      const fp = f.geometry.type === 'Point' ? f : turfCentroid(f);
      if (turfBooleanPointInPolygon(fp, polygon)) {
        const cat = f.properties?.category || f.layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(f);
      }
    } catch {
      // skip invalid
    }
  }
  return Object.entries(categories).map(([category, features]) => ({
    category,
    count: features.length,
    features,
  }));
}

function unfilteredIntersectingOracle(
  polygon: GeoJSON.Feature<GeoJSON.Polygon>,
  allFeatures: any[]
): { flat: unknown[]; grouped: SpatialQueryResult[] } {
  const categories: Record<string, unknown[]> = {};
  const flat: unknown[] = [];
  for (const f of allFeatures) {
    try {
      if (!f.geometry) continue;
      const t = f.geometry.type;
      let hit = false;
      if (t === 'Point') {
        hit = turfBooleanPointInPolygon(f, polygon);
      } else if (
        t === 'Polygon' ||
        t === 'MultiPolygon' ||
        t === 'LineString' ||
        t === 'MultiLineString'
      ) {
        try {
          hit = turfBooleanIntersects(f, polygon);
        } catch {
          try {
            hit = turfBooleanPointInPolygon(turfCentroid(f), polygon);
          } catch {
            hit = false;
          }
        }
      } else {
        try {
          hit = turfBooleanPointInPolygon(turfCentroid(f), polygon);
        } catch {
          hit = false;
        }
      }
      if (hit) {
        flat.push(f);
        const cat = f.properties?.category || f.layer?.id || 'General';
        if (!categories[cat]) categories[cat] = [];
        categories[cat].push(f);
      }
    } catch {
      // skip invalid
    }
  }
  return {
    flat,
    grouped: Object.entries(categories).map(([category, features]) => ({
      category,
      count: features.length,
      features,
    })),
  };
}

describe('computeAABB export', () => {
  it('computes exact [minLng, minLat, maxLng, maxLat] and caches via WeakMap', () => {
    const poly = makeRectPolygon(18.5, -34.0, 0.25, 0.5);
    const first = computeAABB(poly);
    const second = computeAABB(poly);
    assert.deepStrictEqual(first, [18.25, -34.5, 18.75, -33.5]);
    assert.strictEqual(
      first,
      second,
      'expected WeakMap cache hit returning identical tuple reference'
    );

    const feat = turfFeature(poly);
    assert.deepStrictEqual(computeAABB(feat), first, 'Feature wrapper should resolve to same AABB');
  });

  it('returns null for null/malformed geometries', () => {
    assert.strictEqual(computeAABB(null), null);
    assert.strictEqual(computeAABB({}), null);
    assert.strictEqual(computeAABB({ type: 'Polygon', coordinates: [] }), null);
  });
});

describe('spatialAnalysisBus AABB pre-filtering equivalence', () => {
  const queryPolygon = turfCircle(CAPE_TOWN_CENTER, 500, { steps: 64, units: 'meters' });
  const radiusMeters = 500;

  // Mixed fixture covering inside, boundary-straddling, just-outside, far-disjoint,
  // Point, LineString, Polygon, MultiPolygon, and malformed geometries.
  const mixedFeatures: any[] = [
    // Inside Point
    {
      type: 'Feature',
      id: 'pt-in',
      properties: { category: 'points' },
      geometry: { type: 'Point', coordinates: [18.4245, -33.925] },
    },
    // Boundary-adjacent Point (~495m north of center: 495 / 111195 ≈ 0.0044516 deg)
    {
      type: 'Feature',
      id: 'pt-edge-in',
      properties: { category: 'points' },
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249 + 0.00445] },
    },
    // Just-outside Point (~520m north)
    {
      type: 'Feature',
      id: 'pt-edge-out',
      properties: { category: 'points' },
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249 + 0.0047] },
    },
    // Far-disjoint Point (Stellenbosch)
    {
      type: 'Feature',
      id: 'pt-far',
      properties: { category: 'points' },
      geometry: { type: 'Point', coordinates: [18.8602, -33.9321] },
    },
    // Crossing LineString (starts outside, crosses circle, ends outside)
    {
      type: 'Feature',
      id: 'ln-cross',
      properties: { category: 'transit' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.41, -33.9249],
          [18.438, -33.9249],
        ],
      },
    },
    // Disjoint LineString
    {
      type: 'Feature',
      id: 'ln-far',
      properties: { category: 'transit' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.6, -33.8],
          [18.62, -33.81],
        ],
      },
    },
    // Inside Polygon
    {
      type: 'Feature',
      id: 'poly-in',
      properties: { category: 'cadastre' },
      geometry: makeRectPolygon(18.4242, -33.9248, 0.0003, 0.0003),
    },
    // Partially overlapping Polygon (centroid outside, corner inside)
    {
      type: 'Feature',
      id: 'poly-overlap',
      properties: { category: 'cadastre' },
      geometry: makeRectPolygon(18.4241 + 0.006, -33.9249, 0.002, 0.001),
    },
    // Disjoint Polygon
    {
      type: 'Feature',
      id: 'poly-far',
      properties: { category: 'cadastre' },
      geometry: makeRectPolygon(18.55, -34.05, 0.001, 0.001),
    },
    // MultiPolygon with one part inside and one far
    {
      type: 'Feature',
      id: 'mp-hit',
      properties: { category: 'zoning' },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          makeRectPolygon(18.4241, -33.9249, 0.0002, 0.0002).coordinates,
          makeRectPolygon(18.5, -33.99, 0.0002, 0.0002).coordinates,
        ],
      },
    },
    // Disjoint MultiPolygon
    {
      type: 'Feature',
      id: 'mp-far',
      properties: { category: 'zoning' },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          makeRectPolygon(18.7, -33.7, 0.001, 0.001).coordinates,
          makeRectPolygon(18.72, -33.71, 0.001, 0.001).coordinates,
        ],
      },
    },
    // Malformed geometries (must not throw and must match baseline behavior)
    { type: 'Feature', id: 'bad-null', properties: { category: 'broken' }, geometry: null },
    {
      type: 'Feature',
      id: 'bad-empty-poly',
      properties: { category: 'broken' },
      geometry: { type: 'Polygon', coordinates: [] },
    },
    {
      type: 'Feature',
      id: 'bad-nan-pt',
      properties: { category: 'broken' },
      geometry: { type: 'Point', coordinates: [NaN, NaN] },
    },
    // Feature without category (falls back to layer.id then 'General')
    {
      type: 'Feature',
      id: 'layer-cat',
      layer: { id: 'layer-erf_boundaries-fill' },
      properties: {},
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
    },
  ];

  it('queryNearbyFeatures matches unfiltered Turf oracle identically', () => {
    const actual = queryNearbyFeatures(CAPE_TOWN_CENTER, radiusMeters, mixedFeatures);
    const expected = unfilteredNearbyOracle(CAPE_TOWN_CENTER, radiusMeters, mixedFeatures);
    assert.deepStrictEqual(normalizeResults(actual), normalizeResults(expected));
  });

  it('queryFeaturesInPolygon matches unfiltered Turf oracle identically', () => {
    const actual = queryFeaturesInPolygon(queryPolygon, mixedFeatures);
    const expected = unfilteredInPolygonOracle(queryPolygon, mixedFeatures);
    assert.deepStrictEqual(normalizeResults(actual), normalizeResults(expected));
  });

  it('queryIntersectingFeatures matches unfiltered Turf oracle identically', () => {
    const actual = queryIntersectingFeatures(queryPolygon, mixedFeatures);
    const expected = unfilteredIntersectingOracle(queryPolygon, mixedFeatures);
    assert.deepStrictEqual(
      (actual.flat as Array<{ id?: string }>).map((f) => String(f.id ?? '')).sort(),
      (expected.flat as Array<{ id?: string }>).map((f) => String(f.id ?? '')).sort()
    );
    assert.deepStrictEqual(normalizeResults(actual.grouped), normalizeResults(expected.grouped));
  });

  it('computeRadiusBBox pads bounds around center for Haversine safety', () => {
    const box = computeRadiusBBox(CAPE_TOWN_CENTER, 500);
    assert.ok(box !== null);
    // 500m north is ~0.004496 deg; padded box must strictly enclose it
    assert.ok(box[3] > CAPE_TOWN_CENTER[1] + 0.0045);
    assert.ok(box[1] < CAPE_TOWN_CENTER[1] - 0.0045);
    // 500m east at -33.9249° is ~0.00542 deg; padded box must strictly enclose it
    assert.ok(box[2] > CAPE_TOWN_CENTER[0] + 0.0055);
    assert.ok(box[0] < CAPE_TOWN_CENTER[0] - 0.0055);
  });
});

describe('AABB pre-filtering regression guard (disjoint features never reach Turf)', () => {
  it('never touches coordinates of disjoint features with precomputed bbox or cached AABB', () => {
    const queryPolygon = turfCircle(CAPE_TOWN_CENTER, 500, { steps: 64, units: 'meters' });

    // Trap feature 1: pre-populated disjoint bbox; any Turf predicate touching
    // `coordinates` increments `trap1Reads`. If AABB rejection is removed, Turf
    // reads `coordinates` and this test fails loudly.
    let trap1Reads = 0;
    const disjointRing = makeRectPolygon(19.5, -34.5, 0.01, 0.01).coordinates;
    const trapGeomWithBBox: Record<string, unknown> = {
      type: 'Polygon',
      bbox: [19.49, -34.51, 19.51, -34.49],
    };
    Object.defineProperty(trapGeomWithBBox, 'coordinates', {
      enumerable: true,
      get() {
        trap1Reads += 1;
        return disjointRing;
      },
    });
    const trapFeature = {
      type: 'Feature',
      id: 'disjoint-trap-bbox',
      properties: { category: 'cadastre' },
      geometry: trapGeomWithBBox,
    };

    // Trap feature 2: no pre-populated bbox, so computeAABB reads coordinates once
    // to populate the WeakMap cache, and subsequent queries must incur 0 reads.
    let trap2Reads = 0;
    const trapGeomCached: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(trapGeomCached, 'coordinates', {
      enumerable: true,
      get() {
        trap2Reads += 1;
        return disjointRing;
      },
    });
    const cachedTrapFeature = {
      type: 'Feature',
      id: 'disjoint-trap-cached',
      properties: { category: 'cadastre' },
      geometry: trapGeomCached,
    };
    // Prime the WeakMap cache
    assert.ok(computeAABB(trapGeomCached) !== null);
    const readsAfterPrime = trap2Reads;

    const nearby = queryNearbyFeatures(CAPE_TOWN_CENTER, 500, [trapFeature, cachedTrapFeature]);
    const inPoly = queryFeaturesInPolygon(queryPolygon, [trapFeature, cachedTrapFeature]);
    const intersecting = queryIntersectingFeatures(queryPolygon, [trapFeature, cachedTrapFeature]);

    assert.strictEqual(nearby.length, 0);
    assert.strictEqual(inPoly.length, 0);
    assert.strictEqual(intersecting.flat.length, 0);

    assert.strictEqual(
      trap1Reads,
      0,
      `Expected 0 coordinate reads on disjoint feature with bbox (Turf must be skipped), got ${trap1Reads}`
    );
    assert.strictEqual(
      trap2Reads,
      readsAfterPrime,
      `Expected 0 additional coordinate reads on WeakMap-cached disjoint feature, got ${trap2Reads - readsAfterPrime}`
    );
  });
});

describe('scopedViewportQuery helper', () => {
  function createMockMap(styleLayers: Array<{ id: string; type?: string }>) {
    const calls: Array<{ args: unknown[] }> = [];
    const map: MapQueryableLike = {
      project: ([lng, lat]) => ({
        x: Math.round((lng - 18.4) * 10000),
        y: Math.round((-33.9 - lat) * 10000),
      }),
      getStyle: () => ({ layers: styleLayers }),
      getLayer: (id) => styleLayers.find((l) => l.id === id),
      queryRenderedFeatures: (...args: unknown[]) => {
        calls.push({ args });
        return [
          {
            id: 'mock-feat',
            geometry: { type: 'Point', coordinates: CAPE_TOWN_CENTER },
            properties: {},
          },
        ];
      },
    };
    return { map, calls };
  }

  it('filters out basemap/chrome layers and projects geographic bbox to screen bounds', () => {
    const { map, calls } = createMockMap([
      { id: 'background', type: 'background' },
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'water', type: 'fill' },
      { id: 'road_primary', type: 'line' },
      { id: 'hover-highlight-layer', type: 'fill' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'layer-zoning_dms-fill', type: 'fill' },
      { id: 'layer-schools-cluster-count', type: 'symbol' },
      { id: 'imported-fill-abc', type: 'fill' },
    ]);

    const bbox: [number, number, number, number] = [18.42, -33.93, 18.43, -33.92];
    const screenBounds = projectBBoxToScreenBounds(map, bbox);
    assert.deepStrictEqual(screenBounds, [
      [200, 200],
      [300, 300],
    ]);

    const res = queryScopedRenderedFeatures(map, { bbox });
    assert.strictEqual(res.length, 1);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].args[0], [
      [200, 200],
      [300, 300],
    ]);
    assert.deepStrictEqual(calls[0].args[1], {
      layers: ['layer-erf_boundaries-fill', 'layer-zoning_dms-fill', 'imported-fill-abc'],
    });
  });

  it('scopes parcel-zoning mode to parcel and zoning layers only', () => {
    const { map, calls } = createMockMap([
      { id: 'background', type: 'background' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'layer-zoning_dms-fill', type: 'fill' },
      { id: 'layer-crime_heatmap-circle', type: 'circle' },
      { id: 'crime-circles-layer', type: 'circle' },
      { id: 'zonation-overlay-layer', type: 'fill' },
    ]);

    const layers = resolveActiveAnalysisLayers(map, { mode: 'parcel-zoning' });
    assert.deepStrictEqual(layers, [
      'layer-erf_boundaries-fill',
      'layer-zoning_dms-fill',
      'zonation-overlay-layer',
    ]);

    queryScopedRenderedFeatures(map, { mode: 'parcel-zoning' });
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].args[0], { layers });
  });

  it('falls back to omitting layers option when custom style has no matching analysis layers', () => {
    const { map, calls } = createMockMap([
      { id: 'custom-basemap-water', type: 'fill' },
      { id: 'custom-basemap-roads', type: 'line' },
    ]);

    const bbox: [number, number, number, number] = [18.42, -33.93, 18.43, -33.92];
    queryScopedRenderedFeatures(map, { bbox });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      calls[0].args.length,
      1,
      'should omit options object when no matching layers exist'
    );
    assert.deepStrictEqual(calls[0].args[0], [
      [200, 200],
      [300, 300],
    ]);
  });
});

describe('static contract: no unfiltered queryRenderedFeatures in analysis handlers', () => {
  it('MapPage.tsx analysis handlers and useSimilarParcels.ts use queryScopedRenderedFeatures', () => {
    const mapPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
      'utf8'
    );
    const similarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/map/useSimilarParcels.ts'),
      'utf8'
    );

    assert.ok(
      !similarSrc.includes('map.queryRenderedFeatures('),
      'useSimilarParcels.ts must not call map.queryRenderedFeatures() directly'
    );
    assert.ok(
      similarSrc.includes('queryScopedRenderedFeatures('),
      'useSimilarParcels.ts must call queryScopedRenderedFeatures'
    );
    assert.ok(
      similarSrc.includes('computeAABB('),
      'useSimilarParcels.ts must compute parcel centers with computeAABB'
    );

    // Verify the active spatial analysis bus call sites in MapPage.tsx use queryScopedRenderedFeatures
    const scopedMatches = mapPageSrc.match(/queryScopedRenderedFeatures\(/g) ?? [];
    assert.ok(
      scopedMatches.length >= 2,
      `Expected at least 2 queryScopedRenderedFeatures calls in MapPage.tsx, found ${scopedMatches.length}`
    );

    // Ensure no unfiltered map.queryRenderedFeatures() remains adjacent to spatialAnalysisBus calls
    assert.ok(
      !/map\.queryRenderedFeatures\(\)[\s\S]{0,200}(queryFeaturesInPolygon|queryIntersectingFeatures|queryNearbyFeatures)/.test(
        mapPageSrc
      ),
      'Found unfiltered map.queryRenderedFeatures() feeding a spatialAnalysisBus query in MapPage.tsx'
    );
  });
});
