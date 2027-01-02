/**
 * ============================================================
 * FILE: src/agent-core/tools/industrialSitingScorecard.ts
 * PURPOSE:
 *   Egress-guarded Tier-1 agent-core adapter for the Cape Town Industrial
 *   and Data-Centre Siting Scorecard. Delegates to
 *   evaluateIndustrialSitingScorecard() and scrubs the output payload with
 *   scrubIndustrialScorecardForLlm() before returning it.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] center coordinates and reject Null-Island
 *     [0, 0] before evaluation.
 *   - Resolve optional $step-chained zoningCode and erfAreaSqm inputs.
 *   - Delegate live CoCT substation capacity, railway/road centerline
 *     proximity, PM10 air quality, and deterministic NEMA EIA / OHS MHI
 *     screening to evaluateIndustrialSitingScorecard() with injected deps.fetch.
 *   - Scrub the scorecard payload via scrubIndustrialScorecardForLlm() so no
 *     owner/POPIA PII leaves agent-core toward an LLM endpoint.
 *   - Preserve fail-closed grid/freight/PM10 statuses and statutory notices.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'industrial_siting_scorecard'
 *   via buildToolWithEgressGuard. Pure TypeScript, zero Express/Firebase imports.
 *
 * KEY ELEMENTS:
 *   - INDUSTRIAL_SITING_INPUT_SCHEMA
 *   - IndustrialSitingScorecardToolInput
 *   - createIndustrialSitingScorecardTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/planning/IndustrialSitingScorecardService
 *   - ../../types/industrialScorecard
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { center: [lng, lat], zoningCode?, erfAreaSqm?, proposedGeneratorMw?, ... }
 *   Output: ToolResult with PII-scrubbed IndustrialSitingScorecard JSON,
 *           advisory prose, and Tier-1 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-1 egress-guarded adapter for IndustrialSitingScorecardService.
 *
 * AI AGENT NOTES:
 *   - Egress hosts ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za', 'services6.arcgis.com']
 *     are already present in server.ts /api/proxy allowedDomains.
 *   - Always run scrubIndustrialScorecardForLlm() on the scorecard payload.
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
  evaluateIndustrialSitingScorecard,
  scrubIndustrialScorecardForLlm,
} from '../../services/planning/IndustrialSitingScorecardService';
import type { IndustrialSitingScorecard } from '../../types/industrialScorecard';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface IndustrialSitingScorecardToolInput {
  center: LngLat;
  zoningCode?: string | { zoneCode?: unknown; CODE?: unknown; ZONING_CODE?: unknown } | null;
  erfAreaSqm?: number | { primaryAreaSqm?: unknown; areaSqm?: unknown } | null;
  parcelId?: string;
  parcelSg26?: string;
  costing?: 'truck' | 'auto';
  proposedGeneratorMw?: number;
  proposedFuelStorageM3?: number;
  proposedAmmoniaTonnes?: number;
}

export interface IndustrialSitingScorecardToolPayload {
  kind: 'industrial_siting_scorecard';
  scorecard: IndustrialSitingScorecard;
}

export const INDUSTRIAL_SITING_INPUT_SCHEMA: Record<string, unknown> = {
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
      description: 'CoCT DMS 2015 zoning code (e.g. GI1, GI2, RI) or $step reference from cct_zoning',
    },
    erfAreaSqm: {
      type: 'number',
      minimum: 1,
      description: 'Parcel extent in m² (or $step reference from cct_parcels)',
    },
    parcelId: {
      type: 'string',
      description: 'Optional parcel identifier for provenance',
    },
    parcelSg26: {
      type: 'string',
      description: 'Optional 26-char SG code for provenance',
    },
    costing: {
      type: 'string',
      enum: ['truck', 'auto'],
      description: 'Freight travel costing profile (default truck)',
    },
    proposedGeneratorMw: {
      type: 'number',
      minimum: 0,
      description: 'Optional proposed backup diesel generator rating in MWe (for NEM:AQA screening)',
    },
    proposedFuelStorageM3: {
      type: 'number',
      minimum: 0,
      description: 'Optional proposed bulk diesel/fuel storage volume in m³ (for NEMA EIA screening)',
    },
    proposedAmmoniaTonnes: {
      type: 'number',
      minimum: 0,
      description: 'Optional proposed anhydrous ammonia refrigeration charge in tonnes (for OHS MHI screening)',
    },
  },
  required: ['center'],
};

const INDUSTRIAL_SITING_SOURCE_URL = 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based';

function extractZoningCode(raw: IndustrialSitingScorecardToolInput['zoningCode']): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed && trimmed.toLowerCase() !== 'unknown') return trimmed;
  }
  if (raw && typeof raw === 'object') {
    const candidate = raw.zoneCode ?? raw.CODE ?? raw.ZONING_CODE;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && trimmed.toLowerCase() !== 'unknown') return trimmed;
    }
  }
  return 'UNKNOWN';
}

function extractAreaSqm(raw: IndustrialSitingScorecardToolInput['erfAreaSqm']): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const candidate = Number(raw.primaryAreaSqm ?? raw.areaSqm);
    if (Number.isFinite(candidate) && candidate > 0) {
      return candidate;
    }
  }
  return 0;
}

export function createIndustrialSitingScorecardTool(
  deps: AgentEngineDeps
): CapeWiseTool<IndustrialSitingScorecardToolInput> {
  return {
    name: 'industrial_siting_scorecard',
    description:
      'Assemble a Cape Town Industrial and Data-Centre Siting Scorecard at [lng, lat]: GI1/GI2/RI DMS 2015 zoning & yard turning checks, live CoCT substation capacity, nearest railway/road centerline & PM10 air quality, and deterministic NEMA EIA / OHS MHI flags (PII-scrubbed).',
    inputSchema: INDUSTRIAL_SITING_INPUT_SCHEMA,
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za', 'services6.arcgis.com'],
    handler: async (
      rawInput: IndustrialSitingScorecardToolInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const input = rawInput ?? ({} as IndustrialSitingScorecardToolInput);
      const center = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!center) {
        throw new Error(
          'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for industrial_siting_scorecard'
        );
      }

      const zoningCode = extractZoningCode(input.zoningCode);
      const erfAreaSqm = extractAreaSqm(input.erfAreaSqm);

      const rawScorecard = await evaluateIndustrialSitingScorecard(
        {
          parcelId: input.parcelId?.trim() || `coord:${center[0].toFixed(5)},${center[1].toFixed(5)}`,
          parcelSg26: input.parcelSg26 ?? null,
          coordinates: center,
          zoningCode,
          erfAreaSqm,
          costing: input.costing,
          proposedGeneratorMw: input.proposedGeneratorMw ?? null,
          proposedFuelStorageM3: input.proposedFuelStorageM3 ?? null,
          proposedAmmoniaTonnes: input.proposedAmmoniaTonnes ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        }
      );

      // Always scrub scorecard payload before leaving agent-core toward any LLM endpoint.
      const scrubbed = scrubIndustrialScorecardForLlm(
        rawScorecard as unknown as Record<string, unknown>
      ) as unknown as IndustrialSitingScorecard;

      const payload: IndustrialSitingScorecardToolPayload = {
        kind: 'industrial_siting_scorecard',
        scorecard: scrubbed,
      };

      const requiredFlags = scrubbed.eiaFlags.filter((f) => f.severity === 'required').length;
      const summary =
        `Industrial & data-centre siting scorecard at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]: ` +
        `zoning ${scrubbed.zoning.resolvedCode} (industrial=${scrubbed.zoning.isIndustrialZone}), ` +
        `grid evidence=${scrubbed.grid.evidenceTier}` +
        `${scrubbed.grid.primarySubstationName ? ` (${scrubbed.grid.primarySubstationName})` : ''}, ` +
        `freight=${scrubbed.freight.status}, PM10=${scrubbed.airQualityPm10.status}, ` +
        `NEMA/OHS flags=${scrubbed.eiaFlags.length} (${requiredFlags} required). ` +
        `${scrubbed.statutoryNotices.dmsZoningNotice}`;

      const isDegraded =
        scrubbed.grid.evidenceTier === 'UPSTREAM_UNAVAILABLE' ||
        scrubbed.airQualityPm10.status === 'unavailable';

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:industrial_siting_scorecard`,
        source: 'cct-open-data',
        sourceUrl: INDUSTRIAL_SITING_SOURCE_URL,
        toolName: 'industrial_siting_scorecard',
        capturedAt: scrubbed.evaluatedAt,
        geometryType: 'point',
        confidence: isDegraded ? 'low' : 'high',
        tier: 1,
        assertions: [
          `Zoning: ${scrubbed.zoning.resolvedCode} (${scrubbed.zoning.zoneName}, industrial=${scrubbed.zoning.isIndustrialZone})`,
          `Grid capacity: ${scrubbed.grid.evidenceTier}${scrubbed.grid.primarySubstationName ? ` (${scrubbed.grid.primarySubstationName})` : ''}`,
          `Freight & air quality: freight=${scrubbed.freight.status}, railway=${scrubbed.freight.nearestRailway.status}, road=${scrubbed.freight.nearestRoadCenterline.status}, PM10=${scrubbed.airQualityPm10.status}`,
          `Statutory EIA/MHI flags: ${scrubbed.eiaFlags.length} total (${requiredFlags} required)`,
          scrubbed.statutoryNotices.dmsZoningNotice,
          scrubbed.statutoryNotices.nemaEiaSignOffNotice,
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
