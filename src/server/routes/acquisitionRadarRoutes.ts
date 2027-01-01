/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.ts
 * PURPOSE:
 *   Express routes for Acquisition & Disposal Radar:
 *   - GET /api/planning/acquisition-radar (dual-mode, rate-limited: verifies
 *     Bearer token when present for full ranked live cross-layer join; falls back
 *     to public top-3 preview when absent; returns HTTP 401 on invalid/expired
 *     Authorization headers; fails closed with HTTP 200 and
 *     dataStatus: 'upstream-unavailable' on valuation roll outages)
 *   - GET /api/planning/acquisition-radar/preview (backwards-compatible public
 *     alias, rate-limited, top 3 per suburb; fails closed with HTTP 200 and
 *     dataStatus: 'upstream-unavailable' on valuation roll outages)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged dependency injection (AcquisitionRadarRouteDependencies)
 *     and 500 error Cache-Control / Vary headers from master (#2056) with async
 *     live cross-layer handlers.
 *   - 2026-12-31: Merged dual-mode optional auth, default express-rate-limit
 *     middleware (CodeQL CWE-770), and Cache-Control / Vary: Authorization headers
 *     from master (#2080) with async live cross-layer handlers and 500 error handling.
 *   - 2026-12-31: Updated handlers to await async live cross-layer getAcquisitionRadar
 *     with structured 500 error handling and fail-closed outage responses.
 * ============================================================
 */

import {
  Router,
  type Request,
  type Response,
  type NextFunction,
  type RequestHandler,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { getAcquisitionRadar } from '../../services/planning/acquisitionRadarService.ts';

export interface AcquisitionRadarRouteDependencies {
  getAcquisitionRadar?: typeof getAcquisitionRadar;
}

function hasAuthorizationHeader(req: Request): boolean {
  const raw = req.headers.authorization;
  return typeof raw === 'string' && raw.trim().length > 0;
}

export function createOptionalRadarAuthMiddleware(
  requireAuthMiddleware: RequestHandler,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!hasAuthorizationHeader(req)) {
      res.locals.acquisitionRadarAuthenticated = false;
      next();
      return;
    }

    const onVerified: NextFunction = (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      res.locals.acquisitionRadarAuthenticated = true;
      next();
    };

    try {
      const maybePromise = requireAuthMiddleware(req, res, onVerified) as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        void (maybePromise as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

export async function handleAcquisitionRadarPreview(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDependencies = {},
): Promise<Response> {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const fetchRadar = deps.getAcquisitionRadar ?? getAcquisitionRadar;
    const result = await fetchRadar({ suburb, authenticated: false });
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Vary', 'Authorization');
    return res.status(200).json({ data: result });
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Authorization');
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar preview could not be assembled.',
    });
  }
}

export async function handleAcquisitionRadarFull(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDependencies = {},
): Promise<Response> {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const fetchRadar = deps.getAcquisitionRadar ?? getAcquisitionRadar;
    const result = await fetchRadar({ suburb, authenticated: true, limit });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Authorization');
    return res.status(200).json({ data: result });
  } catch {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Authorization');
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Acquisition radar rankings could not be assembled.',
    });
  }
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  limiter?: RequestHandler,
  deps: AcquisitionRadarRouteDependencies = {},
): Router {
  const router = Router();
  const optionalAuth = createOptionalRadarAuthMiddleware(requireAuthMiddleware);
  const radarLimiter =
    limiter ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many Acquisition Radar requests. Please wait a minute and try again.',
      },
    });

  router.get('/api/planning/acquisition-radar/preview', radarLimiter, (req, res) => {
    void handleAcquisitionRadarPreview(req, res, deps);
  });

  const dualModeHandler: RequestHandler = (req, res) => {
    if (res.locals.acquisitionRadarAuthenticated === true) {
      void handleAcquisitionRadarFull(req, res, deps);
      return;
    }
    void handleAcquisitionRadarPreview(req, res, deps);
  };

  router.get('/api/planning/acquisition-radar', radarLimiter, optionalAuth, dualModeHandler);

  return router;
}
