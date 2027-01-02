/**
 * ============================================================
 * FILE: src/services/geospatialProviders/SeasonalSpectralDeltaProvider.ts
 * PURPOSE:
 *   GeospatialProviderRegistry adapter for Copernicus Sentinel-2 L2A seasonal
 *   spectral delta calculations (recent 60d vs 180d-prior 60d window).
 *   Runs both STAC COG lookups concurrently with Promise.allSettled, caches
 *   results in a bounded coordinate-keyed TTL cache, and surfaces explicit
 *   three-state ('measured' | 'partial' | 'unavailable') spectral status.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 finite coordinates and reject Null-Island [0, 0]
 *   - Execute recent and prior STAC COG sampling in parallel via Promise.allSettled
 *   - Cache coordinate lookups in a bounded LRU+TTL map (default 256 entries, 15m TTL)
 *   - Classify two-period deltas as 'measured', single-period as 'partial' with
 *     explicit missing-window reason, and zero-period as 'unavailable'
 *   - Accept sampleCog via dependency injection so this module stays free of
 *     runtime geotiff / sentinelCogSampler imports (browser-bundle safe)
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry on server and MCP runtimes via
 *   registerServerGeospatialProviders().
 * ============================================================
 */

import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata,
  ProviderHealthStatus,
} from '@/types/geospatialProvider';
import type {
  SpectralSampleQueryInput,
  SpectralSampleResult,
} from '@/types/earthObservation';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import type { SeasonalSpectralDelta } from '@/services/PropertySpatialContextService';
import {
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata,
} from './providerLayerHelpers';

export const SEASONAL_SPECTRAL_DELTA_PROVIDER_ID = 'seasonal-spectral-delta-provider';

const ATTRIBUTION = 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling';
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 256;
const DAYS_LOOKBACK = 60;
const MAX_CLOUD_COVER = 25;
const PRIOR_OFFSET_MS = 180 * 24 * 3600 * 1000;
export const DEFAULT_SEASONAL_DEADLINE_MS = 18_000;

export type SeasonalSpectralCogSampler = (
  input: SpectralSampleQueryInput,
  deps?: { now?: () => Date; signal?: AbortSignal; timeoutMs?: number },
) => Promise<SpectralSampleResult>;

export interface SeasonalSpectralDeltaProviderOptions {
  sampleCog: SeasonalSpectralCogSampler;
  ttlMs?: number;
  maxEntries?: number;
  now?: () => Date;
}

interface CacheEntry {
  value: SeasonalSpectralDelta;
  expiresAtMs: number;
}

function roundDelta(a: number | null, b: number | null): number | null {
  return a !== null && b !== null ? Number((a - b).toFixed(4)) : null;
}

function makeCoordinateCacheKey(lon: number, lat: number): string {
  const normLon = Math.abs(lon) < 1e-12 ? 0 : lon;
  const normLat = Math.abs(lat) < 1e-12 ? 0 : lat;
  return `${normLon.toFixed(4)},${normLat.toFixed(4)}`;
}

function extractSettledFailureReason(
  settled: PromiseSettledResult<SpectralSampleResult>,
  fallback: string,
): string {
  if (settled.status === 'rejected') {
    const err = settled.reason;
    return err instanceof Error && err.message.trim().length > 0
      ? err.message.trim()
      : fallback;
  }
  const reason = settled.value.indexUnavailableReason;
  return typeof reason === 'string' && reason.trim().length > 0
    ? reason.trim()
    : fallback;
}

export class SeasonalSpectralDeltaProvider implements GeospatialDataProvider {
  public readonly id = SEASONAL_SPECTRAL_DELTA_PROVIDER_ID;
  public readonly name = 'Sentinel-2 Seasonal Spectral Delta';
  public readonly sourceType = 'stac_sentinel' as const;
  public readonly description =
    'Parallel two-window Sentinel-2 L2A STAC COG sampler computing 180-day seasonal NDVI, NDWI, and NBR deltas.';
  public readonly defaultAttribution = ATTRIBUTION;

  private readonly sampleCog: SeasonalSpectralCogSampler;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly nowFn: () => Date;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: SeasonalSpectralDeltaProviderOptions) {
    this.sampleCog = options.sampleCog;
    this.ttlMs =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_TTL_MS;
    this.maxEntries =
      typeof options.maxEntries === 'number' &&
      Number.isFinite(options.maxEntries) &&
      options.maxEntries >= 1
        ? Math.floor(options.maxEntries)
        : DEFAULT_MAX_CACHE_ENTRIES;
    this.nowFn = options.now ?? (() => new Date());
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  private getCached(key: string, nowMs: number): SeasonalSpectralDelta | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.cache.delete(key);
      return null;
    }
    // Promote on LRU read
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  private setCached(key: string, value: SeasonalSpectralDelta, nowMs: number): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }
    this.cache.set(key, { value, expiresAtMs: nowMs + this.ttlMs });
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  public async getSeasonalSpectralDelta(
    lon: number,
    lat: number,
    options?: { now?: () => Date; bypassCache?: boolean; signal?: AbortSignal; deadlineMs?: number },
  ): Promise<SeasonalSpectralDelta> {
    if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
      return {
        status: 'unavailable',
        recentNdvi: null,
        recentNdwi: null,
        recentNbr: null,
        recentSceneDate: null,
        priorNdvi: null,
        priorNdwi: null,
        priorNbr: null,
        priorSceneDate: null,
        ndviDelta: null,
        ndwiDelta: null,
        nbrDelta: null,
        attribution: ATTRIBUTION,
        unavailableReason: 'invalid_coordinates',
      };
    }

    const nowDate = (options?.now ?? this.nowFn)();
    const nowMs = nowDate.getTime();
    const cacheKey = makeCoordinateCacheKey(lon, lat);

    if (!options?.bypassCache) {
      const cached = this.getCached(cacheKey, nowMs);
      if (cached) {
        return cached;
      }
    }

    const dLat = 40 / 111_320;
    const dLng = 40 / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    const bbox: [number, number, number, number] = [
      lon - dLng,
      lat - dLat,
      lon + dLng,
      lat + dLat,
    ];

    const priorDate = new Date(nowMs - PRIOR_OFFSET_MS);
    const seasonalDeadlineMs =
      typeof options?.deadlineMs === 'number' &&
      Number.isFinite(options.deadlineMs) &&
      options.deadlineMs > 0
        ? options.deadlineMs
        : DEFAULT_SEASONAL_DEADLINE_MS;
    const seasonalStartMs = Date.now();
    const remainingMs = () => Math.max(0, seasonalDeadlineMs - (Date.now() - seasonalStartMs));
    const signalOpt = options?.signal ? { signal: options.signal } : {};

    const [recentSettled, priorSettled] = await Promise.allSettled([
      this.sampleCog(
        { bbox, daysLookback: DAYS_LOOKBACK, maxCloudCover: MAX_CLOUD_COVER },
        { now: () => nowDate, ...signalOpt, timeoutMs: remainingMs() },
      ),
      this.sampleCog(
        { bbox, daysLookback: DAYS_LOOKBACK, maxCloudCover: MAX_CLOUD_COVER },
        { now: () => priorDate, ...signalOpt, timeoutMs: remainingMs() },
      ),
    ]);

    const recent = recentSettled.status === 'fulfilled' ? recentSettled.value : null;
    const prior = priorSettled.status === 'fulfilled' ? priorSettled.value : null;

    const recentNdvi = recent?.indexComputed ? recent.ndvi?.mean ?? null : null;
    const priorNdvi = prior?.indexComputed ? prior.ndvi?.mean ?? null : null;
    const recentNdwi = recent?.indexComputed ? recent.ndwi?.mean ?? null : null;
    const priorNdwi = prior?.indexComputed ? prior.ndwi?.mean ?? null : null;
    const recentNbr = recent?.indexComputed ? recent.nbr?.mean ?? null : null;
    const priorNbr = prior?.indexComputed ? prior.nbr?.mean ?? null : null;

    const hasRecent = recentNdvi !== null;
    const hasPrior = priorNdvi !== null;

    let status: SeasonalSpectralDelta['status'];
    let unavailableReason: string | null;

    if (hasRecent && hasPrior) {
      status = 'measured';
      unavailableReason = null;
    } else if (hasRecent && !hasPrior) {
      status = 'partial';
      const detail = extractSettledFailureReason(
        priorSettled,
        'no clear Sentinel-2 scene available',
      );
      unavailableReason = `Prior 180-day seasonal window unavailable (${detail}).`;
    } else if (!hasRecent && hasPrior) {
      status = 'partial';
      const detail = extractSettledFailureReason(
        recentSettled,
        'no clear Sentinel-2 scene available',
      );
      unavailableReason = `Recent 60-day seasonal window unavailable (${detail}).`;
    } else {
      status = 'unavailable';
      const recentReason = extractSettledFailureReason(
        recentSettled,
        'No clear Sentinel-2 pixels available for seasonal comparison.',
      );
      unavailableReason = recentReason;
    }

    const result: SeasonalSpectralDelta = {
      status,
      recentNdvi,
      recentNdwi,
      recentNbr,
      recentSceneDate: recent?.acquisitionDate ?? null,
      priorNdvi,
      priorNdwi,
      priorNbr,
      priorSceneDate: prior?.acquisitionDate ?? null,
      ndviDelta: roundDelta(recentNdvi, priorNdvi),
      ndwiDelta: roundDelta(recentNdwi, priorNdwi),
      nbrDelta: roundDelta(recentNbr, priorNbr),
      attribution: ATTRIBUTION,
      unavailableReason,
    };

    if (!options?.bypassCache && !options?.signal?.aborted) {
      this.setCached(cacheKey, result, nowMs);
    }

    return result;
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    return {
      status: 'ready',
      message: 'Sentinel-2 Seasonal Spectral Delta provider configured',
      lastChecked: new Date().toISOString(),
    };
  }

  public async discoverLayers(
    query?: string,
    category?: string,
  ): Promise<DiscoveredGeospatialLayer[]> {
    const layers: DiscoveredGeospatialLayer[] = [
      {
        id: 'sentinel2-seasonal-spectral-delta',
        title: 'Sentinel-2 Seasonal Spectral Delta (180-day NDVI/NDWI/NBR)',
        description:
          'Two-period Sentinel-2 L2A COG spectral comparison measuring vegetation, water, and burn-ratio deltas.',
        providerId: this.id,
        source: this.sourceType,
        provenance: 'derived_layer',
        category: 'Earth Observation',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: true,
        metadata: {
          id: 'sentinel2-seasonal-spectral-delta',
          title: 'Sentinel-2 Seasonal Spectral Delta (180-day NDVI/NDWI/NBR)',
          description:
            'Two-period Sentinel-2 L2A COG spectral comparison measuring vegetation, water, and burn-ratio deltas.',
          source: this.sourceType,
          provenance: 'derived_layer',
          attribution: ATTRIBUTION,
          license: 'Copernicus Open Access / CC BY 4.0',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'City of Cape Town & Western Cape',
          tags: ['sentinel-2', 'ndvi', 'ndwi', 'nbr', 'seasonal', 'stac'],
        },
      },
    ];
    return filterDiscoveredLayers(layers, query, category);
  }

  public async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }
}
