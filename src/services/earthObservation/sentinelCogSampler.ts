/**
 * ============================================================
 * FILE: src/services/earthObservation/sentinelCogSampler.ts
 * PURPOSE:
 *   SERVER-ONLY pure-Node HTTP Range Cloud Optimized GeoTIFF (COG) pixel
 *   sampler for Sentinel-2 L2A scenes (B04 Red, B08 NIR, B03 Green, B12 SWIR22,
 *   SCL Scene Classification Layer). Computes real measured NDVI, NDWI, and
 *   NBR statistics with SCL cloud/shadow exclusion and dynamic raster:bands
 *   radiometric calibration — zero TiTiler container, zero native binaries.
 *
 * RESPONSIBILITIES:
 *   - Gate every COG asset URL through validateNdviAssetUrl() before fetching.
 *   - Bridge injected fetchImpl via geotiff BaseClient (never use geotiff Pool).
 *   - Always close opened GeoTIFF handles in finally blocks.
 *   - Calibrate uint16 DN values with dynamic STAC raster:bands scale/offset/nodata.
 *   - Align 10m bands evenly to 20m SCL/B12 grids and mask cloud/defect SCL classes.
 *   - Fail closed (indexComputed: false) when occluded, missing, or unreachable.
 *   - Provide createCogReflectanceSampler() for server.ts /api/context/earth-observation.
 *
 * ARCHITECTURE ROLE:
 *   STRICTLY SERVER-ONLY module. Never import from React components, pages,
 *   ndviService.ts, or StacSentinelProvider.ts (verified by dist/assets scan).
 *
 * KEY ELEMENTS:
 *   - calibrateReflectance()
 *   - buildLookbackWindows()
 *   - sampleSentinelCogParcel()
 *   - searchAndSampleSentinelCog()
 *   - createCogReflectanceSampler()
 *   - clearSentinelCogCache()
 *
 * DEPENDENCIES:
 *   - geotiff (fromCustomClient, BaseClient, BaseResponse — MIT pure JS/TS)
 *   - ./utmProjection
 *   - ./ndviService (validateNdviAssetUrl)
 *   - ../../types/earthObservation
 *
 * DATA FLOW:
 *   Input: validated EPSG:4326 bbox + STAC scene metadata (or query parameters)
 *   Output: SpectralSampleResult with measured NDVI/NDWI/NBR stats & provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (real zero-cost COG engine).
 *   - 2026-12-31: Added shared wall-clock deadline budgets, refcounted in-flight cancellation
 *     with deterministic AbortSignal listener cleanup, optional green/swir22 degradation telemetry
 *     (skipping cache on partial optional band failure), and deduplicated lookback windows.
 *
 * AI AGENT NOTES:
 *   - Never instantiate geotiff Pool (breaks monolithic CJS dist/server.cjs).
 *   - Never synthesize fallback index numbers when validPixels === 0 or reads fail.
 * ============================================================
 */

import { BaseClient, BaseResponse, fromCustomClient } from 'geotiff';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import type {
  Bbox,
  EarthObservationProvenance,
  RasterBandCalibration,
  SclQualitySummary,
  SpectralIndexStats,
  SpectralSampleQueryInput,
  SpectralSampleResult,
} from '../../types/earthObservation';
import { validateNdviAssetUrl } from './ndviService';
import {
  bbox4326ToUtm,
  parseUtmEpsg,
  utmBboxToPixelWindow,
} from './utmProjection';
import type { StacSceneSummary } from '../geospatialProviders/StacSentinelProvider';

const STAC_SEARCH_ENDPOINT = 'https://earth-search.aws.element84.com/v1/search';
const ATTRIBUTION = 'Copernicus Sentinel-2 (ESA) via Element84 STAC';
const DEFAULT_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;
const MAX_10M_WINDOW = 64;
const MAX_20M_WINDOW = 32;

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const message = typeof reason === 'string' && reason.length > 0 ? reason : 'aborted';
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

interface DeadlineBudget {
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  remainingMs(): number;
  isExpired(): boolean;
  isCallerAborted(): boolean;
  dispose(): void;
}

function createDeadlineBudget(timeoutMs: number, parentSignal?: AbortSignal): DeadlineBudget {
  const boundedTimeoutMs = Math.max(0, timeoutMs);
  const deadlineAt = Date.now() + boundedTimeoutMs;
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? createAbortError('aborted'));
  };

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason ?? createAbortError('aborted'));
  } else if (boundedTimeoutMs === 0) {
    timedOut = true;
    controller.abort(createAbortError('timeout'));
  } else {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(createAbortError('timeout'));
    }, boundedTimeoutMs);
    if (parentSignal) {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    deadlineAt,
    remainingMs(): number {
      return Math.max(0, deadlineAt - Date.now());
    },
    isExpired(): boolean {
      return timedOut || Date.now() >= deadlineAt;
    },
    isCallerAborted(): boolean {
      return Boolean(parentSignal?.aborted);
    },
    dispose(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

/**
 * Builds a deduplicated, strictly monotonic list of STAC lookback windows in days.
 */
export function buildLookbackWindows(daysLookback: number, singleWindowOnly = false): number[] {
  const primary = Number.isFinite(daysLookback) ? Math.max(1, Math.floor(daysLookback)) : 60;
  if (singleWindowOnly || primary >= 120) {
    return [primary];
  }
  return [primary, 120];
}

// Clear-sky Sentinel-2 SCL classes used in spectral means.
// Class 2 (Dark Area / Shadow) is tracked separately in darkShadowPixels and excluded.
const VALID_SCL_CLASSES = new Set<number>([4, 5, 6, 7]);
const CLOUD_OR_DEFECT_SCL_CLASSES = new Set<number>([0, 1, 3, 8, 9, 10, 11]);

export interface CogSceneInput {
  id: string;
  acquisitionDate: string;
  cloudCoverPercent: number;
  projEpsg?: number | null;
  processingBaseline?: string | null;
  assets: {
    red?: string;
    nir?: string;
    green?: string;
    swir22?: string;
    scl?: string;
  };
  rasterBands?: {
    red?: RasterBandCalibration;
    nir?: RasterBandCalibration;
    green?: RasterBandCalibration;
    swir22?: RasterBandCalibration;
    scl?: RasterBandCalibration;
  };
}

export interface BandWindowData {
  data: ArrayLike<number>;
  width: number;
  height: number;
  origin: [number, number];
  resolution: [number, number];
  epsg: number;
  imageWidth: number;
  imageHeight: number;
}

export type BandWindowReader = (
  url: string,
  bbox: Bbox,
  options: { alignTo: number; maxWindowDim: number; projEpsg: number | null; signal?: AbortSignal },
) => Promise<BandWindowData | null>;

export interface SentinelCogDeps {
  fetchImpl?: typeof fetch;
  readBandWindow?: BandWindowReader;
  now?: () => Date;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxResponseBytes?: number;
  singleWindowOnly?: boolean;
  throwOnStacError?: boolean;
}

class FetchBaseResponse extends BaseResponse {
  private readonly res: Response;

  public constructor(res: Response) {
    super();
    this.res = res;
  }

  public override get status(): number {
    return this.res.status;
  }

  public override getHeader(name: string): string | undefined {
    return this.res.headers.get(name) ?? undefined;
  }

  public override async getData(): Promise<ArrayBuffer> {
    return this.res.arrayBuffer();
  }
}

class InjectFetchClient extends BaseClient {
  private readonly fetchImpl: typeof fetch;

  public constructor(url: string, fetchImpl: typeof fetch) {
    super(url);
    this.fetchImpl = fetchImpl;
  }

  public override async request(options: RequestInit = {}): Promise<BaseResponse> {
    const res = await this.fetchImpl(this.url, { ...options, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`COG HTTP redirect blocked (status ${res.status})`);
    }
    return new FetchBaseResponse(res);
  }
}

/**
 * Calibrates a raw Sentinel-2 DN pixel into surface reflectance clamped to [0, 1].
 * Returns null for nodata or non-finite values.
 */
export function calibrateReflectance(
  dn: number,
  cal: RasterBandCalibration,
): number | null {
  const nodata = cal.nodata ?? 0;
  const scale = cal.scale ?? 0.0001;
  const offset = cal.offset ?? 0;
  if (!Number.isFinite(dn) || dn === nodata) return null;
  const refl = dn * scale + offset;
  if (!Number.isFinite(refl)) return null;
  return Math.max(0, Math.min(1, refl));
}

function defaultOffsetForBaseline(baseline: string | null | undefined): number {
  if (!baseline) return -0.1;
  const num = Number.parseFloat(baseline);
  if (Number.isFinite(num) && num < 4.0) return 0;
  return -0.1;
}

function computeStats(values: number[]): SpectralIndexStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
  const quantile = (q: number) => {
    const idx = (sorted.length - 1) * q;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  };

  return {
    mean: round4(sum / sorted.length),
    min: round4(sorted[0]),
    max: round4(sorted[sorted.length - 1]),
    p25: round4(quantile(0.25)),
    p75: round4(quantile(0.75)),
    validPixels: sorted.length,
  };
}

function safeNormalizedDiff(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  const denom = a + b;
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-6) return null;
  const val = (a - b) / denom;
  if (!Number.isFinite(val)) return null;
  return Math.max(-1, Math.min(1, val));
}

function buildDefaultReader(fetchImpl: typeof fetch): BandWindowReader {
  return async (rawUrl, bbox, options) => {
    const safeUrl = validateNdviAssetUrl(rawUrl);
    const client = new InjectFetchClient(safeUrl, fetchImpl);
    const tiff = await fromCustomClient(client, { allowFullFile: false }, options.signal);
    try {
      const image = await tiff.getImage(0);
      const imageWidth = image.getWidth();
      const imageHeight = image.getHeight();
      const originRaw = image.getOrigin();
      const resRaw = image.getResolution();
      const geoKeys = image.getGeoKeys() as { ProjectedCSTypeGeoKey?: number } | undefined;
      const epsg = options.projEpsg ?? geoKeys?.ProjectedCSTypeGeoKey ?? null;
      if (!epsg) return null;

      const utmBbox = bbox4326ToUtm(bbox, epsg);
      const win = utmBboxToPixelWindow(
        utmBbox,
        [originRaw[0], originRaw[1]],
        [resRaw[0], resRaw[1]],
        imageWidth,
        imageHeight,
        { alignTo: options.alignTo, maxWindowDim: options.maxWindowDim },
      );
      if (!win) return null;

      const rasters = await image.readRasters({
        window: win,
        samples: [0],
        interleave: false,
        signal: options.signal,
      });
      const bandData = Array.isArray(rasters) ? rasters[0] : (rasters as unknown as ArrayLike<number>);
      const width = win[2] - win[0];
      const height = win[3] - win[1];
      if (!bandData || bandData.length < width * height) return null;

      return {
        data: bandData as ArrayLike<number>,
        width,
        height,
        origin: [originRaw[0] + win[0] * resRaw[0], originRaw[1] + win[1] * resRaw[1]],
        resolution: [resRaw[0], resRaw[1]],
        epsg,
        imageWidth,
        imageHeight,
      };
    } finally {
      await tiff.close();
    }
  };
}

interface CacheEntry {
  expiresAt: number;
  value: SpectralSampleResult;
}

interface InFlightEntry {
  promise: Promise<SpectralSampleResult>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, InFlightEntry>();

export function clearSentinelCogCache(): void {
  cache.clear();
  inFlight.clear();
}

async function waitOnInFlightEntry(
  key: string,
  entry: InFlightEntry,
  signal?: AbortSignal,
): Promise<SpectralSampleResult> {
  if (signal?.aborted) {
    throw createAbortError('aborted');
  }

  entry.waiters += 1;
  let released = false;
  const release = (abortIfEmpty: boolean) => {
    if (released) return;
    released = true;
    entry.waiters = Math.max(0, entry.waiters - 1);
    if (abortIfEmpty && entry.waiters === 0 && !entry.settled) {
      if (inFlight.get(key) === entry) {
        inFlight.delete(key);
      }
      entry.controller.abort(createAbortError('aborted'));
    }
  };

  if (!signal) {
    try {
      return await entry.promise;
    } finally {
      release(false);
    }
  }

  return new Promise<SpectralSampleResult>((resolve, reject) => {
    let listenerAttached = false;
    const cleanupListener = () => {
      if (!listenerAttached) return;
      listenerAttached = false;
      signal.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      cleanupListener();
      release(true);
      reject(createAbortError('aborted'));
    };

    if (signal.aborted) {
      onAbort();
      return;
    }

    listenerAttached = true;
    signal.addEventListener('abort', onAbort, { once: true });

    entry.promise.then(
      (result) => {
        cleanupListener();
        if (!released) {
          release(false);
          resolve(result);
        }
      },
      (err) => {
        cleanupListener();
        if (!released) {
          release(false);
          reject(err);
        }
      },
    );
  });
}

function evictIfFull(): void {
  if (cache.size < CACHE_MAX_ENTRIES) return;
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

function cacheKey(sceneId: string, bbox: Bbox): string {
  return `${sceneId}|${bbox.map((v) => v.toFixed(5)).join(',')}`;
}

function buildProvenance(scene: CogSceneInput, retrievedAt: string): EarthObservationProvenance {
  return {
    evidenceTier: 1,
    provider: 'Element84 Earth Search',
    collection: 'sentinel-2-l2a',
    attribution: ATTRIBUTION,
    retrievedAt,
    sceneId: scene.id,
    acquisitionDate: scene.acquisitionDate,
    assetUrls: {
      red: scene.assets.red,
      nir: scene.assets.nir,
      green: scene.assets.green,
      swir22: scene.assets.swir22,
      scl: scene.assets.scl,
    },
  };
}

function validateSceneAssets(scene: CogSceneInput): {
  red: string;
  nir: string;
  green?: string;
  swir22?: string;
  scl?: string;
} {
  if (!scene.assets.red || !scene.assets.nir) {
    throw new Error('Scene is missing required red (B04) or nir (B08) band asset URLs.');
  }
  return {
    red: validateNdviAssetUrl(scene.assets.red),
    nir: validateNdviAssetUrl(scene.assets.nir),
    green: scene.assets.green ? validateNdviAssetUrl(scene.assets.green) : undefined,
    swir22: scene.assets.swir22 ? validateNdviAssetUrl(scene.assets.swir22) : undefined,
    scl: scene.assets.scl ? validateNdviAssetUrl(scene.assets.scl) : undefined,
  };
}

export async function sampleSentinelCogParcel(
  input: { bbox: Bbox; scene: CogSceneInput },
  deps: SentinelCogDeps = {},
): Promise<SpectralSampleResult> {
  if (deps.signal?.aborted) {
    throw createAbortError(deps.signal.reason);
  }

  const nowDate = (deps.now ?? (() => new Date()))();
  const retrievedAt = nowDate.toISOString();
  const baseProvenance = buildProvenance(input.scene, retrievedAt);

  let validatedUrls: ReturnType<typeof validateSceneAssets>;
  try {
    validatedUrls = validateSceneAssets(input.scene);
  } catch (err) {
    return {
      status: 'upstream_unavailable',
      indexComputed: false,
      indexUnavailableReason: err instanceof Error ? err.message : 'Asset URL rejected by allowlist.',
      bbox: input.bbox,
      sceneId: input.scene.id,
      acquisitionDate: input.scene.acquisitionDate,
      cloudCoverPercent: input.scene.cloudCoverPercent,
      ndvi: null,
      ndwi: null,
      nbr: null,
      scl: null,
      provenance: baseProvenance,
      unavailableReason: 'invalid_response',
    };
  }

  const key = cacheKey(input.scene.id, input.bbox);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > nowDate.getTime()) {
    return cached.value;
  }
  const buildTimeoutResult = (): SpectralSampleResult => ({
    status: 'upstream_unavailable',
    indexComputed: false,
    indexUnavailableReason: 'Sentinel-2 COG read timed out.',
    bbox: input.bbox,
    sceneId: input.scene.id,
    acquisitionDate: input.scene.acquisitionDate,
    cloudCoverPercent: input.scene.cloudCoverPercent,
    ndvi: null,
    ndwi: null,
    nbr: null,
    scl: null,
    provenance: baseProvenance,
    unavailableReason: 'timeout',
  });

  const existing = inFlight.get(key);
  if (existing) {
    return waitOnInFlightEntry(key, existing, deps.signal);
  }

  const reader = deps.readBandWindow ?? buildDefaultReader(deps.fetchImpl ?? fetch);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (timeoutMs <= 0) {
    return buildTimeoutResult();
  }
  const effectiveTimeoutMs = Math.max(1, Math.floor(timeoutMs));
  const fallbackOffset = defaultOffsetForBaseline(input.scene.processingBaseline);
  const controller = new AbortController();
  const entry: InFlightEntry = {
    promise: Promise.resolve() as unknown as Promise<SpectralSampleResult>,
    controller,
    waiters: 0,
    settled: false,
  };

  entry.promise = (async (): Promise<SpectralSampleResult> => {
    const timer = setTimeout(() => controller.abort(createAbortError('timeout')), effectiveTimeoutMs);
    try {
      const read10Opts = {
        alignTo: 2,
        maxWindowDim: MAX_10M_WINDOW,
        projEpsg: input.scene.projEpsg ?? null,
        signal: controller.signal,
      };
      const read20Opts = {
        alignTo: 1,
        maxWindowDim: MAX_20M_WINDOW,
        projEpsg: input.scene.projEpsg ?? null,
        signal: controller.signal,
      };

      // Optional bands (green B03, swir22 B12) settle independently so transient failures
      // never drop valid NDVI; required bands (red B04, nir B08, requested SCL) stay fail-closed.
      const optionalPromise = Promise.allSettled([
        validatedUrls.green ? reader(validatedUrls.green, input.bbox, read10Opts) : Promise.resolve(null),
        validatedUrls.swir22 ? reader(validatedUrls.swir22, input.bbox, read20Opts) : Promise.resolve(null),
      ]);
      const requiredPromise = Promise.all([
        reader(validatedUrls.red, input.bbox, read10Opts),
        reader(validatedUrls.nir, input.bbox, read10Opts),
        validatedUrls.scl ? reader(validatedUrls.scl, input.bbox, read20Opts) : Promise.resolve(null),
      ]);

      const [[redBand, nirBand, sclBand], [greenOutcome, swirOutcome]] = await Promise.all([
        requiredPromise,
        optionalPromise,
      ]);

      if (!redBand || !nirBand || redBand.width !== nirBand.width || redBand.height !== nirBand.height) {
        return {
          status: 'upstream_unavailable',
          indexComputed: false,
          indexUnavailableReason: 'Required Sentinel-2 B04/B08 COG windows could not be read over this parcel.',
          bbox: input.bbox,
          sceneId: input.scene.id,
          acquisitionDate: input.scene.acquisitionDate,
          cloudCoverPercent: input.scene.cloudCoverPercent,
          ndvi: null,
          ndwi: null,
          nbr: null,
          scl: null,
          provenance: baseProvenance,
          unavailableReason: 'invalid_response',
        };
      }

      const w = redBand.width;
      const h = redBand.height;
      const aligns20m = (band: BandWindowData | null): boolean => {
        if (!band) return false;
        return (
          band.epsg === redBand.epsg &&
          Math.abs(band.origin[0] - redBand.origin[0]) < 1 &&
          Math.abs(band.origin[1] - redBand.origin[1]) < 1 &&
          band.width * 2 === w &&
          band.height * 2 === h
        );
      };

      // Fail closed when SCL was requested by the scene metadata but could not
      // be read or does not align 2:1 with the 10m window (never bypass masking).
      if (validatedUrls.scl && (!sclBand || !aligns20m(sclBand))) {
        return {
          status: 'upstream_unavailable',
          indexComputed: false,
          indexUnavailableReason: 'Sentinel-2 SCL cloud-mask window was unavailable or misaligned over this parcel.',
          bbox: input.bbox,
          sceneId: input.scene.id,
          acquisitionDate: input.scene.acquisitionDate,
          cloudCoverPercent: input.scene.cloudCoverPercent,
          ndvi: null,
          ndwi: null,
          nbr: null,
          scl: null,
          provenance: baseProvenance,
          unavailableReason: 'invalid_response',
        };
      }

      const degradedBands: Array<'green' | 'swir22'> = [];
      let greenBand: BandWindowData | null = null;
      if (validatedUrls.green) {
        if (greenOutcome.status === 'fulfilled') {
          if (greenOutcome.value && greenOutcome.value.width === w && greenOutcome.value.height === h) {
            greenBand = greenOutcome.value;
          } else {
            degradedBands.push('green');
          }
        } else {
          degradedBands.push('green');
          const reason = greenOutcome.reason;
          if (!(reason instanceof Error && reason.name === 'AbortError')) {
            console.warn(
              '[sentinelCogSampler] Optional green (B03) read failed:',
              reason instanceof Error ? reason.message : String(reason),
            );
          }
        }
      }

      let swirBand: BandWindowData | null = null;
      if (validatedUrls.swir22) {
        if (swirOutcome.status === 'fulfilled') {
          if (swirOutcome.value && aligns20m(swirOutcome.value)) {
            swirBand = swirOutcome.value;
          } else {
            degradedBands.push('swir22');
          }
        } else {
          degradedBands.push('swir22');
          const reason = swirOutcome.reason;
          if (!(reason instanceof Error && reason.name === 'AbortError')) {
            console.warn(
              '[sentinelCogSampler] Optional swir22 (B12) read failed:',
              reason instanceof Error ? reason.message : String(reason),
            );
          }
        }
      }

      const calRed: RasterBandCalibration = {
        scale: input.scene.rasterBands?.red?.scale ?? 0.0001,
        offset: input.scene.rasterBands?.red?.offset ?? fallbackOffset,
        nodata: input.scene.rasterBands?.red?.nodata ?? 0,
      };
      const calNir: RasterBandCalibration = {
        scale: input.scene.rasterBands?.nir?.scale ?? 0.0001,
        offset: input.scene.rasterBands?.nir?.offset ?? fallbackOffset,
        nodata: input.scene.rasterBands?.nir?.nodata ?? 0,
      };
      const calGreen: RasterBandCalibration = {
        scale: input.scene.rasterBands?.green?.scale ?? 0.0001,
        offset: input.scene.rasterBands?.green?.offset ?? fallbackOffset,
        nodata: input.scene.rasterBands?.green?.nodata ?? 0,
      };
      const calSwir: RasterBandCalibration = {
        scale: input.scene.rasterBands?.swir22?.scale ?? 0.0001,
        offset: input.scene.rasterBands?.swir22?.offset ?? fallbackOffset,
        nodata: input.scene.rasterBands?.swir22?.nodata ?? 0,
      };
      const sclNodata = input.scene.rasterBands?.scl?.nodata ?? 0;

      const ndviVals: number[] = [];
      const ndwiVals: number[] = [];
      const nbrVals: number[] = [];
      let redSum = 0;
      let nirSum = 0;
      let totalPixels = 0;
      let validPixels = 0;
      let cloudMaskedPixels = 0;
      let darkShadowPixels = 0;

      const sclAt = (r: number, c: number): number | null => {
        if (!sclBand) return null;
        const r20 = Math.floor(r / 2);
        const c20 = Math.floor(c / 2);
        const val = Number(sclBand.data[r20 * sclBand.width + c20]);
        return Number.isFinite(val) ? val : sclNodata;
      };

      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          totalPixels++;
          const idx = r * w + c;
          const sclClass = sclAt(r, c);
          if (sclClass !== null) {
            if (sclClass === 2) {
              darkShadowPixels++;
              continue;
            }
            if (CLOUD_OR_DEFECT_SCL_CLASSES.has(sclClass) || !VALID_SCL_CLASSES.has(sclClass)) {
              cloudMaskedPixels++;
              continue;
            }
          }

          const red = calibrateReflectance(Number(redBand.data[idx]), calRed);
          const nir = calibrateReflectance(Number(nirBand.data[idx]), calNir);
          const ndvi = safeNormalizedDiff(nir, red);
          if (ndvi === null || red === null || nir === null) {
            cloudMaskedPixels++;
            continue;
          }

          validPixels++;
          redSum += red;
          nirSum += nir;
          ndviVals.push(ndvi);

          if (greenBand && greenBand.width === w && greenBand.height === h) {
            const green = calibrateReflectance(Number(greenBand.data[idx]), calGreen);
            const ndwi = safeNormalizedDiff(green, nir);
            if (ndwi !== null) ndwiVals.push(ndwi);
          }
        }
      }

      // Compute NBR on the native 20m grid by averaging 2x2 10m B08 pixels (only when aligned).
      if (swirBand && aligns20m(swirBand)) {
        const rows20 = Math.min(swirBand.height, Math.floor(h / 2));
        const cols20 = Math.min(swirBand.width, Math.floor(w / 2));
        for (let r20 = 0; r20 < rows20; r20++) {
          for (let c20 = 0; c20 < cols20; c20++) {
            if (sclBand) {
              const sc = Number(sclBand.data[r20 * sclBand.width + c20]);
              if (!VALID_SCL_CLASSES.has(sc)) continue;
            }
            const nirSamples: number[] = [];
            for (let dr = 0; dr < 2; dr++) {
              for (let dc = 0; dc < 2; dc++) {
                const idx10 = (r20 * 2 + dr) * w + (c20 * 2 + dc);
                const val = calibrateReflectance(Number(nirBand.data[idx10]), calNir);
                if (val !== null) nirSamples.push(val);
              }
            }
            if (nirSamples.length === 0) continue;
            const nirMean = nirSamples.reduce((a, b) => a + b, 0) / nirSamples.length;
            const swir = calibrateReflectance(Number(swirBand.data[r20 * swirBand.width + c20]), calSwir);
            const nbr = safeNormalizedDiff(nirMean, swir);
            if (nbr !== null) nbrVals.push(nbr);
          }
        }
      }

      const scl: SclQualitySummary = {
        totalPixels,
        validPixels,
        cloudMaskedPixels,
        darkShadowPixels,
      };

      if (validPixels === 0) {
        return {
          status: 'cloud_masked',
          indexComputed: false,
          indexUnavailableReason:
            'No clear-sky Sentinel-2 pixels were available after cloud, shadow, and nodata masking.',
          bbox: input.bbox,
          sceneId: input.scene.id,
          acquisitionDate: input.scene.acquisitionDate,
          cloudCoverPercent: input.scene.cloudCoverPercent,
          projEpsg: redBand.epsg,
          radiometricOffsetApplied: calRed.offset,
          ndvi: null,
          ndwi: null,
          nbr: null,
          scl,
          provenance: baseProvenance,
        };
      }

      const result: SpectralSampleResult = {
        status: 'measured',
        indexComputed: true,
        bbox: input.bbox,
        sceneId: input.scene.id,
        acquisitionDate: input.scene.acquisitionDate,
        cloudCoverPercent: input.scene.cloudCoverPercent,
        projEpsg: redBand.epsg,
        radiometricOffsetApplied: calRed.offset,
        ndvi: computeStats(ndviVals),
        ndwi: computeStats(ndwiVals),
        nbr: computeStats(nbrVals),
        scl,
        ...(degradedBands.length > 0 ? { degradedBands } : {}),
        measuredReflectance: {
          red: Math.round((redSum / validPixels) * 1_000_000) / 1_000_000,
          nir: Math.round((nirSum / validPixels) * 1_000_000) / 1_000_000,
        },
        provenance: baseProvenance,
      };

      if (degradedBands.length === 0) {
        evictIfFull();
        cache.set(key, { expiresAt: nowDate.getTime() + CACHE_TTL_MS, value: result });
      }
      return result;
    } catch (err) {
      if (!controller.signal.aborted) {
        controller.abort(err);
      }
      const isAbort =
        (err instanceof Error && err.name === 'AbortError') ||
        controller.signal.aborted;
      if (!isAbort) {
        console.warn('[sentinelCogSampler] COG read error:', err instanceof Error ? err.message : String(err));
      }
      if (isAbort) {
        return buildTimeoutResult();
      }
      return {
        status: 'upstream_unavailable',
        indexComputed: false,
        indexUnavailableReason: 'Sentinel-2 COG imagery could not be read for this parcel.',
        bbox: input.bbox,
        sceneId: input.scene.id,
        acquisitionDate: input.scene.acquisitionDate,
        cloudCoverPercent: input.scene.cloudCoverPercent,
        ndvi: null,
        ndwi: null,
        nbr: null,
        scl: null,
        provenance: baseProvenance,
        unavailableReason: 'upstream_error',
      };
    } finally {
      entry.settled = true;
      clearTimeout(timer);
      if (inFlight.get(key) === entry) {
        inFlight.delete(key);
      }
    }
  })();

  inFlight.set(key, entry);
  return waitOnInFlightEntry(key, entry, deps.signal);
}

function extractBandCal(asset: Record<string, unknown> | undefined): RasterBandCalibration | undefined {
  const bands = asset?.['raster:bands'];
  if (!Array.isArray(bands) || !bands[0] || typeof bands[0] !== 'object') return undefined;
  const b = bands[0] as Record<string, unknown>;
  return {
    scale: typeof b.scale === 'number' ? b.scale : undefined,
    offset: typeof b.offset === 'number' ? b.offset : undefined,
    nodata: typeof b.nodata === 'number' ? b.nodata : undefined,
  };
}

function parseStacFeatureToCogScene(feature: Record<string, unknown>): CogSceneInput | null {
  const id = typeof feature.id === 'string' ? feature.id : '';
  if (!id) return null;
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const assets = (feature.assets ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const href = (a: Record<string, unknown> | undefined) =>
    typeof a?.href === 'string' ? a.href : undefined;

  const redAsset = assets.red ?? assets.B04;
  const nirAsset = assets.nir ?? assets.B08;
  const greenAsset = assets.green ?? assets.B03;
  const swirAsset = assets.swir22 ?? assets.B12;
  const sclAsset = assets.scl ?? assets.SCL;

  return {
    id,
    acquisitionDate:
      typeof props.datetime === 'string' ? props.datetime : new Date().toISOString(),
    cloudCoverPercent: typeof props['eo:cloud_cover'] === 'number' ? props['eo:cloud_cover'] : 0,
    projEpsg: parseUtmEpsg(props),
    processingBaseline:
      typeof props['s2:processing_baseline'] === 'string' ? props['s2:processing_baseline'] : null,
    assets: {
      red: href(redAsset),
      nir: href(nirAsset),
      green: href(greenAsset),
      swir22: href(swirAsset),
      scl: href(sclAsset),
    },
    rasterBands: {
      red: extractBandCal(redAsset),
      nir: extractBandCal(nirAsset),
      green: extractBandCal(greenAsset),
      swir22: extractBandCal(swirAsset),
      scl: extractBandCal(sclAsset),
    },
  };
}

/**
 * Searches Element84 Earth Search STAC (with 60d -> 120d lookback fallback) and
 * samples real Sentinel-2 L2A COG pixels over the requested bbox.
 */
export async function searchAndSampleSentinelCog(
  query: SpectralSampleQueryInput,
  deps: SentinelCogDeps = {},
): Promise<SpectralSampleResult> {
  if (deps.signal?.aborted) {
    throw createAbortError('aborted');
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowDate = (deps.now ?? (() => new Date()))();
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const windows = buildLookbackWindows(query.daysLookback, deps.singleWindowOnly);
  const maxBytes = deps.maxResponseBytes ?? 2 * 1024 * 1024;
  let sawReachableStac = false;
  let sawTimeout = false;
  let lastReason: 'timeout' | 'upstream_error' | 'invalid_response' = 'upstream_error';
  let lastMasked: SpectralSampleResult | null = null;

  const budget = createDeadlineBudget(timeoutMs, deps.signal);

  try {
    for (const lookback of windows) {
      if (budget.isCallerAborted()) {
        throw createAbortError(deps.signal?.reason);
      }
      if (budget.isExpired() || budget.signal.aborted) {
        sawTimeout = true;
        lastReason = 'timeout';
        if (deps.throwOnStacError) {
          const timeoutErr = new Error('STAC Sentinel-2 search timed out');
          timeoutErr.name = 'AbortError';
          throw timeoutErr;
        }
        break;
      }

      const startDate = new Date(nowDate.getTime() - lookback * 24 * 3600 * 1000);
      try {
        const res = await fetchImpl(STAC_SEARCH_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            collections: ['sentinel-2-l2a'],
            bbox: query.bbox,
            datetime: `${startDate.toISOString()}/${nowDate.toISOString()}`,
            query: { 'eo:cloud_cover': { lte: query.maxCloudCover } },
            sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
            limit: 3,
          }),
          signal: budget.signal,
        });
        if (!res.ok) {
          lastReason = 'upstream_error';
          if (deps.throwOnStacError) {
            throw new Error(`STAC Sentinel-2 search failed (HTTP ${res.status})`);
          }
          continue;
        }
        sawReachableStac = true;
        const declaredLength = Number(res.headers?.get?.('content-length') ?? 0);
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
          throw new Error(`STAC response exceeded maximum response size of ${maxBytes} bytes`);
        }
        const rawText = await res.text();
        if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
          throw new Error(`STAC response exceeded maximum response size of ${maxBytes} bytes`);
        }
        const json = JSON.parse(rawText) as { features?: Array<Record<string, unknown>> };
        const features = Array.isArray(json.features) ? json.features : [];
        if (features.length === 0) continue;

        let budgetExhausted = false;
        for (const feat of features) {
          if (budget.isCallerAborted()) {
            throw createAbortError(deps.signal?.reason);
          }
          const remaining = budget.remainingMs();
          if (budget.isExpired() || budget.signal.aborted || remaining <= 0) {
            sawTimeout = true;
            lastReason = 'timeout';
            budgetExhausted = true;
            break;
          }

          const scene = parseStacFeatureToCogScene(feat);
          if (!scene) continue;
          const sampled = await sampleSentinelCogParcel(
            { bbox: query.bbox, scene },
            { ...deps, signal: budget.signal, timeoutMs: remaining },
          );
          if (sampled.indexComputed) return sampled;
          if (sampled.status === 'cloud_masked') lastMasked = sampled;
          if (sampled.unavailableReason === 'timeout') {
            sawTimeout = true;
            lastReason = 'timeout';
          }
          if (budget.isExpired() || budget.signal.aborted) {
            sawTimeout = true;
            lastReason = 'timeout';
            budgetExhausted = true;
            break;
          }
        }
        if (budgetExhausted) break;
      } catch (err) {
        if (err instanceof Error && err.message.includes('exceeded maximum response size')) {
          throw err;
        }
        if (err instanceof Error && err.name === 'AbortError' && (budget.isCallerAborted() || deps.throwOnStacError)) {
          throw err;
        }
        if (budget.isCallerAborted()) {
          throw createAbortError(deps.signal?.reason);
        }
        if (deps.throwOnStacError) {
          if (err instanceof Error && err.message.startsWith('STAC Sentinel-2 search failed')) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(`STAC Sentinel-2 search failed: ${msg}`, { cause: err });
        }
        if ((err instanceof Error && err.name === 'AbortError') || budget.isExpired()) {
          sawTimeout = true;
          lastReason = 'timeout';
          break;
        }
        lastReason = 'upstream_error';
      }
    }
  } finally {
    budget.dispose();
  }

  if (lastMasked) {
    return lastMasked;
  }

  const retrievedAt = nowDate.toISOString();
  const maxLookbackDays = windows[windows.length - 1];
  if (sawTimeout) {
    return {
      status: 'upstream_unavailable',
      indexComputed: false,
      indexUnavailableReason: 'Sentinel-2 spectral sampling timed out before a clear scene could be read.',
      bbox: query.bbox,
      ndvi: null,
      ndwi: null,
      nbr: null,
      scl: null,
      provenance: {
        evidenceTier: 1,
        provider: 'Element84 Earth Search',
        collection: 'sentinel-2-l2a',
        attribution: ATTRIBUTION,
        retrievedAt,
        sceneId: '',
        acquisitionDate: '',
        assetUrls: {},
      },
      unavailableReason: 'timeout',
    };
  }

  return {
    status: sawReachableStac ? 'no_clear_scene' : 'upstream_unavailable',
    indexComputed: false,
    indexUnavailableReason: sawReachableStac
      ? `No clear Sentinel-2 L2A scenes (<= ${query.maxCloudCover}% cloud cover) matched this bbox within ${maxLookbackDays} days.`
      : 'Sentinel-2 STAC catalog is currently unreachable.',
    bbox: query.bbox,
    ndvi: null,
    ndwi: null,
    nbr: null,
    scl: null,
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: ATTRIBUTION,
      retrievedAt,
      sceneId: '',
      acquisitionDate: '',
      assetUrls: {},
    },
    ...(sawReachableStac ? {} : { unavailableReason: lastReason }),
  };
}

/**
 * Server-only adapter injected into StacSentinelProvider.getParcelObservation()
 * on /api/context/earth-observation so the legacy s2:vegetation_percentage
 * heuristic is never used.
 */
export function createCogReflectanceSampler(deps: SentinelCogDeps = {}) {
  return async (
    scene: StacSceneSummary,
    lon: number,
    lat: number,
  ): Promise<{ nir: number; red: number } | null> => {
    if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) return null;
    if (!scene.assets.redUrl || !scene.assets.nirUrl) return null;

    const dLat = 30 / 111_320;
    const dLng = 30 / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    const bbox: Bbox = [lon - dLng, lat - dLat, lon + dLng, lat + dLat];

    const cogScene: CogSceneInput = {
      id: scene.id,
      acquisitionDate: scene.datetime,
      cloudCoverPercent: scene.cloudCoverPercent,
      projEpsg: scene.projEpsg ?? parseUtmEpsg(scene.properties),
      processingBaseline:
        scene.processingBaseline ??
        (typeof scene.properties?.['s2:processing_baseline'] === 'string'
          ? scene.properties['s2:processing_baseline']
          : null),
      assets: {
        red: scene.assets.redUrl,
        nir: scene.assets.nirUrl,
        green: scene.assets.greenUrl,
        swir22: scene.assets.swir22Url,
        scl: scene.assets.sclUrl,
      },
      rasterBands: scene.rasterBands,
    };

    const sampled = await sampleSentinelCogParcel({ bbox, scene: cogScene }, deps);
    if (!sampled.indexComputed || !sampled.measuredReflectance) return null;

    return {
      nir: sampled.measuredReflectance.nir,
      red: sampled.measuredReflectance.red,
    };
  };
}
