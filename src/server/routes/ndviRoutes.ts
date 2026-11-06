/**
 * ============================================================
 * FILE: src/server/routes/ndviRoutes.ts
 * PURPOSE:   Express route abstraction for Sentinel-2 NDVI STAC queries and tiles.
 * RESPONSIBILITIES:   - Validate query parameters before external calls.
 *   - Enforce auth, bounded tile coordinates, query allowlists, and upstream host allowlist.
 *   - Return normalized scene metadata and structured TiTiler unavailability.
 * ARCHITECTURE ROLE:  Mountable API router; server.ts integration owns middleware order.
 * KEY ELEMENTS:       - createNdviRouter, createTileProxyHandler
 * DEPENDENCIES:       - express, NdviStacService, fetch.
 * DATA FLOW:  Input: HTTP bbox/date/cloud/expression and tile coordinates. Output: JSON or PNG.
 * CHANGE NOTES:  - Tile proxy blocks arbitrary upstream hosts/schemes and forwards only allowlisted query params.
 *   - z/x/y are integer-bounded (z 0-22, x/y within WebMercator tile space).
 *   - No fake image bytes are generated when TiTiler is unavailable or blocked.
 * AI AGENT NOTES:  - Keep upstream hosts bounded by timeout and provenance-labelled.
 *   - Do not widen the host or query allowlists without SSRF review.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import {
  NdviQueryValidationError,
  NdviStacService,
  validateNdviQuery,
  validateNdviTileQuery
} from '@/services/earthObservation/ndviService';
import type { TileUnavailableResponse } from '@/types/earthObservation';

export interface TileProxyOptions {
  titilerUrl?: string;
  fetchImpl?: typeof fetch;
  allowedHosts?: string[];
  requireAuthMiddleware?: RequestHandler;
}

type TileErrorCode = 'INVALID_TILE_COORDINATES' | 'INVALID_TILE_QUERY' | 'TITILER_UNAVAILABLE' | 'TITILER_ERROR';

const DEFAULT_ALLOWED_HOSTS = ['titiler.xyz', 'localhost', '[IP_REDACTED]'];
const MAX_Z = 22;
const TILE_QUERY_ALLOWLIST = new Set(['expression', 'url', 'assets', 'asset_bidx', 'bidx', 'rescale', 'colormap_name']);

function jsonError(res: Response, status: number, code: TileErrorCode, message: string): void {
  if (code === 'TITILER_UNAVAILABLE' || code === 'TITILER_ERROR') {
    const unavailable: TileUnavailableResponse = {
      code,
      message,
      available: false,
      provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
    };
    res.status(status).json(unavailable);
    return;
  }
  res.status(status).json({ code, message });
}

function parseTileInt(value: string, name: 'z' | 'x' | 'y', min: number, max: number): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be an integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }
  return parsed;
}

function hostAllowed(hostname: string, allowedHosts: string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowedHosts.some((allowed) => lower === allowed || lower.endsWith(`.${allowed}`));
}

export function isAllowedTileUpstream(rawUrl: string, allowedHosts = DEFAULT_ALLOWED_HOSTS): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return hostAllowed(parsed.hostname, allowedHosts);
  } catch {
    return false;
  }
}

function buildAllowedTileQuery(query: Record<string, string | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== 'string') continue;
    if (!TILE_QUERY_ALLOWLIST.has(key)) continue;
    if (value.length > 512) continue;
    params.set(key, value);
  }
  return params;
}

export function createTileProxyHandler(options: TileProxyOptions = {}) {
  const titilerUrl = options.titilerUrl ?? process.env.TITILER_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const allowedHosts = options.allowedHosts ?? DEFAULT_ALLOWED_HOSTS;

  return async function proxyTile(
    request: { z: string; x: string; y: string; query: Record<string, string | undefined> },
    res: Response
  ): Promise<void> {
    if (!titilerUrl || !isAllowedTileUpstream(titilerUrl, allowedHosts)) {
      jsonError(res, 503, 'TITILER_UNAVAILABLE', 'NDVI tile rendering is unavailable because TiTiler is not configured.');
      return;
    }

    let z: number;
    let x: number;
    let y: number;
    try {
      z = parseTileInt(request.z, 'z', 0, MAX_Z);
      const maxTile = (1 << Math.min(z, 30)) - 1;
      x = parseTileInt(request.x, 'x', 0, maxTile);
      y = parseTileInt(request.y, 'y', 0, maxTile);
    } catch (error) {
      jsonError(res, 400, 'INVALID_TILE_COORDINATES', error instanceof Error ? error.message : 'Invalid tile coordinates.');
      return;
    }

    const params = buildAllowedTileQuery(request.query);
    if (Object.keys(request.query).length > 0 && [...params.keys()].length === 0) {
      const hadOnlyDisallowed = Object.entries(request.query).some(([key, value]) => typeof value === 'string' && !TILE_QUERY_ALLOWLIST.has(key));
      if (hadOnlyDisallowed) {
        jsonError(res, 400, 'INVALID_TILE_QUERY', 'Tile query contains unsupported parameters.');
        return;
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const upstreamUrl = new URL(`/cog/tiles/WebMercatorQuad/${z}/${x}/${y}.png`, titilerUrl);
      upstreamUrl.search = params.toString();
      if (!isAllowedTileUpstream(upstreamUrl.toString(), allowedHosts)) {
        jsonError(res, 503, 'TITILER_UNAVAILABLE', 'NDVI tile rendering is unavailable.');
        return;
      }
      const upstream = await fetchImpl(upstreamUrl.toString(), { signal: controller.signal });
      if (!upstream.ok) {
        jsonError(res, 503, 'TITILER_ERROR', 'NDVI tile renderer returned an unavailable response.');
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'image/png');
      res.status(200).send(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      jsonError(res, 503, 'TITILER_ERROR', 'NDVI tile renderer request failed or timed out.');
    } finally {
      clearTimeout(timeout);
    }
  };
}

export function createNdviRouter(service = new NdviStacService(), options: TileProxyOptions = {}): Router {
  const router = Router();
  if (options.requireAuthMiddleware) {
    router.use(options.requireAuthMiddleware);
  }
  const proxyTile = createTileProxyHandler(options);

  router.get('/api/raster/ndvi/scenes', async (req: Request, res: Response) => {
    try {
      const query = validateNdviQuery(req.query);
      const scenes = await service.searchScenes(query);
      res.json({ scenes, provenance: scenes[0]?.provenance ?? null });
    } catch (error) {
      if (error instanceof NdviQueryValidationError) {
        res.status(400).json({ code: error.code, message: error.message });
        return;
      }
      res.status(504).json({ code: 'NDVI_SEARCH_TIMEOUT', message: 'STAC scene search timed out or failed.' });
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
    } catch {
      res.status(400).json({ code: 'INVALID_NDVI_QUERY', message: 'Invalid NDVI tile query.' });
    }
    await proxyTile({ z, x, y, query }, res);
  });

  return router;
}