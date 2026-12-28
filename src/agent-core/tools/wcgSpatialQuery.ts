/**
 * ============================================================
 * FILE: src/agent-core/tools/wcgSpatialQuery.ts
 * PURPOSE:
 *   Read-only Western Cape Government (WCG) GIS query tool for the
 *   CapeWise agent-core. Queries provincial MapServer/FeatureServer
 *   layers hosted on gis.westerncape.gov.za via the shared arcGisQuery
 *   helper and emits Tier-1 EvidenceItem records with statutory
 *   Western Cape Government attribution.
 *
 * RESPONSIBILITIES:
 *   - Expose a single registered tool `wcg_spatial_query` (tier 1 evidence).
 *   - Enforce Null-Island [0,0] and EPSG:4326 coordinate guardrails.
 *   - Query curated Western Cape GIS layers (cadastre, PSDF, admin boundaries)
 *     via queryFeatureServer (inheriting per-request timeout and outSR=4326).
 *   - Emit Western Cape Government attribution matching WesternCapeProvider.ts.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'wcg_spatial_query';
 *   pure TypeScript with injected fetch so agent-core stays standalone.
 *
 * KEY ELEMENTS:
 *   - WCG_ATTRIBUTION
 *   - WCG_FEATURE_ENDPOINTS
 *   - WcgSpatialQueryInput
 *   - createWcgSpatialQueryTool(fetcher)
 *
 * DEPENDENCIES:
 *   - @turf/bbox
 *   - geojson (FeatureCollection)
 *   - ./arcGisQuery (assertValidCenter, queryFeatureServer)
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, LngLat, AgentToolContext)
 *
 * DATA FLOW:
 *   Input:
 *     { layer?: 'cadastre' | 'psdf' | 'admin_boundaries', lngLat?, polygonJson?, maxFeatures? }
 *   Output:
 *     ToolResult with GeoJSON features, summary bbox/count, and Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation closing the Western Cape GIS agent-core coverage gap.
 *
 * AI AGENT NOTES:
 *   - Always validate coordinates via assertValidCenter (reject Null-Island [0,0]).
 *   - Never add wildcard hosts; egress is strictly ['gis.westerncape.gov.za'].
 * ============================================================
 */
import bbox from '@turf/bbox';
import type { FeatureCollection } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import { assertValidCenter, queryFeatureServer } from './arcGisQuery';

export const WCG_ATTRIBUTION =
  'Western Cape Government — Department of Agriculture & Environmental Affairs';

export const WCG_FEATURE_ENDPOINTS = {
  cadastre:
    'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
  psdf:
    'https://gis.westerncape.gov.za/server2/rest/services/DEADP/WC_Provincial_Spatial_Development_Frameworks/MapServer/0',
  admin_boundaries:
    'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/13',
} as const;

export type WcgLayerKey = keyof typeof WCG_FEATURE_ENDPOINTS;

export interface WcgSpatialQueryInput {
  layer?: WcgLayerKey;
  lngLat?: LngLat;
  polygonJson?: unknown;
  maxFeatures?: number;
  timeoutMs?: number;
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

export function createWcgSpatialQueryTool(
  fetcher: typeof fetch
): CapeWiseTool<WcgSpatialQueryInput> {
  return {
    name: 'wcg_spatial_query',
    description:
      'Query Western Cape Government (WCG) provincial GIS layers (cadastre, PSDF spatial development frameworks, or administrative boundaries) on gis.westerncape.gov.za by WGS84 [lng, lat] point or polygon.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: {
          type: 'string',
          enum: ['cadastre', 'psdf', 'admin_boundaries'],
          default: 'cadastre',
          description: 'Western Cape GIS layer key to query.',
        },
        lngLat: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[longitude, latitude] in EPSG:4326',
        },
        polygonJson: {
          type: 'object',
          description: 'Optional GeoJSON or Esri polygon geometry for spatial intersection.',
        },
        maxFeatures: {
          type: 'number',
          minimum: 1,
          maximum: 200,
          default: 25,
        },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['gis.westerncape.gov.za'],
    handler: async (
      input: WcgSpatialQueryInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      const layerKey: WcgLayerKey = input.layer ?? 'cadastre';
      if (!Object.prototype.hasOwnProperty.call(WCG_FEATURE_ENDPOINTS, layerKey)) {
        throw new Error(
          `Unsupported Western Cape GIS layer "${String(layerKey)}". Allowed: ${Object.keys(WCG_FEATURE_ENDPOINTS).join(', ')}`
        );
      }

      if (input.lngLat === undefined && input.polygonJson === undefined) {
        throw new Error('wcg_spatial_query requires either lngLat or polygonJson');
      }

      if (input.lngLat !== undefined) {
        assertValidCenter(input.lngLat);
      }

      const endpoint = WCG_FEATURE_ENDPOINTS[layerKey];
      const fc = await queryFeatureServer(
        endpoint,
        {
          center: input.lngLat,
          polygonJson: input.polygonJson,
          maxFeatures: input.maxFeatures ?? 25,
          timeoutMs: input.timeoutMs,
        },
        fetcher
      );

      const summary = summarize(fc);
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:wcg_spatial_query:${layerKey}`,
        source: 'western-cape-gov',
        sourceUrl: endpoint,
        toolName: 'wcg_spatial_query',
        capturedAt: new Date().toISOString(),
        geometryType: 'polygon',
        confidence: 'high',
        tier: 1,
        assertions: [
          `Returned ${summary.featureCount} Western Cape GIS feature(s) from layer "${layerKey}"`,
          `Attribution: ${WCG_ATTRIBUTION}`,
        ],
      };

      return {
        content: [
          {
            type: 'json',
            data: {
              layer: layerKey,
              attribution: WCG_ATTRIBUTION,
              features: fc.features,
              ...summary,
            },
          },
          {
            type: 'text',
            text: `Found ${summary.featureCount} Western Cape GIS feature(s) in layer "${layerKey}" (${WCG_ATTRIBUTION}).`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
