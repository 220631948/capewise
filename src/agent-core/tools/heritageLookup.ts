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
 *   - Egress host esapqa.capetown.gov.za is already in /api/proxy allowedDomains.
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
  ODP_SPLIT_3_HPOZ_URL,
  evaluateHeritageLive,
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
    egress: ['esapqa.capetown.gov.za'],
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
      const locationPart =
        result.verdict === 'INSIDE_MAPPED_HPOZ'
          ? `INSIDE_MAPPED_HPOZ (${result.zoneName}${result.proclamationGazette ? `, ${result.proclamationGazette}` : ''})`
          : result.verdict === 'WITHIN_50M_BUFFER'
            ? `WITHIN_50M_BUFFER (${result.distanceMeters}m from ${result.zoneName})`
            : `${result.verdict} (outside 50m of mapped HPOZ; Section 34 NHRA applies province-wide — never heritage-clear)`;

      const hpozMetadataParts: string[] = [];
      if (result.managementLevel) {
        hpozMetadataParts.push(`Management Level: ${result.managementLevel}`);
      }
      if (result.statementOfSignificance) {
        hpozMetadataParts.push(`Statement of Significance: ${result.statementOfSignificance}`);
      }
      if (result.specialProvisions) {
        hpozMetadataParts.push(`Special Provisions: ${result.specialProvisions}`);
      }
      if (result.planNumber) {
        hpozMetadataParts.push(`Plan Number: ${result.planNumber}`);
      }
      if (result.fileNumber) {
        hpozMetadataParts.push(`File Number: ${result.fileNumber}`);
      }
      const metadataSuffix =
        hpozMetadataParts.length > 0 ? ` HPOZ Metadata — ${hpozMetadataParts.join('; ')}.` : '';

      const summary = `Heritage check [${result.dataSource ?? 'cct-hpoz-static-seed'}]: ${locationPart}.${metadataSuffix} ${result.section34.advisoryNotice}`;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:heritage_lookup`,
        source: isLive ? 'cct-open-data' : 'computed',
        sourceUrl: isLive ? ODP_SPLIT_3_HPOZ_URL : 'local://coctHeritageBoundaries',
        toolName: 'heritage_lookup',
        capturedAt: result.retrievedAt,
        geometryType: 'polygon',
        confidence: isLive ? 'high' : 'medium',
        tier: isLive ? 1 : 0,
        assertions: [summary],
      };

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: result },
        ],
        evidence: [evidence],
      };
    },
  };
}
