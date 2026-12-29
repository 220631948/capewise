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
  Feature,
  FeatureCollection,
  LngLat,
  ToolResult,
} from '../types';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat,
} from '../../utils/coordinateGuards';
import { extractValidFeatureCentroid } from '../../utils/cadastralQuery';

export interface ParcelLookupInput {
  erfNo?: string;
  suburb?: string;
  sg26Code?: string;
  lngLat?: LngLat;
}

function formatLookupDescriptor(input: ParcelLookupInput): string {
  if (input.sg26Code) return `SG key ${input.sg26Code}`;
  if (input.erfNo) {
    return input.suburb ? `erf ${input.erfNo} (${input.suburb})` : `erf ${input.erfNo}`;
  }
  return `point ${JSON.stringify(input.lngLat)}`;
}

function hasValidGeometryCoordinates(
  result: Feature | FeatureCollection
): boolean {
  if (result.type === 'FeatureCollection') {
    if (!Array.isArray(result.features) || result.features.length === 0) return false;
    return result.features.some(
      (f) => !f.geometry || extractValidFeatureCentroid(f) !== null
    );
  }
  if (!result.geometry) return true;
  return extractValidFeatureCentroid(result) !== null;
}

export function createParcelLookupTool(
  deps: AgentEngineDeps
): CapeWiseTool<ParcelLookupInput> {
  return {
    name: 'parcel_lookup',
    description:
      'Look up a single Cape Town land parcel by erf number (with optional suburb), SG21/SG26 code, or [lng, lat] coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        erfNo: { type: 'string' },
        suburb: { type: 'string' },
        sg26Code: { type: 'string' },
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
      if (!input.erfNo && !input.sg26Code && !input.lngLat) {
        throw new Error('provide erfNo, sg26Code, or lngLat');
      }
      if (input.lngLat) {
        assertValidLngLat(input.lngLat, {
          tolerance: NULL_ISLAND_EPSILON_EXACT,
          requireTuple: true,
          messages: {
            nullIsland: () =>
              'parcel_lookup refuses to query the Null-Island [0, 0] coordinate',
            outOfBounds: (lng, lat) =>
              `parcel_lookup lngLat out of EPSG:4326 range: provided [${lng}, ${lat}]`,
          },
        });
      }
      const feature = await deps.parcelLookup(input, ctx);
      if (!feature || !hasValidGeometryCoordinates(feature)) {
        return {
          content: [
            {
              type: 'text',
              text: `No parcel found for ${formatLookupDescriptor(input)}`,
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
          `Resolved parcel via ${
            input.sg26Code
              ? `SG key ${input.sg26Code}`
              : input.erfNo
                ? input.suburb
                  ? `erf ${input.erfNo} in ${input.suburb}`
                  : `erf ${input.erfNo}`
                : 'point lookup'
          }`,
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