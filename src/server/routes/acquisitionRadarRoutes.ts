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

export function handleAcquisitionRadarPreview(req: Request, res: Response): Response {
  const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
  const result = getAcquisitionRadar({ suburb, authenticated: false });
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.status(200).json({ data: result });
}

export function handleAcquisitionRadarFull(req: Request, res: Response): Response {
  const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
  const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
  const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
  const result = getAcquisitionRadar({ suburb, authenticated: true, limit });
  return res.status(200).json({ data: result });
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  previewLimiter?: RequestHandler,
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
    handleAcquisitionRadarFull(req, res);
  });
  return router;
}
