/**
 * ============================================================
 * FILE: src/agent-core/tools/parcelLookup.ts
 * PURPOSE:
 *   Agent tool that resolves a single parcel by erf number or [lng, lat]
 *   through the injected parcel store (the three-tier cadastre client in
 *   src/source_connectors/cctOpenDataClient.ts) rather than a live ArcGIS
 *   query. Emits a Tier-1 evidence item when a record is found.
 *
 * RESPONSIBILITIES:
 *   - Accept erfNo or lngLat (or both, preferring id).
 *   - Delegate to AgentEngineDeps.parcelLookup; return a structured error
 *     when the store is not wired.
 *   - Wrap the hit in evidence {source: cct-open-data, tier: 1}.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'parcel_lookup' by createDefaultRegistry when deps supply a
 *   parcelLookup implementation. In server wiring that maps to the existing
 *   3-tier cctOpenDataClient, so this tool reuses cache + indexed stores.
 *
 * KEY ELEMENTS:
 *   - ParcelLookupInput
 *   - createParcelLookupTool(): (deps: AgentEngineDeps) => CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, AgentEngineDeps,
 *     LngLat, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     { erfNo?: string; lngLat?: LngLat }
 *   Output:
 *     ToolResult JSON with the parcel feature, or text explaining the miss.
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Initial 3-tier-lookup tool for the agent skeleton.
 *   - 2026-12-28: Enforced EPSG:4326 [lng, lat] and Null-Island [0, 0]
 *     validation on input.lngLat before delegating to deps.parcelLookup.
 *
 * AI AGENT NOTES:
 *   - When parcelLookup is absent, fail loudly with a wiring hint rather
 *     than silently degrading to an empty result.
 *   - Evidence stays geometry-only; PII-bearing attributes are the store's
 *     concern (POPIA) and are not logged here.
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
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';

export interface ParcelLookupInput {
  erfNo?: string;
  lngLat?: LngLat;
}

export function createParcelLookupTool(
  deps: AgentEngineDeps
): CapeWiseTool<ParcelLookupInput> {
  return {
    name: 'parcel_lookup',
    description:
      'Look up a single Cape Town land parcel by erf number or [lng, lat] coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        erfNo: { type: 'string' },
        lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com', 'esapqa.capetown.gov.za'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      if (!deps.parcelLookup) {
        throw new Error('parcel_lookup is not wired: deps.parcelLookup is missing');
      }
      if (!input.erfNo && !input.lngLat) {
        throw new Error('provide erfNo or lngLat');
      }
      if (input.lngLat) {
        assertValidLngLat(input.lngLat, {
          tolerance: NULL_ISLAND_EPSILON_EXACT,
          order: 'null-first',
          messages: {
            nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] rejected.',
            nonFinite: () => 'SpatialBoundaryFailure: parcel_lookup lngLat coordinates must be finite numbers.',
            outOfBounds: (lng, lat) =>
              `SpatialBoundaryFailure: parcel_lookup lngLat out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
          },
        });
      }
      const feature = await deps.parcelLookup(input, ctx);
      if (!feature) {
        return {
          content: [
            {
              type: 'text',
              text: `No parcel found for ${input.erfNo ? `erf ${input.erfNo}` : `point ${JSON.stringify(input.lngLat)}`}`,
            },
          ],
          evidence: [],
        };
      }
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:parcel-lookup`,
        source: 'cct-open-data',
        sourceUrl: COCT_PARCEL_SOURCE,
        toolName: 'parcel_lookup',
        capturedAt: new Date().toISOString(),
        geometryType: 'polygon',
        confidence: 'high',
        tier: 1,
        assertions: [
          `Resolved parcel via ${input.erfNo ? `erf ${input.erfNo}` : 'point lookup'}`,
        ],
      };
      return {
        content: [{ type: 'json', data: feature }],
        evidence: [evidence],
      };
    },
  };
}

const COCT_PARCEL_SOURCE =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';