/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelSignageScreen.ts
 * PURPOSE:
 *   Egress-guarded Tier-1 agent-core adapter for Cape Town parcel-level
 *   outdoor advertising and signage Area of Control classification and
 *   statutory prohibition screening under the CoCT Outdoor Advertising
 *   and Signage By-law (2001, as amended).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] center coordinates and reject Null-Island
 *     [0, 0] before evaluation.
 *   - Delegate to evaluateParcelSignageControl() with injected deps.fetch,
 *     deps.now, and ctx.signal.
 *   - Preserve fail-closed UNKNOWN_COVERAGE status when zoning is missing
 *     or upstream GIS layers fail; never claim a parcel is cleared for signage.
 *   - Emit Tier-1 EvidenceItem recording CoCT ODP overlay checks and
 *     statutory disclaimers.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'parcel_signage_screen'
 *   via buildToolWithEgressGuard. Pure TypeScript, zero Express/Firebase imports.
 *
 * KEY ELEMENTS:
 *   - PARCEL_SIGNAGE_INPUT_SCHEMA
 *   - ParcelSignageScreenToolInput
 *   - createParcelSignageScreenTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/ParcelSignageScreenerService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { center: [lng, lat], zoningCode?, erfNumber?, parcelId? }
 *   Output: ToolResult with SignageControlEvaluationResult JSON, advisory prose,
 *           and Tier-1 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-1 egress-guarded adapter for ParcelSignageScreenerService.
 *
 * AI AGENT NOTES:
 *   - Egress hosts ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za'] are
 *     already present in server.ts /api/proxy allowedDomains.
 *   - Never state that a parcel is "clear" or "approved" for outdoor signage.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  evaluateParcelSignageControl,
  type SignageControlEvaluationResult,
} from '../../services/planning/ParcelSignageScreenerService';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface ParcelSignageScreenToolInput {
  center: LngLat;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  erfNumber?: string;
  parcelId?: string;
}

export interface ParcelSignageScreenToolPayload {
  kind: 'parcel_signage_screen';
  result: SignageControlEvaluationResult;
  statutoryDisclaimer: string;
}

export const PARCEL_SIGNAGE_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    center: {
      type: 'array',
      items: { type: 'number' },
      minItems: 2,
      maxItems: 2,
      description: '[lng, lat] in EPSG:4326 (Null-Island [0, 0] rejected)',
    },
    zoningCode: {
      type: 'string',
      description: 'Optional CoCT DMS 2015 zoning code (e.g. GB4, GI1, SR1) or $step reference from cct_zoning',
    },
    erfNumber: {
      type: 'string',
      description: 'Optional erf number for provenance',
    },
    parcelId: {
      type: 'string',
      description: 'Optional parcel identifier for provenance',
    },
  },
  required: ['center'],
};

const SIGNAGE_SOURCE_URL = 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based';

function extractZoningCode(raw: ParcelSignageScreenToolInput['zoningCode']): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : null;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return trimmed && trimmed.toLowerCase() !== 'unknown' ? trimmed : null;
    }
  }
  return null;
}

export function createParcelSignageScreenTool(
  deps: AgentEngineDeps
): CapeWiseTool<ParcelSignageScreenToolInput> {
  return {
    name: 'parcel_signage_screen',
    description:
      'Screen a Cape Town parcel at [lng, lat] for Outdoor Advertising and Signage By-law Area of Control (Maximum, Partial, Minimum, or UNKNOWN_COVERAGE), HPOZ/coastal/scenic prohibition overlays, and SANRAL road frontage.',
    inputSchema: PARCEL_SIGNAGE_INPUT_SCHEMA,
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za'],
    handler: async (
      rawInput: ParcelSignageScreenToolInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const input = rawInput ?? ({} as ParcelSignageScreenToolInput);
      const center = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!center) {
        throw new Error(
          'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for parcel_signage_screen'
        );
      }

      const zoningCode = extractZoningCode(input.zoningCode);
      const result = await evaluateParcelSignageControl(
        {
          lngLat: center,
          zoningCode,
          erfNumber: input.erfNumber ?? null,
          parcelId: input.parcelId ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
          signal: ctx.signal,
        }
      );

      const payload: ParcelSignageScreenToolPayload = {
        kind: 'parcel_signage_screen',
        result,
        statutoryDisclaimer: result.statutoryDisclaimer,
      };

      const blockerSummary =
        result.blockers.length > 0
          ? `${result.blockers.length} statutory blocker(s): ${result.blockers.map((b) => b.code).join(', ')}`
          : 'no mapped overlay blockers triggered';

      const summary =
        `Parcel signage control screen at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]: ` +
        `Area of Control=${result.controlArea}, verdict=${result.overallVerdict} (${blockerSummary}); ` +
        `road frontage=${result.roadFrontage.status}` +
        `${result.roadFrontage.isSanral ? ' (SANRAL-controlled)' : ''}. ` +
        `${result.statutoryDisclaimer}`;

      const confidence: EvidenceItem['confidence'] =
        result.overallVerdict === 'UNKNOWN_COVERAGE' || result.hasUnverifiedOverlays
          ? 'low'
          : 'high';

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:parcel_signage_screen`,
        source: 'cct-open-data',
        sourceUrl: SIGNAGE_SOURCE_URL,
        toolName: 'parcel_signage_screen',
        capturedAt: result.evaluatedAt,
        geometryType: 'point',
        confidence,
        tier: 1,
        assertions: [
          `Signage Area of Control: ${result.controlArea} (base: ${result.baseControlArea}, verdict: ${result.overallVerdict})`,
          `Blockers: ${blockerSummary}`,
          `Road frontage: ${result.roadFrontage.status} (${result.roadFrontage.roadName ?? 'unmapped'}, SANRAL=${result.roadFrontage.isSanral})`,
          result.statutoryDisclaimer,
        ],
      };

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: payload },
        ],
        evidence: [evidence],
      };
    },
  };
}
