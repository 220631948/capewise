/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.ts
 * PURPOSE:
 *   Express routes for Acquisition & Disposal Radar:
 *   - GET /api/planning/acquisition-radar/preview (public, rate-limited, top 3 per suburb;
 *     fails closed with dataStatus: 'upstream-unavailable' on valuation roll outages)
 *   - GET /api/planning/acquisition-radar (authenticated, full ranked live cross-layer join;
 *     fails closed with dataStatus: 'upstream-unavailable' on valuation roll outages)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Updated handlers to await async live cross-layer getAcquisitionRadar
 *     with structured 500 error handling and fail-closed outage responses.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { getAcquisitionRadar } from '../../services/planning/acquisitionRadarService.ts';

export async function handleAcquisitionRadarPreview(req: Request, res: Response): Promise<Response> {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const result = await getAcquisitionRadar({ suburb, authenticated: false });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: result });
  } catch {
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar preview could not be assembled.',
    });
  }
}

export async function handleAcquisitionRadarFull(req: Request, res: Response): Promise<Response> {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const result = await getAcquisitionRadar({ suburb, authenticated: true, limit });
    return res.status(200).json({ data: result });
  } catch {
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar rankings could not be assembled.',
    });
  }
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  previewLimiter?: RequestHandler,
): Router {
  const router = Router();
  if (previewLimiter) {
    router.get('/api/planning/acquisition-radar/preview', previewLimiter, (req, res) => {
      void handleAcquisitionRadarPreview(req, res);
    });
  } else {
    router.get('/api/planning/acquisition-radar/preview', (req, res) => {
      void handleAcquisitionRadarPreview(req, res);
    });
  }
  router.get('/api/planning/acquisition-radar', requireAuthMiddleware, (req, res) => {
    void handleAcquisitionRadarFull(req, res);
  });
  return router;
}
