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
import {
  assertValidWgs84Bbox,
  NULL_ISLAND_EPSILON_1E3,
} from "../../utils/coordinateGuards";
import {
  createEmptyEnvelope,
  createOkEnvelope,
  fetchWithOsintTimeout,
  OsintUpstreamError,
  type OsintReliabilityEnvelope,
} from "../../lib/osint/reliabilityEnvelope";

export const DEFAULT_STAC_COLLECTIONS = ["sentinel-2-l2a"] as const;

export interface StacSentinelNdviInput {
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  daysLookback?: number;
  collections?: string[];
}

export interface StacSentinelNdviOutput {
  sceneId: string;
  collection: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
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
  reliability: OsintReliabilityEnvelope<{
    sceneId: string;
    collection: string;
    acquisitionDate: string;
    cloudCoverPercent: number;
  }>;
}

export interface CreateStacSentinelNdviToolOptions {
  defaultCollections?: string[];
  timeoutMs?: number;
  endpoints?: readonly string[];
}

const DEFAULT_STAC_ENDPOINTS = [
  "https://earth-search.aws.element84.com/v1/search",
  "https://planetarycomputer.microsoft.com/api/stac/v1/search",
] as const;

interface StacFeaturePayload {
  id: string;
  collection?: string;
  properties?: Record<string, unknown>;
  assets?: Record<string, { href?: string } | undefined>;
}

export function createStacSentinelNdviTool(
  deps?: Partial<Pick<AgentEngineDeps, "fetch" | "now">>,
  options?: CreateStacSentinelNdviToolOptions
): CapeWiseTool<StacSentinelNdviInput> {
  const defaultCollections =
    options?.defaultCollections?.length
      ? options.defaultCollections
      : [...DEFAULT_STAC_COLLECTIONS];
  const timeoutMs = options?.timeoutMs ?? 8000;
  const endpoints = options?.endpoints?.length
    ? options.endpoints
    : DEFAULT_STAC_ENDPOINTS;
  const nowFn: () => Date = deps?.now ?? (() => new Date());

  return {
    name: "stac_sentinel_ndvi",
    description:
      "Retrieve Sentinel-2 L2A or Landsat STAC scene metadata and NDVI band asset URLs over a Cape Town bounding box. The vegetation index is not computed by this tool.",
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
        collections: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional STAC collection IDs (e.g. ['sentinel-2-l2a', 'landsat-c2-l2'])",
        },
      },
      required: ["bbox"],
    },
    tier: "spatial",
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ["earth-search.aws.element84.com", "planetarycomputer.microsoft.com"],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      assertValidWgs84Bbox(input.bbox, {
        tolerance: Math.max(NULL_ISLAND_EPSILON_1E3, 0.01),
        messages: {
          nullIsland: () =>
            "Null-Island guardrail: refusing to query satellite data for [0,0]",
          outOfBounds: () =>
            "Bounding box coordinates out of valid WGS84 range",
        },
      });

      const [minLng, minLat, maxLng, maxLat] = input.bbox;
      const days = input.daysLookback ?? 30;
      const collections =
        Array.isArray(input.collections) && input.collections.length > 0
          ? input.collections
          : defaultCollections;

      const now = nowFn();
      const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      const datetime = `${startDate.toISOString()}/${now.toISOString()}`;

      const body = {
        collections,
        bbox: [minLng, minLat, maxLng, maxLat],
        datetime,
        query: {
          "eo:cloud_cover": { lt: 25 },
        },
        sortby: [{ field: "properties.eo:cloud_cover", direction: "asc" }],
        limit: 1,
      };

      const fetchImpl = deps?.fetch ?? globalThis.fetch;
      let scene: StacFeaturePayload | null = null;
      let resolvedEndpoint = endpoints[0];
      let succeeded = false;
      let lastError: OsintUpstreamError | null = null;
      const errors: string[] = [];

      for (const endpoint of endpoints) {
        try {
          const res = await fetchWithOsintTimeout(
            endpoint,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            },
            {
              timeoutMs,
              fetchImpl,
              signal: ctx.signal,
              providerId: "stac_sentinel_ndvi",
              endpoint,
              throwOnHttpError: true,
            }
          );

          const data = (await res.json()) as { features?: StacFeaturePayload[] };
          resolvedEndpoint = endpoint;
          succeeded = true;
          if (Array.isArray(data.features) && data.features.length > 0) {
            scene = data.features[0];
          }
          break;
        } catch (err: unknown) {
          if (err instanceof OsintUpstreamError) {
            lastError = err;
            errors.push(
              err.statusCode
                ? `${endpoint}: HTTP ${err.statusCode}`
                : `${endpoint}: ${err.message}`
            );
            if (err.code === "OSINT_ABORTED") {
              throw err;
            }
          } else {
            const detail = err instanceof Error ? err.message : String(err);
            errors.push(`${endpoint}: ${detail}`);
            lastError = new OsintUpstreamError(
              `STAC query failed at ${endpoint}: ${detail}`,
              {
                code: "OSINT_STAC_ERROR",
                providerId: "stac_sentinel_ndvi",
                endpoint,
                cause: err,
              }
            );
          }
        }
      }

      if (!succeeded) {
        throw new OsintUpstreamError(
          `STAC Sentinel-2 search failed across all endpoints (${errors.join("; ")})`,
          {
            code: lastError?.code ?? "OSINT_STAC_UNAVAILABLE",
            statusCode: lastError?.statusCode,
            providerId: "stac_sentinel_ndvi",
            endpoint: lastError?.endpoint,
            cause: lastError ?? undefined,
          }
        );
      }

      const retrievedAt = now.toISOString();
      const sourceUrl = resolvedEndpoint.replace(/\/search$/, "");

      if (!scene) {
        const emptyEnvelope = createEmptyEnvelope<null>(null, {
          providerId: "stac_sentinel_ndvi",
          source: `STAC (${collections.join(", ")})`,
          sourceUrl,
          attribution: "Copernicus Sentinel-2 / Landsat STAC Open Data",
          retrievedAt,
          lifecycleState: "LIVE",
        });

        return {
          content: [
            { type: "json", data: { reliability: emptyEnvelope, collections } },
            {
              type: "text",
              text: `No cloud-free satellite passes (${collections.join(", ")}) found within ${days} days over bounding box [${input.bbox.join(", ")}].`,
            },
          ],
          evidence: [],
        };
      }

      const props = scene.properties ?? {};
      const cloudCover =
        typeof props["eo:cloud_cover"] === "number" ? props["eo:cloud_cover"] : 0;
      const acquisitionDate =
        typeof props.datetime === "string"
          ? props.datetime
          : typeof props.start_datetime === "string"
            ? props.start_datetime
            : retrievedAt;
      const resolvedCollection =
        typeof scene.collection === "string"
          ? scene.collection
          : collections[0];
      const isMarginalCloud = cloudCover > 15;

      const reliability = createOkEnvelope(
        {
          sceneId: scene.id,
          collection: resolvedCollection,
          acquisitionDate,
          cloudCoverPercent: cloudCover,
        },
        {
          providerId: "stac_sentinel_ndvi",
          source: `STAC (${resolvedCollection})`,
          sourceUrl,
          attribution: "Copernicus Sentinel-2 / Landsat STAC Open Data",
          retrievedAt,
          lifecycleState: "LIVE",
        },
        "unmeasured",
        isMarginalCloud
          ? ["Marginal cloud cover (>15%) over observation sector"]
          : undefined
      );

      // The tool returns verified scene metadata and B04/B08 band asset URLs
      // and leaves pixel-level NDVI computation to the raster backend.
      const output: StacSentinelNdviOutput = {
        sceneId: scene.id,
        collection: resolvedCollection,
        acquisitionDate,
        cloudCoverPercent: cloudCover,
        indexComputed: false,
        indexUnavailableReason:
          "NDVI requires B04/B08 pixel sampling through the raster backend; this tool returns scene metadata and band asset URLs only.",
        assetUrls: {
          visualThumbnail: scene.assets?.thumbnail?.href,
          redBand: scene.assets?.red?.href || scene.assets?.B04?.href,
          nirBand: scene.assets?.nir?.href || scene.assets?.B08?.href,
        },
        reliability,
      };

      const assertions = [
        `${resolvedCollection} scene ${scene.id} acquired on ${new Date(acquisitionDate).toLocaleDateString("en-ZA")}`,
        `NDVI index not computed: B04/B08 band asset URLs returned without pixel sampling`,
      ];
      if (isMarginalCloud) {
        assertions.push("[cloud-degraded] Marginal cloud cover (>15%) over observation sector");
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:sentinel2:${scene.id}`,
        source: "stac-sentinel2",
        sourceUrl,
        toolName: "stac_sentinel_ndvi",
        capturedAt: retrievedAt,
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
            text: `Satellite scene ${scene.id} (${resolvedCollection}) for area. Acquisition: ${new Date(
              acquisitionDate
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
