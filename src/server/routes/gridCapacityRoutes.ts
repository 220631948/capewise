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
 *   - express, ./municipalArcgisRouteAdapter, ../../services/infrastructure/gridCapacityService
 *
 * DATA FLOW:
 *   Input: authenticated GET with lng, lat, optional sg26.
 *   Output: { data: GridCapacityResult } JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 *   - 2026-12-30: Delegated shared auth guard, error mapping, and GET router setup to municipalArcgisRouteAdapter.ts.
 * ============================================================
 */

import type { Request, Response, Router } from 'express';
import {
  GridCapacityInputError,
  queryGridCapacity,
  type GridCapacityDependencies,
} from '../../services/infrastructure/gridCapacityService.ts';
import {
  createMunicipalArcgisRouter,
  handleMunicipalArcgisRequest,
} from './municipalArcgisRouteAdapter.ts';

export async function handleGridCapacityRequest(
  req: Request,
  res: Response,
  deps: GridCapacityDependencies = {},
): Promise<Response> {
  return handleMunicipalArcgisRequest(req, res, {
    parseQuery: (request) => {
      const parseStrictCoord = (raw: unknown): number => {
        if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
        return Number(raw.trim());
      };

      const lng = parseStrictCoord(request.query?.lng);
      const lat = parseStrictCoord(request.query?.lat);
      const sg26 =
        typeof request.query?.sg26 === 'string' && request.query.sg26.trim() !== ''
          ? request.query.sg26.trim()
          : null;

      return { coordinates: [lng, lat] as [number, number], parcelSg26: sg26 };
    },
    execute: (query) => queryGridCapacity(query, deps),
    isInputError: (error): error is GridCapacityInputError =>
      error instanceof GridCapacityInputError,
    upstreamUnavailableMessage:
      'The municipal electrical grid capacity register is currently unavailable.',
    unexpectedErrorCode: 'GRID_CAPACITY_ERROR',
    unexpectedErrorMessage: 'Grid capacity could not be resolved.',
  });
}

export function createGridCapacityRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: GridCapacityDependencies = {},
): Router {
  return createMunicipalArcgisRouter(
    '/api/infrastructure/grid-capacity',
    requireAuthMiddleware,
    (req, res) => handleGridCapacityRequest(req, res, deps),
  );
}
