/**
 * ============================================================
 * FILE: src/agent-core/tools/spatialCorridorBuffer.ts
 * PURPOSE:
 *   Deterministic geometry-only agent tool that computes geodesic trench length
 *   and builds a buffered linear corridor polygon around a WGS84 LineString
 *   using modular @turf/* packages. Enforces Null-Island [0, 0] and EPSG:4326
 *   bounds guardrails before any math runs and emits a Tier-0 evidence item
 *   with source timestamps (zero external egress).
 *
 * RESPONSIBILITIES:
 *   - Validate every LineString vertex against [-180, 180] x [-90, 90] and
 *     reject Null-Island [0, 0] or non-finite coordinates.
 *   - Compute geodesic trench length (meters and kilometers) with @turf/length.
 *   - Compute buffered corridor polygon with @turf/buffer and bbox with @turf/bbox.
 *   - Emit Tier-0 computed evidence with advisory wayleave disclaimer metadata.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'spatial_corridor_buffer';
 *   sibling to 'spatial_buffer' for linear infrastructure and FTTH trench
 *   corridor workflows. Pure TypeScript with zero framework imports.
 *
 * KEY ELEMENTS:
 *   - SpatialCorridorBufferInput / SpatialCorridorBufferOutput
 *   - spatialCorridorBufferTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @turf/buffer, @turf/length, @turf/bbox, @turf/helpers (modular only)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem, LngLat)
 *
 * DATA FLOW:
 *   Input: { coordinates?: LngLat[], lineString?: { type: 'LineString', coordinates: LngLat[] }, halfWidthMeters: number }
 *   Output: ToolResult with buffered corridor GeoJSON Feature, length metrics,
 *           bbox, and Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation for linear corridor trenching &
 *     wayleave conflict screener.
 *   - 2026-12-31: Enforced vertex count, trench length, and minimum half-width
 *     bounds in both inputSchema and handler before Turf.js math runs.
 *   - 2026-12-31: Added backward-compatible centerline alias in input contract,
 *     extractAndValidateLineCoords, and inputSchema.
 *   - 2027-01-01: Updated centerline inputSchema to type: ['object', 'array']
 *     with matching LngLat[] bounds so stepContract and MCP Zod accept both
 *     LineString objects and LngLat[] arrays.
 *
 * AI AGENT NOTES:
 *   - Buffer width is always half-width in meters; do not assume default Turf km units.
 *   - Never import Express, Firebase, or the @turf/turf barrel inside agent-core.
 * ============================================================
 */

import turfBbox from '@turf/bbox';
import turfBuffer from '@turf/buffer';
import { lineString as turfLineString } from '@turf/helpers';
import turfLength from '@turf/length';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

export interface SpatialCorridorBufferInput {
  /** Direct WGS84 [lng, lat] vertex list for the trench centerline. */
  coordinates?: LngLat[];
  /** Optional GeoJSON LineString wrapper (alternative to top-level coordinates). */
  lineString?: {
    type: 'LineString';
    coordinates: LngLat[];
  };
  /** Backward-compatible alias for lineString or coordinate list. */
  centerline?:
    | {
        type: 'LineString';
        coordinates: LngLat[];
      }
    | LngLat[];
  /** Corridor buffer half-width in meters (positive finite number, <= 5000m). */
  halfWidthMeters: number;
}

export interface SpatialCorridorBufferOutput {
  type: 'Feature';
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  properties: {
    halfWidthMeters: number;
    trenchLengthMeters: number;
    trenchLengthKm: number;
    vertexCount: number;
    bbox: [number, number, number, number];
    capturedAt: string;
    advisoryDisclaimer: string;
  };
}

export const MIN_CORRIDOR_HALF_WIDTH_METERS = 0.5;
export const MAX_CORRIDOR_HALF_WIDTH_METERS = 5_000;
export const MAX_CORRIDOR_VERTICES = 500;
export const MAX_CORRIDOR_LENGTH_METERS = 50_000;
const WAYLEAVE_ADVISORY_DISCLAIMER =
  'Advisory wayleave corridor buffer only — not an approved City of Cape Town Wayleave Management System permit or Professional Land Surveyor (PLS) certified plan.';

function extractAndValidateLineCoords(input: SpatialCorridorBufferInput): LngLat[] {
  const centerlineCoords = Array.isArray(input.centerline)
    ? input.centerline
    : input.centerline?.type === 'LineString' && Array.isArray(input.centerline.coordinates)
      ? input.centerline.coordinates
      : null;

  const raw = Array.isArray(input.coordinates)
    ? input.coordinates
    : input.lineString?.type === 'LineString' && Array.isArray(input.lineString.coordinates)
      ? input.lineString.coordinates
      : centerlineCoords;

  if (!raw || raw.length < 2) {
    throw new Error(
      'spatial_corridor_buffer requires a WGS84 LineString with at least 2 [lng, lat] vertices'
    );
  }
  if (raw.length > MAX_CORRIDOR_VERTICES) {
    throw new Error(
      `spatial_corridor_buffer supports at most ${MAX_CORRIDOR_VERTICES} vertices (received ${raw.length})`
    );
  }

  return raw.map((pt, idx) => {
    if (!Array.isArray(pt) || pt.length !== 2) {
      throw new Error(`vertex #${idx + 1} must be a [lng, lat] tuple`);
    }
    const tuple: LngLat = [pt[0], pt[1]];
    assertValidLngLatGuard(tuple, {
      tolerance: NULL_ISLAND_EPSILON_1E4,
      order: 'null-first',
      requireTuple: true,
      messages: {
        invalidTuple: () => `vertex #${idx + 1} must be a [lng, lat] tuple`,
        nullIsland: () =>
          `Null-Island guardrail: refusing to buffer corridor with vertex #${idx + 1} at [0,0]`,
        nonFinite: () => `vertex #${idx + 1} must contain finite numbers`,
        outOfBounds: (lng, lat) =>
          `vertex #${idx + 1} out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
      },
    });
    return tuple;
  });
}

export const spatialCorridorBufferTool: CapeWiseTool<SpatialCorridorBufferInput> = {
  name: 'spatial_corridor_buffer',
  description:
    'Compute geodesic trench length and a buffered corridor polygon around a WGS84 LineString for a positive half-width in meters.',
  inputSchema: {
    type: 'object',
    properties: {
      coordinates: {
        type: 'array',
        minItems: 2,
        maxItems: MAX_CORRIDOR_VERTICES,
        items: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
      },
      lineString: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['LineString'] },
          coordinates: {
            type: 'array',
            minItems: 2,
            maxItems: MAX_CORRIDOR_VERTICES,
            items: {
              type: 'array',
              items: { type: 'number' },
              minItems: 2,
              maxItems: 2,
            },
          },
        },
        required: ['type', 'coordinates'],
      },
      centerline: {
        type: ['object', 'array'],
        minItems: 2,
        maxItems: MAX_CORRIDOR_VERTICES,
        items: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
        },
        properties: {
          type: { type: 'string', enum: ['LineString'] },
          coordinates: {
            type: 'array',
            minItems: 2,
            maxItems: MAX_CORRIDOR_VERTICES,
            items: {
              type: 'array',
              items: { type: 'number' },
              minItems: 2,
              maxItems: 2,
            },
          },
        },
        required: ['type', 'coordinates'],
      },
      halfWidthMeters: {
        type: 'number',
        minimum: MIN_CORRIDOR_HALF_WIDTH_METERS,
        maximum: MAX_CORRIDOR_HALF_WIDTH_METERS,
      },
    },
    required: ['halfWidthMeters'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    const coords = extractAndValidateLineCoords(input);
    if (
      typeof input.halfWidthMeters !== 'number' ||
      !Number.isFinite(input.halfWidthMeters) ||
      input.halfWidthMeters < MIN_CORRIDOR_HALF_WIDTH_METERS ||
      input.halfWidthMeters > MAX_CORRIDOR_HALF_WIDTH_METERS
    ) {
      throw new Error(
        `halfWidthMeters must be a positive finite number between ${MIN_CORRIDOR_HALF_WIDTH_METERS}m and ${MAX_CORRIDOR_HALF_WIDTH_METERS}m`
      );
    }

    const line = turfLineString(coords);
    const lengthKmRaw = turfLength(line, { units: 'kilometers' });
    const trenchLengthMeters = Number((lengthKmRaw * 1000).toFixed(2));
    const trenchLengthKm = Number(lengthKmRaw.toFixed(4));
    if (!Number.isFinite(trenchLengthMeters) || trenchLengthMeters <= 0) {
      throw new Error('LineString must have a positive geodesic length');
    }
    if (trenchLengthMeters > MAX_CORRIDOR_LENGTH_METERS) {
      throw new Error(
        `Corridor trench length (${trenchLengthMeters}m) exceeds maximum allowed length of ${MAX_CORRIDOR_LENGTH_METERS}m`
      );
    }

    const buffered = turfBuffer(line, input.halfWidthMeters, { units: 'meters' });
    if (
      !buffered ||
      (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')
    ) {
      throw new Error('buffer returned null for the supplied corridor LineString');
    }

    const rawBbox = turfBbox(buffered);
    const bbox: [number, number, number, number] = [
      rawBbox[0],
      rawBbox[1],
      rawBbox[2],
      rawBbox[3],
    ];
    const capturedAt = new Date().toISOString();

    const output: SpatialCorridorBufferOutput = {
      type: 'Feature',
      geometry: {
        type: buffered.geometry.type,
        coordinates: buffered.geometry.coordinates,
      },
      properties: {
        halfWidthMeters: input.halfWidthMeters,
        trenchLengthMeters,
        trenchLengthKm,
        vertexCount: coords.length,
        bbox,
        capturedAt,
        advisoryDisclaimer: WAYLEAVE_ADVISORY_DISCLAIMER,
      },
    };

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:corridor_buffer`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'spatial_corridor_buffer',
      capturedAt,
      geometryType: buffered.geometry.type === 'Polygon' ? 'polygon' : 'multipolygon',
      confidence: 'high',
      tier: 0,
      assertions: [
        `Computed ${input.halfWidthMeters}m corridor buffer along ${trenchLengthMeters}m (${trenchLengthKm} km) trench polyline (${coords.length} vertices)`,
        WAYLEAVE_ADVISORY_DISCLAIMER,
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Created a ${input.halfWidthMeters}m corridor buffer along a ${trenchLengthMeters}m (${trenchLengthKm} km) alignment.`,
        },
      ],
      evidence: [evidence],
    };
  },
};
