/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelPotentialScore.ts
 * PURPOSE:
 *   Zero-egress Tier-0 agent-core adapter for composite urban development
 *   potential evaluation (0-100 score). Delegates to
 *   ParcelPotentialService.evaluateParcelPotential with Null-Island [0,0]
 *   coordinate validation and explicit advisory disclaimers.
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] coordinates against Null Island [0,0].
 *   - Construct a typed ErfRecord from tool inputs (including optional $step zoning).
 *   - Delegate scoring to ParcelPotentialService.evaluateParcelPotential.
 *   - Return structured JSON, concise advisory text, and Tier-0 EvidenceItem[].
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'parcel_potential_score'.
 *   Consumed by deterministicPlanner and hybrid/LLM planners.
 *
 * KEY ELEMENTS:
 *   - ParcelPotentialScoreInput
 *   - ParcelPotentialScorePayload
 *   - parcelPotentialScoreTool
 *
 * DEPENDENCIES:
 *   - ../types (AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/ParcelPotentialService
 *   - ../../types/planning (ParcelPotentialProfile)
 *   - ../../types/spatial (ErfRecord)
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber?, parcelId?, suburb?, address?, zoningCode?, areaSqm?, center?
 *   Output:
 *     ToolResult with ParcelPotentialScorePayload JSON, advisory prose,
 *     and Tier-0 EvidenceItem[].
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created Tier-0 zero-egress adapter for ParcelPotentialService.
 *
 * AI AGENT NOTES:
 *   - Pure deterministic Tier-0 tool (costEstimateCent: 0, egress: []).
 *   - Never imply municipal approval; clearly state advisory modeling scope.
 * ============================================================
 */

import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import { ParcelPotentialService } from '../../services/planning/ParcelPotentialService';
import type { ParcelPotentialProfile } from '../../types/planning';
import type { ErfRecord } from '../../types/spatial';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface ParcelPotentialScoreInput {
  erfNumber?: string;
  parcelId?: string;
  suburb?: string;
  address?: string;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  areaSqm?: number;
  center?: LngLat;
}

export interface ParcelPotentialScorePayload {
  kind: 'parcel_potential_score';
  profile: ParcelPotentialProfile;
  defaultAssumptions: string[];
  advisoryDisclaimer: string;
}

const PARCEL_POTENTIAL_SOURCE_URL =
  'https://www.capetown.gov.za/Work%20and%20business/Planning-and-building/Development-management';

const ADVISORY_DISCLAIMER =
  'Advisory planning decision-support score only. Development potential metrics synthesize zoning envelopes, accessibility availability, and climate baselines and do not constitute formal City of Cape Town municipal approval or surveyed development rights.';

function normalizeZoningCode(
  raw: ParcelPotentialScoreInput['zoningCode']
): string | undefined {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : undefined;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : undefined;
    }
  }
  return undefined;
}

export const parcelPotentialScoreTool: CapeWiseTool<ParcelPotentialScoreInput> = {
  name: 'parcel_potential_score',
  description:
    'Evaluate composite 0-100 urban development potential for a Cape Town parcel across zoning capacity, 15-minute accessibility, infrastructure, climate resilience, and market demand.',
  tier: 'planning',
  costEstimateCent: 0,
  requiresAuth: true,
  egress: [],
  inputSchema: {
    type: 'object',
    properties: {
      erfNumber: {
        type: 'string',
        description: 'Cape Town Erf number (e.g. 1029).',
      },
      parcelId: {
        type: 'string',
        description: 'Optional parcel identifier or SG26 code.',
      },
      suburb: {
        type: 'string',
        description: 'Optional suburb or allotment area.',
      },
      address: {
        type: 'string',
        description: 'Optional street address.',
      },
      zoningCode: {
        type: 'string',
        description: 'Optional CoCT DMS zoning code (e.g. SR1, GR2, GB1, MU2).',
      },
      areaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Parcel extent in square metres.',
      },
      center: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
        description: 'Optional parcel centroid [lng, lat] in EPSG:4326 (Null Island [0,0] rejected).',
      },
    },
  },
  handler: async (
    rawInput: ParcelPotentialScoreInput,
    ctx: AgentToolContext
  ): Promise<ToolResult> => {
    const input = rawInput ?? {};

    let validatedCenter: LngLat | null = null;
    if (input.center !== undefined) {
      assertValidLngLat(input.center, {
        tolerance: NULL_ISLAND_EPSILON_1E4,
        requireTuple: true,
      });
      validatedCenter = [input.center[0], input.center[1]];
    }

    const erfNumber = input.erfNumber?.trim() || input.parcelId?.trim() || 'UNSPECIFIED';
    const zoning = normalizeZoningCode(input.zoningCode);

    const hasExplicitAreaSqm =
      typeof input.areaSqm === 'number' && Number.isFinite(input.areaSqm) && input.areaSqm > 0;
    const defaultAssumptions: string[] = [];
    if (!hasExplicitAreaSqm) {
      defaultAssumptions.push(
        'Assumed default parcel areaSqm: 500 m² (omitted from input and unavailable from cadastral lookup).'
      );
    }

    const parcel: ErfRecord = {
      id: input.parcelId?.trim() || erfNumber,
      erfNumber,
      suburb: input.suburb?.trim() || undefined,
      address: input.address?.trim() || undefined,
      zoning,
      areaSqm: hasExplicitAreaSqm ? input.areaSqm! : 500,
      center: validatedCenter ? { lng: validatedCenter[0], lat: validatedCenter[1] } : undefined,
      properties: {},
    } as ErfRecord;

    const profile = await ParcelPotentialService.evaluateParcelPotential(
      parcel,
      ctx.tenantId || 'capewise-default'
    );

    const payload: ParcelPotentialScorePayload = {
      kind: 'parcel_potential_score',
      profile,
      defaultAssumptions,
      advisoryDisclaimer: ADVISORY_DISCLAIMER,
    };

    const assertions: string[] = [
      `Development Potential Score: ${profile.developmentPotentialScore}/100 (Erf ${profile.erfNumber}, ${profile.currentZoning})`,
      `Permissible Envelope: max floor factor ${profile.maxFloorFactor}, up to ${profile.maxPermissibleFloorAreaM2} m² GFA, max height ${profile.maxPermissibleHeightM}m`,
      `Sub-scores — Zoning: ${profile.scoreBreakdown.zoningCapacityScore}, Accessibility: ${profile.scoreBreakdown.accessibilityScore}, Infrastructure: ${profile.scoreBreakdown.infrastructureCapacityScore}, Climate: ${profile.scoreBreakdown.climateResilienceScore}, Demand: ${profile.scoreBreakdown.marketDemandScore}`,
      profile.fifteenMinuteAccessSummary,
      ...(defaultAssumptions.length > 0
        ? [`Default assumptions applied: ${defaultAssumptions.join(' ')}`]
        : []),
      ADVISORY_DISCLAIMER,
    ];

    const evidence: EvidenceItem[] = [
      {
        id: `ev-parcel-potential-${ctx.traceId || 'run'}-${profile.parcelId}`,
        tier: 0,
        source: 'computed-parcel-potential',
        sourceUrl: PARCEL_POTENTIAL_SOURCE_URL,
        toolName: 'parcel_potential_score',
        capturedAt: new Date().toISOString(),
        geometryType: validatedCenter ? 'point' : 'none',
        confidence: 'medium',
        assertions,
      },
    ];

    const summaryLines = [
      `Parcel Development Potential Score (Erf ${profile.erfNumber}, ${profile.suburb}, ${profile.currentZoning}): ${profile.developmentPotentialScore} / 100`,
      `• Envelope: Max FAR ${profile.maxFloorFactor} (${profile.maxPermissibleFloorAreaM2} m² GFA), Max Height ${profile.maxPermissibleHeightM}m`,
      `• Breakdown: Zoning ${profile.scoreBreakdown.zoningCapacityScore} | Accessibility ${profile.scoreBreakdown.accessibilityScore} | Infrastructure ${profile.scoreBreakdown.infrastructureCapacityScore} | Climate ${profile.scoreBreakdown.climateResilienceScore} | Market Demand ${profile.scoreBreakdown.marketDemandScore}`,
      `• ${profile.fifteenMinuteAccessSummary}`,
      ...(defaultAssumptions.length > 0
        ? [`• Default Assumptions: ${defaultAssumptions.join(' ')}`]
        : []),
      `• Advisory Disclaimer: ${ADVISORY_DISCLAIMER}`,
    ];

    return {
      content: [
        { type: 'json', data: payload },
        { type: 'text', text: summaryLines.join('\n') },
      ],
      evidence,
    };
  },
};
