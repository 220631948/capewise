/**
 * ============================================================
 * FILE: src/agent-core/tools/spatialBuffer.ts
 * PURPOSE:
 *   Deterministic geometry-only tool that builds a radial buffer polygon
 *   around a WGS84 center point using Turf.js. It enforces the CapeWise
 *   Null-Island and coordinate-range guardrails before any math runs and
 *   emits a geometry-only evidence item (no external egress).
 *
 * RESPONSIBILITIES:
 *   - Validate center against [-180,180] x [-90,90] and reject [0,0].
 *   - Compute turf.buffer of a turf.point by radiusMeters.
 *   - Return the buffer Feature plus a Tier-0 evidence item describing
 *     the computed geometry.
 *
 * ARCHITECTURE ROLE:
 *   Registered in tools/registry as 'spatial_buffer'; consumed by the
 *   deterministic planner for the parcels_in_buffer intent and by the
 *   execution loop as a local (egress-free) first step.
 *
 * KEY ELEMENTS:
 *   - SpatialBufferInput / SpatialBufferOutput
 *   - spatialBufferTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @turf/buffer (buffer), @turf/helpers (point)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lng, lat], radiusMeters: number
 *   Output:
 *     ToolResult with GeoJSON polygon JSON + geometry-only EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added MIN_BUFFER_RADIUS_METERS / MAX_BUFFER_RADIUS_METERS
 *     bounds to inputSchema and handler before turf.buffer runs.
 *   - 2026-11-01 (PERF-005): `buffer` and `point` now come from `@turf/buffer`
 *     and `@turf/helpers` instead of the `@turf/turf` barrel (tree-shaking).
 *     Same v7 functions and signatures — no call-site change.
 *   - 2026-09-06: Initial buffer tool matching SpatialComputationService
 *     guardrail behavior, isolated inside agent-core.
 *
 * AI AGENT NOTES:
 *   - Buffer radius is always in meters; do not assume default turf units.
 *   - turf.buffer can return null for degenerate inputs; treat null as a
 *     structured error, never as an empty polygon.
 * ============================================================
 */
import buffer from '@turf/buffer';
import { point } from '@turf/helpers';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';

export interface SpatialBufferInput {
  center: LngLat;
  radiusMeters: number;
}

export interface SpatialBufferOutput {
  type: 'Feature';
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  properties: {
    radiusMeters: number;
    center: LngLat;
  };
}

export const MIN_BUFFER_RADIUS_METERS = 1;
export const MAX_BUFFER_RADIUS_METERS = 50_000;

function assertValidCenter(lngLat: LngLat): void {
  assertValidLngLatGuard(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing to buffer around [0,0]',
      nonFinite: () => 'center must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `center out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

export const spatialBufferTool: CapeWiseTool<SpatialBufferInput> = {
  name: 'spatial_buffer',
  description:
    'Compute a radial buffer polygon around a WGS84 [lng, lat] center for the given radius in meters.',
  inputSchema: {
    type: 'object',
    properties: {
      center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      radiusMeters: {
        type: 'number',
        minimum: MIN_BUFFER_RADIUS_METERS,
        maximum: MAX_BUFFER_RADIUS_METERS,
      },
    },
    required: ['center', 'radiusMeters'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    assertValidCenter(input.center);
    if (
      typeof input.radiusMeters !== 'number' ||
      !Number.isFinite(input.radiusMeters) ||
      input.radiusMeters < MIN_BUFFER_RADIUS_METERS ||
      input.radiusMeters > MAX_BUFFER_RADIUS_METERS
    ) {
      throw new Error(
        `radiusMeters must be a positive finite number between ${MIN_BUFFER_RADIUS_METERS}m and ${MAX_BUFFER_RADIUS_METERS}m`
      );
    }

    const buffered = buffer(point(input.center), input.radiusMeters, {
      units: 'meters',
    });
    if (!buffered) {
      throw new Error(
        `buffer returned null for center ${JSON.stringify(input.center)}`
      );
    }

    const output: SpatialBufferOutput = {
      type: 'Feature',
      geometry: {
        type: buffered.geometry.type,
        coordinates: buffered.geometry.coordinates,
      },
      properties: {
        radiusMeters: input.radiusMeters,
        center: input.center,
      },
    };

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:buffer`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'spatial_buffer',
      capturedAt: new Date().toISOString(),
      geometryType: buffered.geometry.type === 'Polygon' ? 'polygon' : 'multipolygon',
      confidence: 'high',
      tier: 0,
      assertions: [
        `Computed ${input.radiusMeters}m buffer around [${input.center[0]}, ${input.center[1]}]`,
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Created a ${input.radiusMeters}m buffer around [${input.center.join(', ')}]`,
        },
      ],
      evidence: [evidence],
    };
  },
};