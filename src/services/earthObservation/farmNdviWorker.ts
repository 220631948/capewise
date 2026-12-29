/**
 * ============================================================
 * FILE: src/services/earthObservation/farmNdviWorker.ts
 * PURPOSE:
 *   Background Earth Observation worker that queries NdviStacService
 *   and TiTiler COG statistics across 3-year seasonal windows (12 quarters)
 *   to compute multi-season Sentinel-2 NDVI crop vigor metrics per farm polygon.
 *
 * RESPONSIBILITIES:
 *   - Build 12 quarterly seasonal windows over the trailing 3 years
 *   - Query NdviStacService for low-cloud Sentinel-2 L2A scenes per farm bbox
 *   - Query TiTiler /cog/statistics when TITILER_URL is configured to extract
 *     mean, min, and max NDVI over the farm polygon
 *   - Fail closed when STAC or TiTiler is offline or unconfigured (never fabricate
 *     satellite NDVI measurements)
 *
 * ARCHITECTURE ROLE:
 *   Server-side Earth Observation worker consumed by agricultureRoutes.ts and
 *   cached per farm PRCL_KEY.
 *
 * KEY ELEMENTS:
 *   - FarmNdviWorker
 *   - buildThreeYearSeasonalWindows()
 *   - classifyNdviTrend()
 *
 * DEPENDENCIES:
 *   - @/services/earthObservation/ndviService (NdviStacService, validateNdviAssetUrl)
 *   - @/services/agriculture/types (FarmNdviSeasonPoint, FarmNdviSeriesResult)
 * ============================================================
 */

import {
  NdviStacService,
  validateNdviAssetUrl,
} from '@/services/earthObservation/ndviService';
import type {
  FarmNdviSeasonPoint,
  FarmNdviSeriesResult,
} from '@/services/agriculture/types';

export interface SeasonalWindow {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  seasonLabel: string;
  dateRange: string; // YYYY-MM-DD/YYYY-MM-DD
}

export interface FarmNdviWorkerOptions {
  stacService?: NdviStacService;
  titilerUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  maxCloudCover?: number;
  cacheTtlMs?: number;
}

const SEASON_NAMES: Record<1 | 2 | 3 | 4, string> = {
  1: 'Summer',
  2: 'Autumn',
  3: 'Winter',
  4: 'Spring',
};

const QUARTER_DATES: Record<1 | 2 | 3 | 4, [string, string]> = {
  1: ['01-01', '03-31'],
  2: ['04-01', '06-30'],
  3: ['07-01', '09-30'],
  4: ['10-01', '12-31'],
};

const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const TITILER_STATS_TIMEOUT_MS = 5_000;

export function buildThreeYearSeasonalWindows(referenceDate: Date = new Date()): SeasonalWindow[] {
  const refYear = referenceDate.getUTCFullYear();
  const refQuarter = (Math.floor(referenceDate.getUTCMonth() / 3) + 1) as 1 | 2 | 3 | 4;
  const windows: SeasonalWindow[] = [];

  let year = refYear;
  let quarter: 1 | 2 | 3 | 4 = refQuarter;
  for (let i = 0; i < 12; i++) {
    const [startMd, endMd] = QUARTER_DATES[quarter];
    windows.push({
      year,
      quarter,
      seasonLabel: `${year} Q${quarter} (${SEASON_NAMES[quarter]})`,
      dateRange: `${year}-${startMd}/${year}-${endMd}`,
    });
    if (quarter === 1) {
      quarter = 4;
      year -= 1;
    } else {
      quarter = (quarter - 1) as 1 | 2 | 3 | 4;
    }
  }

  return windows.reverse();
}

export function classifyNdviTrend(points: readonly FarmNdviSeasonPoint[]): FarmNdviSeriesResult['trend'] {
  const valid = points
    .map((p) => p.meanNdvi)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  if (valid.length < 2) return 'unavailable';

  const midpoint = Math.floor(valid.length / 2);
  const firstHalf = valid.slice(0, midpoint);
  const secondHalf = valid.slice(midpoint);
  const avgFirst = firstHalf.reduce((sum, v) => sum + v, 0) / firstHalf.length;
  const avgSecond = secondHalf.reduce((sum, v) => sum + v, 0) / secondHalf.length;
  const delta = avgSecond - avgFirst;

  if (delta >= 0.03) return 'improving';
  if (delta <= -0.03) return 'declining';
  return 'stable';
}

function clampNdvi(value: unknown): number | null {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < -1 || num > 1) return null;
  return Number(num.toFixed(3));
}

export class FarmNdviWorker {
  private readonly stacService: NdviStacService;
  private readonly titilerUrl: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly maxCloudCover: number;
  private readonly cacheTtlMs: number;
  private readonly cache = new Map<string, { expiresAt: number; result: FarmNdviSeriesResult }>();

  public constructor(options: FarmNdviWorkerOptions = {}) {
    this.stacService = options.stacService ?? new NdviStacService();
    this.titilerUrl = options.titilerUrl ?? process.env.TITILER_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.maxCloudCover = options.maxCloudCover ?? 20;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  }

  private async fetchTitilerStats(
    assetUrl: string,
    bbox: [number, number, number, number],
  ): Promise<{ mean: number; min: number | null; max: number | null } | null> {
    if (!this.titilerUrl) return null;
    const safeAsset = validateNdviAssetUrl(assetUrl);
    const target = new URL(`${this.titilerUrl.replace(/\/$/, '')}/cog/statistics`);
    target.searchParams.set('url', safeAsset);
    target.searchParams.set('expression', '(B08-B04)/(B08+B04)');
    target.searchParams.set('bbox', bbox.join(','));

    try {
      const response = await this.fetchImpl(target, {
        signal: AbortSignal.timeout(TITILER_STATS_TIMEOUT_MS),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as Record<string, Record<string, unknown>>;
      const stats = body.b1 ?? body['(B08-B04)/(B08+B04)'] ?? Object.values(body)[0];
      if (!stats || typeof stats !== 'object') return null;

      const mean = clampNdvi(stats.mean);
      if (mean === null) return null;
      return {
        mean,
        min: clampNdvi(stats.min),
        max: clampNdvi(stats.max),
      };
    } catch {
      return null;
    }
  }

  public async computeThreeYearSeries(
    prclKey: string,
    bbox: [number, number, number, number],
    options: { forceRefresh?: boolean } = {},
  ): Promise<FarmNdviSeriesResult> {
    const nowDate = this.now();
    const cached = this.cache.get(prclKey);
    if (!options.forceRefresh && cached && cached.expiresAt > nowDate.getTime()) {
      return cached.result;
    }

    const windows = buildThreeYearSeasonalWindows(nowDate);
    const points: FarmNdviSeasonPoint[] = [];
    let stacFailedCount = 0;

    for (const win of windows) {
      try {
        const scenes = await this.stacService.searchScenes({
          bbox,
          date: win.dateRange,
          maxCloudCover: this.maxCloudCover,
          expression: '(B08-B04)/(B08+B04)',
        });

        const bestScene = scenes.sort((a, b) => a.cloudCoverPercent - b.cloudCoverPercent)[0];
        if (!bestScene) {
          points.push({
            seasonLabel: win.seasonLabel,
            year: win.year,
            quarter: win.quarter,
            meanNdvi: null,
            minNdvi: null,
            maxNdvi: null,
            cloudCoverPercent: null,
            sceneId: null,
            acquisitionDate: null,
            dataAvailability: 'unavailable',
          });
          continue;
        }

        const stats = await this.fetchTitilerStats(bestScene.assets.nir, bbox);
        points.push({
          seasonLabel: win.seasonLabel,
          year: win.year,
          quarter: win.quarter,
          meanNdvi: stats?.mean ?? null,
          minNdvi: stats?.min ?? null,
          maxNdvi: stats?.max ?? null,
          cloudCoverPercent: bestScene.cloudCoverPercent,
          sceneId: bestScene.id,
          acquisitionDate: bestScene.acquisitionDate,
          dataAvailability: stats ? 'available' : 'unavailable',
        });
      } catch {
        stacFailedCount += 1;
        points.push({
          seasonLabel: win.seasonLabel,
          year: win.year,
          quarter: win.quarter,
          meanNdvi: null,
          minNdvi: null,
          maxNdvi: null,
          cloudCoverPercent: null,
          sceneId: null,
          acquisitionDate: null,
          dataAvailability: 'unavailable',
        });
      }
    }

    const availablePoints = points.filter(
      (p) => p.dataAvailability === 'available' && p.meanNdvi !== null,
    );
    const averageNdvi =
      availablePoints.length > 0
        ? Number(
            (
              availablePoints.reduce((sum, p) => sum + (p.meanNdvi ?? 0), 0) /
              availablePoints.length
            ).toFixed(3),
          )
        : null;

    let dataAvailability: FarmNdviSeriesResult['dataAvailability'] = 'unavailable';
    let unavailableReason: string | undefined;

    if (availablePoints.length === points.length) {
      dataAvailability = 'available';
    } else if (availablePoints.length > 0) {
      dataAvailability = 'partial';
    } else if (!this.titilerUrl) {
      unavailableReason =
        'TiTiler COG statistics service is not configured; Sentinel-2 NDVI values remain fail-closed until configured.';
    } else if (stacFailedCount === points.length) {
      unavailableReason =
        'Sentinel-2 STAC catalog is temporarily unreachable; multi-season NDVI metrics are unavailable.';
    } else {
      unavailableReason =
        'No cloud-free Sentinel-2 scenes with computable NDVI statistics were available for this 3-year window.';
    }

    const result: FarmNdviSeriesResult = {
      prclKey,
      yearsCovered: 3,
      points,
      averageNdvi,
      trend: classifyNdviTrend(points),
      dataAvailability,
      ...(unavailableReason ? { unavailableReason } : {}),
      provenance: {
        provider: 'Element84 Earth Search + TiTiler COG',
        collection: 'sentinel-2-l2a',
        attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        computedAt: nowDate.toISOString(),
        titilerConfigured: Boolean(this.titilerUrl),
      },
    };

    this.cache.set(prclKey, {
      expiresAt: nowDate.getTime() + this.cacheTtlMs,
      result,
    });

    return result;
  }
}
