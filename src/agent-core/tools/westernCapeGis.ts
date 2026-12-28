/**
 * ============================================================
 * FILE: src/agent-core/tools/westernCapeGis.ts
 * PURPOSE:
 *   Agent-core tool for querying Western Cape Government (WCG) Spatial Data
 *   Warehouse ArcGIS REST layers on `gis.westerncape.gov.za` (provincial
 *   cadastre, PSDF overlays, and administrative boundaries) in EPSG:4326.
 *
 * RESPONSIBILITIES:
 *   - Expose registered tool `western_cape_gis` (Tier 1 evidence).
 *   - Enforce EPSG:4326 bounds and Null-Island [0,0] guards on center/bbox.
 *   - Route upstream ArcGIS REST queries through `fetchWithOsintPolicy` using
 *     injected `deps.fetch` and `ctx.signal`.
 *   - Emit Tier-1 EvidenceItem with manifest-defined Western Cape Government
 *     license attribution via `withManifestAttribution`.
 *
 * ARCHITECTURE ROLE:
 *   Registered in `src/agent-core/tools/registry.ts` as `western_cape_gis`.
 *   Pure framework-free TypeScript matching `WesternCapeProvider.ts` layers.
 *
 * KEY ELEMENTS:
 *   - WESTERN_CAPE_GIS_LAYERS
 *   - WesternCapeGisLayerKey, WesternCapeGisInput
 *   - createWesternCapeGisTool(deps, options?)
 *
 * DEPENDENCIES:
 *   - geojson (FeatureCollection)
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - ../../server/http/osintFetch (fetchWithOsintPolicy)
 *   - ../../server/http/osintEgressManifest (withManifestAttribution)
 *
 * DATA FLOW:
 *   Input:  { center?: [lng, lat], bbox?: [minLng, minLat, maxLng, maxLat], layer?, maxFeatures? }
 *   Output: ToolResult with GeoJSON features, layer metadata, and Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to expose Western Cape GIS (`gis.westerncape.gov.za`)
 *     as a manifest-backed agent-core tool matching WesternCapeProvider.ts.
 *
 * AI AGENT NOTES:
 *   - Egress host `gis.westerncape.gov.za` is a `browser_proxy` host in
 *     `OSINT_EGRESS_MANIFEST`.
 *   - Never transpose [lng, lat]; ArcGIS REST uses x=lng, y=lat with outSR=4326.
 * ============================================================
 */

import type { FeatureCollection } from 'geojson';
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
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';
import { fetchWithOsintPolicy } from '../../server/http/osintFetch';
import { withManifestAttribution } from '../../server/http/osintEgressManifest';

export const WESTERN_CAPE_GIS_HOST = 'gis.westerncape.gov.za';

export const WESTERN_CAPE_GIS_LAYERS = {
  provincial_cadastre: {
    id: 'provincial_cadastre',
    title: 'Western Cape Provincial Cadastre & Farms',
    endpoint:
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
  },
  psdf: {
    id: 'psdf',
    title: 'Western Cape Provincial Spatial Development Framework',
    endpoint:
      'https://gis.westerncape.gov.za/server2/rest/services/DEADP/WC_Provincial_Spatial_Development_Frameworks/MapServer/0',
  },
  admin_boundaries: {
    id: 'admin_boundaries',
    title: 'Western Cape Provincial Administrative Boundaries',
    endpoint:
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/13',
  },
} as const;

export type WesternCapeGisLayerKey = keyof typeof WESTERN_CAPE_GIS_LAYERS;

export interface WesternCapeGisInput {
  center?: LngLat;
  bbox?: [number, number, number, number];
  layer?: WesternCapeGisLayerKey;
  maxFeatures?: number;
}

export interface WesternCapeGisToolOptions {
  timeoutMs?: number;
}

function assertValidCenter(lngLat: LngLat): void {
  assertValidLngLatGuard(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing to query Western Cape GIS at [0,0]',
      nonFinite: () => 'western_cape_gis center must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `western_cape_gis center out of EPSG:4326 range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

function assertValidBbox(bbox: [number, number, number, number]): void {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    throw new Error('western_cape_gis bbox must contain finite numbers');
  }
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    throw new Error('western_cape_gis bbox out of EPSG:4326 range');
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    throw new Error('western_cape_gis bbox requires minLng < maxLng and minLat < maxLat');
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01) {
    throw new Error('Null-Island guardrail: refusing to query Western Cape GIS for [0,0] bbox');
  }
}

export function createWesternCapeGisTool(
  deps: Pick<AgentEngineDeps, 'fetch'>,
  options?: WesternCapeGisToolOptions
): CapeWiseTool<WesternCapeGisInput> {
  return {
    name: 'western_cape_gis',
    description:
      'Query Western Cape Government Spatial Data Warehouse layers (provincial cadastre, PSDF overlays, administrative boundaries) on gis.westerncape.gov.za in EPSG:4326.',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lng, lat] point in EPSG:4326',
        },
        bbox: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: '[minLng, minLat, maxLng, maxLat] envelope in EPSG:4326',
        },
        layer: {
          type: 'string',
          enum: Object.keys(WESTERN_CAPE_GIS_LAYERS),
          default: 'provincial_cadastre',
          description: 'Western Cape GIS layer key to query',
        },
        maxFeatures: {
          type: 'number',
          minimum: 1,
          maximum: 200,
          default: 50,
          description: 'Maximum GeoJSON features to return',
        },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [WESTERN_CAPE_GIS_HOST],
    handler: async (
      input: WesternCapeGisInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      if (!input.center && !input.bbox) {
        throw new Error('western_cape_gis requires either `center` ([lng, lat]) or `bbox`');
      }

      const layerKey: WesternCapeGisLayerKey =
        input.layer && input.layer in WESTERN_CAPE_GIS_LAYERS
          ? input.layer
          : 'provincial_cadastre';
      const layerDef = WESTERN_CAPE_GIS_LAYERS[layerKey];

      const maxFeatures = Math.min(Math.max(Math.floor(input.maxFeatures ?? 50), 1), 200);
      const query = new URLSearchParams();
      query.set('where', '1=1');
      query.set('f', 'geojson');
      query.set('outSR', '4326');
      query.set('inSR', '4326');
      query.set('outFields', '*');
      query.set('resultRecordCount', String(maxFeatures));

      if (input.bbox) {
        assertValidBbox(input.bbox);
        query.set('geometryType', 'esriGeometryEnvelope');
        query.set('spatialRel', 'esriSpatialRelIntersects');
        query.set(
          'geometry',
          JSON.stringify({
            xmin: input.bbox[0],
            ymin: input.bbox[1],
            xmax: input.bbox[2],
            ymax: input.bbox[3],
            spatialReference: { wkid: 4326 },
          })
        );
      } else if (input.center) {
        assertValidCenter(input.center);
        query.set('geometryType', 'esriGeometryPoint');
        query.set('spatialRel', 'esriSpatialRelIntersects');
        query.set('geometry', `{"x":${input.center[0]},"y":${input.center[1]}}`);
      }

      const requestUrl = `${layerDef.endpoint}/query?${query.toString()}`;
      const { response, host } = await fetchWithOsintPolicy(
        {
          url: requestUrl,
          host: WESTERN_CAPE_GIS_HOST,
          init: {
            headers: { Accept: 'application/geo+json, application/json' },
          },
          timeoutMs: options?.timeoutMs,
        },
        {
          fetcher: deps.fetch,
          signal: ctx.signal,
          timeoutMs: options?.timeoutMs,
        }
      );

      if (!response.ok) {
        throw new Error(
          `Western Cape GIS query failed (${response.status}): ${response.statusText}`
        );
      }

      const fc = (await response.json()) as FeatureCollection;
      const features = Array.isArray(fc.features) ? fc.features : [];

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:western_cape_gis:${layerKey}`,
        source: 'western-cape-gis',
        sourceUrl: layerDef.endpoint,
        toolName: 'western_cape_gis',
        capturedAt: new Date().toISOString(),
        geometryType: 'polygon',
        confidence: 'high',
        tier: 1,
        assertions: withManifestAttribution(
          [
            `Returned ${features.length} feature(s) from ${layerDef.title} (${layerDef.endpoint})`,
          ],
          host || WESTERN_CAPE_GIS_HOST
        ),
      };

      return {
        content: [
          {
            type: 'json',
            data: {
              layer: layerKey,
              layerTitle: layerDef.title,
              featureCount: features.length,
              features,
            },
          },
          {
            type: 'text',
            text: `Western Cape GIS (${layerDef.title}) returned ${features.length} feature(s).`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
