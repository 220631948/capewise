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

import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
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
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import type {
  InfrastructureSitingResult,
  InfrastructureSitingTeaser,
  InfrastructureSuitabilityBand,
} from '../../types/infrastructureSiting.ts';

function hasAuthorizationHeader(req: Request): boolean {
  const raw = req.headers?.authorization;
  return typeof raw === 'string' && raw.trim().length > 0;
}

/**
 * Dual-mode auth middleware for POST /api/infrastructure/siting-screen.
 * Guests without an Authorization header proceed to the redacted teaser branch;
 * callers presenting a Bearer token are verified by requireAuthMiddleware.
 */
export function createOptionalSitingAuthMiddleware(
  requireAuthMiddleware: RequestHandler,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!hasAuthorizationHeader(req)) {
      res.locals.sitingAuthenticated = false;
      next();
      return;
    }

    const onVerified: NextFunction = (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      res.locals.sitingAuthenticated = true;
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

function classifySitingSuitabilityBand(
  result: InfrastructureSitingResult,
): InfrastructureSuitabilityBand {
  if (result.scorecard.verdict === 'INCOMPLETE_DATA') return 'INCOMPLETE_DATA';
  if (result.scorecard.verdict === 'BLOCKED') return 'CONSTRAINED';
  if (result.scorecard.verdict === 'PASS' && result.scorecard.compositeScore >= 75) {
    return 'HIGH';
  }
  return 'MODERATE';
}

function classifySitingGridBand(
  result: InfrastructureSitingResult,
): InfrastructureSitingTeaser['substationSummary']['gridBand'] {
  if (result.substationSummary.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE') {
    return 'ESKOM_OR_UNMAPPED';
  }
  if (result.substationSummary.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
    return 'UNAVAILABLE';
  }
  if (
    (typeof result.substationSummary.firmMva === 'number' && result.substationSummary.firmMva >= 5) ||
    result.substationSummary.spareCapacityFlag === 1
  ) {
    return 'HEADROOM_MAPPED';
  }
  return 'CONSTRAINED';
}

/**
 * Redacts a full InfrastructureSitingResult into a guest teaser:
 * preserves banded suitability tier, DMS 2015 zoning consent status, buffer
 * summary counts, and mandatory statutory + fail-closed Eskom notices while
 * withholding substation MVA figures, spare breaker counts, and parcel-level
 * spatial buffer distances/layers.
 */
export function redactInfrastructureSitingForGuest(
  result: InfrastructureSitingResult,
): InfrastructureSitingTeaser {
  let flaggedLayerCount = 0;
  let clearLayerCount = 0;
  let unavailableLayerCount = 0;
  for (const buf of result.buffers) {
    if (buf.status === 'FLAGGED') flaggedLayerCount += 1;
    else if (buf.status === 'UNAVAILABLE') unavailableLayerCount += 1;
    else clearLayerCount += 1;
  }

  return {
    profile: result.profile,
    profileLabel: result.profileLabel,
    coordinates: result.coordinates,
    parcelSg26: result.parcelSg26,
    telemetryLocked: true,
    coctCommercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    suitabilityBand: classifySitingSuitabilityBand(result),
    verdict: result.scorecard.verdict,
    substationSummary: {
      evidenceTier: result.substationSummary.evidenceTier,
      gridBand: classifySitingGridBand(result),
      primarySubstationName: result.substationSummary.primarySubstationName,
      voltageLabel: result.substationSummary.voltageLabel,
      installedMva: null,
      firmMva: null,
      spareCapacityFlag: null,
      spareBreakers: null,
    },
    statutory: {
      zoneCode: result.statutory.zoneCode,
      zoneName: result.statutory.zoneName,
      statutoryUseName: result.statutory.statutoryUseName,
      regulatoryStatus: result.statutory.regulatoryStatus,
      applicationType: result.statutory.applicationType,
      dmsItem130Applicable: result.statutory.dmsItem130.applicable,
      dmsItem130FlagCount: result.statutory.dmsItem130.flags.length,
    },
    bufferSummary: {
      buffersLocked: true,
      checkedLayerCount: result.buffers.length,
      flaggedLayerCount,
      clearLayerCount,
      unavailableLayerCount,
    },
    notices: result.notices,
    evaluatedAt: result.provenance.evaluatedAt,
  };
}

export async function handleInfrastructureSitingRequest(
  req: Request,
  res: Response,
  deps: InfrastructureSitingDependencies = {},
): Promise<Response> {
  const authed = req as AuthedRequest;
  const isAuthenticated = Boolean(
    authed.auth ||
      (req as Request & { user?: unknown }).user ||
      res.locals?.sitingAuthenticated === true,
  );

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

    const requestedTeaser =
      typeof body.mode === 'string' && body.mode.trim().toLowerCase() === 'teaser';
    if (!isAuthenticated || requestedTeaser) {
      return res.status(200).json({
        mode: 'teaser',
        telemetryLocked: true,
        data: redactInfrastructureSitingForGuest(result),
      });
    }

    return res.status(200).json({
      mode: 'full',
      telemetryLocked: false,
      data: result,
    });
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
  const optionalAuth = createOptionalSitingAuthMiddleware(requireAuthMiddleware);
  const limiter =
    rateLimitMiddleware ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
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
    optionalAuth,
    (req, res) => {
      void handleInfrastructureSitingRequest(req, res, deps);
    },
  );
  return router;
}
