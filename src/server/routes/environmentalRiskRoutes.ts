/**
 * ============================================================
 * FILE: src/server/routes/environmentalRiskRoutes.ts
 * PURPOSE:
 *   Express route boundary for PBI-052 wildfire environmental risk queries.
 *
 * RESPONSIBILITIES:
 *   - Expose POST /api/environmental/risk.
 *   - Apply the supplied authentication middleware.
 *   - Return structured validation, unavailable-upstream, and success payloads.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP adapter over the environmental wildfire risk service.
 *
 * KEY ELEMENTS:
 *   - createEnvironmentalRiskRouter()
 *   - handleEnvironmentalRiskRequest()
 *
 * DEPENDENCIES:
 *   - express
 *   - ../authGuard (request authentication shape)
 *   - ../../services/environmental/wildfireRiskService
 *
 * DATA FLOW:
 *   Input: authenticated JSON body with parcelSg26 and coordinates.
 *   Output: bounded environmental risk JSON with provenance.
 *
 * CHANGE NOTES:
 *   - Route is intentionally independently mountable; server.ts registration is outside PBI scope.
 *
 * AI AGENT NOTES:
 *   - Authentication is required before environmental evidence is returned.
 *   - Upstream failures never become fabricated zero-fire results.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  EnvironmentalRiskInputError,
  queryWildfireRisk,
  type WildfireRiskDependencies,
} from '../../services/environmental/wildfireRiskService.ts';

export async function handleEnvironmentalRiskRequest(
  req: Request,
  res: Response,
  dependencies: WildfireRiskDependencies = {},
): Promise<Response> {
  const authedRequest = req as AuthedRequest;
  if (!authedRequest.auth && !(req as Request & { user?: unknown }).user) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  try {
    const result = await queryWildfireRisk(
      {
        parcelSg26: String(req.body?.parcelSg26 ?? ''),
        coordinates: req.body?.coordinates,
      },
      dependencies,
    );
    const factorProvenance = result.factorProvenance ?? [];
    const unavailableFactors = factorProvenance
      .filter((item) => item.coverageStatus === 'UNKNOWN_COVERAGE')
      .map((item) => item.factor);
    const meta = {
      evaluatedAt: result.provenance.queriedAt,
      partialOutage: unavailableFactors.length > 0,
      unavailableFactors,
      statutoryCitations: result.nvffaObligations?.statutoryCitation
        ? [result.nvffaObligations.statutoryCitation]
        : [],
    };

    if (result.dataAvailability === 'unavailable') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: 'NASA FIRMS evidence is currently unavailable; no fire data was inferred.',
        data: result,
        meta,
      });
    }
    return res.status(200).json({ data: result, meta });
  } catch (error) {
    if (error instanceof EnvironmentalRiskInputError) {
      return res.status(400).json({
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      code: 'ENVIRONMENTAL_RISK_ERROR',
      message: 'Environmental risk analysis could not be completed.',
    });
  }
}

export function createEnvironmentalRiskRouter(requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown): Router {
  const router = Router();
  router.post('/api/environmental/risk', requireAuthMiddleware, (req, res) => {
    void handleEnvironmentalRiskRequest(req, res);
  });
  return router;
}
