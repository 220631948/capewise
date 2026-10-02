/**
 * ============================================================
 * FILE: src/agent-core/tools/climateResilience.ts
 * PURPOSE:
 *   Agent-core tool for multi-hazard climate resilience and disaster risk
 *   assessment in the Cape Town metropolitan area. Evaluates pluvial and
 *   riverine flood zones, wildland-urban interface (WUI) fire hazards,
 *   coastal storm surge, urban heat islands, and drought stress.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates and parcel identifiers
 *   - Execute ClimateResilienceService.assessParcelResilience
 *   - Return composite risk scores, exposure ratings, and statutory mitigation steps
 *   - Emit Tier-1 climate resilience evidence items
 *
 * ARCHITECTURE ROLE:
 *   Registered in agent-core tool registry as 'climate_resilience';
 *   utilized by copilot planner to perform environmental due diligence,
 *   insurance risk screening, and statutory compliance checks.
 *
 * KEY ELEMENTS:
 *   - ClimateResilienceInput interface
 *   - climateResilienceTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @/services/planning/ClimateResilienceService
 *   - @/types/spatial (ErfRecord, LngLat)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     coordinates: [lng, lat], optional parcelId, optional suburb
 *   Output:
 *     ToolResult with ParcelClimateResilienceProfile JSON, summary text, and evidence
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 1).
 *
 * AI AGENT NOTES:
 *   - Coordinates must remain strictly [longitude, latitude] in EPSG:4326.
 * ============================================================
 */

import { ClimateResilienceService } from '@/services/planning/ClimateResilienceService';
import type { ErfRecord } from '@/types/spatial';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

export interface ClimateResilienceInput {
  coordinates: LngLat;
  parcelId?: string;
  erfNumber?: string;
  suburb?: string;
}

export const climateResilienceTool: CapeWiseTool<ClimateResilienceInput> = {
  name: 'climate_resilience',
  description:
    'Audit flood (pluvial/riverine), wildfire WUI, coastal storm surge, urban heat island, and drought stress hazards for a location.',
  inputSchema: {
    type: 'object',
    properties: {
      coordinates: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      parcelId: { type: 'string' },
      erfNumber: { type: 'string' },
      suburb: { type: 'string' },
    },
    required: ['coordinates'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
    const [lng, lat] = input.coordinates;
    if (lng === 0 && lat === 0) {
      throw new Error('Null-Island guardrail: refusing climate assessment at [0,0]');
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error(`Coordinates out of valid WGS84 bounds: [${lng}, ${lat}]`);
    }

    const erfNumber = input.erfNumber || input.parcelId?.replace(/^cct-/, '') || 'PARCEL-QUERY';
    const parcelRecord: ErfRecord = {
      id: input.parcelId || `query-${Date.now()}`,
      erfNumber,
      center: { lng, lat },
      suburb: input.suburb || 'Cape Town Metro',
      allotmentArea: input.suburb || 'Cape Town Metro',
    };

    const profile = await ClimateResilienceService.assessParcelResilience(parcelRecord);

    const highHazards = profile.hazards.filter(h => h.exposureRating === 'Severe' || h.exposureRating === 'Critical' || h.exposureRating === 'Moderate');
    const hazardSummary = highHazards.length > 0
      ? highHazards.map(h => `${h.hazard} (${h.exposureRating}: ${h.mitigationRequirement})`).join('; ')
      : 'All monitored climate hazards are currently at Low or Negligible exposure.';

    const summaryText =
      `Climate Resilience Profile for Erf ${erfNumber} in ${profile.suburb}: ` +
      `Composite Risk Score: ${profile.compositeClimateRiskScore}/100. Key Exposure: ${hazardSummary}`;

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:climate_resilience:[${lng},${lat}]`,
      source: 'capewise_climate_resilience_observatory',
      sourceUrl: '',
      toolName: 'climate_resilience',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence: 'high',
      tier: 1,
      assertions: [
        `Composite Climate Risk Score: ${profile.compositeClimateRiskScore}/100`,
        ...profile.hazards.map(h => `${h.hazard}: ${h.exposureRating} (Vulnerability: ${h.vulnerabilityScore}/100)`),
      ],
    };

    return {
      content: [
        { type: 'json', data: profile },
        { type: 'text', text: summaryText },
      ],
      evidence: [evidence],
    };
  },
};
