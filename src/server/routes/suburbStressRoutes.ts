/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.ts
 * PURPOSE:
 *   Public rate-limited Express route for Suburb & Infrastructure Stress 360°
 *   (GET /api/suburbs/stress).
 *
 * RESPONSIBILITIES:
 *   - Parse query filters and fetch the live suburb stress snapshot.
 *   - Cache only verified live valuation roll snapshots (HTTP 200,
 *     Cache-Control: public, max-age=300).
 *   - Return non-cacheable HTTP 502/504 responses on upstream outages/timeouts.
 *   - Log, report, and redact unexpected HTTP 500 failures via sendSafeError.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import {
  getSuburbStressSnapshot,
  type SuburbStressQueryOptions,
  type SuburbStressSnapshot,
} from '../../services/suburbStressService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface SuburbStressRouteDeps {
  getSnapshot?: (opts: SuburbStressQueryOptions) => Promise<SuburbStressSnapshot>;
  getSuburbStressSnapshot?: typeof getSuburbStressSnapshot;
}

export type SuburbStressRouteDependencies = SuburbStressRouteDeps;

export async function handleSuburbStressRequest(
  req: Request,
  res: Response,
  deps: SuburbStressRouteDeps = {},
): Promise<Response> {
  const loadSnapshot =
    deps.getSnapshot ?? deps.getSuburbStressSnapshot ?? getSuburbStressSnapshot;
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const rawMin = req.query.minSample !== undefined ? Number(req.query.minSample) : undefined;
    const minSample = rawMin !== undefined && Number.isFinite(rawMin) ? rawMin : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const includeIndustrial = req.query.includeIndustrial === 'true';
    const includeSuppressed = req.query.includeSuppressed === 'true';

    const snapshot = await loadSnapshot({
      search,
      minSample,
      includeIndustrial,
      includeSuppressed,
      limit,
    });

    if (snapshot.provenance === 'live-arcgis-valuation-roll') {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).json({ data: snapshot });
    }

    const isTimeout = snapshot.unavailableReason === 'timeout';
    res.setHeader('Cache-Control', 'no-store');
    return res.status(isTimeout ? 504 : 502).json({
      code: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
      message: isTimeout
        ? 'The municipal valuation roll service timed out.'
        : 'The municipal valuation roll service is currently unavailable.',
      data: snapshot,
    });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    sendSafeError(res, err, {
      code: 'SUBURB_STRESS_ERROR',
      message: 'Suburb stress benchmarks could not be assembled.',
    });
    return res;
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
