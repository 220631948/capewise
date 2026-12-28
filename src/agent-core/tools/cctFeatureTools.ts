/**
 * ============================================================
 * FILE: src/agent-core/tools/cctFeatureTools.ts
 * PURPOSE:
 *   CoCT Open Data Portal feature tools for the agent registry: cct_parcels,
 *   cct_zoning, and cct_valuations. Each issues a FeatureServer query via
 *   arcGisQuery (outSR=4326, geometry-filtered) and wraps the response in a
 *   Tier-1 EvidenceItem with provenance pointing at the upstream URL.
 *
 * RESPONSIBILITIES:
 *   - cct_parcels: query the Property layer by buffer polygon or point.
 *   - cct_zoning: query the Zoning layer by [lng, lat] point.
 *   - cct_valuations: resolve the parcel registry record (erf, zoning,
 *     address, ward); statutory valuation numbers are not on this endpoint.
 *   - Tag every result with evidence {source: cct-open-data, tier: 1}.
 *   - Declare egress host (services6.arcgis.com) per CapeWise allowlist.
 *
 * ARCHITECTURE ROLE:
 *   Produced by createCctFeatureTools(fetcher) so registry construction can
 *   inject the boundary's fetch implementation (Node fetch in server wiring).
 *
 * KEY ELEMENTS:
 *   - createCctFeatureTools(): (fetcher: typeof fetch) => CapeWiseTool[]
 *   - makeParcelsResult / makeZoningResult / makeValuationResult
 *
 * DEPENDENCIES:
 *   - ../../../.. none beyond @turf/bbox and local types
 *   - ./arcGisQuery (COCT_FEATURE_ENDPOINTS, queryFeatureServer)
 *   - ../types (CapeWiseTool, ToolResult, LngLat, EvidenceItem, AgentToolContext)
 *
 * DATA FLOW:
 *   Input:
 *     ToolContext from the loop; tool-specific inputs (polygon/center/lngLat).
 *   Output:
 *     ToolResult JSON with GeoJSON features; EvidenceItem{sector, URL, tier 1}.
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): the `bbox` import now comes from the `@turf/bbox`
 *     subpackage instead of the `@turf/turf` barrel, so only that module is
 *     bundled. Same v7 function, same signature — no call-site change.
 *   - 2026-09-06: Initial tool set for POC 6. Verified live schemas on the
 *     CoCT services: the Property layer is "Land Parcels" (erf = PRTY_NMBR,
 *     shared join key SL_LAND_PRCL_KEY, NO valuation columns); outFields now
 *     use a lean real-schema projection (CCT_PARCEL_OUT_FIELDS). cct_valuations
 *     intentionally reports that valuation figures are not exposed here and
 *     must come from the municipal valuation roll (coctFY2025).
 *
 * AI AGENT NOTES:
 *   - Layer endpoints must stay aligned with openDataCatalogService.ts /
 *     mapLayerRegistry.ts; change both when a layer is remapped.
 *   - Never log geometry payloads verbatim; they can be large in dev.
 *   - Do NOT re-add VALUATION/MARKET_VALUATION to outFields: the Property
 *     FeatureServer rejects them with HTTP 400 and they do not exist upstream.
 * ============================================================
 */
import bbox from '@turf/bbox';
import type { FeatureCollection } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
  ClaimEntry,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from './arcGisQuery';

function makeEvidence(
  traceId: string,
  toolName: string,
  sourceUrl: string,
  assertions: string[]
): EvidenceItem {
  return {
    id: `${traceId}:${toolName}`,
    source: 'cct-open-data',
    sourceUrl,
    toolName,
    capturedAt: new Date().toISOString(),
    geometryType: 'polygon',
    confidence: 'high',
    tier: 1,
    assertions,
  };
}

function summarize(fc: FeatureCollection): Record<string, unknown> {
  return {
    featureCount: fc.features.length,
    bbox:
      fc.features.length > 0
        ? (bbox(fc) as [number, number, number, number])
        : null,
  };
}

export const CCT_PARCEL_OUT_FIELDS = [
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'ZONING',
  'STR_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'OFC_SBRB_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
] as const;

export interface CctParcelsInput {
  lngLat?: LngLat;
  polygonJson?: unknown;
  maxFeatures?: number;
}

export interface CctZoningInput {
  lngLat: LngLat;
}

export interface CctValuationsInput {
  lngLat?: LngLat;
  maxFeatures?: number;
}

export function createCctFeatureTools(
  fetcher: typeof fetch
): CapeWiseTool[] {
  const parcels: CapeWiseTool<CctParcelsInput> = {
    name: 'cct_parcels',
    description:
      'Query City of Cape Town land parcels (Property layer) by point or polygon geometry.',
    inputSchema: {
      type: 'object',
      properties: {
        lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        polygonJson: { type: 'object' },
        maxFeatures: { type: 'number', minimum: 1, maximum: 200 },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const fc = await queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          center: input.lngLat,
          polygonJson: input.polygonJson,
          outFields: [...CCT_PARCEL_OUT_FIELDS],
          maxFeatures: input.maxFeatures ?? 50,
        },
        fetcher
      );
      const summary = summarize(fc);
      const hasFeatures = fc.features.length > 0;
      const evidence: EvidenceItem[] = hasFeatures
        ? [
            makeEvidence(
              ctx.traceId,
              'cct_parcels',
              COCT_FEATURE_ENDPOINTS.parcels,
              [`Returned ${summary.featureCount} parcels from CoCT Property layer`]
            ),
          ]
        : [];
      const evidenceIds = evidence.map((e) => e.id);
      const claims: ClaimEntry[] = [];
      if (hasFeatures) {
        claims.push({
          id: `${ctx.traceId}:cct_parcels:coordinate`,
          kind: 'coordinate',
          summary: `Resolved ${fc.features.length} CoCT parcel(s) within query geometry`,
          value: fc.features.length,
          unit: 'parcels',
          evidenceIds,
        });
        const zones = [
          ...new Set(
            fc.features
              .map((f) => String(f.properties?.ZONING ?? '').trim())
              .filter((z) => z.length > 0 && z.toLowerCase() !== 'unknown')
          ),
        ];
        if (zones.length > 0) {
          claims.push({
            id: `${ctx.traceId}:cct_parcels:zoning`,
            kind: 'zoning',
            summary: `Parcel zoning codes: ${zones.join(', ')}`,
            value: zones.join(', '),
            evidenceIds,
          });
        }
      }
      return {
        content: [
          { type: 'json', data: { features: fc.features, ...summary } },
          { type: 'text', text: `Found ${summary.featureCount} parcels` },
        ],
        evidence,
        claims,
      };
    },
  };

  const zoning: CapeWiseTool<CctZoningInput> = {
    name: 'cct_zoning',
    description:
      'Get City of Cape Town zoning scheme code for a [lng, lat] point.',
    inputSchema: {
      type: 'object',
      properties: {
        lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
      },
      required: ['lngLat'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const fc = await queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.zoning,
        { center: input.lngLat, maxFeatures: 5 },
        fetcher
      );
      const rawZoneCode =
        fc.features[0]?.properties?.CODE ??
        fc.features[0]?.properties?.ZONING_CODE ??
        fc.features[0]?.properties?.INT_ZONE_CODE;
      const zoneCode =
        rawZoneCode !== undefined && rawZoneCode !== null && String(rawZoneCode).trim().length > 0
          ? String(rawZoneCode).trim()
          : 'unknown';
      const isVerifiedZone =
        fc.features.length > 0 && zoneCode.toLowerCase() !== 'unknown';
      const evidence: EvidenceItem[] = isVerifiedZone
        ? [
            makeEvidence(
              ctx.traceId,
              'cct_zoning',
              COCT_FEATURE_ENDPOINTS.zoning,
              [`Zone code resolved: ${zoneCode}`]
            ),
          ]
        : [];
      const claims: ClaimEntry[] = isVerifiedZone
        ? [
            {
              id: `${ctx.traceId}:cct_zoning:zoning`,
              kind: 'zoning',
              summary: `Zoning code at [${input.lngLat[0]}, ${input.lngLat[1]}]: ${zoneCode}`,
              value: zoneCode,
              evidenceIds: evidence.map((e) => e.id),
            },
          ]
        : [];
      return {
        content: [
          { type: 'json', data: summarize(fc) },
          { type: 'text', text: `Zoning code at point: ${zoneCode}` },
        ],
        evidence,
        claims,
      };
    },
  };

  const valuations: CapeWiseTool<CctValuationsInput> = {
    name: 'cct_valuations',
    description:
      'Resolve the CoCT parcel registry record (erf, zoning, address, ward) for a point. Statutory valuation figures are NOT published on the Property FeatureServer.',
    inputSchema: {
      type: 'object',
      properties: {
        lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        maxFeatures: { type: 'number', minimum: 1, maximum: 50 },
      },
    },
    tier: 'planning',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (
      input,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const fc = await queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          center: input.lngLat,
          outFields: [...CCT_PARCEL_OUT_FIELDS],
          maxFeatures: input.maxFeatures ?? 10,
        },
        fetcher
      );
      const hasFeatures = fc.features.length > 0;
      const evidence: EvidenceItem[] = hasFeatures
        ? [
            makeEvidence(
              ctx.traceId,
              'cct_valuations',
              COCT_FEATURE_ENDPOINTS.parcels,
              [
                `Resolved ${fc.features.length} CoCT parcel registry record(s); market/statutory valuation not published on Property FeatureServer`,
              ]
            ),
          ]
        : [];
      const evidenceIds = evidence.map((e) => e.id);
      const claims: ClaimEntry[] = [];
      if (hasFeatures) {
        const zones = [
          ...new Set(
            fc.features
              .map((f) => String(f.properties?.ZONING ?? '').trim())
              .filter((z) => z.length > 0 && z.toLowerCase() !== 'unknown')
          ),
        ];
        if (zones.length > 0) {
          claims.push({
            id: `${ctx.traceId}:cct_valuations:zoning`,
            kind: 'zoning',
            summary: `Parcel registry zoning: ${zones.join(', ')}`,
            value: zones.join(', '),
            evidenceIds,
          });
        }
        if (input.lngLat) {
          claims.push({
            id: `${ctx.traceId}:cct_valuations:coordinate`,
            kind: 'coordinate',
            summary: `Resolved ${fc.features.length} parcel registry record(s) at [${input.lngLat[0]}, ${input.lngLat[1]}]`,
            value: fc.features.length,
            unit: 'records',
            evidenceIds,
          });
        }
      }
      return {
        content: [
          { type: 'json', data: fc.features.map((f) => f.properties) },
          {
            type: 'text',
            text: `Resolved ${fc.features.length} parcel registry record(s); valuation figures are not exposed by this endpoint`,
          },
        ],
        evidence,
        claims,
      };
    },
  };

  return [
    parcels,
    zoning,
    valuations,
  ] as unknown as CapeWiseTool[];
}