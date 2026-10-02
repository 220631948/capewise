/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelPotential.ts
 * PURPOSE:
 *   Agent-core tool for multi-criteria urban development potential and
 *   densification evaluation. Evaluates zoning envelope, transit accessibility,
 *   environmental risk, and statutory opportunities for an Erf parcel.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel coordinates and land extent
 *   - Execute ParcelPotentialService.evaluateParcelPotential
 *   - Produce composite development score (0-100) and opportunity matrix
 *   - Emit Tier-1 development potential evidence item
 *
 * ARCHITECTURE ROLE:
 *   Registered in agent-core tool registry as 'parcel_potential';
 *   utilized by the copilot planner for site assembly, investment screening,
 *   and statutory potential analysis.
 *
 * KEY ELEMENTS:
 *   - ParcelPotentialInput interface
 *   - parcelPotentialTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - @/services/planning/ParcelPotentialService
 *   - @/types/spatial (ErfRecord, LngLat)
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     parcelId, coordinates: [lng, lat], extentSqm, currentZoning, suburb
 *   Output:
 *     ToolResult with ParcelPotentialProfile JSON, summary text, and evidence
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for CapeWise Urban Intelligence Expansion (Feature 1).
 *
 * AI AGENT NOTES:
 *   - Strictly enforce EPSG:4326 [longitude, latitude] coordinate ordering.
 * ============================================================
 */

import { ParcelPotentialService } from '@/services/planning/ParcelPotentialService';
import type { ErfRecord } from '@/types/spatial';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

export interface ParcelPotentialInput {
  parcelId: string;
  coordinates: LngLat;
  extentSqm?: number;
  currentZoning?: string;
  suburb?: string;
}

export const parcelPotentialTool: CapeWiseTool<ParcelPotentialInput> = {
  name: 'parcel_potential',
  description:
    'Calculate multi-criteria development potential score (0-100), densification yield, and statutory opportunities for an Erf parcel.',
  inputSchema: {
    type: 'object',
    properties: {
      parcelId: { type: 'string' },
      coordinates: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      extentSqm: { type: 'number', minimum: 10 },
      currentZoning: { type: 'string' },
      suburb: { type: 'string' },
    },
    required: ['parcelId', 'coordinates'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
    const [lng, lat] = input.coordinates;
    if (lng === 0 && lat === 0) {
      throw new Error('Null-Island guardrail: refusing potential evaluation at [0,0]');
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error(`Coordinates out of valid WGS84 bounds: [${lng}, ${lat}]`);
    }

    const erfNumber = input.parcelId.replace(/^cct-/, '');
    const parcelRecord: ErfRecord = {
      id: input.parcelId,
      erfNumber,
      zoning: input.currentZoning || 'SR1',
      zoningCategory: (input.currentZoning || 'SR1').slice(0, 2),
      areaSqm: input.extentSqm || 500,
      center: { lng, lat },
      suburb: input.suburb || 'Cape Town Metro',
      allotmentArea: input.suburb || 'Cape Town Metro',
    };

    const tenantId = ctx.tenantId || 'capewise-default';
    const profile = await ParcelPotentialService.evaluateParcelPotential(parcelRecord, tenantId);

    const summaryText =
      `Development Potential for Erf ${erfNumber} in ${profile.suburb}: ` +
      `Composite Score: ${profile.developmentPotentialScore}/100. ` +
      `Max GLA: ${profile.maxPermissibleFloorAreaM2}m² (Height: ${profile.maxPermissibleHeightM}m). ` +
      `Key Opportunities: ${profile.keyOpportunities.join('; ')}.`;

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:parcel_potential:${input.parcelId}`,
      source: 'capewise_planning_observatory',
      sourceUrl: '',
      toolName: 'parcel_potential',
      capturedAt: new Date().toISOString(),
      geometryType: 'point',
      confidence: 'high',
      tier: 1,
      assertions: [
        `Composite Development Score: ${profile.developmentPotentialScore}/100`,
        `Estimated permissible GLA: ${profile.maxPermissibleFloorAreaM2}m²`,
        ...profile.keyOpportunities.map(opp => `Opportunity: ${opp}`),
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
