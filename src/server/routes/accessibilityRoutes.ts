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
import type { AccessibilityAmenity } from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export function createAccessibilityRouter(
  service = new AccessibilityScorecardService(),
  requireAuthMiddleware?: (req: Request, res: Response, next: () => void) => unknown
): Router {
  const router = Router();
  const handler = async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body as {
        parcelSg26?: unknown;
        origin?: unknown;
        amenities?: unknown;
      };
      if (body?.amenities !== undefined && !Array.isArray(body.amenities)) {
        res.status(400).json({
          code: 'invalid-accessibility-request',
          message: 'amenities must be an array when provided.'
        });
        return;
      }
      const scorecard = await service.computeScorecard(
        body?.parcelSg26 as string,
        body?.origin as Wgs84Coord,
        Array.isArray(body?.amenities) ? (body.amenities as AccessibilityAmenity[]) : undefined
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
