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
 *   - 2026-12-24: Replaced synchronous statSync/readFileSync in loadChoroplethArtifact()
 *     with async node:fs/promises loading, single-flight cold-start coalescing,
 *     process-lifetime caching in production (zero disk I/O after first load),
 *     optional async mtimeMs revalidation outside production, and warm/reset helpers.
 *
 * AI AGENT NOTES:
 *   - Public route (no requireAuth) matching the public dashboard page it serves.
 *   - Coct data is rights-UNVERIFIED for commercial redistribution; the provenance
 *     badge on every row must survive any refactor of this response.
 * ============================================================
 */

import type { Express, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import fsp from 'node:fs/promises';
import { resolve } from 'node:path';
import { getSuburbList } from '../../services/suburbRegistryService.ts';
import type {
  SuburbListItem,
  SuburbSummaryResponse,
  SuburbValuationBand,
} from '../../types/suburb.ts';

/** public/data/suburb-choropleth.geojson, written by `npm run data:suburbs`. */
// Anchored on process.cwd(), matching how server.ts resolves its own assets
// (`path.resolve(process.cwd(), 'dist')`). Module-location resolution cannot be
// used here: this file is loaded as ESM (tsx / --test) and also bundled into the
// esbuild CJS artifact (dist/server.cjs), where __dirname points at dist/ and
// esbuild shims import.meta.url to {} - both resolve to the wrong directory.
// Limit: the process must be started from the app root (true for `npm run dev`,
// `npm start`, and the Azure App Service).
const CHOROPLETH_PATH = resolve(process.cwd(), 'public/data/suburb-choropleth.geojson');

const CHOROPLETH_METRICS = ['medianValueZar', 'zarPerSqm', 'propertyCount', 'valueChangePct'] as const;
type ChoroplethMetric = (typeof CHOROPLETH_METRICS)[number];

function isChoroplethMetric(value: string): value is ChoroplethMetric {
  return (CHOROPLETH_METRICS as readonly string[]).includes(value);
}

/**
 * CoCT spells suburb names inconsistently between the boundary layer and the
 * valuation roll (case, " / " separators, trailing extensions). Join on a
 * normalised name, never on raw equality, and report the unmatched count
 * instead of silently dropping polygons.
 */
function normalizeSuburbName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\b(EXT|EXTENSION|INDUSTRIA|VILLAGE)\b/g, '')
    .trim();
}

interface CachedChoropleth {
  path: string;
  mtimeMs: number;
  artifact: { features: Array<{ properties: Record<string, unknown>; geometry: unknown }> };
}

let choroplethCache: CachedChoropleth | null = null;
let choroplethInFlight: Promise<CachedChoropleth> | null = null;
let choroplethInFlightPath: string | null = null;

export async function loadChoroplethArtifact(artifactPath = CHOROPLETH_PATH): Promise<CachedChoropleth> {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && choroplethCache !== null && choroplethCache.path === artifactPath) {
    return choroplethCache;
  }

  if (choroplethInFlight !== null && choroplethInFlightPath === artifactPath) {
    return choroplethInFlight;
  }

  const loadPromise = (async (): Promise<CachedChoropleth> => {
    try {
      let mtimeMs = 0;
      if (!isProd) {
        const fileStat = await fsp.stat(artifactPath);
        mtimeMs = fileStat.mtimeMs;
        if (
          choroplethCache !== null &&
          choroplethCache.path === artifactPath &&
          choroplethCache.mtimeMs === mtimeMs
        ) {
          return choroplethCache;
        }
      }

      const raw = await fsp.readFile(artifactPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        features?: Array<{ properties: Record<string, unknown>; geometry: unknown }>;
      };
      const cached: CachedChoropleth = {
        path: artifactPath,
        mtimeMs,
        artifact: { features: parsed.features ?? [] },
      };
      choroplethCache = cached;
      return cached;
    } finally {
      if (choroplethInFlight === loadPromise) {
        choroplethInFlight = null;
        choroplethInFlightPath = null;
      }
    }
  })();

  choroplethInFlight = loadPromise;
  choroplethInFlightPath = artifactPath;
  return loadPromise;
}

/**
 * Preloads the suburb choropleth GeoJSON artifact into memory at startup.
 * Returns null when the generated artifact is absent so startup never fails.
 */
export async function warmChoroplethCache(artifactPath = CHOROPLETH_PATH): Promise<CachedChoropleth | null> {
  try {
    return await loadChoroplethArtifact(artifactPath);
  } catch {
    return null;
  }
}

/**
 * Clears the in-memory choropleth cache and any in-flight promise.
 * Intended for test isolation.
 */
export function resetChoroplethCache(): void {
  choroplethCache = null;
  choroplethInFlight = null;
  choroplethInFlightPath = null;
}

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
const PROVENANCE_BADGE = 'CCT Open Data Portal — municipal valuation roll GV2025';
const COCT_TERMS_URL = 'https://www.capetown.gov.za/General/Terms-of-use-open-data';

function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return Math.round(sortedAsc[0]);
  const index = (p / 100) * (sortedAsc.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  const val = sortedAsc[lower] * (1 - weight) + sortedAsc[upper] * weight;
  return Math.round(val * 10) / 10;
}

const BAND_DEFINITIONS: ReadonlyArray<{
  label: string;
  minZar: number | null;
  maxZar: number | null;
}> = [
  { label: '< R1M', minZar: null, maxZar: 1_000_000 },
  { label: 'R1M – R2.5M', minZar: 1_000_000, maxZar: 2_500_000 },
  { label: 'R2.5M – R5M', minZar: 2_500_000, maxZar: 5_000_000 },
  { label: 'R5M – R10M', minZar: 5_000_000, maxZar: 10_000_000 },
  { label: '> R10M', minZar: 10_000_000, maxZar: null },
];

export function computeSuburbSummary(rows: SuburbListItem[]): SuburbSummaryResponse {
  const valuedRows = rows.filter(
    (r): r is SuburbListItem & { medianValueZar: number } =>
      typeof r.medianValueZar === 'number' && Number.isFinite(r.medianValueZar) && r.medianValueZar > 0,
  );
  const sortedValues = valuedRows.map((r) => r.medianValueZar).sort((a, b) => a - b);

  const sortedZarPerSqm = rows
    .map((r) => r.zarPerSqm)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  const sortedValueChanges = rows
    .map((r) => r.valueChangePct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b);

  const totalResidentialProperties = rows.reduce(
    (acc, r) => acc + (typeof r.propertyCount === 'number' && Number.isFinite(r.propertyCount) ? r.propertyCount : 0),
    0,
  );

  const metroMeanValueZar =
    sortedValues.length > 0
      ? Math.round(sortedValues.reduce((sum, v) => sum + v, 0) / sortedValues.length)
      : null;

  const p25 = percentile(sortedValues, 25);
  const p50 = percentile(sortedValues, 50);
  const p75 = percentile(sortedValues, 75);
  const p90 = percentile(sortedValues, 90);
  const medianSqm = percentile(sortedZarPerSqm, 50);
  const medianChange = percentile(sortedValueChanges, 50);

  const valuationBands: SuburbValuationBand[] = BAND_DEFINITIONS.map((band) => {
    const matching = valuedRows.filter((r) => {
      const val = r.medianValueZar;
      const aboveMin = band.minZar === null ? true : val >= band.minZar;
      const belowMax = band.maxZar === null ? true : val < band.maxZar;
      return aboveMin && belowMax;
    });
    const propertyCount = matching.reduce((sum, r) => sum + (r.propertyCount || 0), 0);
    const sharePct =
      valuedRows.length > 0 ? Math.round((matching.length / valuedRows.length) * 1000) / 10 : 0;
    return {
      label: band.label,
      minZar: band.minZar,
      maxZar: band.maxZar,
      suburbCount: matching.length,
      propertyCount,
      sharePct,
    };
  });

  const topByMedianValue = [...valuedRows]
    .sort((a, b) => b.medianValueZar - a.medianValueZar)
    .slice(0, 10);

  const rowsWithChange = rows.filter(
    (r): r is SuburbListItem & { valueChangePct: number } =>
      typeof r.valueChangePct === 'number' && Number.isFinite(r.valueChangePct),
  );
  const topMovers = [...rowsWithChange]
    .sort((a, b) => b.valueChangePct - a.valueChangePct)
    .slice(0, 10);
  const bottomMovers = [...rowsWithChange]
    .sort((a, b) => a.valueChangePct - b.valueChangePct)
    .slice(0, 5);

  const topByZarPerSqm = rows
    .filter(
      (r): r is SuburbListItem & { zarPerSqm: number } =>
        typeof r.zarPerSqm === 'number' && Number.isFinite(r.zarPerSqm) && r.zarPerSqm > 0,
    )
    .sort((a, b) => b.zarPerSqm - a.zarPerSqm)
    .slice(0, 10);

  return {
    kpis: {
      totalSuburbs: rows.length,
      valuedSuburbs: valuedRows.length,
      totalResidentialProperties,
      metroMedianValueZar: p50 !== null ? Math.round(p50) : null,
      metroMeanValueZar,
      metroMedianZarPerSqm: medianSqm !== null ? Math.round(medianSqm) : null,
      metroMedianValueChangePct: medianChange,
      p25ValueZar: p25 !== null ? Math.round(p25) : null,
      p50ValueZar: p50 !== null ? Math.round(p50) : null,
      p75ValueZar: p75 !== null ? Math.round(p75) : null,
      p90ValueZar: p90 !== null ? Math.round(p90) : null,
    },
    valuationBands,
    topByMedianValue,
    topMovers,
    bottomMovers,
    topByZarPerSqm,
    provenance: {
      badge: PROVENANCE_BADGE,
      source: SOURCE_LABEL,
      termsUrl: COCT_TERMS_URL,
      commercialClearanceApproved: false,
    },
    lastUpdated: new Date().toISOString(),
  };
}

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

  app.get('/api/suburbs/summary', suburbLimiter, async (_req: Request, res: Response) => {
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

    res.json(computeSuburbSummary(rows));
  });

  app.get('/api/suburbs/choropleth', suburbLimiter, async (req: Request, res: Response) => {
    const metricParam = typeof req.query.metric === 'string' ? req.query.metric : 'medianValueZar';
    if (!isChoroplethMetric(metricParam)) {
      res.status(400).json({
        error: 'invalid_metric',
        detail: `metric must be one of: ${CHOROPLETH_METRICS.join(', ')}`,
      });
      return;
    }

    let artifact: CachedChoropleth;
    try {
      artifact = await loadChoroplethArtifact();
    } catch {
      // The polygon artifact is generated (`npm run data:suburbs`) and is not
      // part of the source tree, so a fresh checkout has none. Report it rather
      // than falling back to point geometry.
      res.status(503).json({ error: 'CHOROPLETH_UNAVAILABLE', detail: 'Suburb polygon artifact not built' });
      return;
    }

    let rows: SuburbListItem[];
    try {
      rows = await getSuburbList();
    } catch {
      res.status(502).json({ error: 'UPSTREAM_UNAVAILABLE', detail: 'Valuation roll unavailable' });
      return;
    }

    const byNormalizedName = new Map<string, SuburbListItem>();
    for (const row of rows) byNormalizedName.set(normalizeSuburbName(row.suburb), row);

    let matched = 0;
    let unmatched = 0;
    const features = artifact.artifact.features.flatMap((feature) => {
      const rawName = typeof feature.properties?.suburb === 'string' ? feature.properties.suburb : '';
      const row = byNormalizedName.get(normalizeSuburbName(rawName));
      if (!row) {
        unmatched += 1;
        // Keep unvalued polygons, null-valued, so the boundary still draws.
        return [{
          type: 'Feature' as const,
          properties: { suburb: rawName, metric: metricParam, value: null, provenanceBadge: row?.provenanceBadge ?? null },
          geometry: feature.geometry,
        }];
      }
      matched += 1;
      return [{
        type: 'Feature' as const,
        properties: {
          suburb: row.suburb,
          metric: metricParam,
          value: row[metricParam],
          medianValueZar: row.medianValueZar,
          zarPerSqm: row.zarPerSqm,
          propertyCount: row.propertyCount,
          valueChangePct: row.valueChangePct,
          provenanceBadge: row.provenanceBadge,
        },
        geometry: feature.geometry,
      }];
    });

    res.json({
      type: 'FeatureCollection',
      features,
      metric: metricParam,
      matched,
      unmatched,
      source: SOURCE_LABEL,
      lastUpdated: new Date().toISOString(),
    });
  });
}