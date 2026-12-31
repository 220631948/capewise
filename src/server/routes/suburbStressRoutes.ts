/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.ts
 * PURPOSE:
 *   Public rate-limited Express route for Suburb & Infrastructure Stress 360°
 *   (GET /api/suburbs/stress).
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import {
  getSuburbStressSnapshot,
  type SuburbStressQueryOptions,
  type SuburbStressSnapshot,
} from '../../services/suburbStressService.ts';

export interface SuburbStressRouteDeps {
  getSnapshot?: (opts: SuburbStressQueryOptions) => Promise<SuburbStressSnapshot>;
}

export async function handleSuburbStressRequest(
  req: Request,
  res: Response,
  deps: SuburbStressRouteDeps = {},
): Promise<Response> {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const rawMin = req.query.minSample !== undefined ? Number(req.query.minSample) : undefined;
    const minSample = rawMin !== undefined && Number.isFinite(rawMin) ? rawMin : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const includeIndustrial = req.query.includeIndustrial === 'true';
    const includeSuppressed = req.query.includeSuppressed === 'true';

    const loadSnapshot = deps.getSnapshot ?? getSuburbStressSnapshot;
    const snapshot = await loadSnapshot({
      search,
      minSample,
      includeIndustrial,
      includeSuppressed,
      limit,
    });

    if (snapshot.provenance === 'upstream-unavailable') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Live City of Cape Town valuation roll service is temporarily unavailable.',
        data: snapshot,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: snapshot });
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(500).json({
      code: 'SUBURB_STRESS_ERROR',
      message: 'Suburb stress benchmarks could not be assembled.',
    });
  }
}

export function createSuburbStressRouter(
  limiter?: RequestHandler,
  deps: SuburbStressRouteDeps = {},
): Router {
  const router = Router();
  if (limiter) {
    router.get('/api/suburbs/stress', limiter, (req, res) => {
      void handleSuburbStressRequest(req, res, deps);
    });
  } else {
    router.get('/api/suburbs/stress', (req, res) => {
      void handleSuburbStressRequest(req, res, deps);
    });
  }
  return router;
}
