/**
 * ============================================================
 * FILE: src/server/routes/streetAlertsRoutes.ts
 * PURPOSE:
 *   Public, rate-limited Express endpoint (`GET /api/public/street-alerts`)
 *   returning short-TTL cached, PII-free previews of recent City of Cape Town
 *   building-plan approvals and zoning activity by suburb or erf number.
 *
 * RESPONSIBILITIES:
 *   - Gate anonymous preview traffic behind `express-rate-limit`
 *   - Validate and sanitize `suburb` and `erf` query parameters
 *   - Delegate to `getStreetAlertsPreview` with bounded 8-second upstream timeouts
 *   - Return structured JSON with CoCT Open Data attribution and advisory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Thin public HTTP adapter mounted in `server.ts` backing `/street-alerts`.
 *
 * KEY ELEMENTS:
 *   - createStreetAlertsRouter()
 *   - handleGetStreetAlerts()
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response, RequestHandler)
 *   - express-rate-limit (rateLimit)
 *   - ../services/streetAlertsService
 *
 * DATA FLOW:
 *   Input:  HTTP GET /api/public/street-alerts?suburb=...&erf=...
 *   Output: StreetAlertsPreviewResponse JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial release for public /street-alerts funnel.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  getStreetAlertsPreview,
  type StreetAlertsCache,
} from '../services/streetAlertsService.ts';

export interface StreetAlertsRouterDeps {
  rateLimiter?: RequestHandler;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  cache?: StreetAlertsCache;
}

const MAX_QUERY_PARAM_LENGTH = 80;

function readBoundedQueryParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_QUERY_PARAM_LENGTH);
}

export async function handleGetStreetAlerts(
  req: Request,
  res: Response,
  deps: Pick<StreetAlertsRouterDeps, 'fetchImpl' | 'now' | 'timeoutMs' | 'cache'> = {},
): Promise<Response> {
  const suburb = readBoundedQueryParam(req.query?.suburb);
  const erf = readBoundedQueryParam(req.query?.erf);

  if (erf && !/^[a-zA-Z0-9\s/-]+$/.test(erf)) {
    return res.status(400).json({
      code: 'INVALID_ERF_QUERY',
      error: 'Enter a valid erf number using letters, digits, or hyphens.',
    });
  }

  try {
    const preview = await getStreetAlertsPreview(
      { suburb, erf },
      {
        fetchImpl: deps.fetchImpl,
        now: deps.now,
        timeoutMs: deps.timeoutMs,
        cache: deps.cache,
      },
    );
    return res.status(200).json(preview);
  } catch {
    return res.status(503).json({
      code: 'STREET_ALERTS_UNAVAILABLE',
      error: 'City of Cape Town register preview is temporarily unavailable. Please retry shortly.',
    });
  }
}

export function createStreetAlertsRouter(deps: StreetAlertsRouterDeps = {}): Router {
  const router = Router();
  const publicStreetAlertsLimiter =
    deps.rateLimiter ??
    rateLimit({
      windowMs: 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        error: 'Too many street alert preview requests. Please wait a minute and try again.',
      },
    });

  router.get('/api/public/street-alerts', publicStreetAlertsLimiter, (req, res) => {
    void handleGetStreetAlerts(req, res, deps);
  });

  return router;
}
