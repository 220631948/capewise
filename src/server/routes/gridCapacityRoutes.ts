/**
 * ============================================================
 * FILE: src/server/routes/gridCapacityRoutes.ts
 * PURPOSE:
 *   Express route adapter for live City of Cape Town Electricity Transmission
 *   and Distribution capacity lookups (DATA-032).
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/infrastructure/grid-capacity.
 *   - Enforce inline auth middleware before querying upstream layers.
 *   - Return 502/504 with explicit UPSTREAM_UNAVAILABLE payload on outage.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over gridCapacityService.ts.
 *
 * KEY ELEMENTS:
 *   - handleGridCapacityRequest()
 *   - createGridCapacityRouter()
 *
 * DEPENDENCIES:
 *   - express, ../authGuard, ../../services/infrastructure/gridCapacityService
 *
 * DATA FLOW:
 *   Input: authenticated GET with lng, lat, optional sg26.
 *   Output: { data: GridCapacityResult } JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  GridCapacityInputError,
  queryGridCapacity,
  type GridCapacityDependencies,
} from '../../services/infrastructure/gridCapacityService.ts';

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

  const parseStrictCoord = (raw: unknown): number => {
    if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
    return Number(raw.trim());
  };

  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 = typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== '' ? req.query.sg26.trim() : null;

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

export function createGridCapacityRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: GridCapacityDependencies = {},
): Router {
  const router = Router();
  router.get(
    '/api/infrastructure/grid-capacity',
    requireAuthMiddleware,
    (req, res) => {
      void handleGridCapacityRequest(req, res, deps);
    },
  );
  return router;
}
