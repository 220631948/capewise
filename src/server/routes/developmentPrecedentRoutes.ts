/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.ts
 * PURPOSE: Express route boundary for statutory development-precedent
 *          queries — the official building-plan approval history of a parcel,
 *          plus the rate-limited read-only public building-plan screener.
 * RESPONSIBILITIES:
 *   - Expose GET /api/planning/parcels/:sg26/development-precedent (auth-gated).
 *   - Expose handlePublicBuildingPlanScreenRequest() for GET /api/public/building-plans/screen
 *     with input validation, bounded short-TTL caching, and full CoCT attribution.
 *   - Return the service's evidence tier unchanged, including the explicit
 *     unavailable state, so an upstream failure never renders as an empty
 *     but authoritative-looking history.
 * ARCHITECTURE ROLE:
 *   Thin HTTP adapter over the development-precedent domain service.
 * KEY ELEMENTS:
 *   - createDevelopmentPrecedentRouter()
 *   - handleDevelopmentPrecedentRequest()
 *   - handlePublicBuildingPlanScreenRequest()
 *   - clearPublicBuildingPlanCache()
 * DEPENDENCIES:
 *   - express
 *   - ../authGuard (authenticated request shape)
 *   - ../../services/planning/developmentPrecedentService
 * DATA FLOW:
 *   Input:  request with erfNumber and suburb query parameters (plus :sg26 on
 *           the authenticated route).
 *   Output: bounded development-precedent JSON with provenance and notice.
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release for the development-precedent vertical.
 *   - 2026-12-28: Added public read-only handlePublicBuildingPlanScreenRequest()
 *     with short-TTL bounded caching while keeping the authenticated parcel
 *     route authorization intact.
 * AI AGENT NOTES:
 *   - The route never resolves an erf number from the request body alone.
 *     The cadastral layer is the authority for a parcel's identity, so the
 *     client must supply the erf number and suburb it already holds; a
 *     mismatch between them is a caller error, not a silent substitution.
 *   - Never cache UPSTREAM_UNAVAILABLE results; retries must probe upstream.
 *   - 2026-12-01 live metadata check: this register exposes 28 fields and no
 *     SG26 key, so (ERF_Number + Suburb) is the full stable identity the
 *     source offers; SG26 travels as provenance only, never widens the join.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import type { DevelopmentPrecedentResult } from '../../types/developmentPrecedent.ts';
import {
  DevelopmentPrecedentInputError,
  normaliseErfNumber,
  normaliseSuburbLabel,
  queryDevelopmentPrecedent,
  type DevelopmentPrecedentDependencies,
} from '../../services/planning/developmentPrecedentService.ts';

export const PUBLIC_SCREEN_CACHE_TTL_MS = 5 * 60 * 1000;
export const PUBLIC_SCREEN_CACHE_MAX_ENTRIES = 500;

interface PublicScreenCacheEntry {
  result: DevelopmentPrecedentResult;
  expiresAt: number;
}

const publicScreenCache = new Map<string, PublicScreenCacheEntry>();

export function clearPublicBuildingPlanCache(): void {
  publicScreenCache.clear();
}

export interface PublicBuildingPlanScreenDeps extends DevelopmentPrecedentDependencies {
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
}

function buildPublicCacheKey(erfNumber: string, suburb: string): string {
  return `${erfNumber}|${normaliseSuburbLabel(suburb)}`;
}

function getCachedPublicResult(key: string, nowMs: number): DevelopmentPrecedentResult | null {
  const entry = publicScreenCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    publicScreenCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCachedPublicResult(
  key: string,
  result: DevelopmentPrecedentResult,
  nowMs: number,
  ttlMs: number,
  maxEntries: number,
): void {
  if (ttlMs <= 0 || maxEntries <= 0) return;
  if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') return;

  if (publicScreenCache.has(key)) {
    publicScreenCache.delete(key);
  } else if (publicScreenCache.size >= maxEntries) {
    const oldestKey = publicScreenCache.keys().next().value;
    if (oldestKey !== undefined) {
      publicScreenCache.delete(oldestKey);
    }
  }
  publicScreenCache.set(key, {
    result,
    expiresAt: nowMs + ttlMs,
  });
}

export async function handlePublicBuildingPlanScreenRequest(
  req: Request,
  res: Response,
  deps: PublicBuildingPlanScreenDeps = {},
): Promise<Response> {
  const rawErf = typeof req.query?.erfNumber === 'string' ? req.query.erfNumber : null;
  const rawSuburb = typeof req.query?.suburb === 'string' ? req.query.suburb.trim() : null;

  const normalisedErf = normaliseErfNumber(rawErf);
  if (!normalisedErf) {
    return res.status(400).json({
      code: 'INVALID_PARCEL_IDENTITY',
      message: 'A parcel erf number is required to resolve building-plan approval history.',
    });
  }
  if (!rawSuburb) {
    return res.status(400).json({
      code: 'INVALID_PARCEL_IDENTITY',
      message: 'A parcel suburb is required to resolve building-plan approval history.',
    });
  }

  const nowFn = deps.now ?? (() => new Date());
  const nowMs = nowFn().getTime();
  const cacheTtlMs = deps.cacheTtlMs ?? PUBLIC_SCREEN_CACHE_TTL_MS;
  const cacheMaxEntries = deps.cacheMaxEntries ?? PUBLIC_SCREEN_CACHE_MAX_ENTRIES;
  const cacheKey = buildPublicCacheKey(normalisedErf, rawSuburb);

  const cached = getCachedPublicResult(cacheKey, nowMs);
  if (cached) {
    res.setHeader?.('Cache-Control', 'public, max-age=60');
    return res.status(200).json({ data: cached });
  }

  try {
    const result = await queryDevelopmentPrecedent(
      {
        parcelSg26: null,
        erfNumber: normalisedErf,
        suburb: rawSuburb,
      },
      deps,
    );

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      res.setHeader?.('Cache-Control', 'no-store');
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message:
          'The City of Cape Town building-plan register is currently unavailable; no approval history was inferred.',
        data: result,
      });
    }

    setCachedPublicResult(cacheKey, result, nowMs, cacheTtlMs, cacheMaxEntries);
    res.setHeader?.('Cache-Control', 'public, max-age=60');
    return res.status(200).json({ data: result });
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

export async function handleDevelopmentPrecedentRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPrecedentDependencies = {},
): Promise<Response> {
  const authedRequest = req as AuthedRequest;
  if (!authedRequest.auth && !(req as Request & { user?: unknown }).user) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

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

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message:
          'The City of Cape Town building-plan register is currently unavailable; no approval history was inferred.',
        data: result,
      });
    }

    return res.status(200).json({ data: result });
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
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: DevelopmentPrecedentDependencies = {},
): Router {
  const router = Router();
  router.get(
    '/api/planning/parcels/:sg26/development-precedent',
    requireAuthMiddleware,
    (req, res) => {
      void handleDevelopmentPrecedentRequest(req, res, deps);
    },
  );
  return router;
}
