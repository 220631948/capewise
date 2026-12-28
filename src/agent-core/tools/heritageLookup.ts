/**
 * ============================================================
 * FILE: src/agent-core/tools/heritageLookup.ts
 * PURPOSE:
 *   Agent tool that checks CoCT Heritage Protection Overlay Zones (HPOZ)
 *   against the live ODP_SPLIT_3 / FeatureServer / 3 (DATA-022) layer with
 *   fail-soft fallback to promulgated static boundaries, plus NHRA Section 34
 *   60-year structure age review.
 *
 * RESPONSIBILITIES:
 *   - Reject Null-Island [0, 0] and out-of-range EPSG:4326 coordinates.
 *   - Delegate to pure evaluateHeritageLive() using injected deps.fetch.
 *   - Emit Tier-1 evidence ('cct-open-data', DATA-022) when resolved live,
 *     or Tier-0 evidence ('computed', static promulgated boundaries) on fallback.
 *   - Never describe a parcel as "heritage-clear".
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'heritage_lookup' in tools/registry.ts. Framework-free.
 *
 * KEY ELEMENTS:
 *   - HeritageLookupToolInput
 *   - createHeritageLookupTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../services/planning/hpozLiveAdapter
 *
 * DATA FLOW:
 *   Input:  { center: [lng, lat], yearBuilt?, structureAgeYears? }
 *   Output: ToolResult (summary text + HeritageStatusResult JSON + EvidenceItem)
 *
 * CHANGE NOTES:
 *   - 2026-12-06: Created for Beyond Limits Cycle 2 GeoAI + DATA-022 vertical.
 *
 * AI AGENT NOTES:
 *   - Live HPOZ queries are gated by COCT_COMMERCIAL_CLEARANCE_APPROVED and require
 *     a configured production-cleared endpoint (no hardcoded QA host).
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
  evaluateHeritageLive,
  resolveConfiguredHpozEndpoint,
} from '../../services/planning/hpozLiveAdapter';

export interface HeritageLookupToolInput {
  center: LngLat;
  yearBuilt?: number;
  structureAgeYears?: number;
}

export function createHeritageLookupTool(
  deps: AgentEngineDeps
): CapeWiseTool<HeritageLookupToolInput> {
  return {
    name: 'heritage_lookup',
    description:
      'Evaluate Heritage Protection Overlay Zone (HPOZ) status via live CoCT ODP_SPLIT_3 (DATA-022) and NHRA Section 34 structure age protection at [lng, lat].',
    inputSchema: {
      type: 'object',
      properties: {
        center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        yearBuilt: { type: 'number', description: 'Optional user-supplied construction year for NHRA Section 34 review' },
        structureAgeYears: { type: 'number', description: 'Optional structure age in years' },
      },
      required: ['center'],
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      if (!Array.isArray(input.center) || input.center.length !== 2) {
        throw new Error('center [lng, lat] is required for heritage_lookup');
      }
      const [lng, lat] = input.center;
      if (
        !Number.isFinite(lng) ||
        !Number.isFinite(lat) ||
        lng < -180 ||
        lng > 180 ||
        lat < -90 ||
        lat > 90 ||
        (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
      ) {
        throw new Error(`Invalid or Null-Island coordinates [${lng}, ${lat}] rejected`);
      }

      const result = await evaluateHeritageLive(
        [lng, lat],
        {
          yearBuilt: input.yearBuilt,
          structureAgeYears: input.structureAgeYears,
          source: input.yearBuilt !== undefined || input.structureAgeYears !== undefined ? 'user-entered' : undefined,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        }
      );

      const isLive = result.dataSource === 'cct-odp-split3-live';
      const configuredEndpoint = resolveConfiguredHpozEndpoint();
      const locationPart =
        result.verdict === 'INSIDE_MAPPED_HPOZ'
          ? `INSIDE_MAPPED_HPOZ (${result.zoneName}${result.proclamationGazette ? `, ${result.proclamationGazette}` : ''})`
          : result.verdict === 'INDICATIVE_ONLY'
            ? `INDICATIVE_ONLY (${result.zoneName}${result.proclamationGazette ? `, ${result.proclamationGazette}` : ''}; approximate static seed — verify against official CoCT HPOZ records)`
            : result.verdict === 'ADVISORY_PROXIMITY_50M' || result.verdict === 'WITHIN_50M_BUFFER'
              ? `ADVISORY_PROXIMITY_50M (non-statutory advisory proximity ~${result.distanceMeters}m from ${result.zoneName})`
              : result.verdict === 'UNAVAILABLE'
                ? 'UNAVAILABLE (live CoCT HPOZ layer unavailable or awaiting commercial clearance; verify against official CoCT records — never heritage-clear)'
                : `${result.verdict} (outside mapped HPOZ; Section 34 NHRA applies province-wide — never heritage-clear)`;

      const summary = `Heritage check [${result.dataSource ?? 'cct-hpoz-static-seed'}]: ${locationPart}. ${result.section34.advisoryNotice}`;

      const evidence: EvidenceItem[] =
        result.verdict === 'UNAVAILABLE'
          ? []
          : [
              {
                id: `${ctx.traceId}:heritage_lookup`,
                source: isLive ? 'cct-open-data' : 'computed',
                sourceUrl: isLive
                  ? (configuredEndpoint ?? 'coct-hpoz-configured-endpoint')
                  : 'local://coctHeritageBoundaries-indicative-seed',
                toolName: 'heritage_lookup',
                capturedAt: result.retrievedAt,
                geometryType: 'polygon',
                confidence: isLive ? 'high' : 'low',
                tier: isLive ? 1 : 0,
                assertions: [summary],
              },
            ];

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: result },
        ],
        evidence,
      };
    },
  };
}
