/**
 * ============================================================
 * FILE: src/server/routes/gridCapacityRoutes.ts
 * PURPOSE:
 *   Express route adapter for live City of Cape Town Electricity Transmission
 *   and Distribution capacity lookups (DATA-032).
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/infrastructure/grid-capacity (strictly authenticated).
 *   - Expose GET /api/public/infrastructure/grid-capacity (rate-limited bounded preview).
 *   - Enforce inline auth middleware before querying upstream layers on private route.
 *   - Return 502/504 with explicit UPSTREAM_UNAVAILABLE payload on outage.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over gridCapacityService.ts.
 *
 * KEY ELEMENTS:
 *   - handleGridCapacityRequest()
 *   - handlePublicGridCapacityRequest()
 *   - createGridCapacityRouter()
 *
 * DEPENDENCIES:
 *   - express, ../authGuard, ../../services/infrastructure/gridCapacityService
 *
 * DATA FLOW:
 *   Input: GET with lng, lat, optional sg26.
 *   Output: { data: GridCapacityResult } (private) or { data: PublicGridCapacityPreview } (public).
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added GET /api/public/infrastructure/grid-capacity bounded preview
 *     endpoint behind rate limiting while keeping GET /api/infrastructure/grid-capacity 401-only.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  GridCapacityInputError,
  projectPublicGridCapacityPreview,
  queryGridCapacity,
  type GridCapacityDependencies,
} from '../../services/infrastructure/gridCapacityService.ts';

function parseStrictCoord(raw: unknown): number {
  if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
  return Number(raw.trim());
}

function parseGridQueryParams(req: Request): { lng: number; lat: number; sg26: string | null } {
  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 =
    typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== ''
      ? req.query.sg26.trim()
      : null;
  return { lng, lat, sg26 };
}

export async function handleGridCapacityRequest(
  req: Request,
  res: Response,
  deps: GridCapacityDependencies = {},
): Promise<Response> {
  const authed = req as AuthedRequest;
  if (!authed.auth && !(req as Request & { user?: unknown }).user) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const { lng, lat, sg26 } = parseGridQueryParams(req);

  try {
    const result = await queryGridCapacity(
      { coordinates: [lng, lat], parcelSg26: sg26 },
      deps,
    );

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal electrical grid capacity register is currently unavailable.',
        data: result,
      });
    }

    return res.status(200).json({ data: result });
  } catch (error) {
    if (error instanceof GridCapacityInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'GRID_CAPACITY_ERROR',
      message: 'Grid capacity could not be resolved.',
    });
  }
}

export async function handlePublicGridCapacityRequest(
  req: Request,
  res: Response,
  deps: GridCapacityDependencies = {},
): Promise<Response> {
  const { lng, lat, sg26 } = parseGridQueryParams(req);

  try {
    const result = await queryGridCapacity(
      { coordinates: [lng, lat], parcelSg26: sg26 },
      deps,
    );
    const preview = projectPublicGridCapacityPreview(result);

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal electrical grid capacity register is currently unavailable.',
        data: preview,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: preview });
  } catch (error) {
    if (error instanceof GridCapacityInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'GRID_CAPACITY_ERROR',
      message: 'Grid capacity could not be resolved.',
    });
  }
}

export function createGridCapacityRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: GridCapacityDependencies = {},
  publicRateLimiter?: RequestHandler,
): Router {
  const router = Router();
  router.get(
    '/api/infrastructure/grid-capacity',
    requireAuthMiddleware,
    (req, res) => {
      void handleGridCapacityRequest(req, res, deps);
    },
  );
  if (publicRateLimiter) {
    router.get(
      '/api/public/infrastructure/grid-capacity',
      publicRateLimiter,
      (req, res) => {
        void handlePublicGridCapacityRequest(req, res, deps);
      },
    );
  } else {
    router.get('/api/public/infrastructure/grid-capacity', (req, res) => {
      void handlePublicGridCapacityRequest(req, res, deps);
    });
  }
  return router;
}
