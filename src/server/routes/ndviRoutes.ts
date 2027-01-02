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
 *   - 2026-12-31: Wired request-scoped AbortController, premature close cancellation,
 *     18s route deadline budget, and SentinelCogDeps support in createSpectralSampleHandler.
 * AI AGENT NOTES:  - Keep all upstream hosts bounded by timeout and provenance-labelled.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import {
  NdviQueryValidationError,
  NdviStacService,
  validateNdviAssetUrl,
  validateNdviQuery,
  validateNdviTileQuery,
  validateSpectralSampleQuery
} from '@/services/earthObservation/ndviService';
import {
  searchAndSampleSentinelCog,
  type SentinelCogDeps
} from '@/services/earthObservation/sentinelCogSampler';
import type {
  SpectralSampleQueryInput,
  SpectralSampleResult,
  TileUnavailableResponse
} from '@/types/earthObservation';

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

    const target = new URL(`${titilerUrl.replace(/\/$/, '')}/cog/tiles/${request.z}/${request.x}/${request.y}.png`);
    target.searchParams.set('expression', request.query.expression ?? '(B08-B04)/(B08+B04)');
    target.searchParams.set('url', assetUrl);

    const upstream = await fetchImpl(target, { signal: AbortSignal.timeout(8_000) });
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

export type SpectralSampleFn = (
  query: SpectralSampleQueryInput,
  deps?: SentinelCogDeps,
) => Promise<SpectralSampleResult>;

export interface SpectralSampleHandlerOptions {
  routeDeadlineMs?: number;
}

export const DEFAULT_SPECTRAL_ROUTE_DEADLINE_MS = 18_000;

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    const err = new Error('aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export function createSpectralSampleHandler(
  sampleSpectra: SpectralSampleFn = searchAndSampleSentinelCog,
  options: SpectralSampleHandlerOptions = {},
) {
  const routeDeadlineMs = options.routeDeadlineMs ?? DEFAULT_SPECTRAL_ROUTE_DEADLINE_MS;

  return async function handleSample(req: Request, res: Response): Promise<void> {
    let query: SpectralSampleQueryInput;
    try {
      query = validateSpectralSampleQuery(req.query as Record<string, unknown>);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        code: 'INVALID_NDVI_QUERY',
        message: error instanceof Error ? error.message : 'Invalid spectral sample query.'
      });
      return;
    }

    const controller = new AbortController();
    let clientDisconnected = false;
    let timedOut = false;

    const onReqClose = () => {
      if (!res.writableEnded && (req.aborted || req.complete !== true)) {
        clientDisconnected = true;
        controller.abort(new Error('Client disconnected'));
      }
    };
    const onResClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        controller.abort(new Error('Client disconnected'));
      }
    };

    const hasReqOn = typeof req.on === 'function';
    const hasResOn = typeof res.on === 'function';
    if (hasReqOn) {
      req.on('close', onReqClose);
    }
    if (hasResOn) {
      res.on('close', onResClose);
    }

    const timer = setTimeout(() => {
      timedOut = true;
      const err = new Error('Sentinel-2 spectral sampling route deadline exceeded.');
      err.name = 'AbortError';
      controller.abort(err);
    }, routeDeadlineMs);

    try {
      const samplePromise = sampleSpectra(query, {
        signal: controller.signal,
        timeoutMs: routeDeadlineMs,
      });
      const result = await raceWithAbort(samplePromise, controller.signal);

      if (clientDisconnected || res.writableEnded) {
        return;
      }
      if (result.status === 'upstream_unavailable') {
        res.setHeader('Cache-Control', 'no-store');
        const status = result.unavailableReason === 'timeout' ? 504 : 502;
        res.status(status).json({
          code: result.unavailableReason === 'timeout' ? 'STAC_TIMEOUT' : 'STAC_UNAVAILABLE',
          message: result.indexUnavailableReason ?? 'Sentinel-2 spectral sampling is unavailable.',
          data: result
        });
        return;
      }

      if (result.indexComputed) {
        const maxAge = result.degradedBands && result.degradedBands.length > 0 ? 60 : 3600;
        res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
      } else {
        res.setHeader('Cache-Control', 'no-store');
      }
      res.status(200).json({ data: result });
    } catch {
      if (clientDisconnected || res.writableEnded) {
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      if (timedOut) {
        res.status(504).json({
          code: 'STAC_TIMEOUT',
          message: 'Sentinel-2 spectral sampling timed out.'
        });
        return;
      }
      res.status(502).json({
        code: 'STAC_UNAVAILABLE',
        message: 'Sentinel-2 spectral sampling failed.'
      });
    } finally {
      clearTimeout(timer);
      if (typeof req.off === 'function') {
        req.off('close', onReqClose);
      } else if (typeof req.removeListener === 'function') {
        req.removeListener('close', onReqClose);
      }
      if (typeof res.off === 'function') {
        res.off('close', onResClose);
      } else if (typeof res.removeListener === 'function') {
        res.removeListener('close', onResClose);
      }
    }
  };
}

export function createNdviRouter(
  service = new NdviStacService(),
  tileProxy = createTileProxyHandler(),
  sampleSpectra: SpectralSampleFn = searchAndSampleSentinelCog
): Router {
  const router = Router();
  const sampleHandler = createSpectralSampleHandler(sampleSpectra);

  router.get('/api/raster/stac/sample', sampleHandler);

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
