/**
 * ============================================================
 * FILE: src/agent-core/tools/floodRisk.ts
 * PURPOSE:
 *   Agent tool that assesses flood and coastal setback risk for a Cape
 *   Town parcel using geographic proximity heuristics. Returns a
 *   quad-state verdict (HAZARD_INTERSECTS, BUFFER_PROXIMITY,
 *   NO_MAPPED_INTERSECTION, UNKNOWN) plus contributing factors and
 *   plain-language recommendations. All calculations are local (Tier-0
 *   computed); no external egress is required.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lng, lat] against [-180,180] x [-90,90] and
 *     reject Null-Island [0,0] before any math runs.
 *   - Compute approximate distance to the Cape Town coastline (Table Bay,
 *     False Bay, Atlantic seaboard) and to low-lying Cape Flats catchment
 *     areas using great-circle-style planar approximation.
 *   - Classify flood vulnerability into a quad-state verdict consistent
 *     with the environmental hazard screener (PBI-016 / FEAT-SPAT-002).
 *   - Tag every result with a Tier-0 EvidenceItem (source: computed).
 *   - Never present the result as an authoritative flood certificate or
 *     municipal determination; it is an indicative pre-screen only.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'flood_risk' in tools/registry. Consumed by the
 *   deterministic planner for flood_risk_assessment-style queries and by
 *   the execution loop as a local (egress-free) Tier-0 first step.
 *
 * KEY ELEMENTS:
 *   - FloodRiskInput / FloodRiskOutput
 *   - floodRiskTool: CapeWiseTool implementation
 *   - COASTLINE_POINTS / CAPE_FLATS_CENTROID: geographic reference data
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext, LngLat)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lng, lat], includeCoastalSetback (boolean, default true)
 *   Output:
 *     ToolResult with JSON flood risk assessment + Tier-0 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-11-06: Initial implementation. Fills the agent-core gap for
 *     flood risk assessment; PBI-016 implemented the Express service and
 *     routes but no agent-core tool existed. Reference geography is
 *     approximate (Cape Town coastline / Cape Flats centroid) and is
 *     clearly labeled as indicative.
 *
 * AI AGENT NOTES:
 *   - Zero-cost (cents): pure local computation, no upstream calls.
 *   - Verdict is indicative pre-screening, not authoritative flood data.
 *   - Distance estimates use a spherical-earth planar approximation
 *     (1 degree ~ 111 km); sufficient for screening, not for surveying.
 *   - No egress hosts declared (computed locally).
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import { haversineKilometersLngLat } from '../../utils/haversine';

export interface FloodRiskInput {
  center: LngLat;
  includeCoastalSetback?: boolean;
}

export type FloodVerdict =
  | 'HAZARD_INTERSECTS'
  | 'BUFFER_PROXIMITY'
  | 'NO_MAPPED_INTERSECTION'
  | 'UNKNOWN';

export type FloodVulnerabilityIndex = 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNKNOWN';

export interface FloodRiskOutput {
  verdict: FloodVerdict;
  floodVulnerabilityIndex: FloodVulnerabilityIndex;
  distanceToCoastKm: number | null;
  distanceToCapeFlatsKm: number | null;
  contributingFactors: string[];
  recommendations: string[];
  advisory: string;
}

// Approximate Cape Town coastline reference points ([lng, lat]).
export const COASTLINE_POINTS: readonly LngLat[] = [
  [18.4157, -33.9137], // Table Bay / Woodbridge Island
  [18.4241, -33.9059], // Table Bay / Durbanville coast
  [18.4667, -33.9249], // Table Bay / Salt River mouth area
  [18.4706, -34.1087], // False Bay / Muizenberg
  [18.5608, -34.0888], // False Bay / Strandfontein
  [18.3500, -33.9500], // Atlantic / Sea Point
  [18.3900, -34.0000], // Atlantic / Camps Bay
  [18.8669, -34.1656], // False Bay / Gordon's Bay area
];

// Approximate Cape Flats low-lying catchment centroid ([lng, lat]).
const CAPE_FLATS_CENTROID: LngLat = [18.5500, -34.0000];

// Distance thresholds (km) for classification.
const COASTAL_BUFFER_KM = 2.0; // within 2 km of coast = coastal setback zone
const CAPE_FLATS_BUFFER_KM = 5.0; // within 5 km of Cape Flats centroid = low-lying

function distanceToNearestCoast(center: LngLat): number {
  let min = Infinity;
  for (const p of COASTLINE_POINTS) {
    const d = haversineKilometersLngLat(center, p);
    if (d < min) min = d;
  }
  return min;
}

function distanceToCapeFlats(center: LngLat): number {
  return haversineKilometersLngLat(center, CAPE_FLATS_CENTROID);
}

function classifyVerdict(
  distToCoast: number | null,
  distToFlats: number | null,
  includeCoastalSetback: boolean
): FloodVerdict {
  if (distToCoast === null && distToFlats === null) {
    return 'UNKNOWN';
  }
  // Highest severity wins.
  if (includeCoastalSetback && distToCoast !== null && distToCoast <= COASTAL_BUFFER_KM) {
    return 'HAZARD_INTERSECTS';
  }
  if (distToFlats !== null && distToFlats <= CAPE_FLATS_BUFFER_KM) {
    return 'BUFFER_PROXIMITY';
  }
  if (includeCoastalSetback && distToCoast !== null && distToCoast <= COASTAL_BUFFER_KM * 2) {
    return 'BUFFER_PROXIMITY';
  }
  if (distToFlats !== null && distToFlats <= CAPE_FLATS_BUFFER_KM * 2) {
    return 'NO_MAPPED_INTERSECTION';
  }
  return 'NO_MAPPED_INTERSECTION';
}

export function floodIndexFromVerdict(verdict: FloodVerdict): FloodVulnerabilityIndex {
  switch (verdict) {
    case 'HAZARD_INTERSECTS':
      return 'HIGH';
    case 'BUFFER_PROXIMITY':
      return 'ELEVATED';
    case 'NO_MAPPED_INTERSECTION':
      return 'MODERATE';
    case 'UNKNOWN':
      return 'UNKNOWN';
  }
}

export const floodRiskTool: CapeWiseTool<FloodRiskInput> = {
  name: 'flood_risk',
  description:
    'Assess flood and coastal setback risk for a Cape Town parcel using geographic proximity heuristics. Returns a quad-state verdict, contributing factors and recommendations. Indicative pre-screen only — not an authoritative flood certificate.',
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
        description: 'Include coastal setback (within 2 km of coast) in the assessment',
      },
    },
    required: ['center'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: false,
  egress: [],
  handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
    const [lon, lat] = input.center;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error('center must contain finite numbers');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(
        `center out of range: lng ${lon} ([-180,180]), lat ${lat} ([-90,90])`
      );
    }
    if (lon === 0 && lat === 0) {
      throw new Error(
        'Null-Island guardrail: refusing flood assessment centered on [0,0]'
      );
    }

    const center: LngLat = [lon, lat];
    const includeCoastalSetback = input.includeCoastalSetback ?? true;

    const distToCoastKm = distanceToNearestCoast(center);
    const distToCapeFlatsKm = distanceToCapeFlats(center);

    const verdict = classifyVerdict(
      distToCoastKm,
      distToCapeFlatsKm,
      includeCoastalSetback
    );
    const floodVulnerabilityIndex = floodIndexFromVerdict(verdict);

    const contributingFactors: string[] = [];
    const recommendations: string[] = [];

    if (includeCoastalSetback && distToCoastKm !== null) {
      contributingFactors.push(
        `Nearest coastline approximately ${distToCoastKm.toFixed(1)} km away`
      );
      if (distToCoastKm <= COASTAL_BUFFER_KM) {
        contributingFactors.push(
          'Within coastal setback buffer (<= 2 km from coast)'
        );
        recommendations.push(
          'Verify coastal management setback lines before development planning'
        );
      }
    }

    if (distToCapeFlatsKm !== null) {
      contributingFactors.push(
        `Approximately ${distToCapeFlatsKm.toFixed(1)} km from Cape Flats low-lying catchment centroid`
      );
      if (distToCapeFlatsKm <= CAPE_FLATS_BUFFER_KM) {
        contributingFactors.push('Within low-lying Cape Flats catchment influence zone');
        recommendations.push(
          'Check municipal floodline and stormwater infrastructure for the parcel'
        );
      }
    }

    if (contributingFactors.length === 0) {
      contributingFactors.push(
        'No significant flood or coastal proximity factors detected at screening resolution'
      );
    }

    recommendations.push(
      'Confirm with official municipal floodline data and a site-specific survey'
    );
    recommendations.push(
      'This is an indicative pre-screen, not a statutory flood determination'
    );

    const advisory =
      verdict === 'HAZARD_INTERSECTS'
        ? 'Indicative pre-screen: parcel is within or adjacent to a coastal setback zone — elevated flood/erosion exposure; not an authoritative flood certificate. Verify with municipal floodline data.'
        : verdict === 'BUFFER_PROXIMITY'
        ? 'Indicative pre-screen: parcel is near a low-lying or coastal area — moderate flood exposure; not an authoritative flood certificate. Confirm with official flood data.'
        : verdict === 'UNKNOWN'
        ? 'Indicative pre-screen: flood and coastal setback status is unverified/unknown; not an authoritative flood certificate. Verify with official municipal floodline data before relying on this result.'
        : 'Indicative pre-screen: no significant flood or coastal proximity factors detected at screening resolution; not an authoritative flood certificate. Still verify with official municipal floodline data before relying on this result.';

    const output: FloodRiskOutput = {
      verdict,
      floodVulnerabilityIndex,
      distanceToCoastKm: distToCoastKm ?? null,
      distanceToCapeFlatsKm: distToCapeFlatsKm ?? null,
      contributingFactors,
      recommendations,
      advisory,
    };

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:flood_risk`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'flood_risk',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence: 'low',
      tier: 0,
      assertions: [
        `Flood pre-screen verdict: ${verdict} (${floodVulnerabilityIndex} vulnerability)`,
        'Indicative proximity-based assessment only; not an authoritative flood certificate',
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Flood risk assessment: ${verdict} (${floodVulnerabilityIndex} vulnerability). ${advisory}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
