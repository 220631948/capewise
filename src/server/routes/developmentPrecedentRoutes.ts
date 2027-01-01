/**
 * ============================================================
 * FILE: src/server/routes/developmentPrecedentRoutes.ts
 * PURPOSE: Express route boundary for statutory development-precedent
 *          queries — the official building-plan approval history of a parcel.
 * RESPONSIBILITIES:
 *   - Expose GET /api/planning/parcels/:sg26/development-precedent.
 *   - Apply the supplied authentication middleware before any evidence is read.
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
 *   Input:  authenticated request with :sg26 plus erfNumber and suburb query
 *           parameters supplied by the cadastral layer the client already holds.
 *   Output: bounded development-precedent JSON with provenance and notice.
 * CHANGE NOTES:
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

import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import type {
  DevelopmentPrecedentActivityWindow,
  DevelopmentPrecedentCountBand,
  DevelopmentPrecedentResult,
  DevelopmentPrecedentTeaserSummary,
} from '../../types/developmentPrecedent.ts';
import {
  DevelopmentPrecedentInputError,
  normaliseErfNumber,
  normaliseSuburbLabel,
  queryDevelopmentPrecedent,
  type DevelopmentPrecedentDependencies,
} from '../../services/planning/developmentPrecedentService.ts';

const SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;
const SUMMARY_CACHE_MAX_ENTRIES = 256;
const RECENT_ACTIVITY_WINDOW_YEARS = 5;

interface PrecedentSummaryCacheEntry {
  expiresAt: number;
  summary: DevelopmentPrecedentTeaserSummary;
}

const precedentSummaryCache = new Map<string, PrecedentSummaryCacheEntry>();

export function clearDevelopmentPrecedentSummaryCache(): void {
  precedentSummaryCache.clear();
}

function toPrecedentCountBand(count: number): DevelopmentPrecedentCountBand {
  if (count <= 0) return 'none';
  if (count <= 2) return '1-2';
  if (count <= 5) return '3-5';
  return '6+';
}

function toActivityWindow(
  latestSubmissionDate: string | null,
  nowDate: Date,
): DevelopmentPrecedentActivityWindow {
  if (!latestSubmissionDate) return 'none';
  const parsed = Date.parse(latestSubmissionDate);
  if (!Number.isFinite(parsed)) return 'none';
  const cutoffMs = nowDate.getTime() - RECENT_ACTIVITY_WINDOW_YEARS * 365.25 * 24 * 60 * 60 * 1000;
  return parsed >= cutoffMs ? 'recent' : 'historical';
}

/**
 * Redact a full DevelopmentPrecedentResult into a coarse, anonymized, non-PII
 * public teaser summary compliant with COCT_COMMERCIAL_CLEARANCE_APPROVED=false.
 */
export function redactDevelopmentPrecedentSummary(
  result: DevelopmentPrecedentResult,
  nowDate: Date = new Date(),
): DevelopmentPrecedentTeaserSummary {
  const approvalCount = result.summary?.approvalCount ?? 0;
  const completedCount = result.summary?.completedCount ?? 0;
  const hasRecords = result.evidenceTier === 'TIER_1_OFFICIAL_REGISTER' && approvalCount > 0;

  return {
    evidenceTier: result.evidenceTier,
    hasRecords,
    recordCountBand: hasRecords ? toPrecedentCountBand(approvalCount) : 'none',
    hasCompletedWorks: hasRecords && completedCount > 0,
    latestActivityWindow: hasRecords
      ? toActivityWindow(result.summary?.latestSubmissionDate ?? null, nowDate)
      : 'none',
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    statutoryNotice: result.statutoryNotice,
  };
}

function evictPrecedentSummaryCacheIfFull(): void {
  if (precedentSummaryCache.size < SUMMARY_CACHE_MAX_ENTRIES) return;
  const oldest = precedentSummaryCache.keys().next().value;
  if (oldest !== undefined) precedentSummaryCache.delete(oldest);
}

export async function handleDevelopmentPrecedentSummaryRequest(
  req: Request,
  res: Response,
  deps: DevelopmentPrecedentDependencies = {},
): Promise<Response> {
  const parcelSg26 = String(req.params?.sg26 ?? '').trim().slice(0, 64);
  const erfRaw = typeof req.query?.erfNumber === 'string' ? req.query.erfNumber.trim() : '';
  const suburbRaw = typeof req.query?.suburb === 'string' ? req.query.suburb.trim() : '';

  if (erfRaw.length > 32 || suburbRaw.length > 100) {
    return res.status(400).json({
      code: 'INVALID_PARCEL_IDENTITY',
      message: 'Parcel identity parameters exceed maximum allowed length.',
    });
  }

  const normErf = normaliseErfNumber(erfRaw);
  const normSuburb = normaliseSuburbLabel(suburbRaw);
  const nowDate = (deps.now ?? (() => new Date()))();
  const cacheKey = normErf && normSuburb ? `${normErf}|${normSuburb}` : null;

  if (cacheKey) {
    const cached = precedentSummaryCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(200).json({ data: cached.summary });
    }
  }

  try {
    const result = await queryDevelopmentPrecedent(
      {
        parcelSg26: parcelSg26.length > 0 ? parcelSg26 : null,
        erfNumber: erfRaw || null,
        suburb: suburbRaw || null,
      },
      deps,
    );

    if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code: result.unavailableReason === 'timeout' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        message:
          'The City of Cape Town building-plan register is currently unavailable; no approval history was inferred.',
      });
    }

    const summary = redactDevelopmentPrecedentSummary(result, nowDate);
    if (cacheKey) {
      evictPrecedentSummaryCacheIfFull();
      precedentSummaryCache.set(cacheKey, {
        expiresAt: nowDate.getTime() + SUMMARY_CACHE_TTL_MS,
        summary,
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(200).json({ data: summary });
  } catch (error) {
    if (error instanceof DevelopmentPrecedentInputError) {
      return res.status(400).json({
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      code: 'DEVELOPMENT_PRECEDENT_SUMMARY_ERROR',
      message: 'Development precedent summary could not be resolved.',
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
  summaryLimiter?: RequestHandler,
): Router {
  const router = Router();
  const summaryHandler: RequestHandler = (req, res) => {
    void handleDevelopmentPrecedentSummaryRequest(req, res, deps);
  };
  if (summaryLimiter) {
    router.get('/api/planning/parcels/:sg26/development-precedent/summary', summaryLimiter, summaryHandler);
  } else {
    router.get('/api/planning/parcels/:sg26/development-precedent/summary', summaryHandler);
  }
  router.get(
    '/api/planning/parcels/:sg26/development-precedent',
    requireAuthMiddleware,
    (req, res) => {
      void handleDevelopmentPrecedentRequest(req, res, deps);
    },
  );
  return router;
}
