/**
 * ============================================================
 * FILE: src/agent-core/tools/stacTemporalChange.ts
 * PURPOSE:
 *   Tier-1 agent tool for multi-epoch Sentinel-2 L2A satellite change
 *   detection over a Cape Town bounding box. Pairs the clearest baseline
 *   and target scenes from Element84 Earth Search STAC, and when TITILER_URL
 *   is configured, computes pixel-level NDVI or NDBI statistics and deltas
 *   against allowlisted COG assets.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 bounding box bounds and reject Null-Island [0, 0].
 *   - Query Element84 Earth Search STAC for paired baseline and target
 *     Sentinel-2 L2A scenes with cloud-cover filtering.
 *   - Validate every COG asset URL via validateNdviAssetUrl before querying TiTiler.
 *   - Compute real baseline, target, and delta NDVI/NDBI statistics when
 *     TITILER_URL is configured and reachable.
 *   - Return paired scene metadata, band asset URLs, and indexComputed: false
 *     without fabricating numeric deltas when TITILER_URL is absent or unreachable.
 *   - Emit a Tier-1 EvidenceItem with satellite acquisition provenance.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'stac_temporal_change' in src/agent-core/tools/registry.ts.
 *   Pure TypeScript, framework-free; uses injected deps.fetch and deps.titilerUrl.
 *
 * KEY ELEMENTS:
 *   - StacTemporalChangeInput
 *   - StacTemporalChangeOutput
 *   - createStacTemporalChangeTool(deps)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *   - ../../services/earthObservation/ndviService (validateNdviAssetUrl)
 *
 * DATA FLOW:
 *   Input:  { bbox, baselineDateRange, targetDateRange, index?: 'ndvi' | 'ndbi', maxCloudCover?: number }
 *   Output: ToolResult with paired scenes, optional TiTiler pixel stats + delta,
 *           and Tier-1 EvidenceItem.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for paired Sentinel-2 L2A change detection.
 *
 * AI AGENT NOTES:
 *   - Zero-Mock Policy: NEVER fabricate NDVI, NDBI, or change deltas when
 *     TITILER_URL is absent, unreachable, or returns invalid statistics.
 *   - Every external host called (STAC + optional TiTiler) is declared in tool.egress.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import { validateNdviAssetUrl } from '../../services/earthObservation/ndviService';

export type ChangeIndexType = 'ndvi' | 'ndbi';

export interface StacTemporalChangeInput {
  bbox: [number, number, number, number];
  baselineDateRange: string;
  targetDateRange: string;
  index?: ChangeIndexType;
  maxCloudCover?: number;
}

export interface StacEpochSceneSummary {
  sceneId: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  assetUrls: {
    visualThumbnail?: string;
    redBand?: string;
    nirBand?: string;
    swir16Band?: string;
  };
}

export interface RasterBandStats {
  mean: number;
  min?: number;
  max?: number;
  std?: number;
}

export interface StacTemporalChangeOutput {
  index: ChangeIndexType;
  expression: string;
  bbox: [number, number, number, number];
  baseline: StacEpochSceneSummary | null;
  target: StacEpochSceneSummary | null;
  indexComputed: boolean;
  indexUnavailableReason?: string;
  baselineStats: RasterBandStats | null;
  targetStats: RasterBandStats | null;
  delta: {
    mean: number;
    percentChange: number | null;
    direction: 'increase' | 'decrease' | 'stable';
  } | null;
}

const STAC_HOST = 'earth-search.aws.element84.com';
const STAC_ENDPOINT = `https://${STAC_HOST}/v1/search`;
const STAC_TIMEOUT_MS = 8_000;
const TITILER_TIMEOUT_MS = 8_000;

const INDEX_EXPRESSIONS: Record<ChangeIndexType, string> = {
  ndvi: '(B08-B04)/(B08+B04)',
  ndbi: '(B11-B08)/(B11+B08)',
};

interface StacFeature {
  id: string;
  properties: {
    datetime: string;
    'eo:cloud_cover'?: number;
  };
  assets?: Record<string, { href?: string } | undefined>;
}

function extractHost(rawUrl?: string): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    return new URL(rawUrl.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function resolveTitilerUrl(deps: AgentEngineDeps): string | undefined {
  const raw =
    deps.titilerUrl ??
    (typeof process !== 'undefined' && process.env ? process.env.TITILER_URL : undefined);
  const trimmed = raw?.trim();
  return trimmed ? trimmed.replace(/\/+$/, '') : undefined;
}

function assertValidBbox(bbox: [number, number, number, number]): void {
  if (!Array.isArray(bbox) || bbox.length !== 4) {
    throw new Error('bbox must be a 4-element array [minLng, minLat, maxLng, maxLat]');
  }
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    throw new Error('bbox coordinates must be finite numbers');
  }
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    throw new Error('bbox coordinates fall outside EPSG:4326 bounds [-180..180, -90..90]');
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    throw new Error('bbox must have strictly increasing [minLng < maxLng, minLat < maxLat]');
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) ||
    (Math.abs(centerLng) < 0.01 && Math.abs(centerLat) < 0.01)
  ) {
    throw new Error('Null-Island guardrail: refusing to query satellite data for [0, 0]');
  }
}

function normalizeDateRange(raw: string, label: string): string {
  if (!raw || typeof raw !== 'string') {
    throw new Error(`${label} is required and must be an ISO date or YYYY-MM-DD/YYYY-MM-DD range`);
  }
  const parts = raw.trim().split('/');
  if (parts.length !== 1 && parts.length !== 2) {
    throw new Error(`${label} must be an ISO date or start/end ISO date range`);
  }

  const parsedTimestamps = parts.map((part, idx) => {
    const trimmed = part.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const iso = idx === 0 ? `${trimmed}T00:00:00Z` : `${trimmed}T23:59:59Z`;
      const ms = Date.parse(iso);
      if (Number.isNaN(ms)) {
        throw new Error(`${label} contains an invalid calendar date: ${trimmed}`);
      }
      return { iso, ms };
    }
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) {
      throw new Error(`${label} contains an invalid ISO timestamp: ${trimmed}`);
    }
    return { iso: trimmed, ms };
  });

  if (parsedTimestamps.length === 1) {
    const day = parts[0].trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return `${day}T00:00:00Z/${day}T23:59:59Z`;
    }
    return parsedTimestamps[0].iso;
  }

  if (parsedTimestamps[0].ms > parsedTimestamps[1].ms) {
    throw new Error(`${label} start date must not be after end date`);
  }
  return `${parsedTimestamps[0].iso}/${parsedTimestamps[1].iso}`;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function queryClearestScene(
  fetchImpl: typeof fetch,
  bbox: [number, number, number, number],
  datetime: string,
  maxCloudCover: number
): Promise<StacEpochSceneSummary | null> {
  const res = await fetchWithTimeout(
    fetchImpl,
    STAC_ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collections: ['sentinel-2-l2a'],
        bbox,
        datetime,
        query: {
          'eo:cloud_cover': { lt: maxCloudCover },
        },
        sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
        limit: 1,
      }),
    },
    STAC_TIMEOUT_MS
  );

  if (!res.ok) {
    throw new Error(`Element84 STAC returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as { features?: StacFeature[] };
  const feature = Array.isArray(data.features) ? data.features[0] : undefined;
  if (!feature) {
    return null;
  }

  const cloudCover = feature.properties?.['eo:cloud_cover'] ?? 0;
  return {
    sceneId: feature.id,
    acquisitionDate: feature.properties.datetime,
    cloudCoverPercent: cloudCover,
    assetUrls: {
      visualThumbnail: feature.assets?.thumbnail?.href || feature.assets?.visual?.href,
      redBand: feature.assets?.red?.href || feature.assets?.B04?.href,
      nirBand: feature.assets?.nir?.href || feature.assets?.B08?.href,
      swir16Band: feature.assets?.swir16?.href || feature.assets?.B11?.href,
    },
  };
}

function parseTitilerStats(payload: unknown): RasterBandStats | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;

  const candidate =
    (obj.b1 as Record<string, unknown> | undefined) ??
    ((obj.statistics as Record<string, unknown> | undefined)?.b1 as Record<string, unknown> | undefined) ??
    (((obj.properties as Record<string, unknown> | undefined)?.statistics as Record<string, unknown> | undefined)
      ?.b1 as Record<string, unknown> | undefined) ??
    obj;

  if (!candidate || typeof candidate !== 'object') return null;
  const mean = Number(candidate.mean);
  if (!Number.isFinite(mean)) return null;

  const stats: RasterBandStats = { mean };
  const min = Number(candidate.min);
  const max = Number(candidate.max);
  const std = Number(candidate.std);
  if (Number.isFinite(min)) stats.min = min;
  if (Number.isFinite(max)) stats.max = max;
  if (Number.isFinite(std)) stats.std = std;
  return stats;
}

async function computeEpochStatsViaTitiler(
  fetchImpl: typeof fetch,
  titilerUrl: string,
  scene: StacEpochSceneSummary,
  index: ChangeIndexType,
  bbox: [number, number, number, number]
): Promise<RasterBandStats> {
  const primaryRaw = index === 'ndvi' ? scene.assetUrls.nirBand : scene.assetUrls.swir16Band;
  const secondaryRaw = index === 'ndvi' ? scene.assetUrls.redBand : scene.assetUrls.nirBand;

  if (!primaryRaw || !secondaryRaw) {
    throw new Error(
      `Scene ${scene.sceneId} is missing required COG band assets for ${index.toUpperCase()}.`
    );
  }

  // Enforce strict COG host allowlist before forwarding any URL to TiTiler
  const primaryUrl = validateNdviAssetUrl(primaryRaw);
  const secondaryUrl = validateNdviAssetUrl(secondaryRaw);

  const statsUrl = new URL(`${titilerUrl}/cog/statistics`);
  statsUrl.searchParams.set('url', primaryUrl);
  statsUrl.searchParams.set('secondary_url', secondaryUrl);
  statsUrl.searchParams.set('expression', INDEX_EXPRESSIONS[index]);
  statsUrl.searchParams.set('bounds', bbox.join(','));

  const res = await fetchWithTimeout(
    fetchImpl,
    statsUrl.toString(),
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
    TITILER_TIMEOUT_MS
  );

  if (!res.ok) {
    throw new Error(`TiTiler returned HTTP ${res.status}`);
  }

  const payload = await res.json();
  const parsed = parseTitilerStats(payload);
  if (!parsed) {
    throw new Error('TiTiler response did not contain finite raster statistics.');
  }
  return parsed;
}

export function createStacTemporalChangeTool(
  deps: AgentEngineDeps
): CapeWiseTool<StacTemporalChangeInput> {
  const titilerUrl = resolveTitilerUrl(deps);
  const titilerHost = extractHost(titilerUrl);
  const egressHosts = titilerHost && titilerHost !== STAC_HOST
    ? [STAC_HOST, titilerHost]
    : [STAC_HOST];

  return {
    name: 'stac_temporal_change',
    description:
      'Compare paired baseline and target Sentinel-2 L2A satellite epochs over a bounding box via Element84 STAC. Computes real NDVI or NDBI pixel-level deltas when TITILER_URL is configured, or returns paired scene metadata and verified asset URLs with indexComputed: false.',
    inputSchema: {
      type: 'object',
      properties: {
        bbox: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: '[minLng, minLat, maxLng, maxLat] in EPSG:4326.',
        },
        baselineDateRange: {
          type: 'string',
          description: 'Baseline ISO date or YYYY-MM-DD/YYYY-MM-DD window.',
        },
        targetDateRange: {
          type: 'string',
          description: 'Target ISO date or YYYY-MM-DD/YYYY-MM-DD window.',
        },
        index: {
          type: 'string',
          enum: ['ndvi', 'ndbi'],
          description: 'Spectral change index: ndvi (vegetation) or ndbi (built-up). Default ndvi.',
        },
        maxCloudCover: {
          type: 'number',
          description: 'Maximum cloud cover percentage (0-100, default 25).',
        },
      },
      required: ['bbox', 'baselineDateRange', 'targetDateRange'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: egressHosts,
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      assertValidBbox(input.bbox);

      const index: ChangeIndexType = input.index ?? 'ndvi';
      if (index !== 'ndvi' && index !== 'ndbi') {
        throw new Error(`Unsupported spectral index "${String(index)}"; expected "ndvi" or "ndbi".`);
      }

      const maxCloudCover = input.maxCloudCover ?? 25;
      if (!Number.isFinite(maxCloudCover) || maxCloudCover < 0 || maxCloudCover > 100) {
        throw new Error('maxCloudCover must be between 0 and 100');
      }

      const baselineDatetime = normalizeDateRange(input.baselineDateRange, 'baselineDateRange');
      const targetDatetime = normalizeDateRange(input.targetDateRange, 'targetDateRange');

      const [baseline, target] = await Promise.all([
        queryClearestScene(deps.fetch, input.bbox, baselineDatetime, maxCloudCover),
        queryClearestScene(deps.fetch, input.bbox, targetDatetime, maxCloudCover),
      ]);

      const expression = INDEX_EXPRESSIONS[index];

      if (!baseline || !target) {
        const missingEpochs: string[] = [];
        if (!baseline) missingEpochs.push(`baseline (${input.baselineDateRange})`);
        if (!target) missingEpochs.push(`target (${input.targetDateRange})`);

        const output: StacTemporalChangeOutput = {
          index,
          expression,
          bbox: input.bbox,
          baseline,
          target,
          indexComputed: false,
          indexUnavailableReason: `No cloud-free (<${maxCloudCover}%) Sentinel-2 L2A scene found for ${missingEpochs.join(' and ')}.`,
          baselineStats: null,
          targetStats: null,
          delta: null,
        };

        return {
          content: [
            {
              type: 'text',
              text: `STAC temporal change incomplete: ${output.indexUnavailableReason}`,
            },
            { type: 'json', data: output },
          ],
          evidence: [],
        };
      }

      let indexComputed = false;
      let indexUnavailableReason: string | undefined;
      let baselineStats: RasterBandStats | null = null;
      let targetStats: RasterBandStats | null = null;
      let delta: StacTemporalChangeOutput['delta'] = null;

      const activeTitilerUrl = resolveTitilerUrl(deps);
      if (!activeTitilerUrl) {
        indexUnavailableReason =
          'TITILER_URL is not configured; returning paired Sentinel-2 L2A scene metadata and band asset URLs without fabricating numeric deltas.';
      } else {
        try {
          const [baseStats, tgtStats] = await Promise.all([
            computeEpochStatsViaTitiler(deps.fetch, activeTitilerUrl, baseline, index, input.bbox),
            computeEpochStatsViaTitiler(deps.fetch, activeTitilerUrl, target, index, input.bbox),
          ]);
          const deltaMean = Number((tgtStats.mean - baseStats.mean).toFixed(4));
          const percentChange =
            Math.abs(baseStats.mean) > 1e-6
              ? Number((((tgtStats.mean - baseStats.mean) / Math.abs(baseStats.mean)) * 100).toFixed(2))
              : null;
          const direction: 'increase' | 'decrease' | 'stable' =
            Math.abs(deltaMean) < 0.02
              ? 'stable'
              : deltaMean > 0
                ? 'increase'
                : 'decrease';

          baselineStats = baseStats;
          targetStats = tgtStats;
          delta = { mean: deltaMean, percentChange, direction };
          indexComputed = true;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          indexUnavailableReason = `Raster statistics backend unavailable (${reason}); returning paired scene metadata and verified band asset URLs without fabricating numeric deltas.`;
        }
      }

      const output: StacTemporalChangeOutput = {
        index,
        expression,
        bbox: input.bbox,
        baseline,
        target,
        indexComputed,
        ...(indexUnavailableReason ? { indexUnavailableReason } : {}),
        baselineStats,
        targetStats,
        delta,
      };

      const isMarginalCloud =
        baseline.cloudCoverPercent > 15 || target.cloudCoverPercent > 15;

      const assertions = [
        `Baseline Sentinel-2 L2A scene ${baseline.sceneId} (${baseline.acquisitionDate}, cloud ${baseline.cloudCoverPercent.toFixed(1)}%)`,
        `Target Sentinel-2 L2A scene ${target.sceneId} (${target.acquisitionDate}, cloud ${target.cloudCoverPercent.toFixed(1)}%)`,
      ];

      if (indexComputed && baselineStats && targetStats && delta) {
        assertions.push(
          `${index.toUpperCase()} delta: ${delta.mean >= 0 ? '+' : ''}${delta.mean} (${delta.direction}; baseline mean ${baselineStats.mean.toFixed(4)} -> target mean ${targetStats.mean.toFixed(4)})`
        );
      } else {
        assertions.push(
          `${index.toUpperCase()} indexComputed: false — paired band asset URLs returned without pixel sampling`
        );
      }

      if (isMarginalCloud) {
        assertions.push('[cloud-degraded] Marginal cloud cover (>15%) in one or both epochs');
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:stac_temporal_change:${baseline.sceneId}:${target.sceneId}`,
        source: 'stac-sentinel2',
        sourceUrl: `https://${STAC_HOST}/v1`,
        toolName: 'stac_temporal_change',
        capturedAt: deps.now().toISOString(),
        geometryType: 'polygon',
        confidence: isMarginalCloud ? 'medium' : 'high',
        tier: 1,
        assertions,
      };

      const summary =
        indexComputed && baselineStats && targetStats && delta
          ? `Sentinel-2 ${index.toUpperCase()} change (${baseline.sceneId} -> ${target.sceneId}): ` +
            `mean ${baselineStats.mean.toFixed(4)} -> ${targetStats.mean.toFixed(4)} ` +
            `(delta ${delta.mean >= 0 ? '+' : ''}${delta.mean}, ${delta.direction}).`
          : `Paired Sentinel-2 L2A scenes resolved (${baseline.sceneId} -> ${target.sceneId}), ` +
            `indexComputed: false. ${indexUnavailableReason ?? ''}`;

      return {
        content: [
          { type: 'text', text: summary },
          { type: 'json', data: output },
        ],
        evidence: [evidence],
      };
    },
  };
}
