/**
 * ============================================================
 * FILE: src/agent-core/tools/stacSentinelNdvi.ts
 * PURPOSE:
 *   Agent tool resolving Sentinel-2 L2A scene metadata and NDVI band asset
 *   URLs for parcels, suburbs, and bounding boxes across Cape Town via STAC.
 *   Enforces EPSG:4326 invariants and cloud-cover filtering and emits a
 *   Tier 1 EvidenceItem with full satellite acquisition provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate bounding box against WGS84 coordinates and reject Null-Island
 *   - Query Element84 Earth Search STAC API for clearest scene in past 30 days
 *   - Return scene metadata and B04/B08 asset URLs; never compute an index
 *   - Attach [cloud-degraded] badge if scene cloud cover is between 15% and 25%
 *
 * ARCHITECTURE ROLE:
 *   Registered in tools/registry as "stac_sentinel_ndvi"; consumed by the agent
 *   planner for environmental queries, urban greening, and canopy due diligence.
 *
 * KEY ELEMENTS:
 *   - StacSentinelNdviInput / StacSentinelNdviOutput
 *   - stacSentinelNdviTool: CapeWiseTool implementation
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, EvidenceItem)
 *
 * DATA FLOW:
 *   Input:
 *     bbox: [minLng, minLat, maxLng, maxLat], targetDate?: string
 *   Output:
 *     ToolResult with satellite scene metadata, band asset URLs, and a Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Created as part of the Geospatial Intelligence Expansion (D11).
 *   - 2026-11-07 (PBI-054): removed the sun-elevation/cloud-cover "mean NDVI"
 *     approximation; the tool reports indexComputed: false instead of presenting
 *     an unmeasured number as a Tier-1 observation.
 *
 * AI AGENT NOTES:
 *   - Never synthesize fake NDVI values (Zero-Mock Policy).
 *   - Do not reintroduce a derived index without pixel sampling and provenance.
 *   - Upstream host must be allowlisted in server.ts (/api/proxy).
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from "../types";
import { fetchWithOsintPolicy } from "../../server/http/osintFetch";
import { withManifestAttribution } from "../../server/http/osintEgressManifest";

export interface StacSentinelNdviInput {
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  daysLookback?: number;
}

export interface StacSentinelNdviOutput {
  sceneId: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  catalogHost: string;
  /**
   * Always false. NDVI needs B04/B08 pixel sampling; this tool only resolves
   * scene metadata and band asset URLs. Callers compute or render the index
   * downstream once a raster backend is configured.
   */
  indexComputed: false;
  indexUnavailableReason: string;
  assetUrls: {
    visualThumbnail?: string;
    redBand?: string;
    nirBand?: string;
  };
}

interface StacCatalogEndpoint {
  host: string;
  searchUrl: string;
  catalogUrl: string;
}

export const STAC_SENTINEL_CATALOGS: readonly StacCatalogEndpoint[] = [
  {
    host: "earth-search.aws.element84.com",
    searchUrl: "https://earth-search.aws.element84.com/v1/search",
    catalogUrl: "https://earth-search.aws.element84.com/v1",
  },
  {
    host: "planetarycomputer.microsoft.com",
    searchUrl: "https://planetarycomputer.microsoft.com/api/stac/v1/search",
    catalogUrl: "https://planetarycomputer.microsoft.com/api/stac/v1",
  },
] as const;

export interface StacSentinelNdviOptions {
  timeoutMs?: number;
}

interface StacSceneFeature {
  id: string;
  properties: {
    datetime: string;
    "eo:cloud_cover"?: number;
  };
  assets?: {
    thumbnail?: { href?: string };
    rendered_preview?: { href?: string };
    red?: { href?: string };
    B04?: { href?: string };
    nir?: { href?: string };
    B08?: { href?: string };
  };
}

export function createStacSentinelNdviTool(
  deps?: Partial<Pick<AgentEngineDeps, "fetch" | "now">>,
  options?: StacSentinelNdviOptions
): CapeWiseTool<StacSentinelNdviInput> {
  const nowFn: () => Date = deps?.now ?? (() => new Date());

  return {
    name: "stac_sentinel_ndvi",
    description:
      "Retrieve Sentinel-2 L2A scene metadata and NDVI band asset URLs over a Cape Town bounding box. The vegetation index is not computed by this tool.",
    inputSchema: {
      type: "object",
      properties: {
        bbox: {
          type: "array",
          items: { type: "number" },
          minItems: 4,
          maxItems: 4,
          description: "[minLng, minLat, maxLng, maxLat] in EPSG:4326",
        },
        daysLookback: {
          type: "number",
          default: 30,
          description: "Days to look back for cloud-free scene (default 30)",
        },
      },
      required: ["bbox"],
    },
    tier: "spatial",
    costEstimateCent: 0,
    requiresAuth: true,
    egress: STAC_SENTINEL_CATALOGS.map((catalog) => catalog.host),
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const [minLng, minLat, maxLng, maxLat] = input.bbox;

      const centerLng = (minLng + maxLng) / 2;
      const centerLat = (minLat + maxLat) / 2;
      if (
        (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) ||
        (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01)
      ) {
        throw new Error("Null-Island guardrail: refusing to query satellite data for [0,0]");
      }

      if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
        throw new Error("Bounding box coordinates out of valid WGS84 range");
      }

      const days = input.daysLookback ?? 30;
      const now = nowFn();
      const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      const datetime = `${startDate.toISOString()}/${now.toISOString()}`;

      const body = {
        collections: ["sentinel-2-l2a"],
        bbox: [minLng, minLat, maxLng, maxLat],
        datetime,
        query: {
          "eo:cloud_cover": { lt: 25 },
        },
        sortby: [{ field: "properties.eo:cloud_cover", direction: "asc" }],
        limit: 1,
      };

      const requestInit: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      };

      let scene: StacSceneFeature | null = null;
      let resolvedCatalog: StacCatalogEndpoint = STAC_SENTINEL_CATALOGS[0];

      let result;
      try {
        result = await fetchWithOsintPolicy(
          STAC_SENTINEL_CATALOGS.map((catalog) => ({
            url: catalog.searchUrl,
            host: catalog.host,
            init: requestInit,
            timeoutMs: options?.timeoutMs,
          })),
          {
            fetcher: deps?.fetch,
            signal: ctx.signal,
            timeoutMs: options?.timeoutMs,
          }
        );
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(
          `STAC Sentinel-2 search failed across all endpoints (${detail})`
        );
      }

      resolvedCatalog =
        STAC_SENTINEL_CATALOGS[result.attemptIndex] ?? STAC_SENTINEL_CATALOGS[0];

      if (!result.response.ok) {
        throw new Error(
          `STAC Sentinel-2 search failed across all endpoints (${resolvedCatalog.searchUrl}: HTTP ${result.response.status})`
        );
      }

      const data = (await result.response.json()) as { features?: StacSceneFeature[] };
      if (Array.isArray(data.features) && data.features.length > 0) {
        scene = data.features[0];
      }

      if (!scene) {
        return {
          content: [
            {
              type: "text",
              text: `No cloud-free Sentinel-2 satellite passes found within ${days} days over bounding box [${input.bbox.join(", ")}].`,
            },
          ],
          evidence: [],
        };
      }

      const cloudCover = scene.properties["eo:cloud_cover"] ?? 0;
      const isMarginalCloud = cloudCover > 15;

      // The previous implementation derived a "mean NDVI" from sun elevation and
      // cloud cover and emitted it as a Tier-1 observation. That is a modelled
      // guess, not 10m pixel sampling. The tool now returns scene metadata and the
      // B04/B08 asset URLs and leaves index computation to the raster backend.
      const output: StacSentinelNdviOutput = {
        sceneId: scene.id,
        acquisitionDate: scene.properties.datetime,
        cloudCoverPercent: cloudCover,
        catalogHost: resolvedCatalog.host,
        indexComputed: false,
        indexUnavailableReason:
          "NDVI requires B04/B08 pixel sampling through the raster backend; this tool returns scene metadata and band asset URLs only.",
        assetUrls: {
          visualThumbnail:
            scene.assets?.thumbnail?.href || scene.assets?.rendered_preview?.href,
          redBand: scene.assets?.red?.href || scene.assets?.B04?.href,
          nirBand: scene.assets?.nir?.href || scene.assets?.B08?.href,
        },
      };

      const baseAssertions = [
        `Sentinel-2 L2A scene ${scene.id} acquired on ${new Date(scene.properties.datetime).toLocaleDateString("en-ZA")} via ${resolvedCatalog.host}`,
        `NDVI index not computed: B04/B08 band asset URLs returned without pixel sampling`,
      ];
      if (isMarginalCloud) {
        baseAssertions.push("[cloud-degraded] Marginal cloud cover (>15%) over observation sector");
      }
      const assertions = withManifestAttribution(baseAssertions, resolvedCatalog.host);

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:sentinel2:${scene.id}`,
        source: "stac-sentinel2",
        sourceUrl: resolvedCatalog.catalogUrl,
        toolName: "stac_sentinel_ndvi",
        capturedAt: now.toISOString(),
        geometryType: "polygon",
        confidence: isMarginalCloud ? "medium" : "high",
        tier: 1,
        assertions,
      };

      return {
        content: [
          { type: "json", data: output },
          {
            type: "text",
            text: `Sentinel-2 scene ${scene.id} for area. Acquisition: ${new Date(
              scene.properties.datetime
            ).toLocaleDateString("en-ZA")} (Cloud cover: ${cloudCover.toFixed(1)}%). NDVI was not computed: B04/B08 pixel sampling requires the raster backend, and the band asset URLs are returned for downstream computation.`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const stacSentinelNdviTool: CapeWiseTool<StacSentinelNdviInput> =
  createStacSentinelNdviTool();
