/**
 * ============================================================
 * FILE: src/agent-core/tools/developmentPipeline.ts
 * PURPOSE:
 *   Agent tool querying live City of Cape Town Submitted BDM Cases
 *   (ODP_SPLIT_11/FeatureServer/1) and Submitted Land Use Cases
 *   (ODP_SPLIT_11/FeatureServer/2) via developmentPipelineService (DATA-031).
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject [0, 0].
 *   - Delegate to queryDevelopmentPipeline() using injected deps.fetch/deps.now.
 *   - Emit Tier-1 EvidenceItem ('cct-open-data') when official registers respond.
 *   - Soft-fail (ToolResult with evidence: [] and UPSTREAM_UNAVAILABLE JSON)
 *     when upstream hosts are down so composite due-diligence DAGs stay resilient.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'development_pipeline' in tools/registry.ts. Framework-free.
 *
 * KEY ELEMENTS:
 *   - DevelopmentPipelineToolInput
 *   - createDevelopmentPipelineTool(deps): CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../utils/coordinateGuards
 *   - ../../services/planning/developmentPipelineService
 *
 * DATA FLOW:
 *   Input:  { center: [lng, lat], parcelSg26?, parcelKey?, radiusMeters? }
 *   Output: ToolResult (summary text + DevelopmentPipelineResult JSON + Tier-1 evidence)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-031).
 *   - 2026-12-31: Downgrade confidence to medium and note incomplete coverage on partialWarning or truncated.
 *
 * AI AGENT NOTES:
 *   - Keep relative imports; never import Express or Firebase here.
 *   - Never widen neighbor cases into parcelCases.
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
  ODP_SPLIT_11_HOSTS,
  queryDevelopmentPipeline,
} from '../../services/planning/developmentPipelineService';

export interface DevelopmentPipelineToolInput {
  center: LngLat;
  parcelSg26?: string;
  parcelKey?: string | number;
  radiusMeters?: number;
}

export const DEVELOPMENT_PIPELINE_INPUT_SCHEMA: Record<string, unknown> = {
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
    parcelKey: {
      type: ['string', 'number'],
      description: 'Optional CoCT SL_LAND_PRCL_SG_KEY for exact parcel matching',
    },
    radiusMeters: {
      type: 'number',
      default: 250,
      description: 'Nearby search radius in meters (default 250, max 1000)',
    },
  },
  required: ['center'],
};

export function createDevelopmentPipelineTool(
  deps: AgentEngineDeps,
): CapeWiseTool<DevelopmentPipelineToolInput> {
  return {
    name: 'development_pipeline',
    description:
      'Query live City of Cape Town Submitted BDM (building plans) and LUM (land use) pipeline cases (ODP_SPLIT_11) at [lng, lat] within a configurable nearby radius.',
    inputSchema: DEVELOPMENT_PIPELINE_INPUT_SCHEMA,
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
        throw new Error('Invalid or [0, 0] coordinates rejected for development_pipeline');
      }

      const result = await queryDevelopmentPipeline(
        {
          center,
          parcelSg26: input.parcelSg26 ?? null,
          parcelKey: input.parcelKey ?? null,
          radiusMeters: input.radiusMeters ?? 250,
        },
        {
          fetchImpl: deps.fetch,
          now: deps.now,
        },
      );

      if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
        const summary = `Development pipeline register unavailable (${result.unavailableReason ?? 'upstream_error'}). No submitted BDM or LUM case counts were estimated.`;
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
        `Development pipeline (${result.radiusMeters}m radius): ` +
        `${result.summary.parcelBdmCount} parcel BDM, ${result.summary.parcelLumCount} parcel LUM; ` +
        `${result.summary.nearbyBdmCount} nearby BDM, ${result.summary.nearbyLumCount} nearby LUM ` +
        `(${result.summary.inCirculationCount} in circulation).` +
        coverageNote;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:development_pipeline`,
        source: 'cct-open-data',
        sourceUrl: `${ODP_SPLIT_11_HOSTS[0]}`,
        toolName: 'development_pipeline',
        capturedAt: result.provenance.retrievedAt,
        geometryType: 'point',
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
