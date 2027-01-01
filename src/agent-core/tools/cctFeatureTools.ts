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
 *   - 2026-12-30: Enriched cct_parcels with modular @turf/area geodesic areaSqm
 *     per polygon feature and normalized parcel metadata (`parcels`, `primaryAreaSqm`)
 *     alongside `features`, `featureCount`, and `bbox` for $step underwriting chains.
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
import area from '@turf/area';
import bbox from '@turf/bbox';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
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

export interface CctNormalizedParcel {
  id: string;
  erfNumber: string;
  sg26Code: string | null;
  suburb: string;
  municipality: string;
  address: string | null;
  wardName: string | null;
  areaSqm: number;
  currentZoning: string;
  geometry: Feature<Polygon | MultiPolygon> | null;
}

function isPolygonFeature(
  feature: Feature
): feature is Feature<Polygon | MultiPolygon> {
  return (
    feature.geometry !== null &&
    feature.geometry !== undefined &&
    (feature.geometry.type === 'Polygon' ||
      feature.geometry.type === 'MultiPolygon')
  );
}

function computeFeatureAreaSqm(feature: Feature): number {
  if (isPolygonFeature(feature)) {
    try {
      const computed = Math.round(area(feature));
      if (Number.isFinite(computed) && computed > 0) {
        return computed;
      }
    } catch {
      // Fall through to property fallback if geometry coordinates are degenerate.
    }
  }
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const raw = props.areaSqm ?? props.Shape__Area ?? props.AREA;
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function formatParcelAddress(props: Record<string, unknown>): string | null {
  const adrNo = props.ADR_NO !== undefined && props.ADR_NO !== null ? String(props.ADR_NO).trim() : '';
  const adrSfx =
    props.ADR_NO_SFX !== undefined && props.ADR_NO_SFX !== null
      ? String(props.ADR_NO_SFX).trim()
      : '';
  const strName =
    props.STR_NAME !== undefined && props.STR_NAME !== null ? String(props.STR_NAME).trim() : '';
  const parts = [`${adrNo}${adrSfx}`.trim(), strName].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : null;
}

function enrichParcelFeatures(fc: FeatureCollection): {
  features: Feature[];
  parcels: CctNormalizedParcel[];
  primaryAreaSqm?: number;
} {
  const enrichedFeatures: Feature[] = [];
  const normalizedParcels: CctNormalizedParcel[] = [];

  for (let idx = 0; idx < fc.features.length; idx++) {
    const feature = fc.features[idx];
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const areaSqm = computeFeatureAreaSqm(feature);
    const enrichedFeature: Feature = {
      ...feature,
      properties: {
        ...props,
        ...(areaSqm > 0 ? { areaSqm } : {}),
      },
    };
    enrichedFeatures.push(enrichedFeature);

    const rawId = props.SL_LAND_PRCL_KEY ?? props.SG26_CODE ?? props.PRTY_NMBR;
    const id =
      rawId !== undefined && rawId !== null && String(rawId).trim()
        ? String(rawId).trim()
        : `parcel-${idx + 1}`;
    const rawErf = props.PRTY_NMBR;
    const erfNumber =
      rawErf !== undefined && rawErf !== null && String(rawErf).trim()
        ? String(rawErf).trim()
        : `ERF-${idx + 1}`;
    const rawSuburb = props.OFC_SBRB_NAME;
    const suburb =
      rawSuburb !== undefined && rawSuburb !== null && String(rawSuburb).trim()
        ? String(rawSuburb).trim()
        : 'Cape Town';
    const rawZoning = props.ZONING;
    const currentZoning =
      rawZoning !== undefined && rawZoning !== null && String(rawZoning).trim()
        ? String(rawZoning).trim()
        : 'unknown';

    normalizedParcels.push({
      id,
      erfNumber,
      sg26Code:
        props.SG26_CODE !== undefined && props.SG26_CODE !== null && String(props.SG26_CODE).trim()
          ? String(props.SG26_CODE).trim()
          : null,
      suburb,
      municipality: 'City of Cape Town',
      address: formatParcelAddress(props),
      wardName:
        props.WARD_NAME !== undefined && props.WARD_NAME !== null && String(props.WARD_NAME).trim()
          ? String(props.WARD_NAME).trim()
          : null,
      areaSqm,
      currentZoning,
      geometry: isPolygonFeature(enrichedFeature) ? enrichedFeature : null,
    });
  }

  const firstPositiveArea = normalizedParcels.find((p) => p.areaSqm > 0)?.areaSqm;
  return {
    features: enrichedFeatures,
    parcels: normalizedParcels,
    ...(firstPositiveArea !== undefined ? { primaryAreaSqm: firstPositiveArea } : {}),
  };
}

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

export const CCT_PARCELS_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
    polygonJson: { type: 'object' },
    maxFeatures: { type: 'number', minimum: 1, maximum: 200 },
  },
};

export const CCT_ZONING_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
  },
  required: ['lngLat'],
};

export const CCT_VALUATIONS_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    lngLat: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
    maxFeatures: { type: 'number', minimum: 1, maximum: 50 },
  },
};

export function createCctFeatureTools(
  fetcher: typeof fetch
): CapeWiseTool[] {
  const parcels: CapeWiseTool<CctParcelsInput> = {
    name: 'cct_parcels',
    description:
      'Query City of Cape Town land parcels (Property layer) by point or polygon geometry.',
    inputSchema: CCT_PARCELS_INPUT_SCHEMA,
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
      const enriched = enrichParcelFeatures(fc);
      return {
        content: [
          {
            type: 'json',
            data: {
              features: enriched.features,
              parcels: enriched.parcels,
              ...(enriched.primaryAreaSqm !== undefined
                ? { primaryAreaSqm: enriched.primaryAreaSqm }
                : {}),
              ...summary,
            },
          },
          { type: 'text', text: `Found ${summary.featureCount} parcels` },
        ],
        evidence: [
          makeEvidence(
            ctx.traceId,
            'cct_parcels',
            COCT_FEATURE_ENDPOINTS.parcels,
            [`Returned ${summary.featureCount} parcels from CoCT Property layer`]
          ),
        ],
      };
    },
  };

  const zoning: CapeWiseTool<CctZoningInput> = {
    name: 'cct_zoning',
    description:
      'Get City of Cape Town zoning scheme code for a [lng, lat] point.',
    inputSchema: CCT_ZONING_INPUT_SCHEMA,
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
      const zoneCode =
        fc.features[0]?.properties?.CODE ??
        fc.features[0]?.properties?.ZONING_CODE ??
        fc.features[0]?.properties?.INT_ZONE_CODE ??
        'unknown';
      return {
        content: [
          { type: 'json', data: { ...summarize(fc), zoneCode: String(zoneCode) } },
          { type: 'text', text: `Zoning code at point: ${String(zoneCode)}` },
        ],
        evidence: [
          makeEvidence(
            ctx.traceId,
            'cct_zoning',
            COCT_FEATURE_ENDPOINTS.zoning,
            [`Zone code resolved: ${String(zoneCode)}`]
          ),
        ],
      };
    },
  };

  const valuations: CapeWiseTool<CctValuationsInput> = {
    name: 'cct_valuations',
    description:
      'Resolve the CoCT parcel registry record (erf, zoning, address, ward) for a point. Statutory valuation figures are NOT published on the Property FeatureServer.',
    inputSchema: CCT_VALUATIONS_INPUT_SCHEMA,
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
      return {
        content: [
          { type: 'json', data: fc.features.map((f) => f.properties) },
          {
            type: 'text',
            text: `Resolved ${fc.features.length} parcel registry record(s); valuation figures are not exposed by this endpoint`,
          },
        ],
        evidence: [
          makeEvidence(
            ctx.traceId,
            'cct_valuations',
            COCT_FEATURE_ENDPOINTS.parcels,
            [
              `Resolved ${fc.features.length} CoCT parcel registry record(s); market/statutory valuation not published on Property FeatureServer`,
            ]
          ),
        ],
      };
    },
  };

  return [
    parcels,
    zoning,
    valuations,
  ] as unknown as CapeWiseTool[];
}