/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.ts
 * PURPOSE:
 *   Express routes for Acquisition & Disposal Radar:
 *   - GET /api/planning/acquisition-radar (dual-mode, rate-limited: verifies
 *     Bearer token when present and joins live CoCT datasets via
 *     getLiveAcquisitionRadar, failing closed with HTTP 503 + no-store on
 *     outage; falls back to public top-3 preview when absent; returns HTTP 401
 *     on invalid/expired Authorization headers)
 *   - GET /api/planning/acquisition-radar/preview (backwards-compatible public
 *     alias, rate-limited; fails closed with HTTP 200 and
 *     dataStatus: 'upstream-unavailable' with zero seed rows)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Converted GET /api/planning/acquisition-radar to dual-mode with
 *     optional auth resolution and strict Cache-Control / Vary: Authorization headers.
 *   - 2026-12-31: Enforced default express-rate-limit middleware fallback on both
 *     Acquisition Radar routes so authorization is always rate-limited (CodeQL CWE-770).
 *   - 2026-12-31: Wired authenticated path to async getLiveAcquisitionRadar() with
 *     fail-closed HTTP 503 + Cache-Control: no-store on upstream outage.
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
import {
  getAcquisitionRadar,
  getAcquisitionRadarPreview,
  getLiveAcquisitionRadar,
  type AcquisitionRadarResult,
} from '../../services/planning/acquisitionRadarService.ts';

export interface AcquisitionRadarRouteDeps {
  getLiveRadar?: (opts: { suburb?: string; limit?: number }) => Promise<AcquisitionRadarResult>;
  getAcquisitionRadar?: typeof getAcquisitionRadar;
}

export type AcquisitionRadarRouteDependencies = AcquisitionRadarRouteDeps;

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

export function handleAcquisitionRadarPreview(
  req: Request,
  res: Response,
  deps: AcquisitionRadarRouteDeps = {},
): Response {
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const result = deps.getAcquisitionRadar
      ? deps.getAcquisitionRadar({ suburb, authenticated: false })
      : getAcquisitionRadarPreview({ suburb });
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
  deps: AcquisitionRadarRouteDeps = {},
): Promise<Response> {
  res.setHeader('Vary', 'Authorization');
  try {
    const suburb = typeof req.query.suburb === 'string' ? req.query.suburb : undefined;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : undefined;
    const result = deps.getLiveRadar
      ? await deps.getLiveRadar({ suburb, limit })
      : deps.getAcquisitionRadar
        ? deps.getAcquisitionRadar({ suburb, authenticated: true, limit })
        : await getLiveAcquisitionRadar({ suburb, limit });

    if (result.dataStatus === 'upstream-unavailable') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'Live City of Cape Town acquisition radar datasets are temporarily unavailable.',
        data: result,
      });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ data: result });
  } catch {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(500).json({
      code: 'ACQUISITION_RADAR_ERROR',
      message: 'Live acquisition radar rankings could not be assembled.',
    });
  }
}

export function createAcquisitionRadarRouter(
  requireAuthMiddleware: RequestHandler,
  limiter?: RequestHandler,
  deps: AcquisitionRadarRouteDeps = {},
): Router {
  const router = Router();
  const optionalAuth = createOptionalRadarAuthMiddleware(requireAuthMiddleware);
  const radarLimiter =
    limiter ??
    rateLimit({
      windowMs: 60 * 1000,
      limit: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many Acquisition Radar requests. Please wait a minute and try again.',
      },
    });
  router.get('/api/planning/acquisition-radar/preview', radarLimiter, (req, res) => {
    handleAcquisitionRadarPreview(req, res, deps);
  });

  const dualModeHandler: RequestHandler = (req, res) => {
    if (res.locals.acquisitionRadarAuthenticated === true) {
      void handleAcquisitionRadarFull(req, res, deps);
      return;
    }
    handleAcquisitionRadarPreview(req, res, deps);
  };

  router.get('/api/planning/acquisition-radar', radarLimiter, optionalAuth, dualModeHandler);

  return router;
}
