/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.ts
 * PURPOSE:   Express adapter for the FEAT-URB-001 accessibility scorecard.
 * RESPONSIBILITIES:   - Expose POST /api/accessibility/scorecard
 *   - Validate request input and return structured error contracts
 *   - Preserve explicit provider-unavailable responses
 * ARCHITECTURE ROLE:  Injectable route factory; server.ts integration is
 *   intentionally owned by the application host outside this PBI scope.
 * KEY ELEMENTS:       - createAccessibilityRouter
 * DEPENDENCIES:       - express, AccessibilityScorecardService
 * DATA FLOW:  Input: JSON parcelSg26, origin, and amenity points.
 *   Output: scorecard JSON or { code, message }.
 * CHANGE NOTES:  - Authentication middleware is injectable for host wiring.
 *   - Provider unavailability is a domain response, not a 500 error.
 * AI AGENT NOTES:  - Do not trust client coordinates without service validation.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import { AccessibilityScorecardService } from '../../services/urban/AccessibilityScorecardService';
import { queryLiveAmenitiesForOrigin } from '../../services/urban/LiveAmenityQueryService';
import type {
  AccessibilityAmenity,
  AccessibilityTravelMode,
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

const VALID_MODES = new Set<AccessibilityTravelMode>(['walking', 'driving', 'transit']);

export type LiveAmenityFetcher = (
  origin: Wgs84Coord,
  mode: AccessibilityTravelMode
) => Promise<AccessibilityAmenity[]>;

const defaultLiveAmenityFetcher: LiveAmenityFetcher = async (origin, mode) => {
  const radiusMeters = mode === 'driving' ? 6000 : mode === 'transit' ? 3500 : 1500;
  return queryLiveAmenitiesForOrigin(origin, radiusMeters, { timeoutMs: 2500 });
};

export function createAccessibilityRouter(
  service = new AccessibilityScorecardService(),
  requireAuthMiddleware?: (req: Request, res: Response, next: () => void) => unknown,
  amenityFetcher: LiveAmenityFetcher = defaultLiveAmenityFetcher
): Router {
  const router = Router();
  const handler = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body as {
        parcelSg26?: unknown;
        origin?: unknown;
        amenities?: unknown;
        mode?: unknown;
      };

      const mode: AccessibilityTravelMode =
        typeof body?.mode === 'string' && VALID_MODES.has(body.mode as AccessibilityTravelMode)
          ? (body.mode as AccessibilityTravelMode)
          : 'walking';

      let amenities: AccessibilityAmenity[] = Array.isArray(body?.amenities)
        ? (body.amenities as AccessibilityAmenity[])
        : [];

      // When caller does not supply amenities, fetch live city-wide amenities for the parcel origin.
      if (
        amenities.length === 0 &&
        Array.isArray(body?.origin) &&
        body.origin.length === 2 &&
        typeof body.origin[0] === 'number' &&
        typeof body.origin[1] === 'number' &&
        Number.isFinite(body.origin[0]) &&
        Number.isFinite(body.origin[1]) &&
        !(Math.abs(body.origin[0]) < 0.0001 && Math.abs(body.origin[1]) < 0.0001)
      ) {
        try {
          amenities = await amenityFetcher(body.origin as Wgs84Coord, mode);
        } catch {
          amenities = [];
        }
      }

      const scorecard = await service.computeScorecard(
        body?.parcelSg26 as string,
        body?.origin as Wgs84Coord,
        amenities,
        mode
      );
      res.status(200).json(scorecard);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid accessibility request.';
      res.status(400).json({ code: 'invalid-accessibility-request', message });
    }
  };

  if (requireAuthMiddleware) {
    router.post('/api/accessibility/scorecard', requireAuthMiddleware, handler);
  } else {
    router.post('/api/accessibility/scorecard', handler);
  }
  return router;
}
