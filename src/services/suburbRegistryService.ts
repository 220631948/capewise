/**
 * ============================================================
 * FILE: src/services/suburbRegistryService.ts
 * PURPOSE:
 *   Backs the GET /api/suburbs endpoint.
 *   Queries the CoCT Open Data Portal valuation roll for suburb
 *   statistics, then enriches each row via enrichSuburbStats.
 *
 * RESPONSIBILITIES:
 *   - Fetch suburb valuations from Valuations_Suburbs_for_2022_and_2025
 *   - Delegate field derivation to enrichSuburbStats (single source of truth)
 *   - Drop rows with a blank suburb name
 *
 * ARCHITECTURE ROLE:
 *   Server-side service consumed by the GET /api/suburbs route.
 *   Runs at request time; no client-side dependency.
 *
 * KEY ELEMENTS:
 *   - getSuburbList(): Promise<SuburbListItem[]>
 *   - resetSuburbListCache(): void (test-only cache isolation helper)
 *   - VALUATION_OUT_FIELDS: explicit 5-field ArcGIS projection
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem)
 *   - ./suburbValuationService (enrichSuburbStats)
 *
 * DATA FLOW:
 *   Input: none (fetches from the CoCT valuation FeatureServer, cached in memory with TTL)
 *   Output: Array of SuburbListItem with pre-computed stats
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-27: Inlined enrichment (which duplicated enrichSuburbStats, including its
 *     ZAR/m² bug) replaced by a call to enrichSuburbStats. Dead helpers removed:
 *     fetchParcelsBySuburb built a URL then fetched a different one and was never called,
 *     COCT_BASE_URL is unused, and `cachedSuburbs` was a const always null so no caching
 *     ever happened. fetchJson now has a 8s AbortController timeout and non-OK responses
 *     throw a typed error so the route can map it to a 5xx.
 *   - 2026-12-24: Added explicit 5-field projection (`VALUATION_OUT_FIELDS`) and
 *     `returnGeometry=false` on VALUATION_QUERY_URL, plus a bounded singleton in-memory
 *     TTL cache with in-flight request deduplication and `resetSuburbListCache()` for tests.
 *
 * AI AGENT NOTES:
 *   - Uses the CoCT Open Data Portal FeatureServers directly.
 *   - Bounded singleton TTL cache deduplicates concurrent in-flight requests; failures
 *     are never cached so callers retry cleanly and routes preserve 502/504 mapping.
 * ============================================================
 */

import type { SuburbListItem } from '../types/suburb';
import { enrichSuburbStats } from './suburbValuationService';

export const VALUATION_OUT_FIELDS =
  'OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,MED_LAND_EXTENT_m2,NUM_RES_PROP';

const VALUATION_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services' +
  `/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query?where=1%3D1&outFields=${VALUATION_OUT_FIELDS}&returnGeometry=false&f=json`;

const UPSTREAM_TIMEOUT_MS = 8000;
const SUBURB_CACHE_TTL_MS = 15 * 60 * 1000;

interface SuburbCacheEntry {
  data: SuburbListItem[];
  expiresAt: number;
}

let cachedSuburbs: SuburbCacheEntry | null = null;
let inFlightSuburbRequest: Promise<SuburbListItem[]> | null = null;
let cacheGeneration = 0;

/**
 * Test-only helper to clear the in-memory valuation roll cache and in-flight state
 * so hermetic unit tests remain isolated across cases.
 */
export function resetSuburbListCache(): void {
  cacheGeneration += 1;
  cachedSuburbs = null;
  inFlightSuburbRequest = null;
}

async function fetchValuationSuburbs(): Promise<any[]> {
  const response = await fetch(VALUATION_QUERY_URL, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`CoCT valuation roll request failed: HTTP ${response.status}`);
  }
  const data = await response.json();
  return data.features?.map((f: any) => f.attributes) ?? [];
}

/**
 * Returns the enriched suburb valuation list, live from the CoCT Open Data Portal roll
 * with a bounded in-memory TTL cache and in-flight request deduplication.
 * Blank/whitespace suburb names are dropped — they would render as empty table rows and
 * as an empty choropleth legend entry.
 */
export async function getSuburbList(): Promise<SuburbListItem[]> {
  if (cachedSuburbs && Date.now() < cachedSuburbs.expiresAt) {
    return cachedSuburbs.data;
  }

  if (inFlightSuburbRequest) {
    return inFlightSuburbRequest;
  }

  const requestGeneration = cacheGeneration;
  const request = (async () => {
    const valuationRows = await fetchValuationSuburbs();
    const enriched = enrichSuburbStats(valuationRows);
    const filtered = enriched.filter((s) => typeof s.suburb === 'string' && s.suburb.trim() !== '');
    if (requestGeneration === cacheGeneration) {
      cachedSuburbs = {
        data: filtered,
        expiresAt: Date.now() + SUBURB_CACHE_TTL_MS,
      };
    }
    return filtered;
  })();

  inFlightSuburbRequest = request;
  try {
    return await request;
  } finally {
    if (inFlightSuburbRequest === request) {
      inFlightSuburbRequest = null;
    }
  }
}

function normalizeSuburbName(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a live CoCT GV2022/GV2025 suburb benchmark by matching an official
 * suburb name (or composite label such as "Cafda Village, Retreat") against
 * live Valuations_Suburbs_for_2022_and_2025 records.
 */
export function matchSuburbFromList(
  suburbQuery: string,
  suburbs: readonly SuburbListItem[]
): SuburbListItem | null {
  const normalized = normalizeSuburbName(suburbQuery);
  if (!normalized || normalized === 'CAPE TOWN' || normalized === 'CAPE TOWN METRO') {
    return null;
  }

  // 1. Exact normalized match
  const exact = suburbs.find((item) => normalizeSuburbName(item.suburb) === normalized);
  if (exact) return exact;

  // 2. Comma-delimited segments (e.g. "Cafda Village, Retreat" -> try each segment)
  const segments = suburbQuery
    .split(',')
    .map((s) => normalizeSuburbName(s))
    .filter((s) => s.length >= 3);
  for (const seg of segments) {
    const segExact = suburbs.find((item) => normalizeSuburbName(item.suburb) === seg);
    if (segExact) return segExact;
  }

  // 3. Token/substring match preferring longest official suburb match
  const partialMatches = suburbs
    .filter((item) => {
      const candidate = normalizeSuburbName(item.suburb);
      if (candidate.length < 3) return false;
      return normalized.includes(candidate) || candidate.includes(normalized);
    })
    .sort((a, b) => b.suburb.length - a.suburb.length);

  return partialMatches[0] ?? null;
}

export async function getSuburbValuationBenchmark(
  suburbQuery: string
): Promise<SuburbListItem | null> {
  const list = await getSuburbList();
  return matchSuburbFromList(suburbQuery, list);
}