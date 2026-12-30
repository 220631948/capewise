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
 *   - express, ../authGuard, ../../services/planning/developmentPipelineService
 *
 * DATA FLOW:
 *   Input: authenticated GET with :sg26, lng, lat, optional parcelKey & radiusMeters.
 *   Output: { data: DevelopmentPipelineResult } JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  DevelopmentPipelineInputError,
  queryDevelopmentPipeline,
  type DevelopmentPipelineDependencies,
} from '../../services/planning/developmentPipelineService.ts';

export async function handleDevelopmentPipelineRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPipelineDependencies = {},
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

  const parcelSg26 = String(req.params?.sg26 ?? '').trim();
  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const radiusRaw = req.query?.radiusMeters;
  const radiusMeters = radiusRaw !== undefined && radiusRaw !== '' ? Number(radiusRaw) : undefined;
  const parcelKeyRaw = req.query?.parcelKey;
  const parcelKey =
    typeof parcelKeyRaw === 'string' && parcelKeyRaw.trim() !== '' ? parcelKeyRaw.trim() : null;

  try {
    const result = await queryDevelopmentPipeline(
      {
        parcelSg26: parcelSg26 || null,
        center: [lng, lat],
        parcelKey,
        radiusMeters,
      },
      deps,
    );

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal development pipeline register is currently unavailable.',
        data: result,
      });
    }

    return res.status(200).json({ data: result });
  } catch (error) {
    if (error instanceof DevelopmentPipelineInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'DEVELOPMENT_PIPELINE_ERROR',
      message: 'Development pipeline could not be resolved.',
    });
  }
}

export function createDevelopmentPipelineRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: DevelopmentPipelineDependencies = {},
): Router {
  const router = Router();
  router.get(
    '/api/planning/parcels/:sg26/development-pipeline',
    requireAuthMiddleware,
    (req, res) => {
      void handleDevelopmentPipelineRequest(req, res, deps);
    },
  );
  return router;
}
