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
import {
  AccessibilityScorecardService,
  UpstreamRoutingError
} from '../../services/urban/AccessibilityScorecardService';
import { ValidationError } from '../../services/spatial-validation.service';
import { sendSafeError } from '../http/sendSafeError';
import type { AccessibilityAmenity } from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export interface AccessibilityRouterOptions {
  captureException?: (err: unknown) => unknown;
}

export function createAccessibilityRouter(
  service = new AccessibilityScorecardService(),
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
      if (error instanceof ValidationError) {
        res.status(400).json({
          code: error.code || 'invalid-accessibility-request',
          message: error.message
        });
        return;
      }
      if (error instanceof UpstreamRoutingError) {
        sendSafeError(res, error, {
          status: 502,
          code: error.code || 'upstream-routing-error',
          message: 'Pedestrian routing service returned invalid contour data.',
          captureException: options.captureException
        });
        return;
      }
      sendSafeError(res, error, {
        status: 500,
        code: 'accessibility-scorecard-error',
        message: 'Failed to compute accessibility scorecard.',
        captureException: options.captureException
      });
    }
  };

  if (requireAuthMiddleware) {
    router.post('/api/accessibility/scorecard', requireAuthMiddleware, handler);
  } else {
    router.post('/api/accessibility/scorecard', handler);
  }
  return router;
}
