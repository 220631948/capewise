/**
 * ============================================================
 * FILE: src/agent-core/tools/gridCapacity.ts
 * PURPOSE:
 *   Agent tool querying live City of Cape Town Electricity Transmission
 *   (ODP_SPLIT_12/FeatureServer/36) and Distribution (ODP_SPLIT_12/FeatureServer/37)
 *   capacity polygons (DATA-032) via point-in-polygon lookup.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0].
 *   - Delegate to queryGridCapacity() using injected deps.fetch/deps.now.
 *   - Emit Tier-1 EvidenceItem ('cct-open-data') when official layers respond,
 *     preserving Eskom direct-supply caveats when unmapped.
 *   - Soft-fail (ToolResult with evidence: [] and UPSTREAM_UNAVAILABLE JSON)
 *     when upstream hosts fail so composite due-diligence DAGs stay resilient.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'grid_capacity' in tools/registry.ts. Framework-free.
 *
 * KEY ELEMENTS:
 *   - GridCapacityToolInput
 *   - createGridCapacityTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../utils/coordinateGuards
 *   - ../../services/infrastructure/gridCapacityService
 *
 * DATA FLOW:
 *   Input:  { center: [lng, lat], parcelSg26? }
 *   Output: ToolResult (summary text + GridCapacityResult JSON + Tier-1 evidence)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-032).
 *   - 2026-12-31: Note incomplete coverage in summary text and emit medium confidence on partialWarning.
 *
 * AI AGENT NOTES:
 *   - Keep relative imports; never import Express or Firebase here.
 *   - Never treat an unmapped coordinate as Eskom-verified or spare-capacity-clear.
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
import {
  ODP_SPLIT_12_HOSTS,
  queryGridCapacity,
} from '../../services/infrastructure/gridCapacityService';

export interface GridCapacityToolInput {
  center: LngLat;
  parcelSg26?: string;
}

export const GRID_CAPACITY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    center: {
      type: 'array',
      items: { type: 'number' },
      minItems: 2,
      maxItems: 2,
      description: '[lng, lat] in EPSG:4326',
    },
    parcelSg26: { type: 'string', description: 'Optional 26-char SG code for provenance' },
  },
  required: ['center'],
};

export function createGridCapacityTool(
  deps: AgentEngineDeps,
): CapeWiseTool<GridCapacityToolInput> {
  return {
    name: 'grid_capacity',
    description:
      'Query live City of Cape Town Electricity Transmission (132kV/66kV) and Distribution substation capacity zones (ODP_SPLIT_12) at [lng, lat].',
    inputSchema: GRID_CAPACITY_INPUT_SCHEMA,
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
        throw new Error('Invalid or [0, 0] coordinates rejected for grid_capacity');
      }

      const result = await queryGridCapacity(
        {
          coordinates: center,
          parcelSg26: input.parcelSg26 ?? null,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        },
      );

      if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
        const summary = `Electrical grid capacity register unavailable (${result.unavailableReason ?? 'upstream_error'}). No substation MVA or breaker figures were estimated.`;
        return {
          content: [
            { type: 'text', text: summary },
            { type: 'json', data: result },
          ],
          evidence: [],
        };
      }

      const isDegraded = Boolean(
        result.provenance.partialWarning ||
        result.provenance.truncated ||
        (result.provenance.failedSources && result.provenance.failedSources.length > 0),
      );
      const coverageNote = result.provenance.partialWarning
        ? ` Incomplete coverage: ${result.provenance.partialWarning}`
        : isDegraded
          ? ' Incomplete coverage: results reflect partial or truncated register coverage.'
          : '';

      const summary =
        (result.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE'
          ? `Electrical grid capacity: NO_MAPPED_CAPACITY_ZONE at [${center[0].toFixed(4)}, ${center[1].toFixed(4)}]. ${result.supplyAreaNote}`
          : `Electrical grid capacity: ${result.transmissionZones.length} transmission zone(s), ${result.distributionZones.length} distribution zone(s) intersecting [${center[0].toFixed(4)}, ${center[1].toFixed(4)}].` +
            (result.distributionZones[0]
              ? ` Primary DX: ${result.distributionZones[0].mainSubstation ?? 'unnamed'} (${result.distributionZones[0].voltageLabel ?? 'n/a'}, installed ${result.distributionZones[0].installedMva ?? 'n/a'} MVA, firm ${result.distributionZones[0].firmMva ?? 'n/a'} MVA).`
              : '')) + coverageNote;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:grid_capacity`,
        source: 'cct-open-data',
        sourceUrl: `${ODP_SPLIT_12_HOSTS[0]}`,
        toolName: 'grid_capacity',
        capturedAt: result.provenance.retrievedAt,
        geometryType: 'polygon',
        confidence: isDegraded ? 'medium' : 'high',
        tier: 1,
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
