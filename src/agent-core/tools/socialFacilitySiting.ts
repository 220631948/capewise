/**
 * ============================================================
 * FILE: src/agent-core/tools/socialFacilitySiting.ts
 * PURPOSE:
 *   Egress-guarded Tier-1 agent-core adapter for Early Childhood Development
 *   (ECD) centre and primary healthcare clinic siting in Cape Town. Delegates
 *   directly to pure domain services (nearestFireStationService and
 *   socialFacilityWardGapService) without importing Express routes.
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 [lng, lat] center coordinates and reject
 *     Null-Island [0, 0] before evaluation.
 *   - Delegate nearest CoCT Fire Station lookup (ODP_SPLIT_5/7) to
 *     findNearestFireStation() when center is supplied.
 *   - Delegate underserved-ward catchment density analysis (CoCT health,
 *     schools, suburbWards, and residential denominators) to
 *     getSocialFacilityWardGapSnapshot().
 *   - Preserve fail-closed unavailable / upstream-unavailable provenance and
 *     WARD_GAP_DISCLAIMER without fabricating facility or ward counts.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'social_facility_siting'
 *   via buildToolWithEgressGuard. Pure TypeScript, zero Express/Firebase imports.
 *
 * KEY ELEMENTS:
 *   - SOCIAL_FACILITY_SITING_INPUT_SCHEMA
 *   - SocialFacilitySitingToolInput
 *   - createSocialFacilitySitingTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../services/infrastructure/nearestFireStationService
 *   - ../../services/socialFacilityWardGapService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: { center?, search?, facilityFocus?, includeIndustrial?, includeSuppressed?, limit? }
 *   Output: ToolResult with fire-station + ward-gap JSON, advisory prose,
 *           and Tier-1 EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created Tier-1 egress-guarded adapter for ECD & clinic siting.
 *
 * AI AGENT NOTES:
 *   - Never import src/server/routes/socialFacilityRoutes.ts here.
 *   - Egress hosts ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za', 'services6.arcgis.com']
 *     are already present in server.ts /api/proxy allowedDomains.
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
  findNearestFireStation,
  type NearestFireStationSummary,
} from '../../services/infrastructure/nearestFireStationService';
import {
  WARD_GAP_DISCLAIMER,
  getSocialFacilityWardGapSnapshot,
  type SocialFacilityWardGapSnapshot,
  type WardGapFocus,
} from '../../services/socialFacilityWardGapService';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';

export interface SocialFacilitySitingToolInput {
  center?: LngLat;
  search?: string;
  facilityFocus?: WardGapFocus;
  includeIndustrial?: boolean;
  includeSuppressed?: boolean;
  limit?: number;
}

export interface SocialFacilitySitingToolPayload {
  kind: 'social_facility_siting';
  facilityFocus: WardGapFocus;
  fireStation: NearestFireStationSummary | null;
  wardGap: SocialFacilityWardGapSnapshot;
  statutoryDisclaimer: string;
}

export const SOCIAL_FACILITY_SITING_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    center: {
      type: 'array',
      items: { type: 'number' },
      minItems: 2,
      maxItems: 2,
      description: 'Optional [lng, lat] in EPSG:4326 for nearest fire station lookup (Null-Island [0, 0] rejected)',
    },
    search: {
      type: 'string',
      description: 'Optional suburb or ward search filter for underserved catchment analysis',
    },
    facilityFocus: {
      type: 'string',
      enum: ['all', 'ecd', 'clinic'],
      description: 'Social facility focus: all, ecd (Early Childhood Development), or clinic (primary health)',
    },
    includeIndustrial: {
      type: 'boolean',
      description: 'Include quarantined industrial suburbs in ward-gap results (default false)',
    },
    includeSuppressed: {
      type: 'boolean',
      description: 'Include small-sample suppressed wards (n < 5) in ward-gap results (default false)',
    },
    limit: {
      type: 'number',
      minimum: 1,
      maximum: 100,
      description: 'Maximum number of ward-gap rows to return (default 15)',
    },
  },
};

const SOCIAL_FACILITY_SOURCE_URL = 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based';

export function createSocialFacilitySitingTool(
  deps: AgentEngineDeps
): CapeWiseTool<SocialFacilitySitingToolInput> {
  return {
    name: 'social_facility_siting',
    description:
      'Screen Cape Town parcels and wards for Early Childhood Development (ECD) centre and primary healthcare clinic siting: evaluates nearest CoCT Fire Station proximity (ODP_SPLIT_5/7) and underserved-ward catchment density across CoCT health, schools, and residential feeds.',
    inputSchema: SOCIAL_FACILITY_SITING_INPUT_SCHEMA,
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za', 'services6.arcgis.com'],
    handler: async (
      rawInput: SocialFacilitySitingToolInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const input = rawInput ?? {};
      let validatedCenter: LngLat | null = null;
      if (input.center !== undefined) {
        validatedCenter = extractValidLngLat(input.center, NULL_ISLAND_EPSILON_1E4);
        if (!validatedCenter) {
          throw new Error(
            'Null-Island or invalid EPSG:4326 [lng, lat] coordinates rejected for social_facility_siting'
          );
        }
      }

      const facilityFocus: WardGapFocus =
        input.facilityFocus === 'ecd' || input.facilityFocus === 'clinic'
          ? input.facilityFocus
          : 'all';
      const nowMs = deps.now().getTime();
      const limit =
        typeof input.limit === 'number' && Number.isFinite(input.limit)
          ? Math.max(1, Math.min(100, Math.round(input.limit)))
          : 15;

      const [fireStation, wardGap] = await Promise.all([
        validatedCenter
          ? findNearestFireStation(validatedCenter, {
              fetchImpl: deps.fetch,
              nowMs,
              signal: ctx.signal,
            })
          : Promise.resolve(null),
        getSocialFacilityWardGapSnapshot(
          {
            search: typeof input.search === 'string' ? input.search.trim() || undefined : undefined,
            facilityFocus,
            includeIndustrial: Boolean(input.includeIndustrial),
            includeSuppressed: Boolean(input.includeSuppressed),
            limit,
          },
          {
            fetchImpl: deps.fetch,
            nowMs,
          }
        ),
      ]);

      const statutoryDisclaimer = wardGap.statutoryDisclaimer || WARD_GAP_DISCLAIMER;
      const payload: SocialFacilitySitingToolPayload = {
        kind: 'social_facility_siting',
        facilityFocus,
        fireStation,
        wardGap,
        statutoryDisclaimer,
      };

      const firePart = fireStation
        ? fireStation.status === 'available'
          ? `Nearest fire station: ${fireStation.name} (${fireStation.distanceMeters} m)`
          : `Nearest fire station: unavailable (${fireStation.unavailableReason ?? 'upstream_error'})`
        : 'Nearest fire station: not queried (no center coordinate provided)';

      const wardPart =
        wardGap.provenance === 'live-coct-odp'
          ? `Ward-gap analysis (${facilityFocus}): ${wardGap.returnedCount} ward(s) returned, ${wardGap.underservedCount} underserved across ${wardGap.totalAvailable} total wards`
          : `Ward-gap analysis (${facilityFocus}): upstream-unavailable (${wardGap.unavailableReason ?? 'upstream_error'})`;

      const summary = `Social facility siting (${facilityFocus}): ${firePart}. ${wardPart}. ${statutoryDisclaimer}`;

      const isDegraded =
        wardGap.provenance === 'upstream-unavailable' ||
        (fireStation !== null && fireStation.status === 'unavailable');

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:social_facility_siting`,
        source: 'cct-open-data',
        sourceUrl: SOCIAL_FACILITY_SOURCE_URL,
        toolName: 'social_facility_siting',
        capturedAt: wardGap.retrievedAt,
        geometryType: validatedCenter ? 'point' : 'none',
        confidence: isDegraded ? 'low' : 'high',
        tier: 1,
        assertions: [
          firePart,
          wardPart,
          statutoryDisclaimer,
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
