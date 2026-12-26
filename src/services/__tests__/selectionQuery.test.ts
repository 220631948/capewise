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

  const ALL_RELATIONS: SpatialRelation[] = [
    'within',
    'contains',
    'intersects',
    'touches',
    'overlaps',
    'crosses',
    'withinDistance',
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
