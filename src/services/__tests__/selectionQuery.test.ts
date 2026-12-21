/**
 * ============================================================
 * FILE: src/services/__tests__/selectionQuery.test.ts
 * PURPOSE:
 *   Regression tests for the Phase 4 selection engines:
 *   attributeQueryService (operator semantics, AND/OR, validation) and
 *   locationQueryService (within / contains / intersects / distance /
 *   invalid-geometry handling).
 *
 * RUN:
 *   npx tsx --test src/services/__tests__/selectionQuery.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  and,
  andAll,
  describeFields,
  evaluateFilterAgainstFeatures,
  orAll,
  predicate,
  validateFilter,
} from '../attributeQueryService.ts';
import { selectByDistance, selectByLocation } from '../locationQueryService.ts';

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
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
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
    const equals = evaluateFilterAgainstFeatures(
      predicate('SUBURB', 'equals', 'Sea Point'),
      PARCELS
    );
    assert.equal(equals.count, 2);

    const contains = evaluateFilterAgainstFeatures(
      predicate('SUBURB', 'contains', 'point'),
      PARCELS
    );
    assert.equal(contains.count, 4);
  });

  it('compares numeric values numerically, not lexically', () => {
    const result = evaluateFilterAgainstFeatures(
      predicate('VALUE', 'greaterThan', '1000'),
      PARCELS
    );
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
});

describe('locationQueryService', () => {
  const queryPolygon = squareFeature(18.41, -33.95, 18.45, -33.91, { name: 'query' });
  const inside = pointFeature(18.43, -33.93, { ERF_NO: 'inside' });
  const outside = pointFeature(18.55, -34.05, { ERF_NO: 'outside' });
  const nested = squareFeature(18.42, -33.94, 18.43, -33.93, { ERF_NO: 'nested' });
  const overlapping = squareFeature(18.44, -33.92, 18.46, -33.9, { ERF_NO: 'overlap' });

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
