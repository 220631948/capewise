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
  NdviQueryValidationError,
  NdviStacService,
  TITILER_STAC_NDVI_EXPRESSION,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery
} from '@/services/earthObservation/ndviService';
import type { TileUnavailableResponse } from '@/types/earthObservation';

export interface TileProxyOptions {
  titilerUrl?: string;
  fetchImpl?: typeof fetch;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === 'TimeoutError' || error.name === 'AbortError') {
    return true;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
    return true;
  }
  return /timed?\s*out|aborted/i.test(error.message);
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

    const rawAssetUrl = request.query.assetUrl ?? request.query.itemUrl;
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

    const target = new URL(`${titilerUrl.replace(/\/$/, '')}/stac/tiles/${request.z}/${request.x}/${request.y}.png`);
    target.searchParams.set('url', assetUrl);
    target.searchParams.append('assets', 'nir');
    target.searchParams.append('assets', 'red');
    target.searchParams.set('expression', TITILER_STAC_NDVI_EXPRESSION);
    target.searchParams.set('rescale', '-1,1');
    target.searchParams.set('colormap_name', 'rdylgn');

    let upstream: globalThis.Response;
    try {
      upstream = await fetchImpl(target, { signal: AbortSignal.timeout(8_000) });
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (isTimeoutError(error)) {
        res.status(504).json({
          code: 'TITILER_TIMEOUT',
          message: 'TiTiler tile request timed out.',
          available: false,
          provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
        } satisfies TileUnavailableResponse);
        return;
      }
      res.status(502).json({
        code: 'TITILER_ERROR',
        message: 'TiTiler tile request failed.',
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
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      if (error instanceof NdviQueryValidationError) {
        res.status(400).json({ code: error.code, message: error.message });
        return;
      }
      if (isTimeoutError(error)) {
        res.status(504).json({
          code: 'TITILER_TIMEOUT',
          message: 'TiTiler tile request timed out.',
          available: false,
          provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
        } satisfies TileUnavailableResponse);
        return;
      }
      res.status(502).json({
        code: 'TITILER_ERROR',
        message: 'TiTiler tile request failed.',
        available: false,
        provenance: { evidenceTier: 1, provider: 'Element84 Earth Search' }
      } satisfies TileUnavailableResponse);
    }
  });

  return router;
}
