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
 *   - 2026-12-28: Added bbox array/finite/order validation, daysLookback
 *     clamping (1-365), and 2 MB bounded JSON parsing.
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

export interface StacSentinelNdviInput {
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  daysLookback?: number;
}

export interface StacSentinelNdviOutput {
  sceneId: string;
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
}

const STAC_TIMEOUT_MS = 8_000;
const DEFAULT_DAYS_LOOKBACK = 30;
const MIN_DAYS_LOOKBACK = 1;
const MAX_DAYS_LOOKBACK = 365;
const MAX_RESPONSE_BYTES = 2_000_000;
const STAC_ENDPOINTS: readonly string[] = [
  "https://earth-search.aws.element84.com/v1/search",
  "https://planetarycomputer.microsoft.com/api/stac/v1/search",
];

class StacResponseSizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StacResponseSizeError";
  }
}

function buildBoundedSignal(parentSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(STAC_TIMEOUT_MS);
  if (!parentSignal) {
    return timeoutSignal;
  }
  return AbortSignal.any([parentSignal, timeoutSignal]);
}

async function readBoundedStacJson(res: Response): Promise<{ features?: unknown[] }> {
  const contentLengthHeader = res.headers?.get?.("content-length");
  if (
    contentLengthHeader !== null &&
    contentLengthHeader !== undefined &&
    contentLengthHeader.trim() !== ""
  ) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw new StacResponseSizeError(
        `STAC response exceeded ${MAX_RESPONSE_BYTES} byte limit`
      );
    }
  }
  const text = await res.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new StacResponseSizeError(
      `STAC response exceeded ${MAX_RESPONSE_BYTES} byte limit`
    );
  }
  return JSON.parse(text) as { features?: unknown[] };
}

export function createStacSentinelNdviTool(
  deps?: Partial<Pick<AgentEngineDeps, "fetch" | "now">>
): CapeWiseTool<StacSentinelNdviInput> {
  const fetcher: typeof fetch = deps?.fetch ?? fetch;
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
          default: DEFAULT_DAYS_LOOKBACK,
          minimum: MIN_DAYS_LOOKBACK,
          maximum: MAX_DAYS_LOOKBACK,
          description: "Days to look back for cloud-free scene (default 30, clamped 1-365)",
        },
      },
      required: ["bbox"],
    },
    tier: "spatial",
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ["earth-search.aws.element84.com", "planetarycomputer.microsoft.com"],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      if (!Array.isArray(input.bbox) || input.bbox.length !== 4) {
        throw new Error(
          "Bounding box must be a 4-element array [minLng, minLat, maxLng, maxLat]"
        );
      }

      const [minLng, minLat, maxLng, maxLat] = input.bbox;
      if (
        typeof minLng !== "number" ||
        typeof minLat !== "number" ||
        typeof maxLng !== "number" ||
        typeof maxLat !== "number" ||
        !Number.isFinite(minLng) ||
        !Number.isFinite(minLat) ||
        !Number.isFinite(maxLng) ||
        !Number.isFinite(maxLat)
      ) {
        throw new Error("Bounding box coordinates must be finite numbers");
      }

      const centerLng = (minLng + maxLng) / 2;
      const centerLat = (minLat + maxLat) / 2;
      if (
        (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) ||
        (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01)
      ) {
        throw new Error("Null-Island guardrail: refusing to query satellite data for [0,0]");
      }

      if (minLng >= maxLng || minLat >= maxLat) {
        throw new Error("Bounding box must satisfy minLng < maxLng and minLat < maxLat");
      }

      if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
        throw new Error("Bounding box coordinates out of valid WGS84 range");
      }

      if (ctx.signal?.aborted) {
        const abortErr = new Error("STAC Sentinel-2 search aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      const rawDays =
        typeof input.daysLookback === "number" && Number.isFinite(input.daysLookback)
          ? Math.trunc(input.daysLookback)
          : DEFAULT_DAYS_LOOKBACK;
      const days = Math.min(Math.max(rawDays, MIN_DAYS_LOOKBACK), MAX_DAYS_LOOKBACK);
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

      let scene: any = null;
      let resolvedEndpoint = STAC_ENDPOINTS[0];
      let succeeded = false;
      const errors: string[] = [];

      for (const endpoint of STAC_ENDPOINTS) {
        if (ctx.signal?.aborted) {
          const abortErr = new Error("STAC Sentinel-2 search aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        try {
          const res = await fetcher(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: buildBoundedSignal(ctx.signal),
          });

          if (!res.ok) {
            errors.push(`${endpoint}: HTTP ${res.status}`);
            continue;
          }

          const data = await readBoundedStacJson(res);
          succeeded = true;
          resolvedEndpoint = endpoint;
          if (data.features && data.features.length > 0) {
            scene = data.features[0];
          }
          break;
        } catch (err) {
          if (
            ctx.signal?.aborted ||
            err instanceof StacResponseSizeError ||
            (err instanceof Error && err.name === "AbortError")
          ) {
            throw err;
          }
          const detail = err instanceof Error ? err.message : String(err);
          errors.push(`${endpoint}: ${detail}`);
        }
      }

      if (!succeeded) {
        throw new Error(
          `STAC Sentinel-2 search failed across all endpoints (${errors.join("; ")})`
        );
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
        indexComputed: false,
        indexUnavailableReason:
          "NDVI requires B04/B08 pixel sampling through the raster backend; this tool returns scene metadata and band asset URLs only.",
        assetUrls: {
          visualThumbnail: scene.assets?.thumbnail?.href,
          redBand: scene.assets?.red?.href || scene.assets?.B04?.href,
          nirBand: scene.assets?.nir?.href || scene.assets?.B08?.href,
        },
      };

      const assertions = [
        `Sentinel-2 L2A scene ${scene.id} acquired on ${new Date(scene.properties.datetime).toLocaleDateString("en-ZA")}`,
        `NDVI index not computed: B04/B08 band asset URLs returned without pixel sampling`,
      ];
      if (isMarginalCloud) {
        assertions.push("[cloud-degraded] Marginal cloud cover (>15%) over observation sector");
      }

      const sourceOrigin = resolvedEndpoint.replace(/\/search$/, "");
      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:sentinel2:${scene.id}`,
        source: "stac-sentinel2",
        sourceUrl: sourceOrigin,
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
