/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.ts
 * PURPOSE: Express route boundary for statutory development-precedent
 *          queries — the official building-plan approval history of a parcel.
 * RESPONSIBILITIES:
 *   - Expose GET /api/planning/parcels/:sg26/development-precedent.
 *   - Apply optional authentication middleware behind mapsLimiter: verified
 *     callers receive the full DevelopmentPrecedentResult (with individual
 *     cases), while guests receive a bounded summary payload (counts, lifecycle
 *     stages, dates, provenance, and DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE).
 *   - Return the service's evidence tier unchanged, including the explicit
 *     unavailable state, so an upstream failure never renders as an empty
 *     but authoritative-looking history.
 * ARCHITECTURE ROLE:
 *   Thin HTTP adapter over the development-precedent domain service.
 * KEY ELEMENTS:
 *   - createDevelopmentPrecedentRouter()
 *   - handleDevelopmentPrecedentRequest()
 * DEPENDENCIES:
 *   - express
 *   - ../authGuard (authenticated request shape)
 *   - ../../services/planning/developmentPrecedentService
 * DATA FLOW:
 *   Input:  optional-auth request with :sg26 plus erfNumber and suburb query
 *           parameters supplied by the cadastral layer the client already holds.
 *   Output: full development-precedent JSON (authenticated) or bounded guest
 *           summary JSON (unauthenticated), always with provenance and notice.
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced unconditional 401 guest rejection with optional-auth
 *     bounded guest summaries so guests on /app/map can inspect parcel history.
 *   - 2026-11-30: Initial release for the development-precedent vertical.
 * AI AGENT NOTES:
 *   - The route never resolves an erf number from the request body alone.
 *     The cadastral layer is the authority for a parcel's identity, so the
 *     client must supply the erf number and suburb it already holds; a
 *     mismatch between them is a caller error, not a silent substitution.
 *   - Never widen the parcel identity the client supplied by querying the
 *     cadastral service on its behalf without the same binding check.
 *   - 2026-12-01 live metadata check: this register exposes 28 fields and no
 *     SG26 key, so (ERF_Number + Suburb) is the full stable identity the
 *     source offers; SG26 travels as provenance only, never widens the join.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  DevelopmentPrecedentInputError,
  queryDevelopmentPrecedent,
  toGuestDevelopmentPrecedentSummary,
  type DevelopmentPrecedentDependencies,
} from '../../services/planning/developmentPrecedentService.ts';

export async function handleDevelopmentPrecedentRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPrecedentDependencies = {},
): Promise<Response> {
  const authedRequest = req as Partial<AuthedRequest>;
  const isAuthenticated = Boolean(
    authedRequest.auth || (req as Request & { user?: unknown }).user,
  );

  const parcelSg26 = String(req.params?.sg26 ?? '').trim();
  const erfNumber = req.query?.erfNumber;
  const suburb = req.query?.suburb;

  try {
    const result = await queryDevelopmentPrecedent(
      {
        parcelSg26: parcelSg26.length > 0 ? parcelSg26 : null,
        erfNumber: typeof erfNumber === 'string' ? erfNumber : null,
        suburb: typeof suburb === 'string' ? suburb : null,
      },
      deps,
    );

    const payload = isAuthenticated
      ? { ...result, accessMode: 'full' as const }
      : toGuestDevelopmentPrecedentSummary(result);

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message:
          'The City of Cape Town building-plan register is currently unavailable; no approval history was inferred.',
        data: payload,
      });
    }

    return res.status(200).json({ data: payload });
  } catch (error) {
    if (error instanceof DevelopmentPrecedentInputError) {
      return res.status(400).json({
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      code: 'DEVELOPMENT_PRECEDENT_ERROR',
      message: 'Development precedent could not be resolved.',
    });
  }
}

export function createDevelopmentPrecedentRouter(
  optionalAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown = (
    _req,
    _res,
    next,
  ) => next(),
  deps: DevelopmentPrecedentDependencies = {},
): Router {
  const router = Router();
  router.get(
    '/api/planning/parcels/:sg26/development-precedent',
    optionalAuthMiddleware,
    (req, res) => {
      void handleDevelopmentPrecedentRequest(req, res, deps);
    },
  );
  return router;
}
