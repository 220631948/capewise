/**
 * ============================================================
 * FILE: src/agent-core/__tests__/spatialCorridorBuffer.test.ts
 * PURPOSE:
 *   Unit tests for the spatial_corridor_buffer agent tool and its registration
 *   in REGISTERED_TOOL_NAMES / createDefaultRegistry.
 *
 * RESPONSIBILITIES:
 *   - Verify valid WGS84 LineString + positive halfWidthMeters returns a
 *     buffered corridor polygon, trench length (m & km), bbox, and Tier-0 evidence.
 *   - Verify Null-Island [0, 0], out-of-bounds, non-finite, < 2 vertex,
 *     over-cap vertex, over-cap trench length, and out-of-range half-width
 *     inputs are rejected cleanly, while exact boundary values are accepted.
 *   - Verify spatial_corridor_buffer appears in REGISTERED_TOOL_NAMES and
 *     createDefaultRegistry with zero external egress.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../tools/spatialCorridorBuffer
 *   - ../tools/registry
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CORRIDOR_HALF_WIDTH_METERS,
  MAX_CORRIDOR_LENGTH_METERS,
  MAX_CORRIDOR_VERTICES,
  MIN_CORRIDOR_HALF_WIDTH_METERS,
  spatialCorridorBufferTool,
  type SpatialCorridorBufferOutput,
} from '../tools/spatialCorridorBuffer';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry, findTool } from '../tools/registry';
import type { AgentEngineDeps, AgentToolContext } from '../types';

const TEST_CTX: AgentToolContext = {
  userId: 'engineer-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-corridor',
  traceId: 'trace-corridor-001',
  budgetRemainingCent: 100,
};

const STUB_DEPS: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date('2026-12-30T10:00:00Z'),
  newId: () => 'id-1',
};

describe('spatial_corridor_buffer agent tool', () => {
  it('is registered in REGISTERED_TOOL_NAMES and createDefaultRegistry with zero egress', () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('spatial_corridor_buffer'));
    const registry = createDefaultRegistry(STUB_DEPS);
    const tool = findTool(registry, 'spatial_corridor_buffer');
    assert.equal(tool.name, 'spatial_corridor_buffer');
    assert.deepEqual(tool.egress, []);
    assert.equal(tool.costEstimateCent, 0);
  });

  it('buffers a valid WGS84 LineString and emits Tier-0 evidence with length & timestamp', async () => {
    const result = await spatialCorridorBufferTool.handler(
      {
        lineString: {
          type: 'LineString',
          coordinates: [
            [18.4241, -33.9249],
            [18.4290, -33.9249],
          ],
        },
        halfWidthMeters: 20,
      },
      TEST_CTX,
    );

    const jsonPart = result.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const output = jsonPart.data as SpatialCorridorBufferOutput;

    assert.equal(output.type, 'Feature');
    assert.equal(output.geometry.type, 'Polygon');
    assert.equal(output.properties.halfWidthMeters, 20);
    assert.ok(output.properties.trenchLengthMeters > 400 && output.properties.trenchLengthMeters < 500);
    assert.equal(output.properties.vertexCount, 2);
    assert.equal(output.properties.bbox.length, 4);
    assert.ok(output.properties.advisoryDisclaimer.includes('Wayleave Management System'));

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].toolName, 'spatial_corridor_buffer');
    assert.equal(result.evidence[0].tier, 0);
    assert.ok(result.evidence[0].capturedAt.length > 0);
  });

  it('rejects Null-Island [0, 0], out-of-bounds, and invalid halfWidthMeters', () => {
    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            coordinates: [
              [18.4241, -33.9249],
              [0, 0],
            ],
            halfWidthMeters: 15,
          },
          TEST_CTX,
        ),
      /Null-Island/i,
    );

    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            coordinates: [
              [18.4241, -33.9249],
              [18.4290, -95.0],
            ],
            halfWidthMeters: 15,
          },
          TEST_CTX,
        ),
      /out of range/i,
    );

    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            coordinates: [
              [18.4241, -33.9249],
              [18.4290, -33.9249],
            ],
            halfWidthMeters: -10,
          },
          TEST_CTX,
        ),
      /positive finite/i,
    );
  });

  it('rejects halfWidthMeters below 0.5m and accepts exact 0.5m and 5,000m boundaries', async () => {
    const validLine: [number, number][] = [
      [18.4241, -33.9249],
      [18.4290, -33.9249],
    ];

    for (const badWidth of [0, 0.001, 0.49, MAX_CORRIDOR_HALF_WIDTH_METERS + 1]) {
      assert.throws(
        () =>
          spatialCorridorBufferTool.handler(
            { coordinates: validLine, halfWidthMeters: badWidth },
            TEST_CTX,
          ),
        /halfWidthMeters must be a positive finite number/i,
      );
    }

    const minRes = await spatialCorridorBufferTool.handler(
      { coordinates: validLine, halfWidthMeters: MIN_CORRIDOR_HALF_WIDTH_METERS },
      TEST_CTX,
    );
    const minPart = minRes.content.find((c) => c.type === 'json');
    assert.ok(minPart && minPart.type === 'json');
    assert.equal(
      (minPart.data as SpatialCorridorBufferOutput).properties.halfWidthMeters,
      MIN_CORRIDOR_HALF_WIDTH_METERS,
    );

    const maxRes = await spatialCorridorBufferTool.handler(
      { coordinates: validLine, halfWidthMeters: MAX_CORRIDOR_HALF_WIDTH_METERS },
      TEST_CTX,
    );
    const maxPart = maxRes.content.find((c) => c.type === 'json');
    assert.ok(maxPart && maxPart.type === 'json');
    assert.equal(
      (maxPart.data as SpatialCorridorBufferOutput).properties.halfWidthMeters,
      MAX_CORRIDOR_HALF_WIDTH_METERS,
    );
  });

  it('rejects vertex counts above MAX_CORRIDOR_VERTICES and accepts exact vertex cap', async () => {
    const exactCapCoords: [number, number][] = Array.from(
      { length: MAX_CORRIDOR_VERTICES },
      (_, idx) => [18.4241 + idx * 0.00001, -33.9249],
    );
    const exactRes = await spatialCorridorBufferTool.handler(
      { coordinates: exactCapCoords, halfWidthMeters: 10 },
      TEST_CTX,
    );
    const exactPart = exactRes.content.find((c) => c.type === 'json');
    assert.ok(exactPart && exactPart.type === 'json');
    assert.equal(
      (exactPart.data as SpatialCorridorBufferOutput).properties.vertexCount,
      MAX_CORRIDOR_VERTICES,
    );

    const overCapCoords: [number, number][] = [
      ...exactCapCoords,
      [18.4241 + MAX_CORRIDOR_VERTICES * 0.00001, -33.9249],
    ];
    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          { coordinates: overCapCoords, halfWidthMeters: 10 },
          TEST_CTX,
        ),
      new RegExp(`at most ${MAX_CORRIDOR_VERTICES} vertices`, 'i'),
    );
  });

  it('rejects corridor alignments exceeding MAX_CORRIDOR_LENGTH_METERS', () => {
    // ~0.6 degrees of latitude is ~66.7 km (> 50,000m cap)
    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            coordinates: [
              [18.4241, -33.9249],
              [18.4241, -33.3249],
            ],
            halfWidthMeters: 20,
          },
          TEST_CTX,
        ),
      new RegExp(`exceeds maximum allowed length of ${MAX_CORRIDOR_LENGTH_METERS}m`, 'i'),
    );
  });

  it('accepts LngLat[] arrays for centerline and rejects invalid centerline tuples or lengths', async () => {
    const result = await spatialCorridorBufferTool.handler(
      {
        centerline: [
          [18.4241, -33.9249],
          [18.4290, -33.9249],
        ],
        halfWidthMeters: 15,
      },
      TEST_CTX,
    );
    const jsonPart = result.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const output = jsonPart.data as SpatialCorridorBufferOutput;
    assert.equal(output.type, 'Feature');
    assert.equal(output.geometry.type, 'Polygon');
    assert.equal(output.properties.vertexCount, 2);

    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            centerline: [[18.4241, -33.9249]],
            halfWidthMeters: 15,
          },
          TEST_CTX,
        ),
      /at least 2/i,
    );

    assert.throws(
      () =>
        spatialCorridorBufferTool.handler(
          {
            centerline: [
              [18.4241, -33.9249],
              [0, 0],
            ],
            halfWidthMeters: 15,
          },
          TEST_CTX,
        ),
      /Null-Island/i,
    );
  });
});
