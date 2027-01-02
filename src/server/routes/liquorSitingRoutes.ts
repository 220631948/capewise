/**
 * ============================================================
 * FILE: src/server/routes/liquorSitingRoutes.ts
 * PURPOSE:
 *   Express route adapter for server-side 500m Western Cape Liquor Act (WCLA)
 *   Section 34(1)(e) sensitive-site spatial buffer screening.
 *
 * RESPONSIBILITIES:
 *   - Expose POST /api/permitwise/liquor/sensitive-sites.
 *   - Enforce rate limiting before authentication and upstream GIS/Overpass queries.
 *   - Validate EPSG:4326 [lng, lat] coordinates via extractValidLngLat and reject
 *     invalid or [0, 0] coordinates with HTTP 400.
 *   - Delegate to screenLiquorSensitiveSites and return LiquorSensitiveScreeningResult.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over LiquorSensitiveSiteScreener.ts so browser clients
 *   (LiquorSitingWorkbench.tsx) never issue direct cross-origin requests to
 *   CoCT ODP or Overpass mirrors under strict production CSP.
 *
 * KEY ELEMENTS:
 *   - handleLiquorSensitiveSitesRequest()
 *   - createLiquorSitingRouter()
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, ../authGuard
 *   - ../../services/permitwise/LiquorSensitiveSiteScreener
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input:  authenticated POST with { coordinates: [lng, lat], radiusMeters? }
 *   Output: LiquorSensitiveScreeningResult JSON (HTTP 200) or structured 4xx/5xx error
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to move browser liquor sensitive-site screening to a
 *     dedicated server endpoint with CoCT failover and exact distance recomputation.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import {
  DEFAULT_LIQUOR_BUFFER_RADIUS_M,
  DEFAULT_ODP_TIMEOUT_MS,
  screenLiquorSensitiveSites,
  type LiquorSensitiveScreenerOptions,
  type LiquorSensitiveScreeningResult,
} from '../../services/permitwise/LiquorSensitiveSiteScreener.ts';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards.ts';

export interface LiquorSitingRouteDependencies {
  screenLiquorSensitiveSites?: (
    coordinates: readonly [number, number] | null | undefined,
    options?: LiquorSensitiveScreenerOptions,
  ) => Promise<LiquorSensitiveScreeningResult>;
  screenerOptions?: Omit<LiquorSensitiveScreenerOptions, 'radiusMeters'>;
}

export async function handleLiquorSensitiveSitesRequest(
  req: Request,
  res: Response,
  deps: LiquorSitingRouteDependencies = {},
): Promise<Response> {
  const authed = req as AuthedRequest;
  if (!authed.auth && !(req as Request & { user?: unknown }).user) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawCoords =
    body.coordinates ??
    (body.lng !== undefined && body.lat !== undefined ? [body.lng, body.lat] : null);
  const coords = extractValidLngLat(rawCoords, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    return res.status(400).json({
      code: 'INVALID_LIQUOR_SCREENING_REQUEST',
      message: 'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    });
  }

  let radiusMeters = DEFAULT_LIQUOR_BUFFER_RADIUS_M;
  if (body.radiusMeters !== undefined) {
    if (
      typeof body.radiusMeters !== 'number' ||
      !Number.isFinite(body.radiusMeters) ||
      body.radiusMeters <= 0
    ) {
      return res.status(400).json({
        code: 'INVALID_LIQUOR_SCREENING_REQUEST',
        message: 'radiusMeters must be a positive finite number.',
      });
    }
    radiusMeters = Math.min(Math.max(Math.round(body.radiusMeters), 50), 2000);
  }

  const screener = deps.screenLiquorSensitiveSites ?? screenLiquorSensitiveSites;

  try {
    const result = await screener(coords, {
      timeoutMs: DEFAULT_ODP_TIMEOUT_MS,
      ...deps.screenerOptions,
      radiusMeters,
    });
    return res.status(200).json(result);
  } catch {
    return res.status(500).json({
      code: 'LIQUOR_SCREENING_ERROR',
      message: 'Unable to complete 500m sensitive-site spatial screening.',
    });
  }
}

export function createLiquorSitingRouter(
  requireAuthMiddleware: RequestHandler,
  rateLimitMiddleware?: RequestHandler,
  deps: LiquorSitingRouteDependencies = {},
): Router {
  const router = Router();
  const limiter =
    rateLimitMiddleware ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many liquor sensitive-site screening requests. Please wait a minute and try again.',
      },
    });

  router.post(
    '/api/permitwise/liquor/sensitive-sites',
    limiter,
    requireAuthMiddleware,
    (req, res) => {
      void handleLiquorSensitiveSitesRequest(req, res, deps);
    },
  );

  return router;
}
