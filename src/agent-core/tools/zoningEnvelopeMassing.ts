/**
 * ============================================================
 * FILE: src/agent-core/tools/zoningEnvelopeMassing.ts
 * PURPOSE:
 *   Tier-0 local agent tool that computes City of Cape Town Development
 *   Management Scheme (DMS) statutory bulk rights, setback-adjusted
 *   buildable footprints, and 3D MapLibre fill-extrusion GeoJSON features
 *   offline with zero network egress.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] bounds and reject Null-Island [0, 0]
 *     on optional center and parcel geometry coordinates before computation.
 *   - Wrap calculateStatutoryBulk, createZoningEnvelopeFeature, and
 *     calculateBuildableFootprint from ZoningEnvelopeMassingService.ts.
 *   - Emit a Tier-0 EvidenceItem (source: 'computed') with statutory
 *     bulk assertions and MapLibre extrusion properties.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'zoning_envelope_massing' in src/agent-core/tools/registry.ts.
 *   Pure TypeScript, zero network egress (egress: []), framework-free.
 *
 * KEY ELEMENTS:
 *   - ZoningEnvelopeMassingToolInput
 *   - ZoningEnvelopeMassingToolOutput
 *   - createZoningEnvelopeMassingTool(deps)
 *
 * DEPENDENCIES:
 *   - @turf/area (derive parcel area when geometry is supplied without area)
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentEngineDeps, LngLat)
 *   - ../../services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input:  { zoningCode, parcelAreaSqm?, geometry?, center?, erfNumber?, heightOption?, applySetbacks? }
 *   Output: ToolResult with statutory bulk, 3D envelope GeoJSON feature,
 *           buildable footprint, and Tier-0 EvidenceItem.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation exposing DMS bulk & 3D envelope
 *     massing to agent-core.
 *
 * AI AGENT NOTES:
 *   - Zero external egress (egress: []); deterministic local math only.
 *   - Always reject Null-Island [0, 0] and out-of-range WGS84 coordinates.
 * ============================================================
 */

import area from '@turf/area';
import type { MultiPolygon, Polygon } from 'geojson';
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  DMS_STATUTORY_DISCLAIMER,
  SpatialBoundaryFailure,
  SpatialThresholdFailure,
  calculateBuildableFootprint,
  calculateStatutoryBulk,
  createZoningEnvelopeFeature,
  type BuildableFootprintResult,
  type StatutoryBulkEnvelope,
  type ZoningEnvelopeFeature,
} from '../../services/ZoningEnvelopeMassingService';

export interface ZoningEnvelopeMassingToolInput {
  zoningCode: string;
  parcelAreaSqm?: number;
  geometry?: Polygon | MultiPolygon;
  center?: LngLat;
  erfNumber?: string | number;
  heightOption?: 'wallPlate' | 'roof';
  applySetbacks?: boolean;
}

export interface ZoningEnvelopeMassingToolOutput {
  bulk: StatutoryBulkEnvelope;
  envelopeFeature: ZoningEnvelopeFeature | null;
  buildableFootprint: BuildableFootprintResult | null;
  advisory: string;
}

function assertValidLngLat(coord: LngLat, label: string): void {
  if (!Array.isArray(coord) || coord.length !== 2) {
    throw new SpatialBoundaryFailure(`${label} must be a [longitude, latitude] tuple.`);
  }
  const [lng, lat] = coord;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new SpatialBoundaryFailure(`${label} contains non-finite coordinates.`);
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new SpatialBoundaryFailure(
      `${label} [${lng}, ${lat}] falls outside EPSG:4326 bounds [-180..180, -90..90].`
    );
  }
  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) {
    throw new SpatialThresholdFailure(
      `Null-Island coordinates [0, 0] rejected for ${label}.`
    );
  }
}

function assertValidGeometryCoordinates(geometry: Polygon | MultiPolygon): void {
  const rings: number[][][] =
    geometry.type === 'Polygon'
      ? geometry.coordinates
      : geometry.coordinates.flat();

  if (!Array.isArray(rings) || rings.length === 0) {
    throw new SpatialBoundaryFailure('Parcel geometry contains no coordinate rings.');
  }

  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new SpatialBoundaryFailure('Parcel polygon ring must have at least 4 positions.');
    }
    for (const pos of ring) {
      if (!Array.isArray(pos) || pos.length < 2) {
        throw new SpatialBoundaryFailure('Parcel geometry position must be [lng, lat].');
      }
      assertValidLngLat([pos[0], pos[1]], 'geometry position');
    }
  }
}

export function createZoningEnvelopeMassingTool(
  deps: AgentEngineDeps
): CapeWiseTool<ZoningEnvelopeMassingToolInput> {
  return {
    name: 'zoning_envelope_massing',
    description:
      'Compute City of Cape Town DMS statutory bulk rights (max GFA, floor space caps, height, coverage, setbacks), buildable footprint, and 3D MapLibre extrusion GeoJSON offline with zero egress.',
    inputSchema: {
      type: 'object',
      properties: {
        zoningCode: {
          type: 'string',
          description: 'City of Cape Town DMS zoning code (e.g. SR1, GR2, GB5, MU2).',
        },
        parcelAreaSqm: {
          type: 'number',
          description: 'Parcel area in square meters (optional when geometry is supplied).',
        },
        geometry: {
          type: 'object',
          description: 'Optional EPSG:4326 GeoJSON Polygon or MultiPolygon parcel geometry.',
        },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Optional parcel centroid [lng, lat] in EPSG:4326.',
        },
        erfNumber: {
          type: 'string',
          description: 'Optional erf number for feature labeling.',
        },
        heightOption: {
          type: 'string',
          enum: ['wallPlate', 'roof'],
          description: 'Height measurement reference (wallPlate or roof).',
        },
        applySetbacks: {
          type: 'boolean',
          description: 'Apply statutory street/common setbacks to 3D extrusion geometry (default true when geometry is provided).',
        },
      },
      required: ['zoningCode'],
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: false,
    egress: [],
    handler: (input, ctx: AgentToolContext): ToolResult => {
      if (!input.zoningCode || typeof input.zoningCode !== 'string' || !input.zoningCode.trim()) {
        throw new Error('zoningCode is required for zoning_envelope_massing');
      }

      if (input.center !== undefined) {
        assertValidLngLat(input.center, 'center');
      }

      const geometry = input.geometry;
      if (geometry !== undefined) {
        if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
          throw new Error('geometry must be a GeoJSON Polygon or MultiPolygon');
        }
        assertValidGeometryCoordinates(geometry);
      }

      let resolvedAreaSqm = input.parcelAreaSqm;
      if (resolvedAreaSqm !== undefined) {
        if (typeof resolvedAreaSqm !== 'number' || !Number.isFinite(resolvedAreaSqm) || resolvedAreaSqm <= 0) {
          throw new Error('parcelAreaSqm must be a finite positive number');
        }
      } else if (geometry) {
        resolvedAreaSqm = Math.round(area(geometry) * 100) / 100;
      }

      if (!resolvedAreaSqm || resolvedAreaSqm <= 0) {
        throw new Error('parcelAreaSqm or a valid parcel geometry is required for zoning_envelope_massing');
      }

      const zoningCode = input.zoningCode.trim();
      const applySetbacks = input.applySetbacks ?? Boolean(geometry);

      const bulk = calculateStatutoryBulk({
        parcelAreaM2: resolvedAreaSqm,
        zoningCode,
        heightOption: input.heightOption,
      });

      let envelopeFeature: ZoningEnvelopeFeature | null = null;
      let buildableFootprint: BuildableFootprintResult | null = null;

      if (geometry) {
        envelopeFeature = createZoningEnvelopeFeature({
          erfNumber: input.erfNumber,
          areaSqm: resolvedAreaSqm,
          zoning: zoningCode,
          geometry,
          heightOption: input.heightOption,
          applySetbacks,
        });
        buildableFootprint = calculateBuildableFootprint(
          geometry,
          zoningCode,
          resolvedAreaSqm
        );
      }

      const output: ZoningEnvelopeMassingToolOutput = {
        bulk,
        envelopeFeature,
        buildableFootprint,
        advisory: DMS_STATUTORY_DISCLAIMER,
      };

      const assertions = [
        `DMS Zone ${bulk.zoningCode} (${bulk.zoningName}) on ${bulk.parcelAreaM2} m² parcel`,
        `Max permissible GFA: ${bulk.gfaM2} m² (floor factor ${bulk.floorFactor}${bulk.isFloorSpaceCapped ? ', capped by statutory floor space limit' : ''})`,
        `Max height: ${bulk.maxPermissibleHeightMeters} m (${bulk.estimatedStoreys} estimated storeys), max coverage: ${bulk.maxCoveragePercent}% (${bulk.maxCoverageFootprintM2} m²)`,
        `Setbacks: street ${bulk.setbacks.street}, common ${bulk.setbacks.commonBoundary}`,
      ];
      if (buildableFootprint) {
        assertions.push(
          `Setback-adjusted buildable footprint: ${buildableFootprint.buildableAreaSqm} m² (${buildableFootprint.sterilizedPct}% setback sterilized)`
        );
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:zoning_envelope_massing`,
        source: 'computed',
        sourceUrl: 'local://ZoningEnvelopeMassingService',
        toolName: 'zoning_envelope_massing',
        capturedAt: deps.now().toISOString(),
        geometryType: geometry
          ? geometry.type === 'MultiPolygon'
            ? 'multipolygon'
            : 'polygon'
          : 'none',
        confidence: 'high',
        tier: 0,
        assertions,
      };

      const summary =
        `DMS 3D Zoning Envelope (${bulk.zoningCode} — ${bulk.zoningName}): ` +
        `max GFA ${bulk.gfaM2} m² (FAR ${bulk.floorFactor}${bulk.isFloorSpaceCapped ? ', statutory cap applied' : ''}), ` +
        `max height ${bulk.maxPermissibleHeightMeters} m (~${bulk.estimatedStoreys} storeys), ` +
        `coverage ${bulk.maxCoveragePercent}% (${bulk.maxCoverageFootprintM2} m²), ` +
        `setbacks street ${bulk.setbacks.street} / common ${bulk.setbacks.commonBoundary}.` +
        (buildableFootprint
          ? ` Setback-adjusted buildable footprint: ${buildableFootprint.buildableAreaSqm} m².`
          : '');

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: output },
        ],
        evidence: [evidence],
      };
    },
  };
}
