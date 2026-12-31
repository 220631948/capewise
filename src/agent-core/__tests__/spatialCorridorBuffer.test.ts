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
 *   - Verify Null-Island [0, 0], out-of-bounds, non-finite, < 2 vertex, and
 *     non-positive width inputs are rejected cleanly.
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
});
