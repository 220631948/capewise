/**
 * ============================================================
 * FILE: src/agent-core/tools/infrastructureSiting.ts
 * PURPOSE:
 *   Agent tool screening a Cape Town parcel for 5G freestanding/rooftop masts,
 *   EV fast-charging hubs, or front-of-meter grid-scale BESS installations by
 *   joining live CoCT substation capacity, DMS 2015 land-use & Item 130 rules,
 *   and ODP spatial buffer layers.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0].
 *   - Delegate to screenParcelInfrastructureSiting() with injected deps.fetch/now.
 *   - Emit Tier-1 EvidenceItem ('cct-open-data') when official ODP layers respond.
 *   - Preserve fail-closed caveats on unmapped Eskom zones or upstream outages.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'infrastructure_siting_screen' in tools/registry.ts. Framework-free.
 *
 * KEY ELEMENTS:
 *   - InfrastructureSitingToolInput
 *   - createInfrastructureSitingTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../utils/coordinateGuards
 *   - ../../services/infrastructure/infrastructureSitingService
 *   - ../../services/infrastructure/gridCapacityService
 *   - ../../types/infrastructureSiting
 *
 * DATA FLOW:
 *   Input: { center: [lng, lat], profile, zoningCode?, parcelSg26?, erfAreaSqm? }
 *   Output: ToolResult (summary text + InfrastructureSitingResult JSON + EvidenceItem)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Suppressed Tier-1 evidence and appended partialWarnings to summary
 *     when scorecard verdict is INCOMPLETE_DATA due to upstream outages.
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 *
 * AI AGENT NOTES:
 *   - Keep relative imports; never import Express or Firebase here.
 *   - Never claim headroom clearance when evidenceTier is NO_MAPPED_CAPACITY_ZONE or UPSTREAM_UNAVAILABLE.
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
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { ODP_SPLIT_12_HOSTS } from '../../services/infrastructure/gridCapacityService';
import {
  isInfrastructureAssetProfile,
  screenParcelInfrastructureSiting,
} from '../../services/infrastructure/infrastructureSitingService';
import type { InfrastructureAssetProfile } from '../../types/infrastructureSiting';

export interface InfrastructureSitingToolInput {
  center: LngLat;
  profile: InfrastructureAssetProfile;
  zoningCode?: string;
  parcelSg26?: string;
  erfAreaSqm?: number;
}

export function createInfrastructureSitingTool(
  deps: AgentEngineDeps,
): CapeWiseTool<InfrastructureSitingToolInput> {
  return {
    name: 'infrastructure_siting_screen',
    description:
      'Screen a Cape Town parcel at [lng, lat] for 5G Mast (DMS Item 130 & TMIP), EV Fast-Charging Hub, or Grid-Scale BESS feasibility using live CoCT substation capacity, DMS 2015 zoning rules, and ODP spatial buffers.',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lng, lat] in EPSG:4326',
        },
        profile: {
          type: 'string',
          enum: ['5g_mast', 'ev_charging_hub', 'grid_scale_bess'],
          description: 'Infrastructure asset profile to screen',
        },
        zoningCode: {
          type: 'string',
          description: 'Optional CoCT DMS 2015 zoning code (e.g. GB4, GI1, MU2, SR1)',
        },
        parcelSg26: {
          type: 'string',
          description: 'Optional 26-char SG code for provenance',
        },
        erfAreaSqm: {
          type: 'number',
          description: 'Optional parcel extent in square metres',
        },
      },
      required: ['center', 'profile'],
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['citymaps.capetown.gov.za', 'esapqa.capetown.gov.za'],
    handler: async (
      input,
      ctx: AgentToolContext,
    ): Promise<ToolResult> => {
      const center = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
      if (!center) {
        throw new Error(
          'Invalid or [0, 0] coordinates rejected for infrastructure_siting_screen',
        );
      }

      if (!isInfrastructureAssetProfile(input.profile)) {
        throw new Error(
          `Unsupported asset profile "${String(input.profile)}" for infrastructure_siting_screen`,
        );
      }

      const result = await screenParcelInfrastructureSiting(
        {
          coordinates: center,
          profile: input.profile,
          zoningCode: input.zoningCode ?? null,
          parcelSg26: input.parcelSg26 ?? null,
          erfAreaSqm: input.erfAreaSqm ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        },
      );

      const summary =
        `${result.profileLabel} siting screen at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]: ` +
        `verdict ${result.scorecard.verdict}, composite score ${result.scorecard.compositeScore}/100, ` +
        `DMS 2015 (${result.statutory.zoneCode}) ${result.statutory.regulatoryStatus}, ` +
        `grid evidence ${result.substationSummary.evidenceTier}.`;

      const warningsSuffix =
        result.provenance.partialWarnings.length > 0
          ? ` Warnings: ${result.provenance.partialWarnings.join(' ')}`
          : '';
      const isUpstreamOutage =
        result.gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE' ||
        (result.scorecard.verdict === 'INCOMPLETE_DATA' &&
          result.provenance.partialWarnings.length > 0);

      if (isUpstreamOutage) {
        const supplySuffix =
          result.gridCapacity.evidenceTier === 'UPSTREAM_UNAVAILABLE'
            ? ` ${result.notices.gridSupplyNote}`
            : '';
        return {
          content: [
            { type: 'text', text: `${summary}${supplySuffix}${warningsSuffix}` },
            { type: 'json', data: result },
          ],
          evidence: [],
        };
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:infrastructure_siting_screen`,
        source: 'cct-open-data',
        sourceUrl: ODP_SPLIT_12_HOSTS[0],
        toolName: 'infrastructure_siting_screen',
        capturedAt: result.provenance.evaluatedAt,
        geometryType: 'polygon',
        confidence: result.provenance.partialWarnings.length > 0 ? 'medium' : 'high',
        tier: 1,
        assertions: [`${summary}${warningsSuffix}`],
      };

      return {
        content: [
          { type: 'text', text: `${summary}${warningsSuffix}` },
          { type: 'json', data: result },
        ],
        evidence: [evidence],
      };
    },
  };
}
