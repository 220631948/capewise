/**
 * ============================================================
 * FILE: src/agent-core/tools/siteAssemblyEvaluate.ts
 * PURPOSE:
 *   Thin server-side Tier-0 agent-core adapter for multi-parcel site assembly
 *   evaluation and rezoning bulk lift analysis. Delegates to
 *   mergeParcelGeometries, calculateBlendedAsIsBulk, calculateScenarioBulk,
 *   and computeScenarioComparison in src/services/siteAssemblyService.ts
 *   and emits a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate candidate assembled parcels, GeoJSON geometries, EPSG:4326
 *     bounds (rejecting Null-Island [0, 0]), and proposedZoningCode.
 *   - Merge parcel GeoJSON polygons into a combined site footprint.
 *   - Compute As-Is and Proposed CoCT bulk scenarios and scenario lift deltas.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'site_assembly_evaluate' in src/agent-core/tools/registry.ts
 *   for LLM-planned and deterministic deal-underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyEvaluateInput / SiteAssemblyEvaluateOutput
 *   - siteAssemblyEvaluateTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *   - ../../services/siteAssemblyService (mergeParcelGeometries, calculateBlendedAsIsBulk, calculateScenarioBulk, computeScenarioComparison)
 *   - ../../types/siteAssembly (AssembledParcel, BulkScenario, ScenarioComparison)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input:
 *     parcels: AssembledParcel[], proposedZoningCode: string,
 *     optional asIsZoningCode and proposedOverrides/overrides
 *   Output:
 *     ToolResult with SiteAssemblyEvaluateOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the Tier-0 underwriting adapter pack;
 *     unified blended as-is bulk, coordinate validation, and advisory output.
 *
 * AI AGENT NOTES:
 *   - Pure server-side Tier-0 computation (costEstimateCent: 0, egress: []).
 *   - Never invokes generateStatutoryFeasibility (which performs network fetch).
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  mergeParcelGeometries,
} from '../../services/siteAssemblyService';
import type {
  AssembledParcel,
  BulkScenario,
  ScenarioComparison,
} from '../../types/siteAssembly';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface SiteAssemblyEvaluateInput {
  parcels: AssembledParcel[];
  proposedZoningCode: string;
  asIsZoningCode?: string;
  proposedOverrides?: Partial<BulkScenario>;
  overrides?: Partial<BulkScenario>;
}

export interface SiteAssemblyEvaluateOutput {
  parcelCount: number;
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  asIs: BulkScenario;
  proposed: BulkScenario;
  comparison: ScenarioComparison;
  advisory: string;
}

const SITE_ASSEMBLY_ADVISORY =
  'Indicative statutory bulk and rezoning lift estimate under CoCT DMS 2015. Formal consolidation and rezoning require City of Cape Town MPBL Section 42 approval.';

function validateGeometryCoords(coords: unknown, parcelLabel: string): void {
  if (!Array.isArray(coords)) return;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    assertValidLngLat([coords[0], coords[1]], {
      tolerance: NULL_ISLAND_EPSILON_EXACT,
      order: 'null-first',
      messages: {
        nullIsland: () =>
          `Null-Island guardrail: refusing site assembly coordinate [0,0] in ${parcelLabel}`,
        nonFinite: () => `parcel geometry in ${parcelLabel} must contain finite numbers`,
        outOfBounds: (lng, lat) =>
          `parcel geometry in ${parcelLabel} out of EPSG:4326 range: [${lng}, ${lat}]`,
      },
    });
    return;
  }
  for (const child of coords) {
    validateGeometryCoords(child, parcelLabel);
  }
}

export const siteAssemblyEvaluateTool: CapeWiseTool<SiteAssemblyEvaluateInput> = {
  name: 'site_assembly_evaluate',
  description:
    'Merge multi-parcel site geometries and compute As-Is vs Proposed CoCT bulk envelopes (GLA, FAR, height, units, parking, GDV lift) (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      parcels: {
        type: 'array',
        items: { type: 'object' },
        minItems: 1,
        description:
          'Array of AssembledParcel objects containing GeoJSON Polygon/MultiPolygon geometries, areaSqm, and currentZoning.',
      },
      proposedZoningCode: {
        type: 'string',
        description: 'Target CoCT zoning code for rezoning evaluation (e.g. GR4, MU2, GB5).',
      },
      asIsZoningCode: {
        type: 'string',
        description: 'Optional override for baseline zoning code (defaults to blended parcel zoning).',
      },
      proposedOverrides: {
        type: 'object',
        description: 'Optional BulkScenario parameter overrides (far, maxHeightMeters, maxCoveragePercent).',
      },
      overrides: {
        type: 'object',
        description: 'Alias for proposedOverrides.',
      },
    },
    required: ['parcels', 'proposedZoningCode'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: SiteAssemblyEvaluateInput, ctx: AgentToolContext): ToolResult => {
    if (!Array.isArray(input?.parcels) || input.parcels.length === 0) {
      throw new Error('parcels must be a non-empty array of assembled parcels');
    }
    if (!input.proposedZoningCode || typeof input.proposedZoningCode !== 'string' || !input.proposedZoningCode.trim()) {
      throw new Error('proposedZoningCode must be a non-empty zoning code string');
    }

    const normalizedParcels: AssembledParcel[] = input.parcels.map((parcel, idx) => {
      if (
        !parcel?.geometry ||
        parcel.geometry.type !== 'Feature' ||
        !parcel.geometry.geometry ||
        (parcel.geometry.geometry.type !== 'Polygon' &&
          parcel.geometry.geometry.type !== 'MultiPolygon')
      ) {
        throw new Error(
          `Parcel at index ${idx} must include a GeoJSON Feature with Polygon or MultiPolygon geometry`
        );
      }
      const label = parcel.erfNumber || parcel.id || `parcel-${idx + 1}`;
      validateGeometryCoords(parcel.geometry.geometry.coordinates, label);
      return {
        id: parcel.id || `parcel-${idx + 1}`,
        erfNumber: parcel.erfNumber || `ERF-${idx + 1}`,
        suburb: parcel.suburb || 'Cape Town',
        municipality: parcel.municipality || 'City of Cape Town',
        areaSqm: Number.isFinite(parcel.areaSqm) ? parcel.areaSqm : 0,
        currentZoning: parcel.currentZoning || 'SR1',
        currentValuationZar: Number.isFinite(parcel.currentValuationZar)
          ? parcel.currentValuationZar
          : 0,
        geometry: parcel.geometry,
      };
    });

    const merged = mergeParcelGeometries(normalizedParcels);
    const proposedZoning = input.proposedZoningCode.trim();
    const asIsScenario = input.asIsZoningCode?.trim()
      ? calculateScenarioBulk(merged.combinedAreaSqm, input.asIsZoningCode.trim())
      : normalizedParcels.length > 1
        ? calculateBlendedAsIsBulk(normalizedParcels)
        : calculateScenarioBulk(merged.combinedAreaSqm, normalizedParcels[0].currentZoning);

    const proposedScenario = calculateScenarioBulk(
      merged.combinedAreaSqm,
      proposedZoning,
      input.proposedOverrides ?? input.overrides
    );
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

    const output: SiteAssemblyEvaluateOutput = {
      parcelCount: normalizedParcels.length,
      combinedAreaSqm: merged.combinedAreaSqm,
      combinedPerimeterMeters: merged.combinedPerimeterMeters,
      mergedGeometry: merged.mergedGeometry,
      asIsScenario,
      proposedScenario,
      asIs: asIsScenario,
      proposed: proposedScenario,
      comparison,
      advisory: SITE_ASSEMBLY_ADVISORY,
    };

    const geometryType: EvidenceItem['geometryType'] =
      merged.mergedGeometry?.geometry.type === 'Polygon'
        ? 'polygon'
        : merged.mergedGeometry?.geometry.type === 'MultiPolygon'
          ? 'multipolygon'
          : 'none';

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:site_assembly_evaluate`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'site_assembly_evaluate',
      capturedAt: new Date().toISOString(),
      geometryType,
      confidence: 'high',
      tier: 0,
      assertions: [
        `Assembled ${normalizedParcels.length} parcel(s) into ${merged.combinedAreaSqm} m² (perimeter ${merged.combinedPerimeterMeters} m).`,
        `Bulk scenario lift from ${asIsScenario.zoningCode} (${asIsScenario.permissibleGlaSqm} m² GLA) to ${proposedScenario.zoningCode} (${proposedScenario.permissibleGlaSqm} m² GLA): ${comparison.glaDeltaSqm >= 0 ? '+' : ''}${comparison.glaDeltaSqm} m² (${comparison.glaPercentageLift >= 0 ? '+' : ''}${comparison.glaPercentageLift}%).`,
        `Indicative GDV delta: R${comparison.gdvDeltaZar.toLocaleString('en-ZA')}; residential unit delta: ${comparison.unitsDelta >= 0 ? '+' : ''}${comparison.unitsDelta}.`,
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Evaluated ${normalizedParcels.length}-parcel site assembly (${merged.combinedAreaSqm} m²): ${asIsScenario.zoningCode} -> ${proposedScenario.zoningCode} yields ${comparison.glaDeltaSqm >= 0 ? '+' : ''}${comparison.glaDeltaSqm} m² GLA (${comparison.glaPercentageLift >= 0 ? '+' : ''}${comparison.glaPercentageLift}%). ${SITE_ASSEMBLY_ADVISORY}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
