/**
 * ============================================================
 * FILE: src/server/routes/ndviRoutes.ts
 * PURPOSE:   Express route abstraction for Sentinel-2 NDVI STAC queries and tiles.
 * RESPONSIBILITIES:   - Validate query parameters before external calls.
 *   - Return normalized scene metadata and structured TiTiler unavailability.
 * ARCHITECTURE ROLE:  Mountable API router; server.ts integration is intentionally separate.
 * KEY ELEMENTS:       - createNdviRouter, createTileProxyHandler
 * DEPENDENCIES:       - express, NdviStacService, fetch.
 * DATA FLOW:  Input: HTTP bbox/date/cloud/expression and tile coordinates. Output: JSON or PNG.
 * CHANGE NOTES:  - No fake image bytes are generated when TiTiler is not configured.
 *   - A tile request must carry an allowlisted STAC asset URL; the handler never
 *     forwards an arbitrary caller-supplied host to the raster worker.
 *   - Successful tiles are publicly cacheable for 7 days; failures are no-store.
 * AI AGENT NOTES:  - Keep all upstream hosts bounded by timeout and provenance-labelled.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import {
  detectNdviProvider,
  NdviQueryValidationError,
  NdviStacService,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery
} from '@/services/earthObservation/ndviService';
import type { EarthObservationProvider, TileUnavailableResponse } from '@/types/earthObservation';

const UPSTREAM_TIMEOUT_MS = 8_000;
const SAS_TOKEN_ENDPOINT = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a';
const SAS_EXPIRY_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before token expires
const DEFAULT_SAS_TTL_MS = 30 * 60 * 1000;
const MAX_SAS_CACHE_ENTRIES = 16;

const ELEMENT84_NDVI_EXPRESSION = '((nir-1000)-(red-1000))/((nir-1000)+(red-1000))';
const PLANETARY_COMPUTER_NDVI_EXPRESSION = '((B08-1000)-(B04-1000))/((B08-1000)+(B04-1000))';

export interface SasTokenCacheEntry {
  token: string;
  expiresAtMs: number;
}

export interface TileProxyOptions {
  titilerUrl?: string;
  fetchImpl?: typeof fetch;
  sasTokenUrl?: string;
  sasCache?: Map<string, SasTokenCacheEntry>;
  timeoutMs?: number;
  now?: () => number;
}

class SasSigningError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SasSigningError';
  }
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: string };
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    err.code === 'ABORT_ERR' ||
    err.code === 'ETIMEDOUT'
  );
}

function isValidTileCoordinate(value: string): boolean {
  return /^\d+$/.test(value);
}

function appendSasTokenToBlobUrl(rawUrl: string, sasToken: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.hostname.toLowerCase() !== 'ai4edataeuwest.blob.core.windows.net') {
    return rawUrl;
  }
  const sasParams = new URLSearchParams(sasToken.replace(/^\?/, ''));
  for (const [key, val] of sasParams.entries()) {
    if (!parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, val);
    }
  }
  return parsed.toString();
}

function pruneSasCache(cache: Map<string, SasTokenCacheEntry>, nowMs: number): void {
  for (const [key, entry] of cache.entries()) {
    if (nowMs >= entry.expiresAtMs - SAS_EXPIRY_BUFFER_MS) {
      cache.delete(key);
    }
  }
  while (cache.size >= MAX_SAS_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

async function resolvePlanetaryComputerSasToken(params: {
  cacheKey: string;
  sasTokenUrl: string;
  cache: Map<string, SasTokenCacheEntry>;
  fetchImpl: typeof fetch;
  deadlineMs: number;
  now: () => number;
}): Promise<string> {
  const { cacheKey, sasTokenUrl, cache, fetchImpl, deadlineMs, now } = params;
  const nowMs = now();
  const cached = cache.get(cacheKey);
  if (cached && nowMs < cached.expiresAtMs - SAS_EXPIRY_BUFFER_MS) {
    return cached.token;
  }

  const remainingMs = deadlineMs - nowMs;
  if (remainingMs <= 0) {
    throw new DOMException('Planetary Computer SAS token fetch timed out', 'TimeoutError');
  }

  const response = await fetchImpl(sasTokenUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(remainingMs)
  });

  if (!response.ok) {
    throw new SasSigningError(`Planetary Computer SAS endpoint returned status ${response.status}.`);
  }

  const payload = (await response.json()) as { token?: unknown; 'msft:expiry'?: unknown };
  if (typeof payload.token !== 'string' || payload.token.trim().length === 0) {
    throw new SasSigningError('Planetary Computer SAS endpoint returned an invalid token payload.');
  }

  const parsedExpiry = typeof payload['msft:expiry'] === 'string' ? Date.parse(payload['msft:expiry']) : Number.NaN;
  const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : now() + DEFAULT_SAS_TTL_MS;

  pruneSasCache(cache, now());
  cache.set(cacheKey, { token: payload.token, expiresAtMs });
  return payload.token;
}

export function createTileProxyHandler(options: TileProxyOptions = {}) {
  const titilerUrl = options.titilerUrl ?? process.env.TITILER_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sasTokenUrl = options.sasTokenUrl ?? SAS_TOKEN_ENDPOINT;
  const sasCache = options.sasCache ?? new Map<string, SasTokenCacheEntry>();
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? UPSTREAM_TIMEOUT_MS, 1), UPSTREAM_TIMEOUT_MS);
  const now = options.now ?? (() => Date.now());

  return async function proxyTile(
    request: { z: string; x: string; y: string; query: Record<string, string | undefined> },
    res: Response
  ): Promise<void> {
    if (!titilerUrl) {
      const unavailable: TileUnavailableResponse = {
        code: 'TITILER_UNAVAILABLE',
        message: 'NDVI tile rendering is unavailable because TiTiler is not configured.',
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      };
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json(unavailable);
      return;
    }

    if (!isValidTileCoordinate(request.z) || !isValidTileCoordinate(request.x) || !isValidTileCoordinate(request.y)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'Tile coordinates z, x, and y must be non-negative integers.'
      });
      return;
    }

    const rawItemUrl = request.query.itemUrl ?? request.query.assetUrl;
    if (!rawItemUrl) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'itemUrl (or assetUrl) is required and must resolve to an allowlisted STAC host.'
      });
      return;
    }

    let itemUrl: string;
    try {
      itemUrl = validateNdviAssetUrl(rawItemUrl);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: error instanceof Error ? error.message : 'itemUrl is not an allowlisted STAC URL.'
      });
      return;
    }

    const provider: EarthObservationProvider = detectNdviProvider(itemUrl);
    const isPlanetaryComputer = provider === 'Microsoft Planetary Computer';
    const deadlineMs = now() + timeoutMs;

    try {
      let signedItemUrl = itemUrl;
      let sasToken: string | undefined;

      if (isPlanetaryComputer) {
        sasToken = await resolvePlanetaryComputerSasToken({
          cacheKey: 'sentinel-2-l2a',
          sasTokenUrl,
          cache: sasCache,
          fetchImpl,
          deadlineMs,
          now
        });
        signedItemUrl = appendSasTokenToBlobUrl(itemUrl, sasToken);
      }

      const remainingMs = deadlineMs - now();
      if (remainingMs <= 0) {
        throw new DOMException('TiTiler upstream request timed out', 'TimeoutError');
      }

      const target = new URL(
        `${titilerUrl.replace(/\/$/, '')}/stac/tiles/${request.z}/${request.x}/${request.y}.png`
      );
      target.searchParams.set('url', signedItemUrl);
      if (isPlanetaryComputer) {
        target.searchParams.append('assets', 'B08');
        target.searchParams.append('assets', 'B04');
        target.searchParams.set('expression', PLANETARY_COMPUTER_NDVI_EXPRESSION);
        if (sasToken) {
          target.searchParams.set('sas_token', sasToken);
        }
      } else {
        target.searchParams.append('assets', 'nir');
        target.searchParams.append('assets', 'red');
        target.searchParams.set('expression', ELEMENT84_NDVI_EXPRESSION);
      }
      target.searchParams.set('asset_as_band', 'true');
      target.searchParams.set('rescale', '-1,1');
      target.searchParams.set('colormap_name', 'rdylgn');

      const upstream = await fetchImpl(target, { signal: AbortSignal.timeout(remainingMs) });
      if (!upstream.ok) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(502).json({
          code: 'TITILER_ERROR',
          message: `TiTiler returned status ${upstream.status}.`,
          available: false,
          provenance: { evidenceTier: 1, provider }
        } satisfies TileUnavailableResponse);
        return;
      }

      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.status(200).type('png').send(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (isTimeoutError(error)) {
        res.status(504).json({
          code: 'TITILER_TIMEOUT',
          message: 'Upstream NDVI tile request timed out.',
          available: false,
          provenance: { evidenceTier: 1, provider }
        } satisfies TileUnavailableResponse);
        return;
      }
      const message = error instanceof SasSigningError
        ? error.message
        : 'Upstream NDVI tile service is temporarily unavailable.';
      res.status(502).json({
        code: 'TITILER_ERROR',
        message,
        available: false,
        provenance: { evidenceTier: 1, provider }
      } satisfies TileUnavailableResponse);
    }
  };
}

export function createNdviRouter(service = new NdviStacService(), tileProxy = createTileProxyHandler()): Router {
  const router = Router();

  router.get('/api/raster/stac/ndvi', async (req: Request, res: Response) => {
    try {
      const query = validateNdviQuery(req.query as Record<string, unknown>);
      const scenes = await service.searchScenes(query);
      return res.json({ query, scenes, count: scenes.length });
    } catch (error) {
      if (error instanceof NdviQueryValidationError) {
        return res.status(400).json({ code: error.code, message: error.message });
      }
      return res.status(504).json({ code: 'STAC_UNAVAILABLE', message: 'STAC search is temporarily unavailable.' });
    }
  });

  router.get('/api/raster/stac/tiles/:z/:x/:y.png', async (req: Request, res: Response) => {
    try {
      validateNdviTileQuery(req.query as Record<string, unknown>);
      await tileProxy({
        z: String(req.params.z),
        x: String(req.params.x),
        y: String(req.params.y),
        query: req.query as Record<string, string | undefined>
      }, res);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (error instanceof NdviQueryValidationError) {
        res.status(400).json({ code: error.code, message: error.message });
        return;
      }
      if (isTimeoutError(error)) {
        res.status(504).json({
          code: 'TITILER_TIMEOUT',
          message: 'Upstream NDVI tile request timed out.',
          available: false,
          provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
        } satisfies TileUnavailableResponse);
        return;
      }
      res.status(502).json({
        code: 'TITILER_ERROR',
        message: 'Upstream NDVI tile service is temporarily unavailable.',
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      } satisfies TileUnavailableResponse);
    }
  });

  return router;
}
