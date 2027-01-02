/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.ts
 * PURPOSE:   Express adapter for the FEAT-URB-001 accessibility scorecard.
 * RESPONSIBILITIES:   - Expose POST /api/accessibility/scorecard (authenticated)
 *   - Expose POST /api/accessibility/public-summary (guest-accessible aggregate summary)
 *   - Validate request input and return structured error contracts
 *   - Preserve explicit provider-unavailable responses
 *   - Redact raw isochroneContours and raw municipal facility rows from public summary
 * ARCHITECTURE ROLE:  Injectable route factory; server.ts integration is
 *   intentionally owned by the application host outside this PBI scope.
 * KEY ELEMENTS:       - createAccessibilityRouter
 *   - toPublicAccessibilitySummary
 * DEPENDENCIES:       - express, AccessibilityScorecardService, complianceFlags
 * DATA FLOW:  Input: JSON parcelSg26, origin, and (authenticated only) amenity points.
 *   Output: scorecard JSON, aggregate public summary JSON, or { code, message }.
 * CHANGE NOTES:  - Authentication middleware is injectable for host wiring.
 *   - Provider unavailability is a domain response, not a 500 error.
 *   - Public summary always omits isochroneContours and raw facility lists.
 * AI AGENT NOTES:  - Do not trust client coordinates without service validation.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags';
import {
  AccessibilityScorecardService,
  UpstreamContourError,
  type AccessibilityScorecardRunner,
} from '../../services/urban/AccessibilityScorecardService';
import { evaluateCampusCatchmentFromScorecard } from '../../services/urban/PbsaCampusCatchmentService';
import { ValidationError } from '../../services/spatial-validation.service';
import { sendSafeError } from '../http/sendSafeError';
import type {
  AccessibilityAmenity,
  AccessibilityScorecard,
  PublicAccessibilitySummary,
  PublicCampusWalkBandSummary,
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export interface AccessibilityRouterOptions {
  captureException?: (err: unknown) => unknown;
}

const DEFAULT_PUBLIC_PARCEL_SG26 = 'PUBLIC-SUMMARY';
const MAX_PARCEL_SG26_LENGTH = 64;

export function toPublicAccessibilitySummary(
  scorecard: AccessibilityScorecard
): PublicAccessibilitySummary {
  // Enforce compliance redaction: never return raw isochroneContours GeoJSON polygons
  // or individual municipal facility coordinate lists on the public summary endpoint,
  // particularly while COCT_COMMERCIAL_CLEARANCE_APPROVED remains false.
  const redactionActive = !COCT_COMMERCIAL_CLEARANCE_APPROVED;
  void redactionActive;

  const counts = scorecard.amenitiesWithin15MinWalk;
  let campusesWithin15Min: PublicCampusWalkBandSummary[] = [];
  if (scorecard.status === 'available' && scorecard.isochroneContours) {
    const catchment = evaluateCampusCatchmentFromScorecard(scorecard);
    campusesWithin15Min = catchment.campusesWithin15Min
      .filter(
        (
          campus
        ): campus is typeof campus & {
          walkBandMinutes: 5 | 10 | 15;
        } => campus.walkBandMinutes !== null
      )
      .map((campus) => ({
        id: campus.id,
        institution: campus.institution,
        campusName: campus.campusName,
        municipality: campus.municipality,
        walkBandMinutes: campus.walkBandMinutes,
      }));
  }

  const summary: PublicAccessibilitySummary = {
    parcelSg26: scorecard.parcelSg26,
    status: scorecard.status,
    walkScore15Min: scorecard.walkScore15Min,
    transitScore15Min: scorecard.transitScore15Min,
    amenitiesWithin15MinWalk: {
      schools: counts.schools,
      healthcare: counts.healthcare,
      groceryRetail: counts.groceryRetail,
      publicParks: counts.publicParks,
      mycitiBusStops: counts.mycitiBusStops,
      railStations: counts.railStations,
    },
    campusesWithin15Min,
    nearestWalkableCampus: campusesWithin15Min[0] ?? null,
    provenance: {
      networkVersion: scorecard.provenance.networkVersion,
    },
  };

  if (
    scorecard.status !== 'available' &&
    typeof scorecard.unavailableReason === 'string' &&
    scorecard.unavailableReason.trim().length > 0
  ) {
    summary.unavailableReason = scorecard.unavailableReason;
  }

  return summary;
}

function sendAccessibilityError(
  res: Response,
  error: unknown,
  options: AccessibilityRouterOptions
): void {
  if (error instanceof ValidationError) {
    res.status(400).json({ code: 'invalid-accessibility-request', message: error.message });
    return;
  }
  if (error instanceof UpstreamContourError) {
    sendSafeError(res, error, {
      status: 502,
      code: 'upstream-contour-error',
      message: 'Upstream routing provider returned invalid contour geometry.',
      captureException: options.captureException,
    });
    return;
  }
  sendSafeError(res, error, {
    status: 500,
    code: 'accessibility-scorecard-error',
    message: 'Unable to compute accessibility scorecard.',
    captureException: options.captureException,
  });
}

export function createAccessibilityRouter(
  service: AccessibilityScorecardRunner = new AccessibilityScorecardService(),
  requireAuthMiddleware?: (req: Request, res: Response, next: () => void) => unknown,
  options: AccessibilityRouterOptions = {}
): Router {
  const router = Router();
  const handler = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body as {
        parcelSg26?: unknown;
        origin?: unknown;
        amenities?: unknown;
      };
      const scorecard = await service.computeScorecard(
        body?.parcelSg26 as string,
        body?.origin as Wgs84Coord,
        Array.isArray(body?.amenities) ? (body.amenities as AccessibilityAmenity[]) : undefined
      );
      res.status(200).json(scorecard);
    } catch (error) {
      sendAccessibilityError(res, error, options);
    }
  };

  const publicSummaryHandler = async (req: Request, res: Response): Promise<void> => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({
          code: 'invalid-accessibility-request',
          message: 'Request body must be a JSON object with a valid EPSG:4326 origin.',
        });
        return;
      }

      const body = req.body as {
        parcelSg26?: unknown;
        origin?: unknown;
      };

      let parcelSg26 = DEFAULT_PUBLIC_PARCEL_SG26;
      if (body.parcelSg26 !== undefined) {
        if (
          typeof body.parcelSg26 !== 'string' ||
          body.parcelSg26.trim().length === 0 ||
          body.parcelSg26.trim().length > MAX_PARCEL_SG26_LENGTH
        ) {
          res.status(400).json({
            code: 'invalid-accessibility-request',
            message: 'parcelSg26 must be a non-empty string up to 64 characters.',
          });
          return;
        }
        parcelSg26 = body.parcelSg26.trim();
      }

      const scorecard = await service.computeScorecard(
        parcelSg26,
        body.origin as Wgs84Coord
      );
      res.status(200).json(toPublicAccessibilitySummary(scorecard));
    } catch (error) {
      sendAccessibilityError(res, error, options);
    }
  };

  router.post('/api/accessibility/public-summary', publicSummaryHandler);

  if (requireAuthMiddleware) {
    router.post('/api/accessibility/scorecard', requireAuthMiddleware, handler);
  } else {
    router.post('/api/accessibility/scorecard', handler);
  }
  return router;
}
