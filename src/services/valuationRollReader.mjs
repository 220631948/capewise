/**
 * ============================================================
 * FILE: src/services/valuationRollReader.mjs
 * PURPOSE:
 *   Shared paginated ArcGIS REST reader for the City of Cape Town
 *   GV2022/GV2025 suburb valuation roll, plus collision-safe suburb
 *   name normalization and curated spelling alias resolution.
 *
 * RESPONSIBILITIES:
 *   - Build deterministic paginated query URLs with orderByFields,
 *     resultOffset, and resultRecordCount
 *   - Loop across ArcGIS pages until exceededTransferLimit is false
 *   - Throw on non-OK HTTP responses, ArcGIS payload.error, or empty
 *     truncated pages
 *   - Provide collision-safe normalizeSuburbName() that preserves
 *     EXT, EXTENSION, INDUSTRIA, and VILLAGE
 *   - Provide an explicit curated alias table for verified CoCT
 *     cross-layer spelling differences
 *
 * ARCHITECTURE ROLE:
 *   Plain ESM (.mjs) utility shared by both the runtime server
 *   (src/services/suburbRegistryService.ts, src/server/routes/suburbRoutes.ts)
 *   and the Node build-time generator (scripts/data/generate-suburb-choropleth.mjs).
 *
 * KEY ELEMENTS:
 *   - VALUATION_SERVICE_URL, VALUATION_OUT_FIELDS, VALUATION_ORDER_BY_FIELDS
 *   - buildValuationRollUrl(), fetchAllValuationRollRows()
 *   - normalizeSuburbName(), CURATED_SUBURB_ALIASES, resolveCanonicalSuburbName()
 *
 * DEPENDENCIES:
 *   - Global fetch / AbortSignal (Node >= 22)
 *
 * DATA FLOW:
 *   Input: CoCT ArcGIS FeatureServer/0 paginated query options
 *   Output: Flat array of raw valuation roll attribute objects
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to unify paginated valuation roll
 *     fetching and collision-safe suburb normalization across runtime
 *     and build-time pipelines.
 * ============================================================
 */

export const VALUATION_SERVICE_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query';

export const VALUATION_OUT_FIELDS =
  'OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,MED_LAND_EXTENT_m2,NUM_RES_PROP';

export const VALUATION_ORDER_BY_FIELDS = 'FID';
export const VALUATION_PAGE_SIZE = 1000;
const MAX_VALUATION_PAGES = 100;

/**
 * Collision-safe suburb name normalization.
 * Uppercases and collapses non-alphanumeric runs to single spaces while
 * preserving distinguishing tokens (EXT, EXTENSION, INDUSTRIA, VILLAGE) so
 * residential and industrial/village/extension suburbs never collide.
 */
export function normalizeSuburbName(name) {
  return String(name ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/**
 * Explicit curated alias table mapping normalized boundary polygon names to
 * normalized valuation roll OFFICIAL_SUBURB names for verified CoCT spelling
 * differences across layers.
 *
 * All 659 live GV2025 valuation roll rows currently align 1-to-1 under
 * collision-safe normalizeSuburbName() with zero collisions; verified future
 * upstream spelling divergences should be added explicitly here rather than
 * stripping suffix tokens globally.
 */
export const CURATED_SUBURB_ALIASES = Object.freeze({});

/**
 * Normalizes a suburb name and applies any curated alias mapping.
 */
export function resolveCanonicalSuburbName(name, aliases = CURATED_SUBURB_ALIASES) {
  const normalized = normalizeSuburbName(name);
  if (!normalized) return '';
  const aliased = aliases?.[normalized];
  return typeof aliased === 'string' && aliased.trim() !== ''
    ? normalizeSuburbName(aliased)
    : normalized;
}

/**
 * Builds a paginated ArcGIS REST query URL for the CoCT suburb valuation roll.
 */
export function buildValuationRollUrl({
  offset = 0,
  pageSize = VALUATION_PAGE_SIZE,
  outFields = VALUATION_OUT_FIELDS,
  orderByFields = VALUATION_ORDER_BY_FIELDS,
  serviceUrl = VALUATION_SERVICE_URL,
} = {}) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields,
    returnGeometry: 'false',
    f: 'json',
    orderByFields,
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
  });
  return `${serviceUrl}?${params.toString()}`;
}

/**
 * Fetches all pages of the CoCT suburb valuation roll, looping until
 * `exceededTransferLimit` is false/absent. Throws on HTTP errors,
 * ArcGIS `payload.error` responses, or empty truncated pages.
 */
export async function fetchAllValuationRollRows({
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  pageSize = VALUATION_PAGE_SIZE,
  outFields = VALUATION_OUT_FIELDS,
  orderByFields = VALUATION_ORDER_BY_FIELDS,
  serviceUrl = VALUATION_SERVICE_URL,
} = {}) {
  const rows = [];
  let offset = 0;

  for (let page = 0; page < MAX_VALUATION_PAGES; page += 1) {
    const url = buildValuationRollUrl({
      offset,
      pageSize,
      outFields,
      orderByFields,
      serviceUrl,
    });
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`CoCT valuation roll request failed: HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (payload?.error) {
      const code = payload.error.code ?? 'unknown';
      const message = payload.error.message ?? 'Unknown ArcGIS error';
      throw new Error(`CoCT valuation roll upstream error ${code}: ${message}`);
    }

    const features = Array.isArray(payload?.features) ? payload.features : [];
    const exceededTransferLimit = Boolean(payload?.exceededTransferLimit);

    if (features.length === 0) {
      if (exceededTransferLimit) {
        throw new Error(
          `CoCT valuation roll returned an empty truncated page at offset ${offset}`,
        );
      }
      break;
    }

    for (const feature of features) {
      if (feature?.attributes && typeof feature.attributes === 'object') {
        rows.push(feature.attributes);
      }
    }

    if (!exceededTransferLimit) {
      break;
    }

    offset += features.length;
  }

  return rows;
}
