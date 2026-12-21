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
 *
 * DEPENDENCIES:
 *   - ../types/suburb (SuburbListItem)
 *   - ./suburbValuationService (enrichSuburbStats)
 *
 * DATA FLOW:
 *   Input: none (fetches from the CoCT valuation FeatureServer)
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
 *
 * AI AGENT NOTES:
 *   - Uses the CoCT Open Data Portal FeatureServers directly.
 *   - No caching at this layer; if a cache is needed it must be a real one with a TTL.
 * ============================================================
 */

import type { SuburbListItem } from '../types/suburb';
import { enrichSuburbStats } from './suburbValuationService';

const VALUATION_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services' +
  '/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query?where=1%3D1&outFields=*&f=json';

const UPSTREAM_TIMEOUT_MS = 8000;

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
 * Returns the enriched suburb valuation list, live from the CoCT Open Data Portal roll.
 * Blank/whitespace suburb names are dropped — they would render as empty table rows and
 * as an empty choropleth legend entry.
 */
export async function getSuburbList(): Promise<SuburbListItem[]> {
  const valuationRows = await fetchValuationSuburbs();
  const enriched = enrichSuburbStats(valuationRows);
  return enriched.filter((s) => typeof s.suburb === 'string' && s.suburb.trim() !== '');
}
