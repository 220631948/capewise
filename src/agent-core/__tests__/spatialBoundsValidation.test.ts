/**
 * ============================================================
 * FILE: src/agent-core/__tests__/spatialBoundsValidation.test.ts
 * PURPOSE:
 *   Boundary and DoS regression tests for spatialBufferTool,
 *   spatialIntersectionTool, validateToolInput (numeric bounds + nested
 *   object/array recursion), and MCP jsonSchemaToZodShape schemas.
 *
 * RESPONSIBILITIES:
 *   - Verify spatial_buffer rejects radii below 1m and above 50,000m while
 *     accepting exact boundaries and preserving Null-Island/range errors.
 *   - Verify spatial_intersection rejects oversized parcel arrays and invalid
 *     buffer geometries (e.g. buffer: {}) while preserving empty-intersection
 *     and valid-intersection summaries.
 *   - Verify validateToolInput enforces minimum/maximum, enum, and nested
 *     object/array schemas while ignoring omitted optional nested objects.
 *   - Verify jsonSchemaToZodShape translates all three spatial tool schemas
 *     into bounded Zod schemas for the MCP bridge.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, zod
 *   - ../loop (validateToolInput)
 *   - ../tools/spatialBuffer, ../tools/spatialCorridorBuffer, ../tools/spatialIntersection
 *   - ../../mcp/jsonSchemaToZod (jsonSchemaToZodShape)
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { validateToolInput } from '../loop';
import {
  MAX_BUFFER_RADIUS_METERS,
  MIN_BUFFER_RADIUS_METERS,
  spatialBufferTool,
  type SpatialBufferOutput,
} from '../tools/spatialBuffer';
import {
  MAX_CORRIDOR_HALF_WIDTH_METERS,
  MAX_CORRIDOR_VERTICES,
  MIN_CORRIDOR_HALF_WIDTH_METERS,
  spatialCorridorBufferTool,
} from '../tools/spatialCorridorBuffer';
import {
  MAX_INTERSECTION_PARCELS,
  spatialIntersectionTool,
  type SpatialIntersectionSummary,
} from '../tools/spatialIntersection';
import { jsonSchemaToZodShape } from '../../mcp/jsonSchemaToZod';
import type { AgentToolContext, CapeWiseTool, LngLat } from '../types';
import type { Feature, FeatureCollection, Polygon } from 'geojson';

const TEST_CTX: AgentToolContext = {
  userId: 'engineer-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-bounds',
  traceId: 'trace-bounds-001',
  budgetRemainingCent: 100,
};

const CAPE_TOWN_CENTER: LngLat = [18.4241, -33.9249];

function makeSquarePolygon(lng: number, lat: number, delta = 0.001, id?: string): Feature<Polygon> {
  return {
    type: 'Feature',
    ...(id ? { id } : {}),
    properties: id ? { PRTY_NMBR: id } : {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lng, lat],
          [lng + delta, lat],
          [lng + delta, lat + delta],
          [lng, lat + delta],
          [lng, lat],
        ],
      ],
    },
  };
}

describe('spatial_buffer radius bounds', () => {
  it('accepts exact minimum (1m) and maximum (50,000m) radius boundaries', async () => {
    const minRes = await spatialBufferTool.handler(
      { center: CAPE_TOWN_CENTER, radiusMeters: MIN_BUFFER_RADIUS_METERS },
      TEST_CTX
    );
    const minPart = minRes.content.find((c) => c.type === 'json');
    assert.ok(minPart && minPart.type === 'json');
    const minOut = minPart.data as SpatialBufferOutput;
    assert.equal(minOut.geometry.type, 'Polygon');
    assert.equal(minOut.properties.radiusMeters, MIN_BUFFER_RADIUS_METERS);
    assert.equal(minRes.evidence[0].tier, 0);

    const maxRes = await spatialBufferTool.handler(
      { center: CAPE_TOWN_CENTER, radiusMeters: MAX_BUFFER_RADIUS_METERS },
      TEST_CTX
    );
    const maxPart = maxRes.content.find((c) => c.type === 'json');
    assert.ok(maxPart && maxPart.type === 'json');
    const maxOut = maxPart.data as SpatialBufferOutput;
    assert.equal(maxOut.geometry.type, 'Polygon');
    assert.equal(maxOut.properties.radiusMeters, MAX_BUFFER_RADIUS_METERS);
  });

  it('rejects radii below 1m, above 50,000m, non-finite values, Null-Island, and out-of-range centers', () => {
    for (const badRadius of [0.001, 0.99, 0, -50, MAX_BUFFER_RADIUS_METERS + 1, 1e9, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => spatialBufferTool.handler({ center: CAPE_TOWN_CENTER, radiusMeters: badRadius }, TEST_CTX),
        /radiusMeters must be a positive finite number/i,
        `expected radiusMeters=${String(badRadius)} to throw`
      );
    }

    assert.throws(
      () => spatialBufferTool.handler({ center: [0, 0], radiusMeters: 100 }, TEST_CTX),
      /Null-Island/i
    );

    assert.throws(
      () => spatialBufferTool.handler({ center: [18.4241, -95], radiusMeters: 100 }, TEST_CTX),
      /out of range/i
    );
  });
});

describe('spatial_intersection feature cap and buffer geometry checks', () => {
  it('rejects parcels.features arrays exceeding MAX_INTERSECTION_PARCELS', () => {
    const bufferPoly = makeSquarePolygon(18.42, -33.93, 0.01);
    const oversizedFeatures = Array.from({ length: MAX_INTERSECTION_PARCELS + 1 }, (_, idx) =>
      makeSquarePolygon(18.42, -33.93, 0.0001, `P-${idx}`)
    );

    assert.throws(
      () =>
        spatialIntersectionTool.handler(
          {
            parcels: { type: 'FeatureCollection', features: oversizedFeatures },
            buffer: bufferPoly,
          },
          TEST_CTX
        ),
      /exceeds maximum/i
    );
  });

  it('rejects empty buffer: {} and non-polygonal buffer geometries', () => {
    const parcels: FeatureCollection = {
      type: 'FeatureCollection',
      features: [makeSquarePolygon(18.42, -33.93, 0.001, 'ERF-1')],
    };

    assert.throws(
      () =>
        spatialIntersectionTool.handler(
          {
            parcels,
            buffer: {} as unknown as Feature<Polygon>,
          },
          TEST_CTX
        ),
      /Polygon or MultiPolygon/i
    );

    assert.throws(
      () =>
        spatialIntersectionTool.handler(
          {
            parcels,
            buffer: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            } as unknown as Feature<Polygon>,
          },
          TEST_CTX
        ),
      /Polygon or MultiPolygon/i
    );

    assert.throws(
      () =>
        spatialIntersectionTool.handler(
          {
            parcels,
            buffer: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Polygon', coordinates: [] },
            },
          },
          TEST_CTX
        ),
      /Polygon or MultiPolygon/i
    );
  });

  it('returns an empty summary when valid inputs have zero intersecting parcels and matches valid intersections', async () => {
    const bufferPoly = makeSquarePolygon(18.42, -33.93, 0.005);
    const farParcel = makeSquarePolygon(18.60, -34.10, 0.001, 'FAR-1');
    const nearParcel = makeSquarePolygon(18.421, -33.929, 0.001, 'NEAR-1');

    const emptyRes = await spatialIntersectionTool.handler(
      {
        parcels: { type: 'FeatureCollection', features: [farParcel] },
        buffer: bufferPoly,
      },
      TEST_CTX
    );
    const emptyPart = emptyRes.content.find((c) => c.type === 'json');
    assert.ok(emptyPart && emptyPart.type === 'json');
    const emptySummary = emptyPart.data as SpatialIntersectionSummary;
    assert.equal(emptySummary.totalParcels, 1);
    assert.equal(emptySummary.matched, 0);
    assert.deepEqual(emptySummary.matchedIds, []);
    assert.equal(emptySummary.bbox, null);

    const matchRes = await spatialIntersectionTool.handler(
      {
        parcels: { type: 'FeatureCollection', features: [farParcel, nearParcel] },
        buffer: bufferPoly,
      },
      TEST_CTX
    );
    const matchPart = matchRes.content.find((c) => c.type === 'json');
    assert.ok(matchPart && matchPart.type === 'json');
    const matchSummary = matchPart.data as SpatialIntersectionSummary;
    assert.equal(matchSummary.totalParcels, 2);
    assert.equal(matchSummary.matched, 1);
    assert.deepEqual(matchSummary.matchedIds, ['NEAR-1']);
    assert.ok(Array.isArray(matchSummary.bbox) && matchSummary.bbox.length === 4);
  });
});

describe('validateToolInput numeric bounds and nested object recursion', () => {
  it('enforces minimum/maximum on number and integer fields and accepts exact boundaries', () => {
    const bufferTool = spatialBufferTool as unknown as CapeWiseTool;
    assert.doesNotThrow(() =>
      validateToolInput(bufferTool, { center: CAPE_TOWN_CENTER, radiusMeters: MIN_BUFFER_RADIUS_METERS })
    );
    assert.doesNotThrow(() =>
      validateToolInput(bufferTool, { center: CAPE_TOWN_CENTER, radiusMeters: MAX_BUFFER_RADIUS_METERS })
    );
    assert.throws(
      () => validateToolInput(bufferTool, { center: CAPE_TOWN_CENTER, radiusMeters: 0.001 }),
      /must be >= 1/
    );
    assert.throws(
      () => validateToolInput(bufferTool, { center: CAPE_TOWN_CENTER, radiusMeters: 1e9 }),
      /must be <= 50000/
    );

    const intBoundedTool: CapeWiseTool = {
      name: 'test_int_bounds',
      description: 'Test integer bounds',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', minimum: 1, maximum: 10 },
        },
        required: ['limit'],
      },
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: () => ({ content: [], evidence: [] }),
    };
    assert.doesNotThrow(() => validateToolInput(intBoundedTool, { limit: 1 }));
    assert.doesNotThrow(() => validateToolInput(intBoundedTool, { limit: 10 }));
    assert.throws(() => validateToolInput(intBoundedTool, { limit: 0 }), /must be >= 1/);
    assert.throws(() => validateToolInput(intBoundedTool, { limit: 11 }), /must be <= 10/);
  });

  it('recurses into nested lineString.coordinates and skips omitted optional nested objects', () => {
    const corridorTool = spatialCorridorBufferTool as unknown as CapeWiseTool;

    // Optional lineString omitted when top-level coordinates is provided
    assert.doesNotThrow(() =>
      validateToolInput(corridorTool, {
        coordinates: [
          [18.4241, -33.9249],
          [18.4290, -33.9249],
        ],
        halfWidthMeters: MIN_CORRIDOR_HALF_WIDTH_METERS,
      })
    );

    // Oversized nested lineString.coordinates rejected before handler runs
    const overCapCoords: LngLat[] = Array.from(
      { length: MAX_CORRIDOR_VERTICES + 1 },
      (_, idx) => [18.4241 + idx * 0.00001, -33.9249]
    );
    assert.throws(
      () =>
        validateToolInput(corridorTool, {
          lineString: { type: 'LineString', coordinates: overCapCoords },
          halfWidthMeters: 10,
        }),
      /lineString\.coordinates.*exceeds maximum/i
    );

    // Wrong enum value on nested lineString.type rejected
    assert.throws(
      () =>
        validateToolInput(corridorTool, {
          lineString: {
            type: 'Polygon',
            coordinates: [
              [18.4241, -33.9249],
              [18.4290, -33.9249],
            ],
          },
          halfWidthMeters: 10,
        }),
      /lineString\.type.*must be one of/i
    );

    // halfWidthMeters below 0.5 rejected
    assert.throws(
      () =>
        validateToolInput(corridorTool, {
          coordinates: [
            [18.4241, -33.9249],
            [18.4290, -33.9249],
          ],
          halfWidthMeters: 0.1,
        }),
      /must be >= 0\.5/
    );
  });

  it('validates nested parcels.features and buffer.geometry on spatial_intersection', () => {
    const intersectionTool = spatialIntersectionTool as unknown as CapeWiseTool;
    const validBuffer = makeSquarePolygon(18.42, -33.93, 0.01);

    assert.throws(
      () =>
        validateToolInput(intersectionTool, {
          parcels: { type: 'FeatureCollection', features: [] },
          buffer: {},
        }),
      /missing required field "buffer\.geometry"/
    );

    assert.throws(
      () =>
        validateToolInput(intersectionTool, {
          parcels: { type: 'FeatureCollection', features: [] },
          buffer: {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          },
        }),
      /buffer\.geometry\.type.*must be one of/i
    );

    const oversizedFeatures = Array.from({ length: MAX_INTERSECTION_PARCELS + 1 }, () => ({}));
    assert.throws(
      () =>
        validateToolInput(intersectionTool, {
          parcels: { type: 'FeatureCollection', features: oversizedFeatures },
          buffer: validBuffer,
        }),
      /parcels\.features.*exceeds maximum/i
    );

    assert.doesNotThrow(() =>
      validateToolInput(intersectionTool, {
        parcels: { type: 'FeatureCollection', features: [makeSquarePolygon(18.42, -33.93, 0.001)] },
        buffer: validBuffer,
      })
    );
  });
});

describe('MCP jsonSchemaToZodShape spatial tool schemas', () => {
  it('enforces spatial_buffer radius bounds in Zod schema', () => {
    const schema = z.object(jsonSchemaToZodShape(spatialBufferTool.inputSchema));

    assert.equal(
      schema.safeParse({ center: CAPE_TOWN_CENTER, radiusMeters: MIN_BUFFER_RADIUS_METERS }).success,
      true
    );
    assert.equal(
      schema.safeParse({ center: CAPE_TOWN_CENTER, radiusMeters: MAX_BUFFER_RADIUS_METERS }).success,
      true
    );
    assert.equal(
      schema.safeParse({ center: CAPE_TOWN_CENTER, radiusMeters: 0.001 }).success,
      false
    );
    assert.equal(
      schema.safeParse({ center: CAPE_TOWN_CENTER, radiusMeters: 1e9 }).success,
      false
    );
  });

  it('enforces spatial_corridor_buffer vertex and width bounds in Zod schema', () => {
    const schema = z.object(jsonSchemaToZodShape(spatialCorridorBufferTool.inputSchema));
    const validLine: LngLat[] = [
      [18.4241, -33.9249],
      [18.4290, -33.9249],
    ];
    const overCapLine: LngLat[] = Array.from(
      { length: MAX_CORRIDOR_VERTICES + 1 },
      (_, idx) => [18.4241 + idx * 0.00001, -33.9249]
    );

    assert.equal(
      schema.safeParse({
        lineString: { type: 'LineString', coordinates: validLine },
        halfWidthMeters: MIN_CORRIDOR_HALF_WIDTH_METERS,
      }).success,
      true
    );
    assert.equal(
      schema.safeParse({
        coordinates: validLine,
        halfWidthMeters: MAX_CORRIDOR_HALF_WIDTH_METERS,
      }).success,
      true
    );
    assert.equal(
      schema.safeParse({
        lineString: { type: 'LineString', coordinates: overCapLine },
        halfWidthMeters: 10,
      }).success,
      false
    );
    assert.equal(
      schema.safeParse({
        coordinates: overCapLine,
        halfWidthMeters: 10,
      }).success,
      false
    );
    assert.equal(
      schema.safeParse({
        coordinates: validLine,
        halfWidthMeters: 0.25,
      }).success,
      false
    );
  });

  it('enforces spatial_intersection parcel cap and buffer geometry in Zod schema while allowing GeoJSON metadata', () => {
    const schema = z.object(jsonSchemaToZodShape(spatialIntersectionTool.inputSchema));
    const validBuffer = makeSquarePolygon(18.42, -33.93, 0.01, 'buf-1');

    assert.equal(
      schema.safeParse({
        parcels: {
          type: 'FeatureCollection',
          bbox: [18.42, -33.93, 18.43, -33.92],
          features: [makeSquarePolygon(18.421, -33.929, 0.001, 'p-1')],
        },
        buffer: validBuffer,
      }).success,
      true
    );

    assert.equal(
      schema.safeParse({
        parcels: { type: 'FeatureCollection', features: [] },
        buffer: {},
      }).success,
      false
    );

    assert.equal(
      schema.safeParse({
        parcels: {
          type: 'FeatureCollection',
          features: Array.from({ length: MAX_INTERSECTION_PARCELS + 1 }, () => ({})),
        },
        buffer: validBuffer,
      }).success,
      false
    );
  });
});
