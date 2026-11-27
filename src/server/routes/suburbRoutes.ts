/**
 * ============================================================
 * FILE: src/server/routes/suburbRoutes.ts
 * PURPOSE:
 *   Registers the suburb comparison dashboard endpoints behind
 *   GET /api/suburbs. Serves live CoCT Open Data Portal valuation
 *   rows enriched by suburbValuationService.
 *
 * RESPONSIBILITIES:
 *   - GET /api/suburbs: search, sort, direction, pagination
 *   - Map upstream failure to 502 UPSTREAM_UNAVAILABLE / 504 UPSTREAM_TIMEOUT
 *   - Reject unknown sort keys rather than silently returning unsorted data
 *   - Bound pageSize so a caller cannot request the whole roll in one response
 *
 * ARCHITECTURE ROLE:
 *   Server-side route module matching the registerXRoutes(app, deps) pattern
 *   used by placesRoutes and geocodeRoutes.
 *
 * KEY ELEMENTS:
 *   - registerSuburbRoutes(app, deps)
 *   - SORT_KEYS (allowlist)
 *   - suburbLimiter (60 req/min)
 *
 * DEPENDENCIES:
 *   - express (Express)
 *   - ../../services/suburbRegistryService (getSuburbList)
 *   - ../../types/suburb (SuburbListItem)
 *   - express-rate-limit
 *
 * DATA FLOW:
 *   Input: GET query params {search, sort, dir, page, pageSize}
 *   Output: {suburbs, total, page, pageSize, totalPages, source, lastUpdated}
 *
 * CHANGE NOTES:
 *   - 2026-11-27: Initial registration. The page, service and types existed since
 *     2026-11-10 but no route was ever mounted, so the dashboard was dead code.
 *   - The choropleth endpoint from the design doc is intentionally NOT implemented:
 *     it requires a committed public/data/suburb-choropleth.geojson build artifact
 *     that does not exist, and no consumer requests it. A route that always answers
 *     503 is worse than no route.
 *
 * AI AGENT NOTES:
 *   - Public route (no requireAuth) matching the public dashboard page it serves.
 *   - Coct data is rights-UNVERIFIED for commercial redistribution; the provenance
 *     badge on every row must survive any refactor of this response.
 * ============================================================
 */

import type { Express, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getSuburbList } from '../../services/suburbRegistryService.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

const suburbLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 60,
  message: { error: 'Too many suburb dashboard requests, please try again later.' },
  validate: { trustProxy: false, forwardedHeader: false },
});

/** Sort keys the dashboard may request. Anything else is a 400. */
const SORT_KEYS = ['suburb', 'medianValueZar', 'zarPerSqm', 'propertyCount', 'valueChangePct'] as const;
type SortKey = (typeof SORT_KEYS)[number];

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const SOURCE_LABEL =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

function isSortKey(value: string): value is SortKey {
  return (SORT_KEYS as readonly string[]).includes(value);
}

function compare(a: SuburbListItem, b: SuburbListItem, key: SortKey): number {
  // Suburb name sorts lexicographically; every other key is numeric with nulls last
  // so a suburb with no valuation never sorts ahead of one with a figure.
  if (key === 'suburb') {
    return a.suburb.localeCompare(b.suburb);
  }
  const av = a[key];
  const bv = b[key];
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  return (av as number) - (bv as number);
}

export function registerSuburbRoutes(app: Express): void {
  app.get('/api/suburbs', suburbLimiter, async (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const sortParam = typeof req.query.sort === 'string' ? req.query.sort : 'medianValueZar';
    const dirParam = typeof req.query.dir === 'string' ? req.query.dir : 'desc';

    if (!isSortKey(sortParam)) {
      res.status(400).json({
        error: 'invalid_sort_key',
        detail: `sort must be one of: ${SORT_KEYS.join(', ')}`,
      });
      return;
    }
    if (dirParam !== 'asc' && dirParam !== 'desc') {
      res.status(400).json({ error: 'invalid_sort_direction', detail: "dir must be 'asc' or 'desc'" });
      return;
    }

    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
    const pageSize = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number.parseInt(String(req.query.pageSize ?? DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE),
    );

    let rows: SuburbListItem[];
    try {
      rows = await getSuburbList();
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      res.status(timedOut ? 504 : 502).json({
        error: timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        detail: 'The City of Cape Town valuation roll did not respond in time.',
      });
      return;
    }

    let filtered = rows;
    if (search) {
      const needle = search.toLowerCase();
      filtered = rows.filter((r) => r.suburb.toLowerCase().includes(needle));
    }

    const sorted = [...filtered].sort((a, b) => compare(a, b, sortParam));
    if (dirParam === 'desc') sorted.reverse();

    const total = sorted.length;
    const start = (page - 1) * pageSize;
    const suburbs = sorted.slice(start, start + pageSize);

    res.json({
      suburbs,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      source: SOURCE_LABEL,
      lastUpdated: new Date().toISOString(),
    });
  });
}