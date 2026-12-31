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
 *   - 2026-12-30: Added additive $step adapters accepting cct_parcels normalized
 *     parcels, raw GeoJSON Polygon/MultiPolygon features, parcelSource objects,
 *     and cct_zoning zoneCode outputs.
 *
 * AI AGENT NOTES:
 *   - Pure server-side Tier-0 computation (costEstimateCent: 0, egress: []).
 *   - Never invokes generateStatutoryFeasibility (which performs network fetch).
 * ============================================================
 */

import area from '@turf/area';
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

export interface SiteAssemblyParcelSource {
  parcels?: unknown[];
  features?: unknown[];
}

export interface SiteAssemblyZoningSource {
  zoneCode?: unknown;
  CODE?: unknown;
  ZONING_CODE?: unknown;
}

export interface SiteAssemblyEvaluateInput {
  parcels?: Array<
    AssembledParcel | Feature<Polygon | MultiPolygon> | Record<string, unknown>
  >;
  parcelSource?: SiteAssemblyParcelSource | null;
  proposedZoningCode: string;
  asIsZoningCode?: string | SiteAssemblyZoningSource | null;
  zoningResult?: SiteAssemblyZoningSource | null;
  proposedOverrides?: Partial<BulkScenario>;
}

function isPolygonFeature(
  value: unknown
): value is Feature<Polygon | MultiPolygon> {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Feature>;
  return (
    candidate.type === 'Feature' &&
    Boolean(candidate.geometry) &&
    (candidate.geometry?.type === 'Polygon' ||
      candidate.geometry?.type === 'MultiPolygon')
  );
}

function normalizeKnownZoning(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
    return trimmed;
  }
  if (raw && typeof raw === 'object') {
    const record = raw as SiteAssemblyZoningSource;
    const candidate = record.zoneCode ?? record.CODE ?? record.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
      return trimmed;
    }
  }
  return null;
}

function adaptCandidateToAssembledParcel(
  rawItem: unknown,
  idx: number,
  strictDirectMode: boolean
): AssembledParcel | null {
  if (!rawItem || typeof rawItem !== 'object') {
    if (strictDirectMode) {
      throw new Error(
        `Parcel at index ${idx} must include a GeoJSON Feature with Polygon or MultiPolygon geometry`
      );
    }
    return null;
  }

  // Case 1: Raw GeoJSON Feature<Polygon | MultiPolygon> (e.g. from cct_parcels.features)
  if (isPolygonFeature(rawItem)) {
    const props = (rawItem.properties ?? {}) as Record<string, unknown>;
    const rawArea = props.areaSqm ?? props.Shape__Area ?? props.AREA;
    const parsedArea =
      typeof rawArea === 'number'
        ? rawArea
        : typeof rawArea === 'string'
          ? Number(rawArea)
          : NaN;
    const computedArea =
      Number.isFinite(parsedArea) && parsedArea > 0
        ? Math.round(parsedArea)
        : Math.round(area(rawItem));
    const rawId = props.SL_LAND_PRCL_KEY ?? props.SG26_CODE ?? props.PRTY_NMBR;
    const rawErf = props.PRTY_NMBR;
    const rawSuburb = props.OFC_SBRB_NAME;
    const rawZoning = normalizeKnownZoning(props.ZONING);
    return {
      id:
        rawId !== undefined && rawId !== null && String(rawId).trim()
          ? String(rawId).trim()
          : `parcel-${idx + 1}`,
      erfNumber:
        rawErf !== undefined && rawErf !== null && String(rawErf).trim()
          ? String(rawErf).trim()
          : `ERF-${idx + 1}`,
      suburb:
        rawSuburb !== undefined && rawSuburb !== null && String(rawSuburb).trim()
          ? String(rawSuburb).trim()
          : 'Cape Town',
      municipality: 'City of Cape Town',
      areaSqm: Number.isFinite(computedArea) && computedArea > 0 ? computedArea : 0,
      currentZoning: rawZoning ?? 'SR1',
      currentValuationZar: 0,
      geometry: rawItem,
    };
  }

  // Case 2: AssembledParcel or CctNormalizedParcel object with .geometry Feature
  const parcel = rawItem as Partial<AssembledParcel>;
  if (!isPolygonFeature(parcel.geometry)) {
    if (strictDirectMode) {
      throw new Error(
        `Parcel at index ${idx} must include a GeoJSON Feature with Polygon or MultiPolygon geometry`
      );
    }
    return null;
  }

  const areaSqm =
    typeof parcel.areaSqm === 'number' && Number.isFinite(parcel.areaSqm) && parcel.areaSqm > 0
      ? parcel.areaSqm
      : Math.round(area(parcel.geometry));
  const knownZoning = normalizeKnownZoning(parcel.currentZoning);

  return {
    id: parcel.id || `parcel-${idx + 1}`,
    erfNumber: parcel.erfNumber || `ERF-${idx + 1}`,
    suburb: parcel.suburb || 'Cape Town',
    municipality: parcel.municipality || 'City of Cape Town',
    areaSqm: Number.isFinite(areaSqm) ? areaSqm : 0,
    currentZoning: knownZoning ?? 'SR1',
    currentValuationZar:
      typeof parcel.currentValuationZar === 'number' && Number.isFinite(parcel.currentValuationZar)
        ? parcel.currentValuationZar
        : 0,
    geometry: parcel.geometry,
  };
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
          'Array of AssembledParcel objects, CctNormalizedParcel records, or GeoJSON Polygon/MultiPolygon Features (e.g. from cct_parcels via $step).',
      },
      parcelSource: {
        type: 'object',
        description:
          'Optional $step output object from cct_parcels containing parcels or features.',
      },
      proposedZoningCode: {
        type: 'string',
        description: 'Target CoCT zoning code for rezoning evaluation (e.g. GR4, MU2, GB5).',
      },
      asIsZoningCode: {
        type: 'string',
        description:
          'Optional override for baseline zoning code or $step reference to cct_zoning.zoneCode (defaults to first parcel currentZoning).',
      },
      zoningResult: {
        type: 'object',
        description: 'Optional $step output object from cct_zoning.',
      },
      proposedOverrides: {
        type: 'object',
        description: 'Optional BulkScenario parameter overrides (far, maxHeightMeters, maxCoveragePercent).',
      },
    },
    required: ['proposedZoningCode'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input: SiteAssemblyEvaluateInput, ctx: AgentToolContext): ToolResult => {
    const usingDirectParcels = Array.isArray(input?.parcels);
    const rawCandidates: unknown[] = usingDirectParcels
      ? (input.parcels as unknown[])
      : Array.isArray(input?.parcelSource?.parcels)
        ? input.parcelSource.parcels
        : Array.isArray(input?.parcelSource?.features)
          ? input.parcelSource.features
          : [];

    if (rawCandidates.length === 0) {
      throw new Error('parcels must be a non-empty array of assembled parcels');
    }
    if (!input.proposedZoningCode || typeof input.proposedZoningCode !== 'string' || !input.proposedZoningCode.trim()) {
      throw new Error('proposedZoningCode must be a non-empty zoning code string');
    }

    const normalizedParcels: AssembledParcel[] = [];
    for (let idx = 0; idx < rawCandidates.length; idx++) {
      const adapted = adaptCandidateToAssembledParcel(
        rawCandidates[idx],
        idx,
        usingDirectParcels
      );
      if (adapted) {
        normalizedParcels.push(adapted);
      }
    }

    if (normalizedParcels.length === 0) {
      throw new Error('parcels must be a non-empty array of assembled parcels');
    }

    const merged = mergeParcelGeometries(normalizedParcels);
    const asIsZoning = (
      normalizeKnownZoning(input.asIsZoningCode) ??
      normalizeKnownZoning(input.zoningResult) ??
      normalizeKnownZoning(normalizedParcels[0].currentZoning) ??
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
