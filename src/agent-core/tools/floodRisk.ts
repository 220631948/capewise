/**
 * ============================================================
 * FILE: src/agent-core/tools/floodRisk.ts
 * PURPOSE:
 *   Agent tool that assesses riverine floodline, coastal setback, and
 *   high-water mark risk for a Cape Town parcel by delegating to
 *   EnvironmentalHazardService.evaluateCoordinate against promulgated
 *   local City of Cape Town / WCG / DWS hazard polygons. Returns a
 *   quad-state verdict (HAZARD_INTERSECTS, BUFFER_PROXIMITY,
 *   NO_MAPPED_INTERSECTION, UNKNOWN), statutory citations, contributing
 *   factors, and plain-language recommendations. All calculations run
 *   locally (Tier-0, zero egress, zero cost).
 *
 * RESPONSIBILITIES:
 *   - Validate center [lng, lat] against EPSG:4326 [-180,180] x [-90,90]
 *     and reject Null-Island [0,0] before evaluation.
 *   - Delegate spatial polygon and 100 m metric buffer screening to
 *     EnvironmentalHazardService.evaluateCoordinate.
 *   - Honor includeCoastalSetback (when false, exclude COASTAL_SETBACK
 *     and HIGH_WATER_MARK features prior to verdict classification).
 *   - Map EnvironmentalHazardResult into backward-compatible
 *     FloodRiskOutput with conservative fail-closed UNKNOWN handling.
 *   - Emit a Tier-0 EvidenceItem recording local://coctEnvironmentalHazards,
 *     statutory citations, and exact verdict provenance.
 *   - Never state that a parcel is "clear", "flood-clear", or "climate-safe".
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'flood_risk' in tools/registry. Consumed by the
 *   deterministic planner for flood_risk_check and parcel_due_diligence
 *   intents and by the MCP bridge as an unauthenticated Tier-0 tool.
 *
 * KEY ELEMENTS:
 *   - FloodRiskInput / FloodRiskOutput / FloodVerdict / FloodVulnerabilityIndex
 *   - createFloodRiskTool: injectable factory for deterministic testing
 *   - floodRiskTool: default CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext, LngLat)
 *   - ../../services/spatial/EnvironmentalHazardService
 *   - ../../types/environmentalHazard
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:
 *     center: [lng, lat], includeCoastalSetback (boolean, default true)
 *   Output:
 *     ToolResult with JSON FloodRiskOutput + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-11-06: Initial implementation using approximate coastal points.
 *   - 2026-12-30: Replaced hardcoded COASTLINE_POINTS / CAPE_FLATS_CENTROID
 *     Haversine heuristics with delegation to EnvironmentalHazardService
 *     against promulgated local CoCT/WCG/DWS polygons; added conservative
 *     UNKNOWN handling and local://coctEnvironmentalHazards provenance.
 *
 * AI AGENT NOTES:
 *   - Zero-cost (cents), unauthenticated (requiresAuth: false), zero egress.
 *   - Verdict is an indicative pre-screen grounded in promulgated local
 *     polygons, never an authoritative floodline certificate.
 *   - Never claim a parcel is "clear", "flood-clear", or "climate-safe".
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import { EnvironmentalHazardService } from '../../services/spatial/EnvironmentalHazardService';
import { IN_MEMORY_HAZARD_PROVENANCE } from '../../services/spatial/EnvironmentalHazardRepository';
import type {
  EnvironmentalHazardDatasetProvenance,
  EnvironmentalHazardEvaluationOptions,
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
  HazardCitation,
  HazardIntersectionDetail,
} from '../../types/environmentalHazard';
import {
  NULL_ISLAND_EPSILON_1E4,
  isNullIsland,
} from '../../utils/coordinateGuards';

export const FLOOD_RISK_DATASET_SOURCE = 'local://coctEnvironmentalHazards';

export interface FloodRiskInput {
  center: LngLat;
  includeCoastalSetback?: boolean;
}

export type FloodVerdict = EnvironmentalHazardVerdict;

export type FloodVulnerabilityIndex = 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';

export interface FloodRiskOutput {
  verdict: FloodVerdict;
  floodVulnerabilityIndex: FloodVulnerabilityIndex;
  nearestDistanceMeters: number;
  primaryHazard: HazardIntersectionDetail | null;
  allHazards: HazardIntersectionDetail[];
  statutoryNotice: string;
  citations: HazardCitation[];
  contributingFactors: string[];
  recommendations: string[];
  advisory: string;
  datasetProvenance?: EnvironmentalHazardDatasetProvenance;
}

export type CoordinateHazardEvaluator = (
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  options?: EnvironmentalHazardEvaluationOptions
) => Promise<EnvironmentalHazardResult> | EnvironmentalHazardResult;

function floodIndexFromVerdict(verdict: FloodVerdict): FloodVulnerabilityIndex {
  switch (verdict) {
    case 'HAZARD_INTERSECTS':
      return 'HIGH';
    case 'BUFFER_PROXIMITY':
      return 'ELEVATED';
    case 'NO_MAPPED_INTERSECTION':
      return 'MODERATE';
    case 'UNKNOWN':
      // Fail-closed: degraded evaluations must never appear as low risk.
      return 'ELEVATED';
  }
}

function buildContributingFactors(
  result: EnvironmentalHazardResult,
  includeCoastalSetback: boolean
): string[] {
  const factors: string[] = [];

  if (result.verdict === 'HAZARD_INTERSECTS') {
    for (const hazard of result.allHazards) {
      factors.push(
        `Intersects ${hazard.watercourseOrReach} (${hazard.hazardType}; ${hazard.citation.statute} — ${hazard.citation.section})`
      );
    }
  } else if (result.verdict === 'BUFFER_PROXIMITY') {
    for (const hazard of result.allHazards) {
      factors.push(
        `Within ${hazard.distanceMeters} m of ${hazard.watercourseOrReach} (${hazard.hazardType}; ${hazard.citation.statute} — ${hazard.citation.section})`
      );
    }
  } else if (result.verdict === 'NO_MAPPED_INTERSECTION') {
    factors.push(
      `Nearest mapped hazard polygon boundary is approximately ${result.nearestDistanceMeters} m away (outside the 100 m screening buffer)`
    );
  } else {
    factors.push(
      'Environmental hazard evaluation degraded to UNKNOWN; treating vulnerability conservatively as ELEVATED until site verification'
    );
  }

  if (!includeCoastalSetback) {
    factors.push(
      'Coastal setback and high-water mark layers excluded by request (includeCoastalSetback: false)'
    );
  }

  return factors;
}

function buildRecommendations(result: EnvironmentalHazardResult): string[] {
  const recommendations: string[] = [];

  if (result.verdict === 'HAZARD_INTERSECTS') {
    const hasRiverine = result.allHazards.some((h) => h.category === 'RIVERINE_FLOOD');
    const hasCoastal = result.allHazards.some(
      (h) => h.category === 'COASTAL_SETBACK' || h.category === 'HIGH_WATER_MARK'
    );
    if (hasRiverine) {
      recommendations.push(
        'Obtain a registered civil engineering floodline determination and verify finished floor freeboard under NWA Section 144 and CoCT Policy 21142'
      );
    }
    if (hasCoastal) {
      recommendations.push(
        'Verify CoCT Coastal Management By-Law 2020 setback restrictions and NEM:ICMA Section 15 authorization requirements before development planning'
      );
    }
  } else if (result.verdict === 'BUFFER_PROXIMITY') {
    recommendations.push(
      'Apply heightened stormwater attenuation controls and verify minimum floor level freeboard under CoCT Stormwater Policy 21142'
    );
  } else if (result.verdict === 'NO_MAPPED_INTERSECTION') {
    recommendations.push(
      'Check for unmapped minor watercourses, micro-catchments, and localized stormwater ponding with a site-specific survey'
    );
  } else {
    recommendations.push(
      'Do not rely on a degraded UNKNOWN pre-screen; verify coordinates and commission a site-specific hydrological assessment'
    );
  }

  recommendations.push(
    'Confirm with official municipal floodline data and a registered civil engineering hydrological survey'
  );
  recommendations.push(
    'This is an indicative pre-screen, not an authoritative flood certificate'
  );

  return recommendations;
}

function buildAdvisory(result: EnvironmentalHazardResult): string {
  if (result.verdict === 'UNKNOWN') {
    return `Indicative pre-screen degraded (UNKNOWN verdict) — do not treat as low risk; not an authoritative flood certificate. ${result.statutoryNotice}`;
  }
  return `Indicative pre-screen — not an authoritative flood certificate. ${result.statutoryNotice}`;
}

export function createFloodRiskTool(
  evaluateCoordinate: CoordinateHazardEvaluator = (lngLat, options) =>
    EnvironmentalHazardService.evaluateCoordinateAsync(lngLat, options)
): CapeWiseTool<FloodRiskInput> {
  return {
    name: 'flood_risk',
    description:
      'Screen a Cape Town parcel coordinate against promulgated City of Cape Town, WCG, and DWS 1:50/1:100 floodlines, 25/100-year coastal setback lines, and 100 m high-water mark buffers. Returns a quad-state verdict, statutory citations, contributing factors, and recommendations. Indicative pre-screen only — not an authoritative flood certificate.',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lon, lat] EPSG:4326 WGS84 center point',
        },
        includeCoastalSetback: {
          type: 'boolean',
          default: true,
          description:
            'Include promulgated coastal setback lines and 100 m high-water mark buffers in the assessment',
        },
      },
      required: ['center'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: false,
    egress: [],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      if (!Array.isArray(input?.center) || input.center.length < 2) {
        throw new Error('center must be a [lon, lat] tuple of finite numbers');
      }

      const [lon, lat] = input.center;
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        throw new Error('center must contain finite numbers');
      }
      if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        throw new Error(
          `center out of range: lng ${lon} ([-180,180]), lat ${lat} ([-90,90])`
        );
      }
      if (isNullIsland(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
        throw new Error(
          'Null-Island guardrail: refusing flood assessment centered on [0,0]'
        );
      }

      const center: LngLat = [lon, lat];
      const includeCoastalSetback = input.includeCoastalSetback ?? true;

      const hazardResult = await evaluateCoordinate(center, { includeCoastalSetback });
      const datasetProvenance: EnvironmentalHazardDatasetProvenance =
        hazardResult.datasetProvenance ?? { ...IN_MEMORY_HAZARD_PROVENANCE };
      const datasetSource = datasetProvenance.source || FLOOD_RISK_DATASET_SOURCE;
      const floodVulnerabilityIndex = floodIndexFromVerdict(hazardResult.verdict);
      const contributingFactors = buildContributingFactors(
        hazardResult,
        includeCoastalSetback
      );
      const recommendations = buildRecommendations(hazardResult);
      const advisory = buildAdvisory(hazardResult);

      const output: FloodRiskOutput = {
        verdict: hazardResult.verdict,
        floodVulnerabilityIndex,
        nearestDistanceMeters: hazardResult.nearestDistanceMeters,
        primaryHazard: hazardResult.primaryHazard,
        allHazards: hazardResult.allHazards,
        statutoryNotice: hazardResult.statutoryNotice,
        citations: hazardResult.citations,
        contributingFactors,
        recommendations,
        advisory,
        datasetProvenance,
      };

      const assertions: string[] = [
        `Flood pre-screen verdict: ${hazardResult.verdict} (${floodVulnerabilityIndex} vulnerability; nearestDistanceMeters=${hazardResult.nearestDistanceMeters})`,
      ];
      if (hazardResult.primaryHazard) {
        assertions.push(
          `Primary hazard: ${hazardResult.primaryHazard.watercourseOrReach} (${hazardResult.primaryHazard.hazardType})`
        );
      }
      if (hazardResult.citations.length > 0) {
        assertions.push(
          `Statutory citations: ${hazardResult.citations
            .map((c) => `${c.statute} (${c.section})`)
            .join('; ')}`
        );
      }
      assertions.push(
        `Source dataset: ${datasetSource} (mode=${datasetProvenance.mode}, authoritative=${datasetProvenance.authoritative})`
      );
      if (datasetProvenance.fallbackReason) {
        assertions.push(`Provenance note: ${datasetProvenance.fallbackReason}`);
      }
      assertions.push(
        'Indicative pre-screen only; not an authoritative flood certificate'
      );

      const confidence: EvidenceItem['confidence'] =
        hazardResult.verdict === 'UNKNOWN'
          ? 'low'
          : datasetProvenance.authoritative
            ? 'high'
            : 'medium';

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:flood_risk`,
        source: datasetSource,
        sourceUrl: datasetSource,
        toolName: 'flood_risk',
        capturedAt: hazardResult.evaluatedAt,
        geometryType: 'point',
        confidence,
        tier: 0,
        assertions,
      };

      return {
        content: [
          { type: 'json', data: output },
          {
            type: 'text',
            text: `Flood risk assessment: ${hazardResult.verdict} (${floodVulnerabilityIndex} vulnerability). ${advisory}`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const floodRiskTool: CapeWiseTool<FloodRiskInput> = createFloodRiskTool();
