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
 *   - Tile coordinates (z/x/y) are strictly validated within Web Mercator bounds,
 *     expressions are validated and canonicalized, upstream origin is verified,
 *     and redirects are disabled (`redirect: 'manual'`).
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

const CANONICAL_NDVI_EXPRESSION = '(B08-B04)/(B08+B04)' as const;
const MAX_TILE_ZOOM = 22;
const STRICT_NON_NEGATIVE_INT_RE = /^(?:0|[1-9]\d*)$/;

export interface TileCoordinates {
  z: number;
  x: number;
  y: number;
}

export function parseTileCoordinates(rawZ: string, rawX: string, rawY: string): TileCoordinates | null {
  if (
    !STRICT_NON_NEGATIVE_INT_RE.test(rawZ) ||
    !STRICT_NON_NEGATIVE_INT_RE.test(rawX) ||
    !STRICT_NON_NEGATIVE_INT_RE.test(rawY)
  ) {
    return null;
  }

  const z = Number.parseInt(rawZ, 10);
  const x = Number.parseInt(rawX, 10);
  const y = Number.parseInt(rawY, 10);

  if (!Number.isSafeInteger(z) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
    return null;
  }

  if (z < 0 || z > MAX_TILE_ZOOM) {
    return null;
  }

  const maxTileIndex = 2 ** z;
  if (x < 0 || x >= maxTileIndex || y < 0 || y >= maxTileIndex) {
    return null;
  }

  return { z, x, y };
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

    let titilerBase: URL;
    try {
      titilerBase = new URL(titilerUrl);
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        code: 'TITILER_UNAVAILABLE',
        message: 'NDVI tile rendering is unavailable because TiTiler is not configured.',
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      } satisfies TileUnavailableResponse);
      return;
    }

    const coords = parseTileCoordinates(request.z, request.x, request.y);
    if (!coords) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'Tile coordinates z, x, and y must be valid Web Mercator integers.'
      });
      return;
    }

    try {
      validateNdviTileQuery(request.query);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: error instanceof Error ? error.message : 'Invalid NDVI tile query.'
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

    const target = new URL(
      `${titilerBase.toString().replace(/\/+$/, '')}/cog/tiles/${coords.z}/${coords.x}/${coords.y}.png`
    );
    if (target.origin !== titilerBase.origin) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: 'Resolved tile URL origin does not match configured TiTiler origin.'
      });
      return;
    }

    target.searchParams.set('expression', CANONICAL_NDVI_EXPRESSION);
    target.searchParams.set('url', assetUrl);

    const upstream = await fetchImpl(target, {
      signal: AbortSignal.timeout(8_000),
      redirect: 'manual'
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        code: 'TITILER_ERROR',
        message: `TiTiler returned unexpected redirect status ${upstream.status}.`,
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
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({ code: 'INVALID_NDVI_QUERY', message: 'Invalid NDVI tile query.' });
    }
  });

  return router;
}
