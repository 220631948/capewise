/**
 * ============================================================
 * FILE: src/agent-core/tools/planningPrescreen.ts
 * PURPOSE:
 *   Tier-0, egress-free CapeWiseTool wrapping PlanningScreeningService.evaluateProposal
 *   (src/services/planning/PlanningScreeningService.ts) for deterministic CoCT
 *   MPBL statutory pre-screening (FAR, height, parking, heritage).
 *
 * RESPONSIBILITIES:
 *   - Validate parcel coordinates against EPSG:4326 and reject Null-Island [0, 0].
 *   - Evaluate development proposal against statutory CoCT MPBL rules.
 *   - Preserve statutory advisory disclaimer and emit a Tier-0 EvidenceItem.
 * ============================================================
 */
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { PlanningScreeningService } from '../../services/planning/PlanningScreeningService';
import type {
  DevelopmentProposalInput,
  ScreeningAssessment,
} from '../../types/planning';
import type { ErfRecord } from '../../types/spatial';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface PlanningPrescreenInput {
  parcel: ErfRecord;
  proposal: DevelopmentProposalInput;
}

function validateParcelCoordinates(parcel: ErfRecord): void {
  const pAny = parcel as unknown as Record<string, unknown>;
  const coord: [number, number] | null =
    (Array.isArray(pAny.lngLat) && pAny.lngLat.length >= 2
      ? [Number(pAny.lngLat[0]), Number(pAny.lngLat[1])]
      : null) ||
    (parcel.center && typeof parcel.center.lng === 'number' && typeof parcel.center.lat === 'number'
      ? [parcel.center.lng, parcel.center.lat]
      : null) ||
    (typeof pAny.longitude === 'number' && typeof pAny.latitude === 'number'
      ? [pAny.longitude, pAny.latitude]
      : null);

  if (!coord) return;
  assertValidLngLat(coord, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () => 'Null-Island guardrail: refusing planning prescreen at [0,0]',
      nonFinite: () => 'parcel coordinates must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `parcel coordinates out of EPSG:4326 range: [${lng}, ${lat}]`,
    },
  });
}

export const planningPrescreenTool: CapeWiseTool<PlanningPrescreenInput> = {
  name: 'planning_prescreen',
  description:
    'Run deterministic City of Cape Town MPBL statutory pre-screening (FAR, height, parking, HPOZ/NHRA Section 34 heritage) for a development proposal on an erf (Tier-0, egress-free).',
  inputSchema: {
    type: 'object',
    properties: {
      parcel: { type: 'object' },
      proposal: {
        type: 'object',
        properties: {
          proposedLandUse: { type: 'string' },
          estimatedFloorAreaM2: { type: 'number', minimum: 1 },
          proposedHeightM: { type: 'number', minimum: 1 },
          estimatedUnits: { type: 'number', minimum: 0 },
          parkingBaysProvided: { type: 'number', minimum: 0 },
          hasHeritageStructure: { type: 'boolean' },
        },
        required: ['proposedLandUse', 'estimatedFloorAreaM2', 'proposedHeightM'],
      },
    },
    required: ['parcel', 'proposal'],
  },
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  handler: (input, ctx: AgentToolContext): ToolResult => {
    if (!input.parcel || typeof input.parcel !== 'object') {
      throw new Error('planning_prescreen requires a parcel object');
    }
    if (!input.proposal || typeof input.proposal !== 'object') {
      throw new Error('planning_prescreen requires a proposal object');
    }
    validateParcelCoordinates(input.parcel);

    const assessment: ScreeningAssessment = PlanningScreeningService.evaluateProposal(
      input.parcel,
      input.proposal,
      ctx.tenantId
    );

    const evidence: EvidenceItem = {
      id: `${ctx.traceId}:planning_prescreen`,
      source: 'computed',
      sourceUrl: '',
      toolName: 'planning_prescreen',
      capturedAt: assessment.evaluatedAt,
      geometryType: input.parcel.center ? 'point' : 'none',
      confidence: 'high',
      tier: 0,
      assertions: [
        assessment.summaryNarrative,
        `Evaluated ${assessment.ruleEvaluations.length} statutory MPBL/NHRA rules (verdict: ${assessment.overallStatus})`,
      ],
    };

    return {
      content: [
        { type: 'json', data: assessment },
        {
          type: 'text',
          text: `${assessment.summaryNarrative} ${assessment.advisoryDisclaimer}`,
        },
      ],
      evidence: [evidence],
    };
  },
};
