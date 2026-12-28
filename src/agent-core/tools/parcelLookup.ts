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
  ClaimEntry,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';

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
          claims: [],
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

      const firstFeature =
        feature.type === 'FeatureCollection' ? feature.features[0] : feature;
      const props = (firstFeature?.properties ?? {}) as Record<string, unknown>;
      const claims: ClaimEntry[] = [];
      const erfLabel = String(props.PRTY_NMBR ?? input.erfNo ?? '').trim();

      if (input.lngLat) {
        claims.push({
          id: `${ctx.traceId}:parcel-lookup:coordinate`,
          kind: 'coordinate',
          summary: `Parcel ${erfLabel || 'record'} located at [${input.lngLat[0]}, ${input.lngLat[1]}]`,
          value: `${input.lngLat[0]},${input.lngLat[1]}`,
          evidenceIds: [evidence.id],
        });
      }

      const rawZoning = props.ZONING ?? props.zoningCode ?? props.CODE;
      if (
        rawZoning !== undefined &&
        rawZoning !== null &&
        String(rawZoning).trim().length > 0 &&
        String(rawZoning).trim().toLowerCase() !== 'unknown'
      ) {
        claims.push({
          id: `${ctx.traceId}:parcel-lookup:zoning`,
          kind: 'zoning',
          summary: `Parcel ${erfLabel || 'record'} zoning: ${String(rawZoning).trim()}`,
          value: String(rawZoning).trim(),
          evidenceIds: [evidence.id],
        });
      }

      const rawArea = props.Shape__Area ?? props.extentSqm ?? props.areaSqm;
      if (typeof rawArea === 'number' && Number.isFinite(rawArea) && rawArea > 0) {
        claims.push({
          id: `${ctx.traceId}:parcel-lookup:area`,
          kind: 'area',
          summary: `Parcel ${erfLabel || 'record'} area: ${Math.round(rawArea)} m²`,
          value: rawArea,
          unit: 'm2',
          evidenceIds: [evidence.id],
        });
      }

      const summaryParts = [
        `Resolved CoCT parcel${erfLabel ? ` Erf ${erfLabel}` : ''}`,
        props.OFC_SBRB_NAME ? `in ${String(props.OFC_SBRB_NAME)}` : '',
        rawZoning ? `(zoning: ${String(rawZoning).trim()})` : '',
      ].filter(Boolean);

      return {
        content: [
          { type: 'json', data: feature },
          { type: 'text', text: summaryParts.join(' ') },
        ],
        evidence: [evidence],
        claims,
      };
    },
  };
}

const COCT_PARCEL_SOURCE =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';