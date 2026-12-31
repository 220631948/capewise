/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.ts
 * PURPOSE:
 *   Express routes for Acquisition & Disposal Radar:
 *   - GET /api/planning/acquisition-radar/preview (public, rate-limited, top 3 per suburb)
 *   - GET /api/planning/acquisition-radar (authenticated, full ranked list)
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { getAcquisitionRadar } from '../../services/planning/acquisitionRadarService.ts';

export interface AcquisitionRadarRouteDependencies {
  getAcquisitionRadar?: typeof getAcquisitionRadar;
}

export function handleAcquisitionRadarPreview(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDependencies = {},
): Response {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const fetchRadar = deps.getAcquisitionRadar ?? getAcquisitionRadar;
    const result = fetchRadar({ suburb, authenticated: false });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: result });
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar preview could not be assembled.',
    });
  }
}

export function handleAcquisitionRadarFull(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDependencies = {},
): Response {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const fetchRadar = deps.getAcquisitionRadar ?? getAcquisitionRadar;
    const result = fetchRadar({ suburb, authenticated: true, limit });
    return res.status(200).json({ data: result });
  } catch {
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar could not be assembled.',
    });
  }
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  limiter?: RequestHandler,
  deps: AcquisitionRadarRouteDependencies = {},
): Router {
  const router = Router();
  if (limiter) {
    router.get('/api/planning/acquisition-radar/preview', limiter, (req, res) => {
      handleAcquisitionRadarPreview(req, res, deps);
    });
    router.get('/api/planning/acquisition-radar', limiter, requireAuthMiddleware, (req, res) => {
      handleAcquisitionRadarFull(req, res, deps);
    });
  } else {
    router.get('/api/planning/acquisition-radar/preview', (req, res) => {
      handleAcquisitionRadarPreview(req, res, deps);
    });
    router.get('/api/planning/acquisition-radar', requireAuthMiddleware, (req, res) => {
      handleAcquisitionRadarFull(req, res, deps);
    });
  }
  return router;
}
