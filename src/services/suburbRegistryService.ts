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
 *   - 2026-12-28: Added deterministic ArcGIS pagination (`orderByFields=FID`,
 *     `resultOffset`, `resultRecordCount`), `exceededTransferLimit` continuation,
 *     and explicit `payload.error` / empty-truncated-page failure guards.
 *
 * AI AGENT NOTES:
 *   - Uses the CoCT Open Data Portal FeatureServers directly.
 *   - Bounded singleton TTL cache deduplicates concurrent in-flight requests; failures
 *     are never cached so callers retry cleanly and routes preserve 502/504 mapping.
 * ============================================================
 */

import type { SuburbListItem } from '../types/suburb';
import { enrichSuburbStats, type RawValuationSuburbRow } from './suburbValuationService';

export const VALUATION_OUT_FIELDS =
  'OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,MED_LAND_EXTENT_m2,NUM_RES_PROP';

export const VALUATION_ORDER_BY_FIELDS = 'FID';
export const VALUATION_PAGE_SIZE = 1000;

const VALUATION_QUERY_BASE_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services' +
  '/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query';

const UPSTREAM_TIMEOUT_MS = 8000;
const SUBURB_CACHE_TTL_MS = 15 * 60 * 1000;

function buildValuationQueryUrl(offset: number, pageSize = VALUATION_PAGE_SIZE): string {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: VALUATION_OUT_FIELDS,
    returnGeometry: 'false',
    orderByFields: VALUATION_ORDER_BY_FIELDS,
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    f: 'json',
  });
  return `${VALUATION_QUERY_BASE_URL}?${params.toString()}`;
}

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

async function fetchValuationSuburbs(): Promise<RawValuationSuburbRow[]> {
  const allAttributes: RawValuationSuburbRow[] = [];
  let offset = 0;

  for (;;) {
    const response = await fetch(buildValuationQueryUrl(offset), {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`CoCT valuation roll request failed: HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (payload?.error) {
      const code = payload.error.code ?? 'unknown';
      const message = payload.error.message ?? 'Upstream ArcGIS error';
      throw new Error(`CoCT valuation roll error ${code}: ${message}`);
    }

    const batch = Array.isArray(payload?.features) ? payload.features : [];
    const exceededTransferLimit = Boolean(payload?.exceededTransferLimit);

    if (batch.length === 0) {
      if (exceededTransferLimit) {
        throw new Error(
          `CoCT valuation roll returned an empty page at offset ${offset} with exceededTransferLimit=true`
        );
      }
      break;
    }

    for (const feature of batch) {
      if (feature?.attributes) {
        allAttributes.push(feature.attributes);
      }
    }

    if (!exceededTransferLimit) {
      break;
    }
    offset += batch.length;
  }

  return allAttributes;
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