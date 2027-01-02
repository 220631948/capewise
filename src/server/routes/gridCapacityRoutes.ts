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
 *   - express, ./municipalArcgisRouteAdapter, ../../services/infrastructure/gridCapacityService
 *
 * DATA FLOW:
 *   Input: GET with lng, lat, optional sg26.
 *   Output: { data: GridCapacityResult } (private) or { data: PublicGridCapacityPreview } (public).
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Preserved partialWarning, failedSources, and truncated in
 *     redactGridCapacitySummary and capped degraded server and HTTP cache TTLs
 *     to DEGRADED_CACHE_TTL_MS (30s) on public grid endpoints.
 *   - 2026-12-30: Added GET /api/public/infrastructure/grid-capacity bounded preview
 *     endpoint behind rate limiting while keeping GET /api/infrastructure/grid-capacity 401-only.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3.
 *   - 2026-12-30: Delegated shared auth guard, error mapping, and GET router setup to municipalArcgisRouteAdapter.ts.
 * ============================================================
 */

import type { Request, RequestHandler, Response, Router } from 'express';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import type {
  GridCapacityBand,
  GridCapacityResult,
  GridCapacityTeaserSummary,
} from '../../types/gridCapacity.ts';
import { DEGRADED_CACHE_TTL_MS } from '../../services/coctOdpQueryClient.ts';
import {
  GridCapacityInputError,
  projectPublicGridCapacityPreview,
  queryGridCapacity,
  type GridCapacityDependencies,
} from '../../services/infrastructure/gridCapacityService.ts';
import {
  createMunicipalArcgisRouter,
  handleMunicipalArcgisRequest,
} from './municipalArcgisRouteAdapter.ts';

function parseStrictCoord(raw: unknown): number {
  if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
  return Number(raw.trim());
}

function parseGridQueryParams(req: Request): { lng: number; lat: number; sg26: string | null } {
  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 =
    typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== ''
      ? req.query.sg26.trim().slice(0, 64)
      : null;
  return { lng, lat, sg26 };
}

const SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;
const SUMMARY_CACHE_MAX_ENTRIES = 256;
const HEALTHY_CACHE_CONTROL = 'public, max-age=300';
const DEGRADED_CACHE_CONTROL = 'public, max-age=30';

interface GridSummaryCacheEntry {
  expiresAt: number;
  degraded: boolean;
  summary: GridCapacityTeaserSummary;
}

function isDegradedGridCapacityResult(result: GridCapacityResult): boolean {
  return Boolean(
    result.provenance.partialWarning ||
      result.provenance.truncated ||
      result.provenance.failedSources?.length,
  );
}

const gridSummaryCache = new Map<string, GridSummaryCacheEntry>();

export function clearGridCapacitySummaryCache(): void {
  gridSummaryCache.clear();
}

function deriveCapacityBand(result: GridCapacityResult): GridCapacityBand {
  if (result.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE') return 'unmapped';
  if (result.evidenceTier !== 'TIER_1_OFFICIAL_GRID_CAPACITY') return 'unknown';

  const hasAvailableDx = result.distributionZones.some(
    (z) =>
      (typeof z.spareCapacityFlag === 'number' && z.spareCapacityFlag > 0) ||
      (typeof z.spareBreakers === 'number' && z.spareBreakers > 0),
  );
  const hasConstrainedDx = result.distributionZones.some(
    (z) =>
      (typeof z.spareCapacityFlag === 'number' && z.spareCapacityFlag <= 0) ||
      (typeof z.spareBreakers === 'number' && z.spareBreakers === 0),
  );
  const hasAvailableTx = result.transmissionZones.some(
    (z) =>
      (typeof z.spareBreakers === 'number' && z.spareBreakers > 0) ||
      (typeof z.statusCode === 'string' && /avail|spare|open|ok|green/i.test(z.statusCode)),
  );
  const hasConstrainedTx = result.transmissionZones.some(
    (z) =>
      (typeof z.spareBreakers === 'number' && z.spareBreakers === 0) ||
      (typeof z.statusCode === 'string' && /constrain|full|limit|red|amber/i.test(z.statusCode)),
  );

  if (hasConstrainedDx || hasConstrainedTx) return 'constrained';
  if (hasAvailableDx || hasAvailableTx) return 'available';
  return 'unknown';
}

/**
 * Redact a full GridCapacityResult into a coarse, anonymized, non-PII public
 * teaser summary compliant with COCT_COMMERCIAL_CLEARANCE_APPROVED=false.
 */
export function redactGridCapacitySummary(
  result: GridCapacityResult,
): GridCapacityTeaserSummary {
  const mappedZone =
    result.evidenceTier === 'TIER_1_OFFICIAL_GRID_CAPACITY' &&
    (result.transmissionZones.length > 0 || result.distributionZones.length > 0);

  return {
    evidenceTier: result.evidenceTier,
    mappedZone,
    capacityBand: deriveCapacityBand(result),
    hasTransmissionCoverage: result.transmissionZones.length > 0,
    hasDistributionCoverage: result.distributionZones.length > 0,
    supplyAreaNote: result.supplyAreaNote,
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    statutoryNotice: result.statutoryNotice,
    ...(result.provenance.partialWarning
      ? { partialWarning: result.provenance.partialWarning }
      : {}),
    ...(result.provenance.truncated ? { truncated: true } : {}),
    ...(result.provenance.failedSources && result.provenance.failedSources.length > 0
      ? { failedSources: [...result.provenance.failedSources] }
      : {}),
  };
}

function evictGridSummaryCacheIfFull(): void {
  if (gridSummaryCache.size < SUMMARY_CACHE_MAX_ENTRIES) return;
  const oldest = gridSummaryCache.keys().next().value;
  if (oldest !== undefined) gridSummaryCache.delete(oldest);
}

export async function handleGridCapacitySummaryRequest(
  req: Request,
  res: Response,
  deps: GridCapacityDependencies = {},
): Promise<Response> {
  const { lng, lat, sg26 } = parseGridQueryParams(req);

  const nowDate = (deps.now ?? (() => new Date()))();
  const cacheKey =
    Number.isFinite(lng) && Number.isFinite(lat)
      ? `${lng.toFixed(4)},${lat.toFixed(4)}`
      : null;

  if (cacheKey) {
    const cached = gridSummaryCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      res.setHeader(
        'Cache-Control',
        cached.degraded ? DEGRADED_CACHE_CONTROL : HEALTHY_CACHE_CONTROL,
      );
      return res.status(200).json({ data: cached.summary });
    }
  }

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
      });
    }

    const degraded = isDegradedGridCapacityResult(result);
    const summary = redactGridCapacitySummary(result);
    if (cacheKey) {
      evictGridSummaryCacheIfFull();
      gridSummaryCache.set(cacheKey, {
        expiresAt: nowDate.getTime() + (degraded ? DEGRADED_CACHE_TTL_MS : SUMMARY_CACHE_TTL_MS),
        degraded,
        summary,
      });
    }

    res.setHeader('Cache-Control', degraded ? DEGRADED_CACHE_CONTROL : HEALTHY_CACHE_CONTROL);
    return res.status(200).json({ data: summary });
  } catch (error) {
    if (error instanceof GridCapacityInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'GRID_CAPACITY_SUMMARY_ERROR',
      message: 'Grid capacity summary could not be resolved.',
    });
  }
}

export async function handleGridCapacityRequest(
  req: Request,
  res: Response,
  deps: GridCapacityDependencies = {},
): Promise<Response> {
  return handleMunicipalArcgisRequest(req, res, {
    parseQuery: (request) => {
      const { lng, lat, sg26 } = parseGridQueryParams(request);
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

    const degraded = isDegradedGridCapacityResult(result);
    res.setHeader('Cache-Control', degraded ? DEGRADED_CACHE_CONTROL : HEALTHY_CACHE_CONTROL);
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
  const router = createMunicipalArcgisRouter(
    '/api/infrastructure/grid-capacity',
    requireAuthMiddleware,
    (req, res) => handleGridCapacityRequest(req, res, deps),
  );
  const summaryHandler: RequestHandler = (req, res) => {
    void handleGridCapacitySummaryRequest(req, res, deps);
  };
  if (publicRateLimiter) {
    router.get('/api/infrastructure/grid-capacity/summary', publicRateLimiter, summaryHandler);
  } else {
    router.get('/api/infrastructure/grid-capacity/summary', summaryHandler);
  }
  const publicHandler: RequestHandler = (req, res) => {
    void handlePublicGridCapacityRequest(req, res, deps);
  };
  if (publicRateLimiter) {
    router.get('/api/public/infrastructure/grid-capacity', publicRateLimiter, publicHandler);
  } else {
    router.get('/api/public/infrastructure/grid-capacity', publicHandler);
  }
  return router;
}
