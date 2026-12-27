/**
 * ============================================================
 * FILE: src/server/routes/suburbStatsRoutes.ts
 * PURPOSE:
 *   Thin, read-only REST API for Cape Town suburb statistics,
 *   sourced from cctOpenDataClient (Tier 2 CADASTRE_PARCELS_STORE).
 *   Public, unauthenticated, rate-limited. No secrets are read or
 *   emitted; every row is badged with its provenance.
 *
 * RESPONSIBILITIES:
 *   - GET /api/suburbs/meta: source, attribution, and coverage metadata
 *   - GET /api/suburbs/:slug: statistics for a single suburb (404 when unknown)
 *   - GET /api/suburbs: paged-less list of all suburb statistics
 *   - Aggregate parcel facts by suburb (count, median/min/max/total value)
 *
 * ARCHITECTURE ROLE:
 *   Server-side route module matching the registerXRoutes(app) pattern,
 *   mounted in server.ts beside registerSuburbRoutes(app). It does not
 *   replace GET /api/suburbs (owned by src/server/routes/suburbRoutes.ts
 *   and pinned by scripts/suburbRoutes.mount.test.ts); it extends the
 *   /api/suburbs subtree with read-only statistic views.
 *
 * KEY ELEMENTS:
 *   - registerSuburbStatsRoutes(app)
 *   - suburbStatsLimiter (60 req/min)
 *   - slugify(): stable suburb -> URL slug mapping
 *   - suburbStats(): aggregation of CADASTRE_PARCELS_STORE by suburb
 *
 * DEPENDENCIES:
 *   - express (Express)
 *   - ../../source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE,
 *     CADASTRE_PARCELS_STORE_PROVENANCE, CadastreParcelRecord)
 *   - express-rate-limit
 *
 * DATA FLOW:
 *   Input: none (in-memory parcel index); optional ?search on the list
 *   Output: JSON with provenance badge and attribution on every response
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation. Read-only, free-first,
 *     attribution-only suburb statistics API.
 *
 * AI AGENT NOTES:
 *   - CADASTRE_PARCELS_STORE is a deterministic synthetic DEMO fixture
 *     (DEMO_FIXTURE_CADASTRE), not a municipal cadastre. Every response
 *     must carry the provenance badge and must never be labelled
 *     authoritative or verified.
 *   - Free-first: no paid upstream, no API keys, no secrets in output.
 *   - Do not re-register GET /api/suburbs here: it is owned by
 *     suburbRoutes.ts and pinned by regression tests.
 * ============================================================
 */

import type { Express, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
  type CadastreParcelRecord,
} from '../../source_connectors/cctOpenDataClient.ts';

const suburbStatsLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 read-only requests per minute per IP
  message: {
    error: 'Too many suburb statistics requests, please try again later.',
    code: 'RATE_LIMITED',
  },
  validate: {
    trustProxy: false,
    forwardedHeader: false,
  },
});

const SOURCE_LABEL =
  'CapeWise parcel index via cctOpenDataClient (City of Cape Town Open Data Portal schema)';

const ATTRIBUTION =
  'Contains public City of Cape Town open data. Suburb statistics are derived from the ' +
  'CapeWise demo parcel index (DEMO_FIXTURE_CADASTRE) and are not authoritative ' +
  'municipal valuations. Free to use with attribution; never redistribute as official.';

/** Map a suburb name to a stable, lowercase URL slug. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function medianValue(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

interface SuburbStat {
  suburb: string;
  slug: string;
  parcelCount: number;
  medianValueZar: number | null;
  minValueZar: number | null;
  maxValueZar: number | null;
  totalValueZar: number | null;
  provenanceBadge: string;
  source: string;
}

/**
 * Build suburb statistics from the cctOpenDataClient parcel index.
 * One row per distinct suburb; parcels with no positive valuation
 * still count toward parcelCount but not toward value aggregates.
 */
function buildSuburbStats(): SuburbStat[] {
  const bySuburb = new Map<string, CadastreParcelRecord[]>();
  for (const parcel of CADASTRE_PARCELS_STORE) {
    const key = parcel.suburb.trim();
    const existing = bySuburb.get(key);
    if (existing) existing.push(parcel);
    else bySuburb.set(key, [parcel]);
  }

  const stats: SuburbStat[] = [];
  for (const [suburb, parcels] of bySuburb) {
    const valued = parcels
      .map((p) => p.valuationZar)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const valuedSorted = [...valued].sort((a, b) => a - b);
    const total = valued.reduce((sum, v) => sum + v, 0);
    stats.push({
      suburb,
      slug: slugify(suburb),
      parcelCount: parcels.length,
      medianValueZar: medianValue(valued),
      minValueZar: valued.length > 0 ? valuedSorted[0] : null,
      maxValueZar: valued.length > 0 ? valuedSorted[valued.length - 1] : null,
      totalValueZar: valued.length > 0 ? total : null,
      provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
      source: SOURCE_LABEL,
    });
  }

  stats.sort((a, b) => a.suburb.localeCompare(b.suburb));
  return stats;
}

const SUBURB_STATS: SuburbStat[] = buildSuburbStats();
const SUBURB_BY_SLUG = new Map(SUBURB_STATS.map((s) => [s.slug, s]));

export function registerSuburbStatsRoutes(app: Express): void {
  // Metadata first: '/api/suburbs/meta' must not fall through to '/api/suburbs/:slug'.
  app.get('/api/suburbs/meta', suburbStatsLimiter, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      source: SOURCE_LABEL,
      attribution: ATTRIBUTION,
      provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
      free: true,
      attributionRequired: true,
      suburbCount: SUBURB_STATS.length,
      suburbs: SUBURB_STATS.map(({ suburb, slug }) => ({ suburb, slug })),
      requestedAt: new Date().toISOString(),
    });
  });

  app.get('/api/suburbs/:slug', suburbStatsLimiter, (req: Request, res: Response) => {
    const slug = String(req.params.slug ?? '').toLowerCase();
    const stat = SUBURB_BY_SLUG.get(slug);
    if (!stat) {
      res.status(404).json({
        error: 'suburb_not_found',
        detail: `No suburb statistics found for slug "${slug}".`,
        source: SOURCE_LABEL,
        provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
      });
      return;
    }
    res.json({ ok: true, ...stat });
  });

  app.get('/api/suburbs', suburbStatsLimiter, (req: Request, res: Response) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    let list = SUBURB_STATS;
    if (search) {
      const needle = search.toLowerCase();
      list = list.filter((s) => s.suburb.toLowerCase().includes(needle));
    }
    res.json({
      ok: true,
      suburbs: list,
      total: list.length,
      source: SOURCE_LABEL,
      attribution: ATTRIBUTION,
      provenanceBadge: CADASTRE_PARCELS_STORE_PROVENANCE,
    });
  });
}
