/**
 * ============================================================
 * FILE: src/agent-core/tools/siteAssemblyEvaluate.ts
 * PURPOSE:
 *   Thin server-side agent-core adapter for multi-parcel site assembly
 *   evaluation and rezoning bulk lift analysis. Delegates to
 *   mergeParcelGeometries, calculateScenarioBulk, and
 *   computeScenarioComparison in src/services/siteAssemblyService.ts
 *   and emits a Tier-0 computed EvidenceItem with zero external egress.
 *
 * RESPONSIBILITIES:
 *   - Validate candidate assembled parcels and proposedZoningCode.
 *   - Merge parcel GeoJSON polygons into a combined site footprint.
 *   - Compute As-Is and Proposed CoCT bulk scenarios and scenario lift deltas.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'site_assembly_evaluate' in src/agent-core/tools/registry.ts
 *   for LLM-planned deal-underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyEvaluateInput / SiteAssemblyEvaluateOutput
 *   - siteAssemblyEvaluateTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *   - ../../services/siteAssemblyService (mergeParcelGeometries, calculateScenarioBulk, computeScenarioComparison)
 *   - ../../types/siteAssembly (AssembledParcel, BulkScenario, ScenarioComparison)
 *
 * DATA FLOW:
 *   Input:
 *     parcels: AssembledParcel[], proposedZoningCode: string,
 *     optional asIsZoningCode and proposedOverrides
 *   Output:
 *     ToolResult with SiteAssemblyEvaluateOutput JSON + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created as part of the thin underwriting adapter pack.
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
  calculateScenarioBulk,
  computeScenarioComparison,
  mergeParcelGeometries,
} from '../../services/siteAssemblyService';
import type {
  AssembledParcel,
  BulkScenario,
  ScenarioComparison,
} from '../../types/siteAssembly';

export interface SiteAssemblyEvaluateInput {
  parcels: AssembledParcel[];
  proposedZoningCode: string;
  asIsZoningCode?: string;
  proposedOverrides?: Partial<BulkScenario>;
}

export interface SiteAssemblyEvaluateOutput {
  parcelCount: number;
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  comparison: ScenarioComparison;
}

export const siteAssemblyEvaluateTool: CapeWiseTool<SiteAssemblyEvaluateInput> = {
  name: 'site_assembly_evaluate',
  description:
    'Merge multi-parcel site geometries and compute As-Is vs Proposed CoCT bulk envelopes (GLA, FAR, height, units, parking, GDV lift).',
  inputSchema: {
    type: 'object',
    properties: {
      parcels: {
        type: 'array',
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
        description: 'Optional override for baseline zoning code (defaults to first parcel currentZoning).',
      },
      proposedOverrides: {
        type: 'object',
        description: 'Optional BulkScenario parameter overrides (far, maxHeightMeters, maxCoveragePercent).',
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
    const asIsZoning = (
      input.asIsZoningCode ||
      normalizedParcels[0].currentZoning ||
      'SR1'
    ).trim();
    const proposedZoning = input.proposedZoningCode.trim();

    const asIsScenario = calculateScenarioBulk(merged.combinedAreaSqm, asIsZoning);
    const proposedScenario = calculateScenarioBulk(
      merged.combinedAreaSqm,
      proposedZoning,
      input.proposedOverrides
    );
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

    const output: SiteAssemblyEvaluateOutput = {
      parcelCount: normalizedParcels.length,
      combinedAreaSqm: merged.combinedAreaSqm,
      combinedPerimeterMeters: merged.combinedPerimeterMeters,
      mergedGeometry: merged.mergedGeometry,
      asIsScenario,
      proposedScenario,
      comparison,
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
          text: `Evaluated ${normalizedParcels.length}-parcel site assembly (${merged.combinedAreaSqm} m²): ${asIsScenario.zoningCode} -> ${proposedScenario.zoningCode} yields ${comparison.glaDeltaSqm >= 0 ? '+' : ''}${comparison.glaDeltaSqm} m² GLA (${comparison.glaPercentageLift >= 0 ? '+' : ''}${comparison.glaPercentageLift}%).`,
        },
      ],
      evidence: [evidence],
    };
  },
};
