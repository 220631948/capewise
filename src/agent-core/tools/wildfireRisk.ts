/**
 * ============================================================
 * FILE: src/agent-core/tools/wildfireRisk.ts
 * PURPOSE:
 *   Agent tool that assesses wildfire exposure risk for a Cape Town parcel
 *   using NASA EOSDIS FIRMS active fire detections. Returns a risk tier
 *   (LOW/MODERATE/HIGH/EXTREME/UNAVAILABLE) with proximity scoring,
 *   active fire counts, and Tier-1 provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lng, lat] against [-180,180] x [-90,90] and
 *     reject Null-Island [0,0] before any query runs.
 *   - Query NASA FIRMS VIIRS active fire detections via the bounded
 *     WildfireRiskService (4s timeout, 1MB response cap).
 *   - Classify wildfire exposure into a tiered verdict based on proximity
 *     to active fires, active fire count within 10 km, and historical
 *     fire count within 5 km.
 *   - Tag every result with a Tier-1 EvidenceItem (source: NASA FIRMS).
 *   - Never present the result as an authoritative fire danger certificate;
 *     it is an indicative pre-screen only.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'wildfire_risk' in tools/registry. Consumed by the
 *   deterministic planner for wildfire_risk_check-style queries and by
 *   the execution loop as a Tier-1 first step for environmental due
 *   diligence on Western Cape parcels.
 *
 * KEY ELEMENTS:
 *   - WildfireRiskInput / WildfireRiskOutput
 *   - wildfireRiskTool: CapeWiseTool implementation
 *   - WESTERN_CAPE_BOUNDS: geographic scope guard
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext, LngLat)
 *   - ../../services/environmental/wildfireRiskService (queryWildfireRisk,
 *     EnvironmentalRiskQuery)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lng, lat], parcelSg26?: string
 *   Output:
 *     ToolResult with JSON wildfire risk assessment + Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial implementation (P1-02 environmental risk expansion).
 *     Fills the agent-core gap for wildfire risk assessment; the Express
 *     service and route already exist (PBI-052 / FEAT-SPAT-002) but no
 *     agent-core tool was registered.
 *
 * AI AGENT NOTES:
 *   - Tier-1 evidence: results carry NASA FIRMS attribution and query
 *     provenance; never fabricate fire detections.
 *   - Zero-cent cost estimate: the FIRMS query is server-brokered with no
 *     per-call API key required by the client.
 *   - Egress host: NASA FIRMS (via /api/context/fires proxy) must be
 *     allowlisted in server.ts.
 *   - Verdict is indicative pre-screening, not authoritative fire data.
 *   - Coordinates are always [longitude, latitude] in EPSG:4326.
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
  LngLat,
} from '../types';
import { queryWildfireRisk } from '../../services/environmental/wildfireRiskService';
import type { EnvironmentalRiskQuery } from '../../types/environmentalRisk';

export interface WildfireRiskInput {
  center: LngLat;
  parcelSg26?: string;
}

export interface WildfireRiskOutput {
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  wildfireRiskScore: number | null;
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  activeHotspotCount: number;
  advisory: string;
}

// Approximate Western Cape bounding box ([minLng, minLat, maxLng, maxLat]).
const WESTERN_CAPE_BOUNDS: [number, number, number, number] = [17.5, -35.0, 24.5, -30.5];

function isWithinWesternCaps(center: LngLat): boolean {
  const [lon, lat] = center;
  return (
    lon >= WESTERN_CAPE_BOUNDS[0] &&
    lon <= WESTERN_CAPE_BOUNDS[2] &&
    lat >= WESTERN_CAPE_BOUNDS[1] &&
    lat <= WESTERN_CAPE_BOUNDS[3]
  );
}

function riskTierFromScore(score: number): 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' {
  if (score >= 75) return 'EXTREME';
  if (score >= 50) return 'HIGH';
  if (score >= 25) return 'MODERATE';
  return 'LOW';
}

function buildAdvisory(
  tier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE',
  nearestDistanceKm: number | null,
  activeCount: number | null,
): string {
  if (tier === 'UNAVAILABLE') {
    return 'Indicative pre-screen: wildfire risk data temporarily unavailable. Retry later or consult local fire authority.';
  }
  if (tier === 'EXTREME') {
    return `Indicative pre-screen: EXTREME wildfire exposure${nearestDistanceKm !== null ? ` (nearest active fire ${nearestDistanceKm.toFixed(1)} km)` : ''}. Immediate fire risk assessment recommended before development or construction activity.`;
  }
  if (tier === 'HIGH') {
    return `Indicative pre-screen: HIGH wildfire exposure${nearestDistanceKm !== null ? ` (nearest active fire ${nearestDistanceKm.toFixed(1)} km)` : ''}. Review defensible space requirements and emergency access before building.`;
  }
  if (tier === 'MODERATE') {
    return `Indicative pre-screen: MODERATE wildfire exposure${nearestDistanceKm !== null ? ` (nearest active fire ${nearestDistanceKm.toFixed(1)} km)` : ''}. Maintain vegetation management and monitor seasonal fire danger ratings.`;
  }
  return 'Indicative pre-screen: LOW wildfire exposure. No active fires detected nearby; continue routine vegetation management.';
}

export const wildfireRiskTool: CapeWiseTool<WildfireRiskInput> = {
  name: 'wildfire_risk',
  description:
    'Assess wildfire exposure risk for a Cape Town parcel using NASA EOSDIS FIRMS active fire detections. Returns a risk tier (LOW/MODERATE/HIGH/EXTREME/UNAVAILABLE) with proximity scoring, active fire counts, and Tier-1 provenance. Indicative pre-screen only — not an authoritative fire danger certificate.',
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
      parcelSg26: {
        type: 'string',
        description: 'Surveyor-General erf identifier (e.g., "C01200000000123456789")',
      },
    },
    required: ['center'],
  },
  tier: 'spatial',
  costEstimateCent: 0,
  requiresAuth: false,
  egress: ['NASA FIRMS'],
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
        'Null-Island guardrail: refusing wildfire risk assessment centered on [0,0]'
      );
    }
    if (!isWithinWesternCaps([lon, lat])) {
      throw new Error(
        `center outside Western Cape coverage area: lng ${lon}, lat ${lat}`
      );
    }

    const center: LngLat = [lon, lat];
    const query: EnvironmentalRiskQuery = {
      parcelSg26: input.parcelSg26 ?? '',
      coordinates: center,
    };

    const result = await queryWildfireRisk(query);

    const tierLabel =
      result.riskTier === 'UNAVAILABLE'
        ? 'unavailable'
        : result.riskTier.toLowerCase();

    const contributingFactors: string[] = [];
    if (result.nearestFireDistanceMeters !== null) {
      contributingFactors.push(
        `Nearest active fire approximately ${result.nearestFireDistanceMeters} m away`
      );
    }
    if (result.activeFiresWithin10km !== null && result.activeFiresWithin10km > 0) {
      contributingFactors.push(
        `${result.activeFiresWithin10km} active fire${result.activeFiresWithin10km === 1 ? '' : 's'} detected within 10 km`
      );
    }
    if (result.historicalFiresWithin5km !== null && result.historicalFiresWithin5km > 0) {
      contributingFactors.push(
        `${result.historicalFiresWithin5km} historical fire${result.historicalFiresWithin5km === 1 ? '' : 's'} recorded within 5 km (5-year window)`
      );
    }
    if (contributingFactors.length === 0) {
      contributingFactors.push(
        'No active or recent fires detected within screening radius'
      );
    }

    const output: WildfireRiskOutput = {
      riskTier: result.riskTier,
      wildfireRiskScore: result.wildfireRiskScore,
      nearestFireDistanceMeters: result.nearestFireDistanceMeters,
      activeFiresWithin10km: result.activeFiresWithin10km,
      historicalFiresWithin5km: result.historicalFiresWithin5km,
      activeHotspotCount: result.activeHotspots.length,
      advisory: buildAdvisory(result.riskTier, result.nearestFireDistanceMeters, result.activeFiresWithin10km),
    };

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:wildfire_risk`,
      source: 'NASA FIRMS',
      sourceUrl: result.provenance.endpoint,
      toolName: 'wildfire_risk',
      capturedAt: result.provenance.queriedAt,
      geometryType: 'point',
      confidence: result.dataAvailability === 'available' ? 'medium' : 'low',
      tier: 1,
      assertions: [
        `Wildfire risk tier: ${result.riskTier} (score: ${result.wildfireRiskScore ?? 'unavailable'})`,
        `Nearest fire distance: ${result.nearestFireDistanceMeters !== null ? result.nearestFireDistanceMeters + ' m' : 'unknown'}`,
        `Active fires within 10 km: ${result.activeFiresWithin10km ?? 'unknown'}`,
        'Indicative pre-screen only; not an authoritative fire danger certificate.',
      ],
    };

    return {
      content: [
        { type: 'json', data: output },
        {
          type: 'text',
          text: `Wildfire Risk Assessment: ${result.riskTier}\n${output.advisory}\n\n${contributingFactors.map((f) => `- ${f}`).join('\n')}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
