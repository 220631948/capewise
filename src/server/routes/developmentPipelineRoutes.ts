/**
 * ============================================================
 * FILE: src/server/routes/developmentPipelineRoutes.ts
 * PURPOSE:
 *   Express route adapter for live City of Cape Town Submitted BDM & LUM
 *   development pipeline queries (DATA-031).
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/planning/parcels/:sg26/development-pipeline.
 *   - Enforce inline auth middleware before touching upstream registers.
 *   - Preserve explicit UPSTREAM_UNAVAILABLE status (502/504) with payload.
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over developmentPipelineService.ts.
 *
 * KEY ELEMENTS:
 *   - handleDevelopmentPipelineRequest()
 *   - createDevelopmentPipelineRouter()
 *
 * DEPENDENCIES:
 *   - express, ./municipalArcgisRouteAdapter, ../../services/planning/developmentPipelineService
 *
 * DATA FLOW:
 *   Input: authenticated GET with :sg26, lng, lat, optional parcelKey & radiusMeters.
 *   Output: { data: DevelopmentPipelineResult } JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 *   - 2026-12-30: Delegated shared auth guard, error mapping, and GET router setup to municipalArcgisRouteAdapter.ts.
 * ============================================================
 */

import type { Request, Response, Router } from 'express';
import {
  DevelopmentPipelineInputError,
  queryDevelopmentPipeline,
  type DevelopmentPipelineDependencies,
} from '../../services/planning/developmentPipelineService.ts';
import {
  createMunicipalArcgisRouter,
  handleMunicipalArcgisRequest,
} from './municipalArcgisRouteAdapter.ts';

export async function handleDevelopmentPipelineRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPipelineDependencies = {},
): Promise<Response> {
  return handleMunicipalArcgisRequest(req, res, {
    parseQuery: (request) => {
      const parseStrictCoord = (raw: unknown): number => {
        if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
        return Number(raw.trim());
      };

      const parcelSg26 = String(request.params?.sg26 ?? '').trim();
      const lng = parseStrictCoord(request.query?.lng);
      const lat = parseStrictCoord(request.query?.lat);
      const radiusRaw = request.query?.radiusMeters;
      const radiusMeters =
        radiusRaw !== undefined && radiusRaw !== '' ? Number(radiusRaw) : undefined;
      const parcelKeyRaw = request.query?.parcelKey;
      const parcelKey =
        typeof parcelKeyRaw === 'string' && parcelKeyRaw.trim() !== ''
          ? parcelKeyRaw.trim()
          : null;

      return {
        parcelSg26: parcelSg26 || null,
        center: [lng, lat] as [number, number],
        parcelKey,
        radiusMeters,
      };
    },
    execute: (query) => queryDevelopmentPipeline(query, deps),
    isInputError: (error): error is DevelopmentPipelineInputError =>
      error instanceof DevelopmentPipelineInputError,
    upstreamUnavailableMessage:
      'The municipal development pipeline register is currently unavailable.',
    unexpectedErrorCode: 'DEVELOPMENT_PIPELINE_ERROR',
    unexpectedErrorMessage: 'Development pipeline could not be resolved.',
  });
}

export function createDevelopmentPipelineRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: DevelopmentPipelineDependencies = {},
): Router {
  return createMunicipalArcgisRouter(
    '/api/planning/parcels/:sg26/development-pipeline',
    requireAuthMiddleware,
    (req, res) => handleDevelopmentPipelineRequest(req, res, deps),
  );
}
