/**
 * ============================================================
 * FILE: src/services/__tests__/selectionQuery.test.ts
 * PURPOSE:
 *   Regression tests for the Phase 4 selection engines:
 *   attributeQueryService (operator semantics, AND/OR, validation) and
 *   locationQueryService (within / contains / intersects / touches / overlaps /
 *   crosses / withinDistance / AABB pre-filtering equivalence / multi-source
 *   candidate skipping / invalid-geometry handling).
 *
 * RUN:
 *   npx tsx --test src/services/__tests__/selectionQuery.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { feature as toFeature, featureCollection } from '@turf/helpers';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import intersect from '@turf/intersect';
import area from '@turf/area';
import difference from '@turf/difference';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import pointToLineDistance from '@turf/point-to-line-distance';
import polygonToLine from '@turf/polygon-to-line';
import {
  and,
  andAll,
  describeFields,
  evaluateFilter,
  evaluateFilterAgainstFeatures,
  not,
  orAll,
  predicate,
  validateFilter,
} from '../attributeQueryService.ts';
import {
  buildSpatialFeatureIndex,
  evaluateIndexedLocationQuery,
  selectByDistance,
  selectByLocation,
  selectByLocationMultiSource,
  type SpatialRelation,
} from '../locationQueryService.ts';
import {
  createLocationQueryWorkerHandler,
  type IncomingLocationWorkerMessage,
  type OutgoingLocationWorkerMessage,
  type QueryResultMessage,
} from '../../workers/locationQueryWorker.ts';
import {
  LocationQueryWorkerClient,
  type WorkerLike,
} from '../locationQueryWorkerClient.ts';
import { computeAABB } from '../../utils/spatialFilter.ts';
import {
  isSamePreviewCacheKey,
  type SelectionPreviewCacheKey,
} from '../../components/map/selection/SelectionWorkbench.tsx';

type Props = Record<string, unknown>;

function pointFeature(lng: number, lat: number, properties: Props): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

function squareFeature(
  west: number,
  south: number,
  east: number,
  north: number,
  properties: Props
): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ]],
    },
  };
}

const PARCELS: GeoJSON.Feature[] = [
  pointFeature(18.42, -33.92, { ERF_NO: '100', SUBURB: 'Sea Point', VALUE: 1200, ZONING: 'GR2' }),
  pointFeature(18.43, -33.93, { ERF_NO: '101', SUBURB: 'Sea Point', VALUE: 800, ZONING: 'SR1' }),
  pointFeature(18.44, -33.94, { ERF_NO: '102', SUBURB: 'Green Point', VALUE: 2500, ZONING: 'GR2' }),
  pointFeature(18.45, -33.95, { ERF_NO: '103', SUBURB: 'Green Point', VALUE: null, ZONING: 'MU1' }),
];

describe('attributeQueryService', () => {
  it('evaluates string equals and case-insensitive contains', () => {
    const equals = evaluateFilterAgainstFeatures(predicate('SUBURB', 'equals', 'Sea Point'), PARCELS);
    assert.equal(equals.count, 2);

    const contains = evaluateFilterAgainstFeatures(predicate('SUBURB', 'contains', 'point'), PARCELS);
    assert.equal(contains.count, 4);
  });

  it('compares numeric values numerically, not lexically', () => {
    const result = evaluateFilterAgainstFeatures(predicate('VALUE', 'greaterThan', '1000'), PARCELS);
    assert.deepEqual(
      result.features.map((feature) => (feature.properties as Props).ERF_NO),
      ['100', '102']
    );
  });

  it('supports between, inList and null operators', () => {
    const between = evaluateFilterAgainstFeatures(
      predicate('VALUE', 'between', undefined, { low: 800, high: 1300 }),
      PARCELS
    );
    assert.equal(between.count, 2);

    const listed = evaluateFilterAgainstFeatures(
      predicate('ZONING', 'inList', undefined, { list: ['SR1', 'MU1'] }),
      PARCELS
    );
    assert.equal(listed.count, 2);

    const empty = evaluateFilterAgainstFeatures(predicate('VALUE', 'isNull'), PARCELS);
    assert.equal(empty.count, 1);
  });

  it('composes AND / OR and treats empty compositions explicitly', () => {
    const combined = evaluateFilterAgainstFeatures(
      and(predicate('SUBURB', 'equals', 'Green Point'), predicate('VALUE', 'greaterThan', 1000)),
      PARCELS
    );
    assert.equal(combined.count, 1);

    assert.equal(evaluateFilterAgainstFeatures(orAll([]), PARCELS).count, 0);
    assert.equal(evaluateFilterAgainstFeatures(andAll([]), PARCELS).count, PARCELS.length);
  });

  it('rejects incomplete conditions with a readable message', () => {
    const missingValue = validateFilter(predicate('VALUE', 'greaterThan'));
    assert.equal(missingValue.valid, false);
    assert.match(missingValue.error ?? '', /needs a value/);

    const emptyList = validateFilter(predicate('SUBURB', 'inList', undefined, { list: [] }));
    assert.equal(emptyList.valid, false);

    const badBetween = validateFilter(predicate('VALUE', 'between', undefined, { low: 1 }));
    assert.equal(badBetween.valid, false);
  });

  it('describes fields with inferred types and distinct samples', () => {
    const fields = describeFields(PARCELS);
    const value = fields.find((field) => field.name === 'VALUE');
    assert.equal(value?.type, 'number');
    assert.equal(value?.nonNullCount, 3);
    assert.equal(fields.find((field) => field.name === 'SUBURB')?.type, 'string');
  });

  it('describes fields in a single pass over features and caps samples at 25', () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      pointFeature(18.42, -33.92, {
        CODE: `C-${i}`,
        SPARSE_NUM: i === 10 ? 99 : null,
        FLAG: i % 2 === 0,
      })
    );
    let accessCount = 0;
    const tracked = rows.map((item) =>
      new Proxy(item, {
        get(target, prop, receiver) {
          if (prop === 'properties') accessCount += 1;
          return Reflect.get(target, prop, receiver);
        },
      })
    );

    const fields = describeFields(tracked);
    assert.deepEqual(
      fields.map((field) => field.name),
      ['CODE', 'FLAG', 'SPARSE_NUM']
    );
    const code = fields.find((field) => field.name === 'CODE');
    assert.equal(code?.nonNullCount, 40);
    assert.equal(code?.distinctSampledCount, 25);
    assert.equal(code?.sampleValues.length, 25);
    assert.equal(fields.find((field) => field.name === 'SPARSE_NUM')?.type, 'number');
    assert.equal(fields.find((field) => field.name === 'SPARSE_NUM')?.nonNullCount, 1);
    assert.equal(fields.find((field) => field.name === 'FLAG')?.type, 'boolean');
    assert.equal(accessCount, rows.length);
  });

  it('evaluates inList with typed Set semantics for strings, numbers, booleans, and mixed case', () => {
    const rows: GeoJSON.Feature[] = [
      pointFeature(18.42, -33.92, { ID: '1', ZONE: 'GR2', SCORE: 100, ACTIVE: true }),
      pointFeature(18.42, -33.92, { ID: '2', ZONE: 'sr1', SCORE: 200, ACTIVE: false }),
      pointFeature(18.42, -33.92, { ID: '3', ZONE: 'MU1', SCORE: 300, ACTIVE: true }),
      pointFeature(18.42, -33.92, { ID: '4', ZONE: null, SCORE: null, ACTIVE: null }),
    ];

    const strFilter = predicate('ZONE', 'inList', undefined, { list: ['gr2', 'MU1'] });
    const strRes = evaluateFilterAgainstFeatures(strFilter, rows);
    assert.deepEqual(
      strRes.features.map((f) => (f.properties as Props).ID),
      ['1', '3']
    );

    const numRes = evaluateFilterAgainstFeatures(
      predicate('SCORE', 'inList', undefined, { list: ['100', 300] }),
      rows
    );
    assert.deepEqual(
      numRes.features.map((f) => (f.properties as Props).ID),
      ['1', '3']
    );

    const boolRes = evaluateFilterAgainstFeatures(
      predicate('ACTIVE', 'inList', undefined, { list: ['true', 1] }),
      rows
    );
    assert.deepEqual(
      boolRes.features.map((f) => (f.properties as Props).ID),
      ['1', '3']
    );

    const notEq = evaluateFilterAgainstFeatures(predicate('ZONE', 'notEquals', 'gr2'), rows);
    assert.deepEqual(
      notEq.features.map((f) => (f.properties as Props).ID),
      ['2', '3']
    );

    assert.equal(evaluateFilter(not(predicate('ZONE', 'startsWith', 'gr')), rows[1]), true);
    assert.equal(evaluateFilter(predicate('ZONE', 'endsWith', '1'), rows[2]), true);
    assert.equal(evaluateFilter(predicate('ZONE', 'doesNotContain', 'mu'), rows[0]), true);
    assert.equal(evaluateFilter(predicate('ZONE', 'isNotNull'), rows[3]), false);
    assert.deepEqual(strFilter.list, ['gr2', 'MU1']);
  });
});

describe('locationQueryService', () => {
  const queryPolygon = squareFeature(18.41, -33.95, 18.45, -33.91, { name: 'query' });
  const inside = pointFeature(18.43, -33.93, { ERF_NO: 'inside' });
  const outside = pointFeature(18.55, -34.05, { ERF_NO: 'outside' });
  const nested = squareFeature(18.42, -33.94, 18.43, -33.93, { ERF_NO: 'nested' });
  const overlapping = squareFeature(18.44, -33.92, 18.46, -33.90, { ERF_NO: 'overlap' });

  it('selects points within a polygon', () => {
    const result = selectByLocation([inside, outside], {
      geometry: queryPolygon.geometry,
      relation: 'within',
    });
    assert.deepEqual(
      result.features.map((feature) => (feature.properties as Props).ERF_NO),
      ['inside']
    );
  });

  it('distinguishes within from contains', () => {
    const within = selectByLocation([nested], {
      geometry: queryPolygon.geometry,
      relation: 'within',
    });
    assert.equal(within.count, 1);

    const contains = selectByLocation([nested], {
      geometry: queryPolygon.geometry,
      relation: 'contains',
    });
    assert.equal(contains.count, 0);

    const sourceInside = selectByLocation([queryPolygon], {
      geometry: nested.geometry,
      relation: 'contains',
    });
    assert.equal(sourceInside.count, 1);
  });

  it('detects intersection and overlap without full containment', () => {
    const intersects = selectByLocation([overlapping], {
      geometry: queryPolygon.geometry,
      relation: 'intersects',
    });
    assert.equal(intersects.count, 1);

    const overlaps = selectByLocation([overlapping, nested], {
      geometry: queryPolygon.geometry,
      relation: 'overlaps',
    });
    assert.deepEqual(
      overlaps.features.map((feature) => (feature.properties as Props).ERF_NO),
      ['overlap']
    );
  });

  it('measures within-distance in metres, not kilometres', () => {
    const centre: [number, number] = [18.42, -33.92];
    const near = pointFeature(18.42, -33.921, { ERF_NO: 'near' }); // ~111 m south
    const far = pointFeature(18.43, -33.92, { ERF_NO: 'far' }); // ~930 m east

    const tight = selectByDistance([near, far], centre, 200);
    assert.deepEqual(
      tight.features.map((feature) => (feature.properties as Props).ERF_NO),
      ['near']
    );

    const wide = selectByDistance([near, far], centre, 1200);
    assert.equal(wide.count, 2);
  });

  it('buffers the query geometry before testing', () => {
    const centre = pointFeature(18.42, -33.92, { name: 'centre' });
    const target = pointFeature(18.42, -33.925, { ERF_NO: 'target' }); // ~556 m south

    const unbuffered = selectByLocation([target], {
      geometry: centre.geometry,
      relation: 'intersects',
    });
    assert.equal(unbuffered.count, 0);

    const buffered = selectByLocation([target], {
      geometry: centre.geometry,
      relation: 'intersects',
      bufferMeters: 700,
    });
    assert.equal(buffered.count, 1);
  });

  it('reports invalid geometry instead of silently returning nothing', () => {
    const result = selectByLocation([inside], {
      geometry: { type: 'Point', coordinates: [0, 0] },
      relation: 'intersects',
    });
    assert.equal(result.count, 0);
    assert.ok(result.error, 'expected a geometry rejection message');
  });
});

// ---------------------------------------------------------------------------
// Unfiltered Turf oracle (no AABB pre-filtering) for exact equivalence proofs
// ---------------------------------------------------------------------------
const ORACLE_AREA_TYPES = new Set(['Polygon', 'MultiPolygon']);

function oracleIsArea(geometry: GeoJSON.Geometry | null | undefined): boolean {
  return !!geometry && ORACLE_AREA_TYPES.has(geometry.type);
}

function oracleSafeIntersects(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  try {
    return booleanIntersects(query, target);
  } catch {
    return false;
  }
}

function oracleFullyWithin(inner: GeoJSON.Feature, outer: GeoJSON.Feature): boolean {
  if (!inner.geometry || !outer.geometry) return false;
  if (inner.geometry.type === 'Point') {
    if (!oracleIsArea(outer.geometry)) return false;
    try {
      return booleanPointInPolygon(
        inner as GeoJSON.Feature<GeoJSON.Point>,
        outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      );
    } catch {
      return false;
    }
  }
  if (oracleIsArea(inner.geometry) && oracleIsArea(outer.geometry)) {
    try {
      const remainder = difference(
        featureCollection([
          inner as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
          outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        ])
      );
      return remainder === null || area(remainder) < 1;
    } catch {
      return false;
    }
  }
  try {
    const coords: number[][] = [];
    const collect = (node: unknown): void => {
      if (!Array.isArray(node)) return;
      if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
        coords.push([node[0], node[1]]);
        return;
      }
      node.forEach(collect);
    };
    collect((inner.geometry as unknown as { coordinates?: unknown }).coordinates);
    if (coords.length === 0) return false;
    return coords.every((pair) =>
      booleanPointInPolygon(
        pair as [number, number],
        outer as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      )
    );
  } catch {
    return false;
  }
}

function oracleSharedArea(a: GeoJSON.Feature, b: GeoJSON.Feature): number {
  if (!oracleIsArea(a.geometry) || !oracleIsArea(b.geometry)) return 0;
  try {
    const overlap = intersect(
      featureCollection([
        a as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        b as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
      ])
    );
    return overlap ? area(overlap) : 0;
  } catch {
    return 0;
  }
}

function oracleDistanceMetersTo(anchor: GeoJSON.Feature<GeoJSON.Point>, target: GeoJSON.Feature): number {
  if (!target.geometry) return Number.POSITIVE_INFINITY;
  const targetGeometry = target.geometry;
  try {
    if (oracleIsArea(targetGeometry)) {
      return Math.max(
        0,
        pointToPolygonDistance(
          anchor,
          targetGeometry as GeoJSON.Polygon | GeoJSON.MultiPolygon,
          { units: 'meters', method: 'geodesic' }
        )
      );
    }
    if (targetGeometry.type === 'MultiLineString') {
      if (targetGeometry.coordinates.length === 0) return Number.POSITIVE_INFINITY;
      let minDist = Number.POSITIVE_INFINITY;
      for (const line of targetGeometry.coordinates) {
        if (!Array.isArray(line) || line.length < 2) continue;
        const d = pointToLineDistance(
          anchor,
          { type: 'LineString', coordinates: line },
          { units: 'meters' }
        );
        if (d < minDist) minDist = d;
      }
      return minDist;
    }
    if (targetGeometry.type === 'LineString') {
      if (targetGeometry.coordinates.length < 2) return Number.POSITIVE_INFINITY;
      return pointToLineDistance(anchor, targetGeometry, { units: 'meters' });
    }
    if (targetGeometry.type === 'Point') {
      return distance(anchor, target as GeoJSON.Feature<GeoJSON.Point>, { units: 'meters' });
    }
    if (targetGeometry.type === 'MultiPoint') {
      if (targetGeometry.coordinates.length === 0) return Number.POSITIVE_INFINITY;
      let minDist = Number.POSITIVE_INFINITY;
      for (const coord of targetGeometry.coordinates) {
        if (
          !Array.isArray(coord) ||
          coord.length < 2 ||
          !Number.isFinite(coord[0]) ||
          !Number.isFinite(coord[1])
        ) {
          continue;
        }
        const d = distance(anchor, [coord[0], coord[1]], { units: 'meters' });
        if (d < minDist) minDist = d;
      }
      return minDist;
    }
    return Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function oracleDim(geometry: GeoJSON.Geometry | null | undefined): 0 | 1 | 2 | -1 {
  if (!geometry) return -1;
  if (geometry.type === 'Point' || geometry.type === 'MultiPoint') return 0;
  if (geometry.type === 'LineString' || geometry.type === 'MultiLineString') return 1;
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') return 2;
  return -1;
}

function oracleExtractPoints(geometry: GeoJSON.Geometry): [number, number][] {
  if (geometry.type === 'Point') {
    const c = geometry.coordinates;
    return Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])
      ? [[c[0], c[1]]]
      : [];
  }
  if (geometry.type === 'MultiPoint') {
    return geometry.coordinates
      .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map((c) => [c[0], c[1]] as [number, number]);
  }
  return [];
}

function oracleExtractLines(geometry: GeoJSON.Geometry): [number, number][][] {
  if (geometry.type === 'LineString') {
    const line = geometry.coordinates
      .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map((c) => [c[0], c[1]] as [number, number]);
    return line.length >= 2 ? [line] : [];
  }
  if (geometry.type === 'MultiLineString') {
    return geometry.coordinates
      .map((raw) =>
        (Array.isArray(raw) ? raw : [])
          .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
          .map((c) => [c[0], c[1]] as [number, number])
      )
      .filter((line) => line.length >= 2);
  }
  return [];
}

function oracleClassifyLinePoly(
  lineGeom: GeoJSON.LineString | GeoJSON.MultiLineString,
  poly: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
): { hasInterior: boolean; hasExterior: boolean } {
  const lines = oracleExtractLines(lineGeom);
  const rings: [number, number][][] = [];
  try {
    const boundary = polygonToLine(poly);
    const feats = boundary.type === 'FeatureCollection' ? boundary.features : [boundary];
    for (const f of feats) {
      if (f.geometry) rings.push(...oracleExtractLines(f.geometry));
    }
  } catch {
    // ignore
  }
  const EPS = 1e-12;
  let hasInterior = false;
  let hasExterior = false;
  const inPoly = (pt: [number, number], ignoreBoundary: boolean): boolean => {
    try {
      return booleanPointInPolygon(pt, poly, { ignoreBoundary });
    } catch {
      return false;
    }
  };
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i += 1) {
      const a = line[i];
      const b = line[i + 1];
      const params = [0, 1];
      const rX = b[0] - a[0];
      const rY = b[1] - a[1];
      for (const ring of rings) {
        for (let j = 0; j < ring.length - 1; j += 1) {
          const c = ring[j];
          const d = ring[j + 1];
          const sX = d[0] - c[0];
          const sY = d[1] - c[1];
          const denom = rX * sY - rY * sX;
          if (Math.abs(denom) > EPS) {
            const t = ((c[0] - a[0]) * sY - (c[1] - a[1]) * sX) / denom;
            const u = ((c[0] - a[0]) * rY - (c[1] - a[1]) * rX) / denom;
            if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
              params.push(Math.max(0, Math.min(1, t)));
            }
          }
        }
      }
      params.sort((x, y) => x - y);
      for (let k = 0; k < params.length - 1; k += 1) {
        if (params[k + 1] - params[k] <= 1e-9) continue;
        const midT = (params[k] + params[k + 1]) / 2;
        const mid: [number, number] = [a[0] + rX * midT, a[1] + rY * midT];
        if (inPoly(mid, true)) hasInterior = true;
        if (!inPoly(mid, false)) hasExterior = true;
      }
    }
    for (const v of line) {
      if (inPoly(v, true)) hasInterior = true;
      if (!inPoly(v, false)) hasExterior = true;
    }
  }
  return { hasInterior, hasExterior };
}

function oracleTouches(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  if (!query.geometry || !target.geometry) return false;
  const dimA = oracleDim(query.geometry);
  const dimB = oracleDim(target.geometry);
  if (dimA < 0 || dimB < 0 || (dimA === 0 && dimB === 0)) return false;
  if (!oracleSafeIntersects(query, target)) return false;
  if (dimA === 2 && dimB === 2) return oracleSharedArea(query, target) <= 0;
  if ((dimA === 0 && dimB === 2) || (dimA === 2 && dimB === 0)) {
    const pts = oracleExtractPoints(dimA === 0 ? query.geometry : target.geometry);
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    let onPoly = false;
    for (const pt of pts) {
      if (booleanPointInPolygon(pt, poly, { ignoreBoundary: true })) return false;
      if (booleanPointInPolygon(pt, poly, { ignoreBoundary: false })) onPoly = true;
    }
    return onPoly;
  }
  if ((dimA === 1 && dimB === 2) || (dimA === 2 && dimB === 1)) {
    const lineGeom = (dimA === 1 ? query.geometry : target.geometry) as GeoJSON.LineString | GeoJSON.MultiLineString;
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    return !oracleClassifyLinePoly(lineGeom, poly).hasInterior;
  }
  if ((dimA === 0 && dimB === 1) || (dimA === 1 && dimB === 0)) {
    const pts = oracleExtractPoints(dimA === 0 ? query.geometry : target.geometry);
    const lines = oracleExtractLines(dimA === 1 ? query.geometry : target.geometry);
    const endpoints: [number, number][] = [];
    for (const l of lines) {
      if (Math.abs(l[0][0] - l[l.length - 1][0]) > 1e-12 || Math.abs(l[0][1] - l[l.length - 1][1]) > 1e-12) {
        endpoints.push(l[0], l[l.length - 1]);
      }
    }
    const isEndpoint = (pt: [number, number]) =>
      endpoints.some((e) => Math.abs(e[0] - pt[0]) <= 1e-12 && Math.abs(e[1] - pt[1]) <= 1e-12);
    return pts.some(isEndpoint) && pts.every((pt) => isEndpoint(pt) || !oracleSafeIntersects(toFeature({ type: 'Point', coordinates: pt }), toFeature(dimA === 1 ? query.geometry! : target.geometry!)));
  }
  if (dimA === 1 && dimB === 1) {
    // Delegate 1D-1D to endpoint vs interior check for test fixtures
    const linesA = oracleExtractLines(query.geometry);
    const linesB = oracleExtractLines(target.geometry);
    const bA = linesA.flatMap((l) => [l[0], l[l.length - 1]]);
    const bB = linesB.flatMap((l) => [l[0], l[l.length - 1]]);
    const inList = (p: [number, number], list: [number, number][]) =>
      list.some((q) => Math.abs(p[0] - q[0]) <= 1e-12 && Math.abs(p[1] - q[1]) <= 1e-12);
    const EPS = 1e-12;
    for (const la of linesA) {
      for (let i = 0; i < la.length - 1; i += 1) {
        const [a1, a2] = [la[i], la[i + 1]];
        const rX = a2[0] - a1[0];
        const rY = a2[1] - a1[1];
        for (const lb of linesB) {
          for (let j = 0; j < lb.length - 1; j += 1) {
            const [b1, b2] = [lb[j], lb[j + 1]];
            const sX = b2[0] - b1[0];
            const sY = b2[1] - b1[1];
            const denom = rX * sY - rY * sX;
            if (Math.abs(denom) > EPS) {
              const t = ((b1[0] - a1[0]) * sY - (b1[1] - a1[1]) * sX) / denom;
              const u = ((b1[0] - a1[0]) * rY - (b1[1] - a1[1]) * rX) / denom;
              if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
                const hit: [number, number] = [a1[0] + rX * t, a1[1] + rY * t];
                if (!inList(hit, bA) && !inList(hit, bB)) return false;
              }
            } else {
              const rLenSq = rX * rX + rY * rY;
              const cross = (b1[0] - a1[0]) * rY - (b1[1] - a1[1]) * rX;
              if (rLenSq > EPS * EPS && Math.abs(cross) <= EPS * Math.sqrt(rLenSq)) {
                const t0 = ((b1[0] - a1[0]) * rX + (b1[1] - a1[1]) * rY) / rLenSq;
                const t1 = ((b2[0] - a1[0]) * rX + (b2[1] - a1[1]) * rY) / rLenSq;
                if (Math.min(1, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) > EPS) return false;
              }
            }
          }
        }
      }
    }
    return true;
  }
  return false;
}

function oracleCrosses(query: GeoJSON.Feature, target: GeoJSON.Feature): boolean {
  if (!query.geometry || !target.geometry) return false;
  const dimA = oracleDim(query.geometry);
  const dimB = oracleDim(target.geometry);
  if (dimA < 0 || dimB < 0 || (dimA === 0 && dimB === 0) || (dimA === 2 && dimB === 2)) return false;
  if (query.geometry.type === 'Point' || target.geometry.type === 'Point') return false;
  if (!oracleSafeIntersects(query, target)) return false;
  if ((dimA === 1 && dimB === 2) || (dimA === 2 && dimB === 1)) {
    const lineGeom = (dimA === 1 ? query.geometry : target.geometry) as GeoJSON.LineString | GeoJSON.MultiLineString;
    const poly = (dimA === 2 ? query : target) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    const { hasInterior, hasExterior } = oracleClassifyLinePoly(lineGeom, poly);
    return hasInterior && hasExterior;
  }
  if (dimA === 1 && dimB === 1) {
    const linesA = oracleExtractLines(query.geometry);
    const linesB = oracleExtractLines(target.geometry);
    const bA = linesA.flatMap((l) => [l[0], l[l.length - 1]]);
    const bB = linesB.flatMap((l) => [l[0], l[l.length - 1]]);
    const inList = (p: [number, number], list: [number, number][]) =>
      list.some((q) => Math.abs(p[0] - q[0]) <= 1e-12 && Math.abs(p[1] - q[1]) <= 1e-12);
    const EPS = 1e-12;
    let hasZeroDim = false;
    let hasOneDim = false;
    for (const la of linesA) {
      for (let i = 0; i < la.length - 1; i += 1) {
        const [a1, a2] = [la[i], la[i + 1]];
        const rX = a2[0] - a1[0];
        const rY = a2[1] - a1[1];
        for (const lb of linesB) {
          for (let j = 0; j < lb.length - 1; j += 1) {
            const [b1, b2] = [lb[j], lb[j + 1]];
            const sX = b2[0] - b1[0];
            const sY = b2[1] - b1[1];
            const denom = rX * sY - rY * sX;
            if (Math.abs(denom) > EPS) {
              const t = ((b1[0] - a1[0]) * sY - (b1[1] - a1[1]) * sX) / denom;
              const u = ((b1[0] - a1[0]) * rY - (b1[1] - a1[1]) * rX) / denom;
              if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
                const hit: [number, number] = [a1[0] + rX * t, a1[1] + rY * t];
                if (!inList(hit, bA) && !inList(hit, bB)) hasZeroDim = true;
              }
            } else {
              const rLenSq = rX * rX + rY * rY;
              const cross = (b1[0] - a1[0]) * rY - (b1[1] - a1[1]) * rX;
              if (rLenSq > EPS * EPS && Math.abs(cross) <= EPS * Math.sqrt(rLenSq)) {
                const t0 = ((b1[0] - a1[0]) * rX + (b1[1] - a1[1]) * rY) / rLenSq;
                const t1 = ((b2[0] - a1[0]) * rX + (b2[1] - a1[1]) * rY) / rLenSq;
                if (Math.min(1, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) > EPS) hasOneDim = true;
              }
            }
          }
        }
      }
    }
    return hasZeroDim && !hasOneDim;
  }
  return false;
}

function unfilteredLocationOracle(
  features: GeoJSON.Feature[],
  params: {
    geometry: GeoJSON.Geometry;
    relation: SpatialRelation;
    distanceMeters?: number;
    bufferMeters?: number;
  }
): string[] {
  const { geometry, relation, distanceMeters = 0, bufferMeters = 0 } = params;
  let query = toFeature(geometry);
  if (bufferMeters > 0) {
    const buffered = buffer(query, bufferMeters / 1000, { units: 'kilometers' });
    if (buffered) query = buffered;
  }
  let distanceBuffer: GeoJSON.Feature | null = null;
  if (relation === 'withinDistance' && distanceMeters > 0 && query.geometry?.type !== 'Point') {
    try {
      const buffered = buffer(query, distanceMeters / 1000, { units: 'kilometers' });
      if (buffered) distanceBuffer = buffered;
    } catch {
      distanceBuffer = null;
    }
  }
  return features
    .filter((target) => {
      if (!target.geometry) return false;
      switch (relation) {
        case 'intersects':
          return oracleSafeIntersects(query, target);
        case 'within':
          return oracleFullyWithin(target, query);
        case 'contains':
          return oracleFullyWithin(query, target);
        case 'overlaps':
          if (!oracleSafeIntersects(query, target)) return false;
          if (oracleSharedArea(query, target) <= 0) return false;
          return !oracleFullyWithin(target, query) && !oracleFullyWithin(query, target);
        case 'touches':
          return oracleTouches(query, target);
        case 'crosses':
          return oracleCrosses(query, target);
        case 'withinDistance':
          if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return false;
          if (distanceBuffer) return oracleSafeIntersects(distanceBuffer, target);
          if (query.geometry?.type !== 'Point') return false;
          return oracleDistanceMetersTo(query as GeoJSON.Feature<GeoJSON.Point>, target) <= distanceMeters;
        default:
          return false;
      }
    })
    .map((f) => String((f.properties as Props)?.ID ?? ''));
}

const ALL_RELATIONS: SpatialRelation[] = [
  'intersects',
  'within',
  'contains',
  'overlaps',
  'touches',
  'crosses',
  'withinDistance',
];

describe('locationQueryService AABB pre-filtering equivalence', () => {
  const queryPoly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'query-poly' });
  const queryLine: GeoJSON.Feature = {
    type: 'Feature',
    properties: { ID: 'query-line' },
    geometry: {
      type: 'LineString',
      coordinates: [[18.415, -33.93], [18.445, -33.93]],
    },
  };
  const queryPoint = pointFeature(18.43, -33.93, { ID: 'query-pt' });

  const mixedTargets: GeoJSON.Feature[] = [
    // Points: inside, on boundary, near (~222m), far
    pointFeature(18.43, -33.93, { ID: 'pt-inside' }),
    pointFeature(18.44, -33.93, { ID: 'pt-boundary' }),
    pointFeature(18.43, -33.918, { ID: 'pt-near' }),
    pointFeature(18.60, -34.10, { ID: 'pt-far' }),
    // LineStrings: inside, crossing, touching boundary, far
    {
      type: 'Feature',
      properties: { ID: 'line-inside' },
      geometry: { type: 'LineString', coordinates: [[18.425, -33.935], [18.435, -33.925]] },
    },
    {
      type: 'Feature',
      properties: { ID: 'line-cross' },
      geometry: { type: 'LineString', coordinates: [[18.41, -33.93], [18.45, -33.93]] },
    },
    {
      type: 'Feature',
      properties: { ID: 'line-touch' },
      geometry: { type: 'LineString', coordinates: [[18.44, -33.94], [18.44, -33.92]] },
    },
    {
      type: 'Feature',
      properties: { ID: 'line-far' },
      geometry: { type: 'LineString', coordinates: [[18.70, -33.80], [18.72, -33.80]] },
    },
    // MultiLineString: one segment crossing, one far; and completely disjoint
    {
      type: 'Feature',
      properties: { ID: 'multiline-cross' },
      geometry: {
        type: 'MultiLineString',
        coordinates: [
          [[18.415, -33.925], [18.435, -33.925]],
          [[18.70, -33.70], [18.71, -33.70]],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { ID: 'multiline-far' },
      geometry: {
        type: 'MultiLineString',
        coordinates: [
          [[18.75, -33.75], [18.76, -33.75]],
          [[18.77, -33.76], [18.78, -33.76]],
        ],
      },
    },
    // Polygons: inside, containing, overlapping, boundary-touching, far
    squareFeature(18.425, -33.935, 18.435, -33.925, { ID: 'poly-inside' }),
    squareFeature(18.41, -33.95, 18.45, -33.91, { ID: 'poly-container' }),
    squareFeature(18.435, -33.935, 18.455, -33.915, { ID: 'poly-overlap' }),
    squareFeature(18.44, -33.94, 18.45, -33.92, { ID: 'poly-touch-east' }),
    squareFeature(18.60, -34.10, 18.61, -34.09, { ID: 'poly-far' }),
    // Boundary-sliver polygon: protrudes by ~0.000001 deg (~0.1 m) past east edge (< 1 m^2 sliver)
    squareFeature(18.4399, -33.9301, 18.4400005, -33.93, { ID: 'poly-boundary-sliver' }),
    // Tiny disjoint polygon (< 1 m^2 total area: ~0.5m x ~0.5m)
    squareFeature(18.65, -34.15, 18.650005, -34.149995, { ID: 'poly-tiny-disjoint' }),
    // MultiPolygon: one part inside, one part far; and completely disjoint
    {
      type: 'Feature',
      properties: { ID: 'mp-mixed' },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          (squareFeature(18.426, -33.934, 18.434, -33.926, {}).geometry as GeoJSON.Polygon).coordinates,
          (squareFeature(18.62, -34.12, 18.63, -34.11, {}).geometry as GeoJSON.Polygon).coordinates,
        ],
      },
    },
    {
      type: 'Feature',
      properties: { ID: 'mp-far' },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          (squareFeature(18.66, -34.16, 18.67, -34.15, {}).geometry as GeoJSON.Polygon).coordinates,
          (squareFeature(18.68, -34.18, 18.69, -34.17, {}).geometry as GeoJSON.Polygon).coordinates,
        ],
      },
    },
    // Malformed / degenerate target geometries (must not throw and must match oracle)
    { type: 'Feature', properties: { ID: 'bad-null' }, geometry: null as unknown as GeoJSON.Geometry },
    { type: 'Feature', properties: { ID: 'bad-empty-poly' }, geometry: { type: 'Polygon', coordinates: [] } },
    { type: 'Feature', properties: { ID: 'bad-nan-pt' }, geometry: { type: 'Point', coordinates: [Number.NaN, Number.NaN] } },
  ];

  it('matches unfiltered Turf oracle identically across all 7 relations for polygon, line, and point queries', () => {
    const queries: Array<{ label: string; geometry: GeoJSON.Geometry; bufferMeters?: number }> = [
      { label: 'polygon', geometry: queryPoly.geometry },
      { label: 'polygon+buffer', geometry: queryPoly.geometry, bufferMeters: 300 },
      { label: 'line', geometry: queryLine.geometry },
      { label: 'point', geometry: queryPoint.geometry },
      { label: 'point+buffer', geometry: queryPoint.geometry, bufferMeters: 1500 },
    ];

    for (const q of queries) {
      for (const relation of ALL_RELATIONS) {
        const params = {
          geometry: q.geometry,
          relation,
          distanceMeters: relation === 'withinDistance' ? 2000 : 0,
          bufferMeters: q.bufferMeters ?? 0,
        };
        const actual = selectByLocation(mixedTargets, params).features.map((f) =>
          String((f.properties as Props)?.ID ?? '')
        );
        const expected = unfilteredLocationOracle(mixedTargets, params);
        assert.deepStrictEqual(
          actual,
          expected,
          `Mismatch for query=${q.label} relation=${relation}`
        );
      }
    }
  });

  it('preserves contains equivalence when query polygon itself is tiny (< 1 m^2)', () => {
    const tinyQuery = squareFeature(18.43, -33.93, 18.430005, -33.929995, { ID: 'tiny-query' });
    const actual = selectByLocation(mixedTargets, {
      geometry: tinyQuery.geometry,
      relation: 'contains',
    }).features.map((f) => String((f.properties as Props)?.ID ?? ''));
    const expected = unfilteredLocationOracle(mixedTargets, {
      geometry: tinyQuery.geometry,
      relation: 'contains',
    });
    assert.deepStrictEqual(actual, expected);
  });

  it('falls back to full Turf distance evaluation when computeRadiusBBox returns null (antimeridian)', () => {
    // Center near +179.99° with 50km radius causes computeRadiusBBox to return null
    const antiCenter: [number, number] = [179.99, -18.0];
    const nearWest = pointFeature(179.98, -18.0, { ID: 'near-west' });
    const nearEast = pointFeature(-179.99, -18.0, { ID: 'near-east' });
    const farAway = pointFeature(175.0, -18.0, { ID: 'far' });
    const targets = [nearWest, nearEast, farAway];

    const actual = selectByLocation(targets, {
      geometry: { type: 'Point', coordinates: antiCenter },
      relation: 'withinDistance',
      distanceMeters: 50000,
    }).features.map((f) => String((f.properties as Props)?.ID ?? ''));
    const expected = unfilteredLocationOracle(targets, {
      geometry: { type: 'Point', coordinates: antiCenter },
      relation: 'withinDistance',
      distanceMeters: 50000,
    });
    assert.deepStrictEqual(actual, expected);
    assert.deepStrictEqual(actual, ['near-west', 'near-east']);
  });
});

describe('locationQueryService AABB & multi-source regression guards', () => {
  it('never touches coordinates of disjoint features with bbox or WeakMap-cached AABB across all 7 relations', () => {
    const queryPoly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'q' });
    const disjointRing = (squareFeature(19.5, -34.5, 19.52, -34.48, {}).geometry as GeoJSON.Polygon).coordinates;

    // Trap 1: pre-populated disjoint bbox; if AABB rejection is removed, Turf reads coordinates.
    let trap1Reads = 0;
    const trapGeomWithBBox: Record<string, unknown> = {
      type: 'Polygon',
      bbox: [19.5, -34.5, 19.52, -34.48],
    };
    Object.defineProperty(trapGeomWithBBox, 'coordinates', {
      enumerable: true,
      get() {
        trap1Reads += 1;
        return disjointRing;
      },
    });
    const trapFeature1: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'trap-bbox' },
      geometry: trapGeomWithBBox as unknown as GeoJSON.Polygon,
    };

    // Trap 2: WeakMap-cached AABB; coordinates read once to prime, then 0 reads across all 7 relations.
    let trap2Reads = 0;
    const trapGeomCached: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(trapGeomCached, 'coordinates', {
      enumerable: true,
      get() {
        trap2Reads += 1;
        return disjointRing;
      },
    });
    const trapFeature2: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'trap-cached' },
      geometry: trapGeomCached as unknown as GeoJSON.Polygon,
    };
    assert.ok(computeAABB(trapGeomCached) !== null);
    const readsAfterPrime = trap2Reads;

    for (const relation of ALL_RELATIONS) {
      const res = selectByLocation([trapFeature1, trapFeature2], {
        geometry: queryPoly.geometry,
        relation,
        distanceMeters: relation === 'withinDistance' ? 500 : 0,
      });
      assert.strictEqual(res.count, 0, `Expected 0 matches for disjoint trap on relation=${relation}`);
    }

    assert.strictEqual(
      trap1Reads,
      0,
      `Expected 0 coordinate reads on disjoint bbox feature across all 7 relations, got ${trap1Reads}`
    );
    assert.strictEqual(
      trap2Reads,
      readsAfterPrime,
      `Expected 0 additional coordinate reads on WeakMap-cached disjoint feature, got ${trap2Reads - readsAfterPrime}`
    );
  });

  it('hoists non-point withinDistance buffer preparation once per call regardless of target count', () => {
    const queryRing = (squareFeature(18.42, -33.94, 18.44, -33.92, {}).geometry as GeoJSON.Polygon).coordinates;
    let queryCoordReads = 0;
    const spiedQueryGeom: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(spiedQueryGeom, 'coordinates', {
      enumerable: true,
      get() {
        queryCoordReads += 1;
        return queryRing;
      },
    });

    // 25 nearby targets that all pass the radius bbox check and reach the hoisted distanceBuffer check
    const nearbyTargets = Array.from({ length: 25 }, (_, i) =>
      pointFeature(18.441 + i * 0.0001, -33.93, { ID: `near-${i}` })
    );

    const res = selectByLocation(nearbyTargets, {
      geometry: spiedQueryGeom as unknown as GeoJSON.Polygon,
      relation: 'withinDistance',
      distanceMeters: 5000,
    });
    assert.strictEqual(res.count, 25);
    // validateGeometry + computeAABB + single hoisted buffer(query) = small constant, NOT >= 25
    assert.ok(
      queryCoordReads < 10,
      `Expected constant query coordinate reads (buffer hoisted once), got ${queryCoordReads}`
    );
  });

  it('selectByLocationMultiSource excludes sources once and skips already-matched candidates across sources', () => {
    const src1 = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'src-1' });
    const src2 = squareFeature(18.425, -33.935, 18.445, -33.915, { ID: 'src-2' });
    const targetShared = pointFeature(18.43, -33.93, { ID: 'shared' });
    const targetOnlySrc2 = pointFeature(18.442, -33.918, { ID: 'only-src-2' });
    const targetFar = pointFeature(18.60, -34.10, { ID: 'far' });

    const allFeatures = [src1, src2, targetShared, targetOnlySrc2, targetFar];
    const seenBatchSizes: number[] = [];
    const seenIdsPerSource: string[][] = [];

    const result = selectByLocationMultiSource(
      allFeatures,
      [src1, src2],
      { relation: 'intersects' },
      (candidates, params) => {
        seenBatchSizes.push(candidates.length);
        seenIdsPerSource.push(candidates.map((f) => String((f.properties as Props)?.ID ?? '')));
        return selectByLocation(candidates, params);
      }
    );

    assert.strictEqual(result.error, undefined);
    assert.deepStrictEqual(
      result.features.map((f) => String((f.properties as Props)?.ID ?? '')),
      ['shared', 'only-src-2']
    );
    // First source receives 3 non-source candidates (src-1 and src-2 excluded up front)
    assert.deepStrictEqual(seenIdsPerSource[0], ['shared', 'only-src-2', 'far']);
    // Second source skips `shared` because src-1 already matched it
    assert.deepStrictEqual(seenIdsPerSource[1], ['only-src-2', 'far']);
    assert.deepStrictEqual(seenBatchSizes, [3, 2]);
  });

  it('selectByLocationMultiSource still reports invalid geometry errors on later sources even when no candidates remain', () => {
    const src1 = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'src-1' });
    const invalidSrc2: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'src-invalid' },
      geometry: { type: 'Point', coordinates: [0, 0] },
    };
    const target = pointFeature(18.43, -33.93, { ID: 'only-target' });

    const result = selectByLocationMultiSource(
      [src1, target],
      [src1, invalidSrc2],
      { relation: 'intersects' }
    );
    assert.strictEqual(result.count, 0);
    assert.ok(result.error, 'expected invalid geometry error from second source');
  });

  it('isSamePreviewCacheKey matches unchanged inputs and invalidates on any of the 8 key fields', () => {
    const featA = pointFeature(18.42, -33.92, { ID: 'a' });
    const featB = pointFeature(18.43, -33.93, { ID: 'b' });
    const scoped = [featA, featB];
    const conds = [{ id: 'c1', field: 'SUBURB', operator: 'equals' as const, value: 'Sea Point', high: '' }];

    const base: SelectionPreviewCacheKey = {
      tab: 'location',
      scopedFeatures: scoped,
      sourceFeatures: [featA],
      relation: 'within',
      distanceMeters: '500',
      bufferMeters: '0',
      conditions: conds,
      conjunction: 'and',
    };

    // Unchanged inputs (including a fresh sourceFeatures array with identical feature references)
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, sourceFeatures: [featA] }), true);

    // Every single one of the 8 key fields must invalidate the cache when changed
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, tab: 'attributes' }), false);
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, scopedFeatures: [...scoped] }), false);
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, sourceFeatures: [featB] }), false);
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, relation: 'contains' }), false);
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, distanceMeters: '1000' }), false);
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, bufferMeters: '50' }), false);
    assert.strictEqual(
      isSamePreviewCacheKey(base, {
        ...base,
        conditions: [{ ...conds[0], value: 'Green Point' }],
      }),
      false
    );
    assert.strictEqual(isSamePreviewCacheKey(base, { ...base, conjunction: 'or' }), false);
  });
});

describe('locationQueryWorker indexed evaluator & client', () => {
  const queryPolygon = squareFeature(18.41, -33.95, 18.45, -33.91, { ERF_NO: 'query' });
  const secondQueryPolygon = squareFeature(18.47, -33.95, 18.51, -33.91, { ERF_NO: 'query-2' });

  const mixedTargets: GeoJSON.Feature[] = [
    pointFeature(18.43, -33.93, { ERF_NO: 'pt-inside' }),
    pointFeature(18.49, -33.93, { ERF_NO: 'pt-inside-2' }),
    pointFeature(18.55, -34.05, { ERF_NO: 'pt-outside' }),
    squareFeature(18.42, -33.94, 18.43, -33.93, { ERF_NO: 'poly-nested' }),
    squareFeature(18.44, -33.92, 18.46, -33.90, { ERF_NO: 'poly-overlap' }),
    squareFeature(18.45, -33.95, 18.47, -33.91, { ERF_NO: 'poly-touch-east' }),
    squareFeature(18.40, -33.96, 18.46, -33.90, { ERF_NO: 'poly-enclosing' }),
    {
      type: 'Feature',
      properties: { ERF_NO: 'line-crossing' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.40, -33.93],
          [18.46, -33.93],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { ERF_NO: 'line-inside' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.42, -33.93],
          [18.44, -33.93],
        ],
      },
    },
  ];

  it('matches synchronous selectByLocation exactly across all seven spatial relations', () => {
    const handler = createLocationQueryWorkerHandler();
    const responses: OutgoingLocationWorkerMessage[] = [];

    handler.handleMessage(
      {
        type: 'SET_SNAPSHOT',
        snapshotId: 1,
        geometries: mixedTargets.map((f) => f.geometry),
      },
      (msg) => responses.push(msg)
    );
    assert.equal(handler.getIndexBuildCount(), 1);

    let requestId = 1;
    for (const relation of ALL_RELATIONS) {
      const distanceMeters = relation === 'withinDistance' ? 2500 : 0;
      const syncResult = selectByLocation(mixedTargets, {
        geometry: queryPolygon.geometry,
        relation,
        distanceMeters,
      });

      const queryResponses: OutgoingLocationWorkerMessage[] = [];
      handler.handleMessage(
        {
          type: 'QUERY',
          requestId: requestId++,
          snapshotId: 1,
          sources: [queryPolygon.geometry],
          relation,
          distanceMeters,
        },
        (msg) => queryResponses.push(msg)
      );

      assert.equal(queryResponses.length, 1);
      const workerResult = queryResponses[0] as QueryResultMessage;
      assert.equal(workerResult.type, 'QUERY_RESULT');
      assert.equal(workerResult.error, undefined);
      assert.equal(workerResult.totalCount, syncResult.totalCount);

      const workerErfs = workerResult.matchedIndices.map(
        (idx) => (mixedTargets[idx].properties as Props).ERF_NO
      );
      const syncErfs = syncResult.features.map(
        (feature) => (feature.properties as Props).ERF_NO
      );
      assert.deepEqual(
        workerErfs,
        syncErfs,
        `Worker and synchronous selectByLocation must match for relation="${relation}"`
      );
    }

    // Index must be cached and reused across all 7 queries on the same snapshotId.
    assert.equal(handler.getIndexBuildCount(), 1);
  });

  it('matches multi-source deduplication, exclusion, buffering, and EPSG:4326 error rules', () => {
    const handler = createLocationQueryWorkerHandler();
    handler.handleMessage(
      {
        type: 'SET_SNAPSHOT',
        snapshotId: 10,
        geometries: mixedTargets.map((f) => f.geometry),
      },
      () => {}
    );

    // Multi-source union with excluded index 0
    const syncUnion = new Set<GeoJSON.Feature>();
    for (const src of [queryPolygon, secondQueryPolygon]) {
      const res = selectByLocation(mixedTargets, {
        geometry: src.geometry,
        relation: 'intersects',
        bufferMeters: 150,
      });
      res.features.forEach((f) => {
        if (f !== mixedTargets[0]) syncUnion.add(f);
      });
    }

    const out: OutgoingLocationWorkerMessage[] = [];
    handler.handleMessage(
      {
        type: 'QUERY',
        requestId: 99,
        snapshotId: 10,
        sources: [queryPolygon.geometry, secondQueryPolygon.geometry],
        relation: 'intersects',
        bufferMeters: 150,
        excludedIndices: [0],
      },
      (msg) => out.push(msg)
    );

    const res = out[0] as QueryResultMessage;
    const workerSet = new Set(res.matchedIndices.map((i) => mixedTargets[i]));
    assert.equal(workerSet.size, syncUnion.size);
    for (const f of syncUnion) {
      assert.ok(workerSet.has(f));
    }

    // Null-Island rejection parity
    const invalidSync = selectByLocation(mixedTargets, {
      geometry: { type: 'Point', coordinates: [0, 0] },
      relation: 'intersects',
    });
    const invalidOut: OutgoingLocationWorkerMessage[] = [];
    handler.handleMessage(
      {
        type: 'QUERY',
        requestId: 100,
        snapshotId: 10,
        sources: [{ type: 'Point', coordinates: [0, 0] }],
        relation: 'intersects',
      },
      (msg) => invalidOut.push(msg)
    );
    const invalidWorker = invalidOut[0] as QueryResultMessage;
    assert.equal(invalidWorker.matchedIndices.length, 0);
    assert.equal(invalidWorker.error, invalidSync.error);
  });

  it('supports synchronous fallback when Worker is unavailable and wires mock WorkerLike cleanly', async () => {
    // 1. Synchronous fallback (workerFactory returns null)
    const fallbackClient = new LocationQueryWorkerClient({ workerFactory: () => null });
    const snapId = fallbackClient.setSnapshot(mixedTargets);
    const fallbackResult = await fallbackClient.query({
      snapshotId: snapId,
      sources: [queryPolygon.geometry],
      relation: 'within',
    });
    assert.equal(fallbackResult.error, null);
    assert.deepEqual(
      fallbackResult.features.map((f) => (f.properties as Props).ERF_NO),
      ['pt-inside', 'poly-nested', 'line-inside']
    );
    fallbackClient.terminate();

    // 2. Mock WorkerLike backed by createLocationQueryWorkerHandler
    const handler = createLocationQueryWorkerHandler();
    let terminated = false;
    const mockWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (msg: IncomingLocationWorkerMessage) => {
        handler.handleMessage(msg, (reply) => {
          queueMicrotask(() => {
            mockWorker.onmessage?.({ data: reply } as MessageEvent<OutgoingLocationWorkerMessage>);
          });
        });
      },
      terminate: () => {
        terminated = true;
      },
    };

    const workerClient = new LocationQueryWorkerClient({ workerFactory: () => mockWorker });
    const wSnap = workerClient.setSnapshot(mixedTargets);
    const wRes = await workerClient.query({
      snapshotId: wSnap,
      sources: [queryPolygon.geometry],
      relation: 'overlaps',
    });
    assert.equal(wRes.error, null);
    assert.deepEqual(
      wRes.features.map((f) => (f.properties as Props).ERF_NO),
      ['poly-overlap']
    );
    workerClient.terminate();
    assert.equal(terminated, true);
  });

  it('evaluates 5 sources across 2,000 parcels in under 150 ms after index construction', () => {
    const parcelGeometries: GeoJSON.Geometry[] = [];
    const cols = 50;
    const rows = 40; // 2,000 parcels
    const step = 0.0005;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const w = 18.4 + c * step;
        const s = -33.95 + r * step;
        parcelGeometries.push(
          squareFeature(w, s, w + step * 0.8, s + step * 0.8, {}).geometry
        );
      }
    }

    const index = buildSpatialFeatureIndex(parcelGeometries);
    const sources: GeoJSON.Geometry[] = [
      squareFeature(18.4009, -33.9491, 18.4016, -33.9484, {}).geometry,
      squareFeature(18.4079, -33.9441, 18.4086, -33.9434, {}).geometry,
      squareFeature(18.4139, -33.9391, 18.4146, -33.9384, {}).geometry,
      squareFeature(18.4179, -33.9351, 18.4186, -33.9344, {}).geometry,
      squareFeature(18.4209, -33.9321, 18.4216, -33.9314, {}).geometry,
    ];

    const start = performance.now();
    const res = evaluateIndexedLocationQuery(index, {
      sources,
      relation: 'within',
    });
    const elapsedMs = performance.now() - start;

    assert.equal(res.error, undefined);
    assert.ok(res.matchedIndices.length > 0, 'expected matched parcels');
    assert.ok(
      elapsedMs < 150,
      `Expected indexed 5x2000 query to finish under 150 ms, took ${elapsedMs.toFixed(1)} ms`
    );
  });
});

describe('locationQueryService boundary proximity & DE-9IM regressions', () => {
  it('measures withinDistance from large polygon boundaries rather than centroid', () => {
    // ~2.2 km x ~1.85 km polygon: centroid is at [18.43, -33.93], east edge is at lng 18.44 (~920 m from centroid)
    const largePoly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'large-poly' });
    // ~92 m east of the east boundary (~1,015 m from centroid — previously missed by centroid-only 200 m query!)
    const nearEastEdge = pointFeature(18.441, -33.93, { ID: 'near-east-edge' });
    // ~100 m north of the north boundary (~1,210 m from centroid)
    const nearNorthEdge = pointFeature(18.43, -33.9191, { ID: 'near-north-edge' });
    // ~460 m east of the east boundary (outside 200 m from boundary)
    const beyondEdge = pointFeature(18.445, -33.93, { ID: 'beyond-edge' });

    const res = selectByLocation([nearEastEdge, nearNorthEdge, beyondEdge], {
      geometry: largePoly.geometry,
      relation: 'withinDistance',
      distanceMeters: 200,
    });
    assert.deepStrictEqual(
      res.features.map((f) => (f.properties as Props).ID),
      ['near-east-edge', 'near-north-edge']
    );

    // Verify indexed evaluator matches identically
    const index = buildSpatialFeatureIndex([
      nearEastEdge.geometry,
      nearNorthEdge.geometry,
      beyondEdge.geometry,
    ]);
    const indexed = evaluateIndexedLocationQuery(index, {
      sources: [largePoly.geometry],
      relation: 'withinDistance',
      distanceMeters: 200,
    });
    assert.deepStrictEqual(indexed.matchedIndices, [0, 1]);
  });

  it('combines bufferMeters > 0 with withinDistance by buffering the already-buffered query', () => {
    // Point query with 300 m buffer + 200 m withinDistance => ~500 m effective reach
    const pt = pointFeature(18.42, -33.92, { ID: 'q-pt' });
    const at450m = pointFeature(18.42, -33.924, { ID: 'at-445m' }); // ~445 m south
    const at670m = pointFeature(18.42, -33.926, { ID: 'at-667m' }); // ~667 m south

    const ptRes = selectByLocation([at450m, at670m], {
      geometry: pt.geometry,
      relation: 'withinDistance',
      bufferMeters: 300,
      distanceMeters: 200,
    });
    assert.deepStrictEqual(
      ptRes.features.map((f) => (f.properties as Props).ID),
      ['at-445m']
    );

    // Polygon query with 100 m buffer + 150 m withinDistance => ~250 m from original edge
    const poly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'q-poly' });
    const at200mEast = pointFeature(18.4422, -33.93, { ID: 'at-203m' }); // ~203 m east of edge
    const at400mEast = pointFeature(18.4445, -33.93, { ID: 'at-415m' }); // ~415 m east of edge

    const polyRes = selectByLocation([at200mEast, at400mEast], {
      geometry: poly.geometry,
      relation: 'withinDistance',
      bufferMeters: 100,
      distanceMeters: 150,
    });
    assert.deepStrictEqual(
      polyRes.features.map((f) => (f.properties as Props).ID),
      ['at-203m']
    );
  });

  it('measures minimum distance across all MultiPoint members instead of collapsing to centroid', () => {
    const queryPt = pointFeature(18.42, -33.92, { ID: 'q-pt' });
    // One point ~111 m south, another ~11 km east -> centroid is ~5.5 km away
    const multiNearAndFar: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'mp-near-and-far' },
      geometry: {
        type: 'MultiPoint',
        coordinates: [
          [18.42, -33.921],
          [18.54, -33.92],
        ],
      },
    };
    // Both points far away
    const multiAllFar: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'mp-all-far' },
      geometry: {
        type: 'MultiPoint',
        coordinates: [
          [18.50, -33.92],
          [18.54, -33.92],
        ],
      },
    };
    // Empty MultiPoint must not throw and must not match
    const multiEmpty: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'mp-empty' },
      geometry: {
        type: 'MultiPoint',
        coordinates: [],
      },
    };

    const res = selectByLocation([multiNearAndFar, multiAllFar, multiEmpty], {
      geometry: queryPt.geometry,
      relation: 'withinDistance',
      distanceMeters: 250,
    });
    assert.deepStrictEqual(
      res.features.map((f) => (f.properties as Props).ID),
      ['mp-near-and-far']
    );

    // Non-point (Polygon) query against MultiPoint target
    const queryPoly = squareFeature(18.41, -33.93, 18.42, -33.91, { ID: 'q-poly' });
    const polyRes = selectByLocation([multiNearAndFar, multiAllFar, multiEmpty], {
      geometry: queryPoly.geometry,
      relation: 'withinDistance',
      distanceMeters: 250,
    });
    assert.deepStrictEqual(
      polyRes.features.map((f) => (f.properties as Props).ID),
      ['mp-near-and-far']
    );
  });

  it('handles degenerate polygons, empty MultiPoint, and empty MultiLineString queries safely without throwing', () => {
    const target = pointFeature(18.43, -33.93, { ID: 'target' });
    const degenerateGeoms: GeoJSON.Geometry[] = [
      { type: 'MultiPoint', coordinates: [] },
      { type: 'MultiLineString', coordinates: [] },
      { type: 'Polygon', coordinates: [] },
      {
        type: 'Polygon',
        coordinates: [[[18.42, -33.92], [18.42, -33.92], [18.42, -33.92], [18.42, -33.92]]],
      },
    ];

    for (const geom of degenerateGeoms) {
      for (const relation of ['touches', 'crosses', 'withinDistance'] as SpatialRelation[]) {
        const res = selectByLocation([target], {
          geometry: geom,
          relation,
          distanceMeters: relation === 'withinDistance' ? 500 : 0,
        });
        assert.strictEqual(res.error, undefined, `Unexpected error for ${geom.type} ${relation}`);
        assert.strictEqual(res.count, 0, `Expected 0 matches for degenerate ${geom.type} ${relation}`);
      }
    }
  });

  it('enforces DE-9IM touches semantics across point, line, and polygon pairs', () => {
    const poly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'poly' });

    const targets: GeoJSON.Feature[] = [
      // Points: boundary touches, strict interior does NOT touch, outside does NOT touch
      pointFeature(18.44, -33.93, { ID: 'pt-boundary' }),
      pointFeature(18.43, -33.93, { ID: 'pt-interior' }),
      pointFeature(18.46, -33.93, { ID: 'pt-outside' }),
      // Lines vs Polygon
      {
        type: 'Feature',
        properties: { ID: 'line-along-edge' },
        geometry: { type: 'LineString', coordinates: [[18.44, -33.94], [18.44, -33.92]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-touch-outside' },
        geometry: { type: 'LineString', coordinates: [[18.44, -33.93], [18.46, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-chord-interior' },
        geometry: { type: 'LineString', coordinates: [[18.42, -33.93], [18.44, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-inside' },
        geometry: { type: 'LineString', coordinates: [[18.425, -33.935], [18.435, -33.925]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-crossing' },
        geometry: { type: 'LineString', coordinates: [[18.41, -33.93], [18.45, -33.93]] },
      },
      // Polygons vs Polygon
      squareFeature(18.44, -33.94, 18.45, -33.92, { ID: 'poly-edge-touch' }),
      squareFeature(18.44, -33.92, 18.45, -33.91, { ID: 'poly-corner-touch' }),
      squareFeature(18.435, -33.935, 18.445, -33.925, { ID: 'poly-overlap' }),
      squareFeature(18.425, -33.935, 18.435, -33.925, { ID: 'poly-inside' }),
    ];

    const polyTouches = selectByLocation(targets, {
      geometry: poly.geometry,
      relation: 'touches',
    });
    assert.deepStrictEqual(
      polyTouches.features.map((f) => (f.properties as Props).ID),
      ['pt-boundary', 'line-along-edge', 'line-touch-outside', 'poly-edge-touch', 'poly-corner-touch']
    );

    // Point vs Point never touches (0D has empty boundary)
    const ptA = pointFeature(18.43, -33.93, { ID: 'pt-a' });
    const ptSame = pointFeature(18.43, -33.93, { ID: 'pt-same' });
    assert.strictEqual(
      selectByLocation([ptSame], { geometry: ptA.geometry, relation: 'touches' }).count,
      0
    );

    // Point vs Line: endpoint touches, interior point does NOT touch
    const openLine: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'open-line' },
      geometry: { type: 'LineString', coordinates: [[18.42, -33.93], [18.44, -33.93]] },
    };
    const ptEndpoint = pointFeature(18.42, -33.93, { ID: 'pt-endpoint' });
    const ptMidline = pointFeature(18.43, -33.93, { ID: 'pt-midline' });
    assert.deepStrictEqual(
      selectByLocation([ptEndpoint, ptMidline], {
        geometry: openLine.geometry,
        relation: 'touches',
      }).features.map((f) => (f.properties as Props).ID),
      ['pt-endpoint']
    );

    // Line vs Line: L-junction and T-junction touch; X-crossing and collinear overlap do NOT touch
    const lineL: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-L' },
      geometry: { type: 'LineString', coordinates: [[18.44, -33.93], [18.44, -33.91]] },
    };
    const lineT: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-T' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.93], [18.43, -33.91]] },
    };
    const lineX: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-X' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.94], [18.43, -33.92]] },
    };
    const lineOverlap: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-overlap' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.93], [18.45, -33.93]] },
    };
    assert.deepStrictEqual(
      selectByLocation([lineL, lineT, lineX, lineOverlap], {
        geometry: openLine.geometry,
        relation: 'touches',
      }).features.map((f) => (f.properties as Props).ID),
      ['line-L', 'line-T']
    );
  });

  it('enforces DE-9IM crosses semantics (rejects point-polygon and contained lines, requires interior + exterior)', () => {
    const poly = squareFeature(18.42, -33.94, 18.44, -33.92, { ID: 'poly' });

    const targets: GeoJSON.Feature[] = [
      // Single points NEVER cross polygons
      pointFeature(18.43, -33.93, { ID: 'pt-inside' }),
      pointFeature(18.44, -33.93, { ID: 'pt-boundary' }),
      // MultiPoint: one inside + one outside crosses; all inside does NOT cross
      {
        type: 'Feature',
        properties: { ID: 'mp-straddle' },
        geometry: { type: 'MultiPoint', coordinates: [[18.43, -33.93], [18.46, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'mp-inside' },
        geometry: { type: 'MultiPoint', coordinates: [[18.425, -33.935], [18.435, -33.925]] },
      },
      // Lines vs Polygon
      {
        type: 'Feature',
        properties: { ID: 'line-through' },
        geometry: { type: 'LineString', coordinates: [[18.41, -33.93], [18.45, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-enter-stop' },
        geometry: { type: 'LineString', coordinates: [[18.41, -33.93], [18.43, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-inside' },
        geometry: { type: 'LineString', coordinates: [[18.425, -33.935], [18.435, -33.925]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-chord' },
        geometry: { type: 'LineString', coordinates: [[18.42, -33.93], [18.44, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-along-edge' },
        geometry: { type: 'LineString', coordinates: [[18.44, -33.94], [18.44, -33.92]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'line-touch-outside' },
        geometry: { type: 'LineString', coordinates: [[18.44, -33.93], [18.46, -33.93]] },
      },
      {
        type: 'Feature',
        properties: { ID: 'multiline-cross' },
        geometry: {
          type: 'MultiLineString',
          coordinates: [
            [[18.425, -33.93], [18.435, -33.93]],
            [[18.46, -33.93], [18.47, -33.93]],
          ],
        },
      },
      // Polygons NEVER cross polygons
      squareFeature(18.435, -33.935, 18.455, -33.915, { ID: 'poly-overlap' }),
    ];

    const polyCrosses = selectByLocation(targets, {
      geometry: poly.geometry,
      relation: 'crosses',
    });
    assert.deepStrictEqual(
      polyCrosses.features.map((f) => (f.properties as Props).ID),
      ['mp-straddle', 'line-through', 'line-enter-stop', 'multiline-cross']
    );

    // Reverse direction: Point query against Polygon target must be rejected
    assert.strictEqual(
      selectByLocation([poly], {
        geometry: { type: 'Point', coordinates: [18.43, -33.93] },
        relation: 'crosses',
      }).count,
      0
    );

    // Reverse direction: contained line query against Polygon target must be rejected
    assert.strictEqual(
      selectByLocation([poly], {
        geometry: { type: 'LineString', coordinates: [[18.425, -33.935], [18.435, -33.925]] },
        relation: 'crosses',
      }).count,
      0
    );

    // Reverse direction: crossing line query against Polygon target must match
    assert.strictEqual(
      selectByLocation([poly], {
        geometry: { type: 'LineString', coordinates: [[18.41, -33.93], [18.45, -33.93]] },
        relation: 'crosses',
      }).count,
      1
    );

    // Line vs Line: X-crossing matches; T-junction, L-junction, and collinear overlap do NOT
    const baseLine: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'base' },
      geometry: { type: 'LineString', coordinates: [[18.42, -33.93], [18.44, -33.93]] },
    };
    const lineX: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-X' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.94], [18.43, -33.92]] },
    };
    const lineT: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-T' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.93], [18.43, -33.91]] },
    };
    const lineL: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-L' },
      geometry: { type: 'LineString', coordinates: [[18.44, -33.93], [18.44, -33.91]] },
    };
    const lineOverlap: GeoJSON.Feature = {
      type: 'Feature',
      properties: { ID: 'line-overlap' },
      geometry: { type: 'LineString', coordinates: [[18.43, -33.93], [18.45, -33.93]] },
    };
    assert.deepStrictEqual(
      selectByLocation([lineX, lineT, lineL, lineOverlap], {
        geometry: baseLine.geometry,
        relation: 'crosses',
      }).features.map((f) => (f.properties as Props).ID),
      ['line-X']
    );
  });
});
