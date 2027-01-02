/**
 * ============================================================
 * FILE: src/server/routes/infrastructureSitingRoutes.ts
 * PURPOSE:
 *   Express route adapter for parcel-level telecom (5G mast), EV fast-charging
 *   hub, and grid-scale BESS siting screening.
 *
 * RESPONSIBILITIES:
 *   - Expose POST /api/infrastructure/siting-screen.
 *   - Enforce rate limiting before authentication and upstream ODP queries.
 *   - Reject invalid or [0, 0] coordinates and unsupported profiles with HTTP 400.
 *   - Return structured InfrastructureSitingResult JSON with fail-closed caveats.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over infrastructureSitingService.ts.
 *
 * KEY ELEMENTS:
 *   - handleInfrastructureSitingRequest()
 *   - createInfrastructureSitingRouter()
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, ../authGuard, ../../services/infrastructure/infrastructureSitingService
 *
 * DATA FLOW:
 *   Input: authenticated POST with { coordinates: [lng, lat], profile, zoningCode?, parcelSg26?, erfAreaSqm? }
 *   Output: { data: InfrastructureSitingResult } JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 *   - 2026-12-31: Mount rateLimitMiddleware (with express-rate-limit fallback) directly
 *     before requireAuthMiddleware on POST /api/infrastructure/siting-screen (CodeQL CWE-770).
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';
import {
  InfrastructureSitingInputError,
  isInfrastructureAssetProfile,
  screenParcelInfrastructureSiting,
  type InfrastructureSitingDependencies,
} from '../../services/infrastructure/infrastructureSitingService.ts';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards.ts';

export async function handleInfrastructureSitingRequest(
  req: Request,
  res: Response,
  deps: InfrastructureSitingDependencies = {},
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
      code: 'INVALID_SITING_REQUEST',
      message: 'Valid EPSG:4326 [lng, lat] coordinates outside [0, 0] are required.',
    });
  }

  if (!isInfrastructureAssetProfile(body.profile)) {
    return res.status(400).json({
      code: 'INVALID_SITING_REQUEST',
      message: 'Valid asset profile is required (5g_mast, ev_charging_hub, or grid_scale_bess).',
    });
  }

  const zoningCode =
    typeof body.zoningCode === 'string' && body.zoningCode.trim() !== ''
      ? body.zoningCode.trim()
      : null;
  const parcelSg26 =
    typeof body.parcelSg26 === 'string' && body.parcelSg26.trim() !== ''
      ? body.parcelSg26.trim()
      : null;
  const erfAreaSqm =
    typeof body.erfAreaSqm === 'number' && Number.isFinite(body.erfAreaSqm) && body.erfAreaSqm > 0
      ? body.erfAreaSqm
      : null;

  try {
    const result = await screenParcelInfrastructureSiting(
      {
        coordinates: coords,
        profile: body.profile,
        zoningCode,
        parcelSg26,
        erfAreaSqm,
      },
      deps,
    );

    return res.status(200).json({ data: result });
  } catch (error) {
    if (error instanceof InfrastructureSitingInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'INFRASTRUCTURE_SITING_ERROR',
      message: 'Infrastructure siting screen could not be completed.',
    });
  }
}

export function createInfrastructureSitingRouter(
  requireAuthMiddleware: RequestHandler,
  rateLimitMiddleware?: RequestHandler,
  deps: InfrastructureSitingDependencies = {},
): Router {
  const router = Router();
  const limiter =
    rateLimitMiddleware ??
    rateLimit({
      windowMs: 60 * 1000,
      limit: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many infrastructure siting requests. Please wait a minute and try again.',
      },
    });
  router.post(
    '/api/infrastructure/siting-screen',
    limiter,
    requireAuthMiddleware,
    (req, res) => {
      void handleInfrastructureSitingRequest(req, res, deps);
    },
  );
  return router;
}
