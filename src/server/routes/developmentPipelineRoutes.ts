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

import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import type {
  DevelopmentPipelineNearbyBand,
  DevelopmentPipelineParcelBand,
  DevelopmentPipelineResult,
  DevelopmentPipelineTeaserSummary,
} from '../../types/developmentPipeline.ts';
import {
  DevelopmentPipelineInputError,
  queryDevelopmentPipeline,
  type DevelopmentPipelineDependencies,
} from '../../services/planning/developmentPipelineService.ts';

const SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;
const SUMMARY_CACHE_MAX_ENTRIES = 256;

interface PipelineSummaryCacheEntry {
  expiresAt: number;
  summary: DevelopmentPipelineTeaserSummary;
}

const pipelineSummaryCache = new Map<string, PipelineSummaryCacheEntry>();

export function clearDevelopmentPipelineSummaryCache(): void {
  pipelineSummaryCache.clear();
}

function toParcelBand(count: number): DevelopmentPipelineParcelBand {
  if (count <= 0) return 'none';
  if (count <= 2) return '1-2';
  if (count <= 5) return '3-5';
  return '6+';
}

function toNearbyBand(count: number): DevelopmentPipelineNearbyBand {
  if (count <= 0) return 'none';
  if (count <= 3) return '1-3';
  if (count <= 10) return '4-10';
  return '11+';
}

/**
 * Redact a full DevelopmentPipelineResult into a coarse, anonymized, non-PII
 * public teaser summary compliant with COCT_COMMERCIAL_CLEARANCE_APPROVED=false.
 */
export function redactDevelopmentPipelineSummary(
  result: DevelopmentPipelineResult,
): DevelopmentPipelineTeaserSummary {
  const parcelCount =
    (result.summary?.parcelBdmCount ?? 0) + (result.summary?.parcelLumCount ?? 0);
  const nearbyCount =
    (result.summary?.nearbyBdmCount ?? 0) + (result.summary?.nearbyLumCount ?? 0);
  const isOfficial = result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER';

  return {
    evidenceTier: result.evidenceTier,
    hasParcelCases: isOfficial && parcelCount > 0,
    parcelActivityBand: isOfficial ? toParcelBand(parcelCount) : 'none',
    nearbyActivityBand: isOfficial ? toNearbyBand(nearbyCount) : 'none',
    hasInCirculationCases: isOfficial && (result.summary?.inCirculationCount ?? 0) > 0,
    radiusMeters: result.radiusMeters,
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    statutoryNotice: result.statutoryNotice,
  };
}

function evictPipelineSummaryCacheIfFull(): void {
  if (pipelineSummaryCache.size < SUMMARY_CACHE_MAX_ENTRIES) return;
  const oldest = pipelineSummaryCache.keys().next().value;
  if (oldest !== undefined) pipelineSummaryCache.delete(oldest);
}

export async function handleDevelopmentPipelineSummaryRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPipelineDependencies = {},
): Promise<Response> {
  const parseStrictCoord = (raw: unknown): number => {
    if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
    return Number(raw.trim());
  };

  const parcelSg26 = String(req.params?.sg26 ?? '').trim().slice(0, 64);
  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const radiusRaw = req.query?.radiusMeters;
  const radiusMeters = radiusRaw !== undefined && radiusRaw !== '' ? Number(radiusRaw) : undefined;
  const parcelKeyRaw = req.query?.parcelKey;
  const parcelKey =
    typeof parcelKeyRaw === 'string' && parcelKeyRaw.trim() !== ''
      ? parcelKeyRaw.trim().slice(0, 32)
      : null;

  const nowDate = (deps.now ?? (() => new Date()))();
  const cacheKey =
    Number.isFinite(lng) && Number.isFinite(lat)
      ? `${lng.toFixed(4)},${lat.toFixed(4)}|${parcelKey ?? ''}|${radiusMeters ?? 250}`
      : null;

  if (cacheKey) {
    const cached = pipelineSummaryCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).json({ data: cached.summary });
    }
  }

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
      });
    }

    const summary = redactDevelopmentPipelineSummary(result);
    if (cacheKey) {
      evictPipelineSummaryCacheIfFull();
      pipelineSummaryCache.set(cacheKey, {
        expiresAt: nowDate.getTime() + SUMMARY_CACHE_TTL_MS,
        summary,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: summary });
  } catch (error) {
    if (error instanceof DevelopmentPipelineInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'DEVELOPMENT_PIPELINE_SUMMARY_ERROR',
      message: 'Development pipeline summary could not be resolved.',
    });
  }
}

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
  summaryLimiter?: RequestHandler,
): Router {
  const router = Router();
  const summaryHandler: RequestHandler = (req, res) => {
    void handleDevelopmentPipelineSummaryRequest(req, res, deps);
  };
  if (summaryLimiter) {
    router.get('/api/planning/parcels/:sg26/development-pipeline/summary', summaryLimiter, summaryHandler);
  } else {
    router.get('/api/planning/parcels/:sg26/development-pipeline/summary', summaryHandler);
  }
  router.get(
    '/api/planning/parcels/:sg26/development-pipeline',
    requireAuthMiddleware,
    (req, res) => {
      void handleDevelopmentPipelineRequest(req, res, deps);
    },
  );
  return router;
}
