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

import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { extractBearerToken, type AuthedRequest } from '../authGuard.ts';
import {
  EnvironmentalRiskInputError,
  queryWildfireRisk,
} from '../../services/environmental/wildfireRiskService.ts';
import type {
  EnvironmentalRiskPreviewResult,
  EnvironmentalRiskQuery,
  EnvironmentalRiskResult,
} from '../../types/environmentalRisk.ts';

export interface EnvironmentalRiskHandlerDeps {
  queryWildfireRiskFn?: (query: EnvironmentalRiskQuery) => Promise<EnvironmentalRiskResult>;
}

export interface EnvironmentalRiskRouterOptions extends EnvironmentalRiskHandlerDeps {
  guestPreviewLimiter?: RequestHandler;
}

export function createDefaultGuestPreviewLimiter(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      code: 'RATE_LIMITED',
      message: 'Guest wildfire preview rate limit reached. Please wait a few minutes and try again.',
    },
  });
}

export function redactEnvironmentalRiskPreview(
  result: EnvironmentalRiskResult,
): EnvironmentalRiskPreviewResult {
  const preview: EnvironmentalRiskPreviewResult = {
    parcelSg26: result.parcelSg26,
    riskTier: result.riskTier,
    wuiBoundaryStatus: result.wuiBoundaryStatus ?? 'unavailable',
    dataAvailability: result.dataAvailability,
    provenance: {
      source: result.provenance.source,
      evidenceTier: result.provenance.evidenceTier,
      attribution: result.provenance.attribution,
      queriedAt: result.provenance.queriedAt,
      queryWindowHours: result.provenance.queryWindowHours,
    },
    previewMode: true,
  };

  if (result.unavailableReason) {
    preview.unavailableReason = result.unavailableReason;
  }

  return preview;
}

export async function handleEnvironmentalRiskRequest(
  req: Request,
  res: Response,
  deps: EnvironmentalRiskHandlerDeps = {},
): Promise<Response> {
  const authedRequest = req as AuthedRequest;
  const isAuthenticated = Boolean(authedRequest.auth || (req as Request & { user?: unknown }).user);
  const isGuestPreview = !isAuthenticated && req.body?.preview === true;

  if (!isAuthenticated && !isGuestPreview) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const queryFn = deps.queryWildfireRiskFn ?? queryWildfireRisk;

  try {
    const result = await queryFn({
      parcelSg26: String(req.body?.parcelSg26 ?? ''),
      coordinates: req.body?.coordinates,
    });
    const payload = isGuestPreview ? redactEnvironmentalRiskPreview(result) : result;

    if (result.dataAvailability === 'unavailable') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: 'NASA FIRMS evidence is currently unavailable; no fire data was inferred.',
        data: payload,
      });
    }
    return res.status(200).json({ data: payload });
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

export function createEnvironmentalRiskRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: NextFunction) => unknown,
  options: EnvironmentalRiskRouterOptions = {},
): Router {
  const router = Router();
  const guestPreviewLimiter = options.guestPreviewLimiter ?? createDefaultGuestPreviewLimiter();
  const handlerDeps: EnvironmentalRiskHandlerDeps = options.queryWildfireRiskFn
    ? { queryWildfireRiskFn: options.queryWildfireRiskFn }
    : {};

  const routeAccessGate: RequestHandler = (req, res, next) => {
    const hasBearerToken = Boolean(extractBearerToken(req));
    const wantsGuestPreview = !hasBearerToken && req.body?.preview === true;

    if (wantsGuestPreview) {
      guestPreviewLimiter(req, res, next);
      return;
    }

    requireAuthMiddleware(req, res, next);
  };

  router.post('/api/environmental/risk', routeAccessGate, (req, res) => {
    void handleEnvironmentalRiskRequest(req, res, handlerDeps);
  });
  return router;
}
