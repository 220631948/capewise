/**
 * ============================================================
 * FILE: src/agent-core/tools/spatialIntersection.ts
 * PURPOSE:
 *   Local geometry tool that filters a parcel FeatureCollection against a
 *   buffer polygon using Turf.js booleanIntersects / intersect. It keeps
 *   heavy geometric work egress-free and returns a geometry-only result
 *   plus Tier-0 evidence; no external call is made.
 *
 * RESPONSIBILITIES:
 *   - Intersect parcel features with a buffer polygon.
 *   - Provide count, feature ids, and bounding box summary to the loop.
 *   - Return an empty-but-valid result when nothing intersects (partial
 *     answer path, per D15) instead of throwing.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'spatial_intersection'; the parcels_in_buffer plan step
 *   depends on a prior spatial_buffer step and an upstream cct_parcels
 *   fetch.
 *
 * KEY ELEMENTS:
 *   - SpatialIntersectionInput / SpatialIntersectionSummary
 *   - spatialIntersectionTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @turf/bbox (bbox), @turf/boolean-intersects (booleanIntersects),
 *     @turf/helpers (featureCollection)
 *   - ../planner/spatialValidation (validateGeoJsonFeature, bboxesOverlap,
 *     vertex/work budget constants)
 *   - ../types (CapeWiseTool, ToolResult, LngLat, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     parcels: GeoJSON FeatureCollection, buffer: Polygon/MultiPolygon Feature
 *   Output:
 *     ToolResult with a summary {count, matchedIds, bbox} + Tier-0 evidence
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Enforced shared GeoJSON geometry/ring/Null-Island/vertex-budget
 *     validation for buffer and every parcel feature plus AABB bbox pre-filtering
 *     before @turf/boolean-intersects executes.
 *   - 2026-12-31: Added MAX_INTERSECTION_PARCELS cap, structured parcels/buffer
 *     inputSchema, and buffer geometry validation before booleanIntersects runs.
 *   - 2026-11-01 (PERF-005): `bbox`, `booleanIntersects` and `featureCollection`
 *     now come from their `@turf/*` subpackages instead of the `@turf/turf`
 *     barrel (tree-shaking). Same v7 functions and signatures.
 *   - 2026-09-06: Skeleton uses booleanIntersects for robust filtering;
 *     full clip via turf.intersect is left as an optimization follow-up.
 *
 * AI AGENT NOTES:
 *   - turf v7 intersect() takes a FeatureCollection; booleanIntersects works
 *     on two features. Each lives in its own `@turf/*` subpackage (not the
 *     `@turf/turf` barrel) so only what is used gets bundled.
 *   - Never mutate the incoming parcels collection; always derive arrays.
 * ============================================================
 */
import bbox from '@turf/bbox';
import booleanIntersects from '@turf/boolean-intersects';
import { featureCollection as fc } from '@turf/helpers';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import {
  MAX_GEOMETRY_VERTICES,
  MAX_INTERSECTION_VERTEX_WORK,
  MAX_TOTAL_SPATIAL_VERTICES,
  bboxesOverlap,
  checkIntersectionVertexWorkBudget,
  validateGeoJsonFeature,
  type SpatialBbox,
} from '../planner/spatialValidation';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';

export interface SpatialIntersectionInput {
  parcels: FeatureCollection;
  buffer: Feature<Polygon | MultiPolygon>;
}

export interface SpatialIntersectionSummary {
  totalParcels: number;
  matched: number;
  matchedIds: string[];
  bbox: ReturnType<typeof bbox> | null;
}

export const MAX_INTERSECTION_PARCELS = 2_000;

export const spatialIntersectionTool: CapeWiseTool<SpatialIntersectionInput> = {
  name: 'spatial_intersection',
  description:
    'Filter parcel features to those intersecting a given buffer polygon (local, no egress).',
  inputSchema: {
    type: 'object',
    properties: {
      parcels: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['FeatureCollection'] },
          features: {
            type: 'array',
            maxItems: MAX_INTERSECTION_PARCELS,
            items: { type: 'object' },
          },
        },
        required: ['features'],
        additionalProperties: true,
      },
      buffer: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['Feature'] },
          geometry: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['Polygon', 'MultiPolygon'] },
              coordinates: { type: 'array', minItems: 1 },
            },
            required: ['type', 'coordinates'],
            additionalProperties: true,
          },
        },
        required: ['geometry'],
        additionalProperties: true,
      },
    },
    required: ['parcels', 'buffer'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!input.parcels || !Array.isArray(input.parcels.features)) {
      throw new Error('parcels must be a GeoJSON FeatureCollection');
    }
    if (input.parcels.features.length > MAX_INTERSECTION_PARCELS) {
      throw new Error(
        `parcels.features exceeds maximum of ${MAX_INTERSECTION_PARCELS} features (received ${input.parcels.features.length})`
      );
    }
    const bufferValidation = validateGeoJsonFeature(input.buffer, {
      label: 'buffer',
      allowedTypes: ['Polygon', 'MultiPolygon'],
      maxVertices: MAX_GEOMETRY_VERTICES,
      remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES,
      totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
    });
    if (!bufferValidation.valid || !bufferValidation.bbox) {
      throw new Error(
        bufferValidation.error ??
          'buffer must be a GeoJSON Feature with a Polygon or MultiPolygon geometry'
      );
    }

    const bufferBbox: SpatialBbox = bufferValidation.bbox;
    let totalVertices = bufferValidation.vertexCount;
    let parcelVertices = 0;

    const validatedParcels: Array<{ feature: Feature; bbox: SpatialBbox }> = [];
    for (let i = 0; i < input.parcels.features.length; i += 1) {
      const feature = input.parcels.features[i];
      const parcelValidation = validateGeoJsonFeature(feature, {
        label: `parcels.features[${i}]`,
        maxVertices: MAX_GEOMETRY_VERTICES,
        remainingVertexBudget: MAX_TOTAL_SPATIAL_VERTICES - totalVertices,
        totalVertexCap: MAX_TOTAL_SPATIAL_VERTICES,
      });
      if (!parcelValidation.valid || !parcelValidation.bbox) {
        throw new Error(
          parcelValidation.error ??
            `parcels.features[${i}] must be a GeoJSON Feature with a valid geometry`
        );
      }
      totalVertices += parcelValidation.vertexCount;
      parcelVertices += parcelValidation.vertexCount;
      const workErr = checkIntersectionVertexWorkBudget(
        bufferValidation.vertexCount,
        parcelVertices,
        MAX_INTERSECTION_VERTEX_WORK
      );
      if (workErr) {
        throw new Error(workErr);
      }
      validatedParcels.push({
        feature: feature as Feature,
        bbox: parcelValidation.bbox,
      });
    }

    const matched: Feature[] = [];
    for (const candidate of validatedParcels) {
      if (!bboxesOverlap(candidate.bbox, bufferBbox)) {
        continue;
      }
      if (booleanIntersects(candidate.feature, input.buffer as Feature)) {
        matched.push(candidate.feature);
      }
    }

    const summary: SpatialIntersectionSummary = {
      totalParcels: input.parcels.features.length,
      matched: matched.length,
      matchedIds: matched
        .map((feat) =>
          String(
            feat.id ??
              feat.properties?.PRTY_NMBR ??
              feat.properties?.SL_LAND_PRCL_KEY ??
              ''
          )
        )
        .filter(Boolean)
        .slice(0, 100),
      bbox: matched.length > 0 ? (bbox(fc(matched)) as [number, number, number, number]) : null,
    };

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:intersection`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'spatial_intersection',
      capturedAt: new Date().toISOString(),
      geometryType: 'polygon',
      confidence: 'high',
      tier: 0,
      assertions: [
        `${summary.matched} of ${summary.totalParcels} parcels intersect the buffer`,
      ],
    };

    return {
      content: [
        { type: 'json', data: summary },
        {
          type: 'text',
          text: `${summary.matched}/${summary.totalParcels} parcels intersect the buffer`,
        },
      ],
      evidence: [evidence],
    };
  },
};