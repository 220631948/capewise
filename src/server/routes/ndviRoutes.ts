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
 *   - A tile request must carry an allowlisted STAC asset URL and bounded non-negative
 *     integer z/x/y coordinates; the handler never forwards arbitrary caller-supplied
 *     hosts or path segments to the raster worker.
 *   - Successful tiles are publicly cacheable for 7 days; failures are no-store.
 * AI AGENT NOTES:  - Keep all upstream hosts bounded by timeout and provenance-labelled.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import {
  NdviQueryValidationError,
  NdviStacService,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery
} from '@/services/earthObservation/ndviService';
import type { TileUnavailableResponse } from '@/types/earthObservation';

const MAX_TILE_ZOOM = 24;
const MAX_TILE_INDEX = 2 ** MAX_TILE_ZOOM - 1;

function parseTileCoord(raw: string, max: number): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    return null;
  }
  return value;
}

export interface TileProxyOptions {
  titilerUrl?: string;
  fetchImpl?: typeof fetch;
}

export function createTileProxyHandler(options: TileProxyOptions = {}) {
  const titilerUrl = options.titilerUrl ?? process.env.TITILER_URL;
  const fetchImpl = options.fetchImpl ?? fetch;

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

    const z = parseTileCoord(request.z, MAX_TILE_ZOOM);
    const x = parseTileCoord(request.x, MAX_TILE_INDEX);
    const y = parseTileCoord(request.y, MAX_TILE_INDEX);
    if (z === null || x === null || y === null) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'Tile coordinates z, x, and y must be valid non-negative integers.'
      });
      return;
    }

    const rawAssetUrl = request.query.assetUrl;
    if (!rawAssetUrl) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'assetUrl is required and must resolve to an allowlisted STAC asset host.'
      });
      return;
    }

    let assetUrl: string;
    try {
      assetUrl = validateNdviAssetUrl(rawAssetUrl);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: error instanceof Error ? error.message : 'assetUrl is not an allowlisted STAC asset URL.'
      });
      return;
    }

    const target = new URL(`${titilerUrl.replace(/\/$/, '')}/cog/tiles/${z}/${x}/${y}.png`);
    target.searchParams.set('expression', request.query.expression ?? '(B08-B04)/(B08+B04)');
    target.searchParams.set('url', assetUrl);
    target.searchParams.set('rescale', '-1,1');
    const ALLOWED_COLORMAPS = new Set(['rdylgn', 'viridis', 'ylgn']);
    const requestedColormap = (request.query.colormap_name ?? 'rdylgn').toLowerCase();
    target.searchParams.set('colormap_name', ALLOWED_COLORMAPS.has(requestedColormap) ? requestedColormap : 'rdylgn');

    let upstream: globalThis.Response;
    try {
      upstream = await fetchImpl(target, { signal: AbortSignal.timeout(8_000) });
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        code: 'TITILER_UNAVAILABLE',
        message: 'NDVI tile rendering worker is temporarily unreachable.',
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      } satisfies TileUnavailableResponse);
      return;
    }

    if (!upstream.ok) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        code: 'TITILER_ERROR',
        message: `TiTiler returned status ${upstream.status}.`,
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      } satisfies TileUnavailableResponse);
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.status(200).type('png').send(Buffer.from(await upstream.arrayBuffer()));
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
    } catch {
      res.status(400).json({ code: 'INVALID_NDVI_QUERY', message: 'Invalid NDVI tile query.' });
    }
  });

  return router;
}
