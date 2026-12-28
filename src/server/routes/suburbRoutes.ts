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
 *   - 2026-12-28: Exported collision-safe normalizeSuburbName (preserving EXT,
 *     EXTENSION, INDUSTRIA, and VILLAGE), added async cached loader for
 *     public/data/suburb-crosswalk.json, and updated /api/suburbs/choropleth to
 *     join by suburbKey first, crosswalk second, and collision-safe normalized
 *     name third.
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
import {
  CURATED_SUBURB_ALIASES,
  normalizeSuburbName,
  resolveCanonicalSuburbName,
} from '../../services/valuationRollReader.mjs';
import type { SuburbListItem } from '../../types/suburb.ts';

export { normalizeSuburbName };

/** public/data/suburb-choropleth.geojson, written by `npm run data:suburbs`. */
// Anchored on process.cwd(), matching how server.ts resolves its own assets
// (`path.resolve(process.cwd(), 'dist')`). Module-location resolution cannot be
// used here: this file is loaded as ESM (tsx / --test) and also bundled into the
// esbuild CJS artifact (dist/server.cjs), where __dirname points at dist/ and
// esbuild shims import.meta.url to {} - both resolve to the wrong directory.
// Limit: the process must be started from the app root (true for `npm run dev`,
// `npm start`, and the Azure App Service).
const CHOROPLETH_PATH = resolve(process.cwd(), 'public/data/suburb-choropleth.geojson');
const CROSSWALK_PATH = resolve(process.cwd(), 'public/data/suburb-crosswalk.json');

const CHOROPLETH_METRICS = ['medianValueZar', 'zarPerSqm', 'propertyCount', 'valueChangePct'] as const;
type ChoroplethMetric = (typeof CHOROPLETH_METRICS)[number];

function isChoroplethMetric(value: string): value is ChoroplethMetric {
  return (CHOROPLETH_METRICS as readonly string[]).includes(value);
}

interface CachedChoropleth {
  path: string;
  mtimeMs: number;
  artifact: { features: Array<{ properties: Record<string, unknown>; geometry: unknown }> };
}

export interface SuburbCrosswalkArtifact {
  version?: number;
  generatedAt?: string;
  source?: string;
  polygonCount?: number;
  matchedCount?: number;
  unmatchedCount?: number;
  bySuburbKey: Record<string, string>;
}

interface CachedCrosswalk {
  path: string;
  mtimeMs: number;
  artifact: SuburbCrosswalkArtifact;
}

let choroplethCache: CachedChoropleth | null = null;
let choroplethInFlight: Promise<CachedChoropleth> | null = null;
let choroplethInFlightPath: string | null = null;

let crosswalkCache: CachedCrosswalk | null = null;
let crosswalkInFlight: Promise<CachedCrosswalk> | null = null;
let crosswalkInFlightPath: string | null = null;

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
 * Loads public/data/suburb-crosswalk.json asynchronously with the same
 * single-flight coalescing and production lifetime cache semantics as
 * loadChoroplethArtifact.
 */
export async function loadSuburbCrosswalk(crosswalkPath = CROSSWALK_PATH): Promise<CachedCrosswalk> {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && crosswalkCache !== null && crosswalkCache.path === crosswalkPath) {
    return crosswalkCache;
  }

  if (crosswalkInFlight !== null && crosswalkInFlightPath === crosswalkPath) {
    return crosswalkInFlight;
  }

  const loadPromise = (async (): Promise<CachedCrosswalk> => {
    try {
      let mtimeMs = 0;
      if (!isProd) {
        const fileStat = await fsp.stat(crosswalkPath);
        mtimeMs = fileStat.mtimeMs;
        if (
          crosswalkCache !== null &&
          crosswalkCache.path === crosswalkPath &&
          crosswalkCache.mtimeMs === mtimeMs
        ) {
          return crosswalkCache;
        }
      }

      const raw = await fsp.readFile(crosswalkPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SuburbCrosswalkArtifact>;
      const cached: CachedCrosswalk = {
        path: crosswalkPath,
        mtimeMs,
        artifact: {
          ...parsed,
          bySuburbKey:
            parsed.bySuburbKey && typeof parsed.bySuburbKey === 'object'
              ? parsed.bySuburbKey
              : {},
        },
      };
      crosswalkCache = cached;
      return cached;
    } finally {
      if (crosswalkInFlight === loadPromise) {
        crosswalkInFlight = null;
        crosswalkInFlightPath = null;
      }
    }
  })();

  crosswalkInFlight = loadPromise;
  crosswalkInFlightPath = crosswalkPath;
  return loadPromise;
}

/**
 * Preloads the suburb crosswalk artifact into memory at startup.
 * Returns null when absent so startup and runtime degrade cleanly.
 */
export async function warmSuburbCrosswalkCache(
  crosswalkPath = CROSSWALK_PATH,
): Promise<CachedCrosswalk | null> {
  try {
    return await loadSuburbCrosswalk(crosswalkPath);
  } catch {
    return null;
  }
}

/**
 * Clears the in-memory crosswalk cache and any in-flight promise.
 * Intended for test isolation.
 */
export function resetSuburbCrosswalkCache(): void {
  crosswalkCache = null;
  crosswalkInFlight = null;
  crosswalkInFlightPath = null;
}

/**
 * Preloads the suburb choropleth GeoJSON artifact (and default crosswalk) into
 * memory at startup. Returns null when the generated artifact is absent so
 * startup never fails.
 */
export async function warmChoroplethCache(artifactPath = CHOROPLETH_PATH): Promise<CachedChoropleth | null> {
  try {
    const [artifact] = await Promise.all([
      loadChoroplethArtifact(artifactPath),
      artifactPath === CHOROPLETH_PATH ? warmSuburbCrosswalkCache() : Promise.resolve(null),
    ]);
    return artifact;
  } catch {
    return null;
  }
}

/**
 * Clears the in-memory choropleth and crosswalk caches and any in-flight promises.
 * Intended for test isolation.
 */
export function resetChoroplethCache(): void {
  choroplethCache = null;
  choroplethInFlight = null;
  choroplethInFlightPath = null;
  resetSuburbCrosswalkCache();
}

/**
 * Deterministically joins boundary polygon features with valuation roll rows:
 *   1. Direct numeric `suburbKey` match (if rows carry a numeric suburbKey)
 *   2. Validated build-time crosswalk (`bySuburbKey[String(suburbKey)]`)
 *   3. Collision-safe normalized name fallback (preserving EXT/EXTENSION/INDUSTRIA/VILLAGE)
 */
export function joinChoroplethFeatures(
  rawFeatures: Array<{ properties: Record<string, unknown>; geometry: unknown }>,
  rows: SuburbListItem[],
  metricParam: ChoroplethMetric,
  crosswalk: SuburbCrosswalkArtifact | null = null,
) {
  const bySuburbKey = new Map<number, SuburbListItem>();
  const byOfficialSuburb = new Map<string, SuburbListItem>();
  const byNormalizedName = new Map<string, SuburbListItem>();

  for (const row of rows) {
    const rowKey = (row as SuburbListItem & { suburbKey?: unknown }).suburbKey;
    if (typeof rowKey === 'number' && Number.isFinite(rowKey) && !bySuburbKey.has(rowKey)) {
      bySuburbKey.set(rowKey, row);
    }
    if (typeof row.suburb === 'string' && row.suburb.trim() !== '') {
      if (!byOfficialSuburb.has(row.suburb)) {
        byOfficialSuburb.set(row.suburb, row);
      }
      const normalized = normalizeSuburbName(row.suburb);
      if (normalized && !byNormalizedName.has(normalized)) {
        byNormalizedName.set(normalized, row);
      }
    }
  }

  let matched = 0;
  let unmatched = 0;
  const features = rawFeatures.flatMap((feature) => {
    const rawName = typeof feature.properties?.suburb === 'string' ? feature.properties.suburb : '';
    const rawKey = feature.properties?.suburbKey;
    const suburbKey = typeof rawKey === 'number' && Number.isFinite(rawKey) ? rawKey : null;

    let row: SuburbListItem | undefined;
    if (suburbKey !== null) {
      row = bySuburbKey.get(suburbKey);
    }
    if (!row && suburbKey !== null && crosswalk?.bySuburbKey) {
      const mappedOfficial = crosswalk.bySuburbKey[String(suburbKey)];
      if (typeof mappedOfficial === 'string' && mappedOfficial.trim() !== '') {
        row =
          byOfficialSuburb.get(mappedOfficial) ??
          byNormalizedName.get(normalizeSuburbName(mappedOfficial));
      }
    }
    if (!row && rawName) {
      const canonical = resolveCanonicalSuburbName(rawName, CURATED_SUBURB_ALIASES);
      if (canonical) {
        row = byNormalizedName.get(canonical);
      }
    }

    if (!row) {
      unmatched += 1;
      // Keep unvalued polygons, null-valued, so the boundary still draws.
      return [{
        type: 'Feature' as const,
        properties: { suburb: rawName, metric: metricParam, value: null, provenanceBadge: null },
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

  return { features, matched, unmatched };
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

    const crosswalk = await loadSuburbCrosswalk().catch(() => null);
    const { features, matched, unmatched } = joinChoroplethFeatures(
      artifact.artifact.features,
      rows,
      metricParam,
      crosswalk?.artifact ?? null,
    );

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