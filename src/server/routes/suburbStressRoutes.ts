/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.ts
 * PURPOSE:
 *   Public rate-limited Express route for Suburb & Infrastructure Stress 360°
 *   (GET /api/suburbs/stress).
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { getSuburbStressSnapshot } from '../../services/suburbStressService.ts';

export async function handleSuburbStressRequest(req: Request, res: Response): Promise<Response> {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const rawMin = req.query.minSample !== undefined ? Number(req.query.minSample) : undefined;
    const minSample = rawMin !== undefined && Number.isFinite(rawMin) ? rawMin : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const includeIndustrial = req.query.includeIndustrial === 'true';
    const includeSuppressed = req.query.includeSuppressed === 'true';

    const snapshot = await getSuburbStressSnapshot({
      search,
      minSample,
      includeIndustrial,
      includeSuppressed,
      limit,
    });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: snapshot });
  } catch {
    return res.status(500).json({
      code: 'SUBURB_STRESS_ERROR',
      message: 'Suburb stress benchmarks could not be assembled.',
    });
  }
}

export function createSuburbStressRouter(limiter?: RequestHandler): Router {
  const router = Router();
  if (limiter) {
    router.get('/api/suburbs/stress', limiter, (req, res) => {
      void handleSuburbStressRequest(req, res);
    });
  } else {
    router.get('/api/suburbs/stress', (req, res) => {
      void handleSuburbStressRequest(req, res);
    });
  }
  return router;
}
