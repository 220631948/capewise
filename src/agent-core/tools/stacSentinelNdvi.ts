/**
 * ============================================================
 * FILE: src/agent-core/tools/stacSentinelNdvi.ts
 * PURPOSE:
 *   Agent tool sampling real Copernicus Sentinel-2 L2A Cloud Optimized GeoTIFF
 *   (COG) pixels via Element84 Earth Search STAC and pure-Node HTTP byte-range
 *   reads (NDVI, NDWI, NBR + SCL cloud/shadow masking). Fails closed when clear
 *   pixels or upstream imagery are unavailable.
 *
 * RESPONSIBILITIES:
 *   - Accept either { bbox } or { center, bufferMeters } in EPSG:4326.
 *   - Validate coordinates via validateSpectralSampleQuery() (rejects [0, 0]).
 *   - Delegate pixel sampling to server-only searchAndSampleSentinelCog().
 *   - Emit Tier-1 EvidenceItem ONLY when measured pixels were sampled.
 *   - Fail closed (indexComputed: false, evidence: []) on occlusion or outage.
 *
 * ARCHITECTURE ROLE:
 *   Registered in tools/registry.ts as "stac_sentinel_ndvi". Server-only
 *   execution surface (never imported by client React components).
 *
 * KEY ELEMENTS:
 *   - StacSentinelNdviInput / StacSentinelNdviOutput
 *   - createStacSentinelNdviTool(deps?)
 *   - stacSentinelNdviTool (back-compat default instance)
 *
 * DEPENDENCIES:
 *   - ../types
 *   - ../../services/earthObservation/ndviService (validateSpectralSampleQuery)
 *   - ../../services/earthObservation/sentinelCogSampler (searchAndSampleSentinelCog)
 *
 * DATA FLOW:
 *   Input:  { bbox? | center+bufferMeters?, daysLookback?, maxCloudCover? }
 *   Output: ToolResult with real measured NDVI/NDWI/NBR stats or fail-closed status
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial metadata tool.
 *   - 2026-11-07: Removed heuristic NDVI approximation.
 *   - 2026-12-26 (Beyond Limits Cycle 3): Upgraded to real zero-cost Sentinel-2
 *     L2A COG pixel sampling (NDVI, NDWI, NBR + SCL cloud masking), added
 *     createStacSentinelNdviTool(deps) factory and optional center/bufferMeters.
 *   - 2026-12-31: Mirrored optional degradedBands telemetry on StacSentinelNdviOutput.
 *
 * AI AGENT NOTES:
 *   - Never synthesize NDVI/NDWI/NBR numbers when validPixels === 0 or reads fail.
 *   - Keep direct COG hosts declared in tool.egress and inventoried in
 *     docs/engineering/domains/agent-core.md (do NOT add to /api/proxy allowlist).
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import type { SclQualitySummary, SpectralIndexStats } from '../../types/earthObservation';
import { validateSpectralSampleQuery } from '../../services/earthObservation/ndviService';
import { searchAndSampleSentinelCog } from '../../services/earthObservation/sentinelCogSampler';
import { MAX_RESPONSE_BYTES } from './boundedFetch';

export interface StacSentinelNdviInput {
  bbox?: [number, number, number, number];
  center?: LngLat;
  bufferMeters?: number;
  daysLookback?: number;
  maxCloudCover?: number;
}

export interface StacSentinelNdviOutput {
  status: 'measured' | 'cloud_masked' | 'no_clear_scene' | 'upstream_unavailable';
  sceneId: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  indexComputed: boolean;
  indexUnavailableReason?: string;
  ndvi: SpectralIndexStats | null;
  ndwi: SpectralIndexStats | null;
  nbr: SpectralIndexStats | null;
  scl: SclQualitySummary | null;
  degradedBands?: Array<'green' | 'swir22'>;
  radiometricOffsetApplied?: number;
  projEpsg?: number;
  assetUrls: {
    redBand?: string;
    nirBand?: string;
    greenBand?: string;
    swir22Band?: string;
    sclBand?: string;
  };
}

export function createStacSentinelNdviTool(
  deps?: Partial<AgentEngineDeps>,
): CapeWiseTool<StacSentinelNdviInput> {
  return {
    name: 'stac_sentinel_ndvi',
    description:
      'Sample real Sentinel-2 L2A Cloud Optimized GeoTIFF pixels via Element84 STAC to compute measured NDVI, NDWI, and NBR with SCL cloud/shadow masking over a bbox or center + bufferMeters.',
    inputSchema: {
      type: 'object',
      properties: {
        bbox: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: 'Optional [minLng, minLat, maxLng, maxLat] in EPSG:4326',
        },
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: 'Optional [lng, lat] center when bbox is omitted',
        },
        bufferMeters: {
          type: 'number',
          default: 40,
          description: 'Sampling buffer radius around center in meters (15-250, default 40)',
        },
        daysLookback: {
          type: 'number',
          default: 60,
          description: 'Days to look back for clear Sentinel-2 scenes (default 60)',
        },
        maxCloudCover: {
          type: 'number',
          default: 25,
          description: 'Maximum scene cloud cover percent (0-100, default 25)',
        },
      },
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [
      'earth-search.aws.element84.com',
      'planetarycomputer.microsoft.com',
      'sentinel-cogs.s3.us-west-2.amazonaws.com',
      'ai4edataeuwest.blob.core.windows.net',
    ],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      const rawDaysLookback = input.daysLookback ?? 60;
      if (typeof rawDaysLookback !== 'number' || !Number.isFinite(rawDaysLookback)) {
        throw new Error('daysLookback must be a finite number');
      }
      const clampedDaysLookback = Math.min(365, Math.max(1, Math.floor(rawDaysLookback)));
      const queryInput: Record<string, unknown> = {
        daysLookback: clampedDaysLookback,
        maxCloudCover: input.maxCloudCover ?? 25,
      };
      if (input.bbox && input.bbox.length === 4) {
        queryInput.bbox = input.bbox;
      } else if (input.center && input.center.length === 2) {
        queryInput.lng = input.center[0];
        queryInput.lat = input.center[1];
        queryInput.bufferMeters = input.bufferMeters ?? 40;
      } else {
        throw new Error('Provide either bbox [minLng,minLat,maxLng,maxLat] or center [lng,lat]');
      }

      const validated = validateSpectralSampleQuery(queryInput);
      const sampled = await searchAndSampleSentinelCog(validated, {
        fetchImpl: deps?.fetch,
        now: deps?.now,
        signal: ctx.signal,
        maxResponseBytes: MAX_RESPONSE_BYTES,
        singleWindowOnly: true,
        throwOnStacError: true,
      });

      const output: StacSentinelNdviOutput = {
        status: sampled.status,
        sceneId: sampled.sceneId ?? '',
        acquisitionDate: sampled.acquisitionDate ?? '',
        cloudCoverPercent: sampled.cloudCoverPercent ?? 0,
        indexComputed: sampled.indexComputed,
        indexUnavailableReason: sampled.indexUnavailableReason,
        ndvi: sampled.ndvi,
        ndwi: sampled.ndwi,
        nbr: sampled.nbr,
        scl: sampled.scl,
        ...(sampled.degradedBands && sampled.degradedBands.length > 0
          ? { degradedBands: sampled.degradedBands }
          : {}),
        radiometricOffsetApplied: sampled.radiometricOffsetApplied,
        projEpsg: sampled.projEpsg,
        assetUrls: {
          redBand: sampled.provenance.assetUrls.red,
          nirBand: sampled.provenance.assetUrls.nir,
          greenBand: sampled.provenance.assetUrls.green,
          swir22Band: sampled.provenance.assetUrls.swir22,
          sclBand: sampled.provenance.assetUrls.scl,
        },
      };

      if (!sampled.indexComputed || !sampled.ndvi) {
        return {
          content: [
            { type: 'json', data: output },
            {
              type: 'text',
              text: sampled.indexUnavailableReason ?? 'Measured Sentinel-2 spectral indices are unavailable for this area.',
            },
          ],
          evidence: [],
        };
      }

      const ndviStr = `${sampled.ndvi.mean >= 0 ? '+' : ''}${sampled.ndvi.mean.toFixed(3)}`;
      const ndwiStr = sampled.ndwi ? `${sampled.ndwi.mean >= 0 ? '+' : ''}${sampled.ndwi.mean.toFixed(3)}` : 'n/a';
      const nbrStr = sampled.nbr ? `${sampled.nbr.mean >= 0 ? '+' : ''}${sampled.nbr.mean.toFixed(3)}` : 'n/a';
      const validRatio = sampled.scl ? `${sampled.scl.validPixels}/${sampled.scl.totalPixels}` : `${sampled.ndvi.validPixels}`;
      const isMarginalCloud = (sampled.cloudCoverPercent ?? 0) > 15;

      const summary =
        `Sentinel-2 L2A (${sampled.sceneId}, ${(sampled.acquisitionDate ?? '').slice(0, 10)}, cloud ${(sampled.cloudCoverPercent ?? 0).toFixed(1)}%): ` +
        `measured NDVI=${ndviStr}, NDWI=${ndwiStr}, NBR=${nbrStr} (${validRatio} clear SCL pixels).`;

      const assertions = [summary];
      if (isMarginalCloud) {
        assertions.push('[cloud-degraded] Marginal scene cloud cover (>15%) over observation sector');
      }
      if (sampled.degradedBands && sampled.degradedBands.length > 0) {
        assertions.push(
          `[band-degraded] Optional band read failed (${sampled.degradedBands.join(', ')})`,
        );
      }

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:sentinel2:${sampled.sceneId}`,
        source: 'stac-sentinel2',
        sourceUrl: 'https://earth-search.aws.element84.com/v1',
        toolName: 'stac_sentinel_ndvi',
        capturedAt: sampled.provenance.retrievedAt,
        geometryType: 'polygon',
        confidence: isMarginalCloud ? 'medium' : 'high',
        tier: 1,
        assertions,
      };

      return {
        content: [
          { type: 'json', data: output },
          { type: 'text', text: summary },
        ],
        evidence: [evidence],
      };
    },
  };
}

export const stacSentinelNdviTool = createStacSentinelNdviTool();
