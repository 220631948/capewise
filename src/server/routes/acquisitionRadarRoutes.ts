/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.ts
 * PURPOSE:
 *   Express routes for Acquisition & Disposal Radar:
 *   - GET /api/planning/acquisition-radar/preview (public, rate-limited; fails closed
 *     with HTTP 200 and dataStatus: 'upstream-unavailable' with zero seed rows)
 *   - GET /api/planning/acquisition-radar (authenticated; joins live CoCT datasets
 *     via getLiveAcquisitionRadar and fails closed with HTTP 503 + no-store on outage)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Updated header to reflect fail-closed preview and live authenticated joins.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import {
  getAcquisitionRadarPreview,
  getLiveAcquisitionRadar,
  type AcquisitionRadarResult,
} from '../../services/planning/acquisitionRadarService.ts';

export interface AcquisitionRadarRouteDeps {
  getLiveRadar?: (opts: { suburb?: string; limit?: number }) => Promise<AcquisitionRadarResult>;
}

export function handleAcquisitionRadarPreview(req: Request, res: Response): Response {
  const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
  const result = getAcquisitionRadarPreview({ suburb });
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).json({ data: result });
}

export async function handleAcquisitionRadarFull(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDeps = {},
): Promise<Response> {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const loadLive = deps.getLiveRadar ?? getLiveAcquisitionRadar;
    const result = await loadLive({ suburb, limit });

    if (result.dataStatus === 'upstream-unavailable') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Live City of Cape Town acquisition radar datasets are temporarily unavailable.',
        data: result,
      });
    }

    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.status(200).json({ data: result });
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Live acquisition radar rankings could not be assembled.',
    });
  }
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  previewLimiter?: RequestHandler,
  deps: AcquisitionRadarRouteDeps = {},
): Router {
  const router = Router();
  if (previewLimiter) {
    router.get('/api/planning/acquisition-radar/preview', previewLimiter, (req, res) => {
      handleAcquisitionRadarPreview(req, res);
    });
  } else {
    router.get('/api/planning/acquisition-radar/preview', (req, res) => {
      handleAcquisitionRadarPreview(req, res);
    });
  }
  router.get('/api/planning/acquisition-radar', requireAuthMiddleware, (req, res) => {
    void handleAcquisitionRadarFull(req, res, deps);
  });
  return router;
}
