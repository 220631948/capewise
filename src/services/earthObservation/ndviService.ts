/**
 * ============================================================
 * FILE: src/services/earthObservation/ndviService.ts
 * PURPOSE:   Validate NDVI requests and query Sentinel-2 STAC scenes.
 * RESPONSIBILITIES:   - Enforce bounded bbox/date/cloud/expression and tile coordinate inputs.
 *   - Apply a timeout to every STAC search and normalize scene provenance.
 *   - Confine caller-supplied raster URLs to allowlisted STAC asset hosts.
 * ARCHITECTURE ROLE:  Framework-independent Earth Observation service used by API routes.
 * KEY ELEMENTS:       - validateNdviQuery, validateNdviTileQuery, validateNdviTileCoords, validateNdviAssetUrl, NdviStacService, normalizeStacScene
 * DEPENDENCIES:       - StacSentinelProvider.
 * DATA FLOW:  Input: validated NDVI query. Output: normalized Tier 1 STAC scenes.
 * CHANGE NOTES:  - The provider's existing bounded search is wrapped with a hard timeout.
 *   - assetUrl is allowlisted (host/protocol/port/credentials) to keep the TiTiler
 *     proxy from becoming an SSRF hop into the raster worker's network position.
 * AI AGENT NOTES:  - Never synthesize scene pixels or PNG bytes when TiTiler is unavailable.
 *   - Never widen the asset-host allowlist without a licence and security review.
 * ============================================================
 */

import { stacSentinelProvider, type StacSceneSummary } from '@/services/geospatialProviders/StacSentinelProvider';
import type {
  Bbox,
  EarthObservationProvenance,
  NdviQueryInput,
  NormalizedStacScene
} from '@/types/earthObservation';

const CANONICAL_NDVI = '(B08-B04)/(B08+B04)' as const;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_TIMEOUT_MS = 10_000;
const MAX_RESULTS = 20;
const MAX_TILE_ZOOM = 22;
const CANONICAL_TILE_INT_RE = /^\d+$/;

export interface NdviTileCoords {
  z: number;
  x: number;
  y: number;
}

/**
 * Raster COG hosts that Sentinel-2 L2A assets legitimately resolve to.
 * Exact hosts only: a suffix match would accept `…amazonaws.com.evil.test`.
 */
const NDVI_ASSET_HOST_ALLOWLIST: ReadonlySet<string> = new Set([
  'sentinel-cogs.s3.us-west-2.amazonaws.com',
  'ai4edataeuwest.blob.core.windows.net'
]);

export function validateNdviAssetUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new NdviQueryValidationError('assetUrl is not a valid absolute URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new NdviQueryValidationError('assetUrl must use https');
  }
  if (parsed.username || parsed.password) {
    throw new NdviQueryValidationError('assetUrl must not embed credentials');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new NdviQueryValidationError('assetUrl must not use a non-standard port');
  }
  if (!NDVI_ASSET_HOST_ALLOWLIST.has(parsed.hostname.toLowerCase())) {
    throw new NdviQueryValidationError('assetUrl host is not an allowlisted STAC asset host');
  }

  return parsed.toString();
}

export class NdviQueryValidationError extends Error {
  public readonly code = 'INVALID_NDVI_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'NdviQueryValidationError';
  }
}

function parseBbox(value: unknown): Bbox {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  if (raw.length !== 4) {
    throw new NdviQueryValidationError('bbox must contain four comma-separated coordinates');
  }

  const bbox = raw.map(Number);
  if (bbox.some(coordinate => !Number.isFinite(coordinate))) {
    throw new NdviQueryValidationError('bbox coordinates must be finite numbers');
  }

  const [minLon, minLat, maxLon, maxLat] = bbox;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) {
    throw new NdviQueryValidationError('bbox coordinates are outside EPSG:4326 bounds');
  }
  if (minLon >= maxLon || minLat >= maxLat) {
    throw new NdviQueryValidationError('bbox must have increasing longitude and latitude bounds');
  }
  return [minLon, minLat, maxLon, maxLat];
}

function parseDate(value: unknown): string {
  const date = String(value ?? '');
  const parts = date.split('/');
  if ((parts.length !== 1 && parts.length !== 2) || parts.some(part => !/^\d{4}-\d{2}-\d{2}$/.test(part))) {
    throw new NdviQueryValidationError('date must be an ISO date or ISO date range');
  }
  const parsed = parts.map(part => new Date(`${part}T00:00:00.000Z`));
  if (parsed.some(item => Number.isNaN(item.getTime()))) {
    throw new NdviQueryValidationError('date contains an invalid calendar date');
  }
  if (parsed.length === 2 && parsed[0].getTime() > parsed[1].getTime()) {
    throw new NdviQueryValidationError('date range must start before it ends');
  }
  return date;
}

export function validateNdviQuery(input: Record<string, unknown>): NdviQueryInput {
  const expression = String(input.expression ?? CANONICAL_NDVI).replace(/\s+/g, '');
  if (expression !== CANONICAL_NDVI && expression.toLowerCase() !== 'ndvi') {
    throw new NdviQueryValidationError('expression is not in the NDVI allowlist');
  }

  const maxCloudCover = Number(input.maxCloudCover ?? 15);
  if (!Number.isFinite(maxCloudCover) || maxCloudCover < 0 || maxCloudCover > 100) {
    throw new NdviQueryValidationError('maxCloudCover must be between 0 and 100');
  }

  return {
    bbox: parseBbox(input.bbox),
    date: parseDate(input.date),
    maxCloudCover,
    expression: CANONICAL_NDVI
  };
}

export function validateNdviTileQuery(input: Record<string, unknown>): void {
  const expression = String(input.expression ?? CANONICAL_NDVI).replace(/\s+/g, '');
  if (expression !== CANONICAL_NDVI && expression.toLowerCase() !== 'ndvi') {
    throw new NdviQueryValidationError('expression is not in the NDVI allowlist');
  }

  const maxCloudCover = Number(input.maxCloudCover ?? 15);
  if (!Number.isFinite(maxCloudCover) || maxCloudCover < 0 || maxCloudCover > 100) {
    throw new NdviQueryValidationError('maxCloudCover must be between 0 and 100');
  }

  if (input.date !== undefined) {
    parseDate(input.date);
  }

  if (input.assetUrl !== undefined) {
    validateNdviAssetUrl(String(input.assetUrl));
  }
}

function parseTileInt(value: unknown, name: 'z' | 'x' | 'y'): number {
  if (typeof value !== 'string' || !CANONICAL_TILE_INT_RE.test(value)) {
    throw new NdviQueryValidationError(`Tile coordinate ${name} must be a non-negative integer string`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new NdviQueryValidationError(`Tile coordinate ${name} is out of safe integer range`);
  }
  return parsed;
}

export function validateNdviTileCoords(z: unknown, x: unknown, y: unknown): NdviTileCoords {
  const parsedZ = parseTileInt(z, 'z');
  if (parsedZ < 0 || parsedZ > MAX_TILE_ZOOM) {
    throw new NdviQueryValidationError(`Tile zoom z must be between 0 and ${MAX_TILE_ZOOM}`);
  }

  const maxCoord = 2 ** parsedZ;
  const parsedX = parseTileInt(x, 'x');
  const parsedY = parseTileInt(y, 'y');
  if (parsedX < 0 || parsedX >= maxCoord || parsedY < 0 || parsedY >= maxCoord) {
    throw new NdviQueryValidationError(`Tile coordinates x and y must be between 0 and ${maxCoord - 1} for zoom ${parsedZ}`);
  }

  return { z: parsedZ, x: parsedX, y: parsedY };
}

function dateRange(query: NdviQueryInput): { start: number; end: number } {
  const [start, end = start] = query.date.split('/').map(value => Date.parse(`${value}T23:59:59.999Z`));
  return { start, end };
}

export function normalizeStacScene(scene: StacSceneSummary, retrievedAt = new Date().toISOString()): NormalizedStacScene {
  const red = scene.assets.redUrl;
  const nir = scene.assets.nirUrl;
  const provenance: EarthObservationProvenance = {
    evidenceTier: 1,
    provider: 'Element84 Earth Search',
    collection: 'sentinel-2-l2a',
    attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
    retrievedAt,
    sceneId: scene.id,
    acquisitionDate: scene.datetime,
    assetUrls: { red, nir }
  };

  return {
    id: scene.id,
    acquisitionDate: scene.datetime,
    cloudCoverPercent: scene.cloudCoverPercent,
    assets: { red, nir, visual: scene.assets.visualUrl },
    provenance
  };
}

export interface NdviSceneSearch {
  search: (bbox: Bbox, signal: AbortSignal) => Promise<StacSceneSummary[]>;
  timeoutMs?: number;
}

export class NdviStacService {
  private readonly search: NdviSceneSearch['search'];
  private readonly timeoutMs: number;

  public constructor(options: Partial<NdviSceneSearch> = {}) {
    this.search = options.search ?? ((bbox, _signal) => stacSentinelProvider.fetchStacScenes(bbox, 90));
    this.timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1), MAX_TIMEOUT_MS);
  }

  public async searchScenes(query: NdviQueryInput): Promise<NormalizedStacScene[]> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    try {
      const scenes = await Promise.race([
        this.search(query.bbox, controller.signal),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => {
            controller.abort();
            reject(new Error(`STAC search timed out after ${this.timeoutMs}ms`));
          }, this.timeoutMs);
        })
      ]);
      const { start, end } = dateRange(query);
      return scenes
        .filter(scene => scene.cloudCoverPercent <= query.maxCloudCover)
        .filter(scene => {
          const time = Date.parse(scene.datetime);
          return Number.isFinite(time) && time >= start && time <= end;
        })
        .slice(0, MAX_RESULTS)
        .map(scene => normalizeStacScene(scene));
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`STAC search timed out after ${this.timeoutMs}ms`, { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}
