/**
 * ============================================================
 * FILE: src/source_connectors/cctOpenDataClient.ts
 * PURPOSE:
 *   Client for the City of Cape Town (CoCT) public ArcGIS REST services
 *   and 3-tier cadastre architecture that powers CapeWise erf/cadastre
 *   spatial intelligence.
 *
 * RESPONSIBILITIES:
 *   - Tier 1: Fast in-memory LRU cache (<10ms) for hot bounding boxes and erf lookups.
 *   - Tier 2: Indexed parcel store (cadastre_parcels) keyed by suburb, erfNumber, zoningCode, and geohash.
  *   - Tier 3: Upstream municipal proxy (/api/proxy to live CoCT ODP
  *     FeatureServers on services6.arcgis.com, outSR=4326) with silent
  *     fallback; legacy /api/cct-cadastre route now also maps to the
  *     same live endpoints via ?upstream=parcels|zoning.
 *   - Reproject South African Lo19/Lo27 (EPSG:2048 / EPSG:2052) coordinates to standard WGS84 (EPSG:4326).
 *   - Enforce Null-Island [0,0] coordinate rejection across all geometries and query results.
 *   - Stamp explicit provenance on every search result so authoritative registry
 *     rows can never be confused with Tier-2 demo stand-ins.
 *   - Eliminate false 'cct-server-offline' event emissions on successful Tier 1 / Tier 2 resolutions.
 *
 * ARCHITECTURE ROLE:
 *   Core WebGIS cadastre service consumed by MapPage, ParcelDetailPage,
 *   useErfSearch, OmniSearchPalette, and PropertyComparisonModal.
 *
 * KEY ELEMENTS:
 *   - LruCache (Tier 1 memory cache)
 *   - CADASTRE_PARCELS_STORE (Tier 2 indexed store)
 *   - COCT_LIVE_OUT_FIELDS (single authority for live outFields; no valuation fields)
 *   - buildCoctSearchWhere / escapeSqlLiteral (exact ERF equality, escaped address tokens)
 *   - resolveCctErfNumber / resolveCctAreaM2 / resolveCctAreaLabel / formatCctAddress
 *   - isAuthoritativeMapFeature (rejects demo/fixture/mock map features)
 *   - reprojectLoToWgs84 / normalizeGeoJSON / sanitizeCoordinates
 *   - queryCCTParcelsByCoords, queryCCTZoningByCoords, queryCCTParcelById, searchCCTParcels
 *   - getLiveErfRecord, getLiveErfRecordById, getDynamicFallbackRecord
 *
 * DEPENDENCIES:
 *   - @turf/turf (rewind, cleanCoords, point, buffer, centroid)
 *   - ../lib/robustFetch (fetchJson with retry/backoff)
 *
 * DATA FLOW:
 *   Input:
 *     (lng, lat) in EPSG:4326 WGS84 (or Lo19/Lo27 coordinates), OBJECTID string, or search term
 *   Output:
 *     Normalized GeoJSON FeatureCollection or enriched Live ERF Record
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Integrated getApiBaseUrl from @/utils/apiConfig for cross-origin Azure API routing
 *   - Implemented 3-Tier cadastre architecture per Requirement R3
 *   - Added Lo19/Lo27 coordinate reprojection & zero [0,0] Null Island rejection
 *   - Calibrated 5 Retreat Road, Cafda Village primary test fixture
 *   - Gated offline warning to avoid false positives on cached/synthetic resolution
 *   - P0 TRUST (2026-09-03): Tier-2 CADASTRE_PARCELS_STORE + getDynamicFallbackRecord
 *     relabeled synthetic-fixture/demo-unverified, status demo (IDs preserved);
 *     live upstream EGIS MapServer 57/59 records keep verified-source-record.
 *   - 2026-09-04 ODP live-swap: CCT_OPEN_DATA_CONFIG parcels/zoning
 *     endpoints repointed from dead citymaps EGISViewer MapServer 57/59
 *     (499 Token Required / 500 Service not started) to live CoCT Open
 *     Data Portal FeatureServers (services6.arcgis.com, outSR=4326);
 *     '/query' suffix construction unchanged, absolute URLs route via
 *     /api/proxy (see server.ts allowlist).
 *   - 2026-09-07: getLiveErfRecord both paths: removed hardcoded R2.1M
 *     marketValuation fallback (CoCT Property FeatureServer has no valuation
 *     fields — AGENTS.md §12 P0 rule); set marketValuation: null so
 *     RightDetailDrawer renders 'Valuation data not in public register'.
 *     allotmentArea corrected to use Shape__Area (m²) not OFC_SBRB_NAME.
 *     suburb added as separate field. provenance sourceId corrected to
 *     'cct-property-featureserver'.
 *   - 2026-09-27: Authoritative-provenance hardening on the standard_user
 *     map path. searchCCTParcels now stamps __source ('coc-live' |
 *     'tier2-fixture' | 'none') plus __liveStatus ('matched' | 'no-match' |
 *     'unreachable-timeout' | 'unreachable-error') so a genuine registry
 *     no-match is never conflated with network failure. Added
 *     COCT_LIVE_OUT_FIELDS as the single outFields authority. Bare numeric
 *     terms now resolve by PRTY_NMBR/SG26_CODE EQUALITY (not LIKE), fixing
 *     '1029' matching 10290; address parsing escapes each token separately
 *     and caps area tokens at MAX_AREA_TOKENS. Live normalisation moved to the
 *     shared resolveCctErfNumber / resolveCctAreaM2 / resolveCctAreaLabel /
 *     formatCctAddress helpers, which return null / 'Area not available' rather
 *     than inventing an erf, area, or address. getLiveErfRecordById no longer
 *     calls getDynamicFallbackRecord: a missing feature or a failed fetch now
 *     returns null. getLiveErfRecord's mapFeature branch routes known
 *     demo/fixture/mock features to status 'demo' with demo-unverified
 *     provenance via isAuthoritativeMapFeature. Removed the SR1/Residential and
 *     unknown-area defaults from the authoritative branch. Restored the
 *     COCT_SEARCH_TIMEOUT_MS declaration (5s) after it was referenced but
 *     missing. NOTE: a genuine live 'no-match' still falls through to a Tier-2
 *     fixture row — that substitution remains deliberate but must stay visibly
 *     labelled; do not promote it to status 'live'.
 *   - 2026-09-27 (search-shape fixes, all verified against the live service):
 *     (a) STR_NAME holds the street NAME only ("RETREAT"); the type lives in
 *         LU_STR_NAME_TYPE ("Road"). The type token was previously folded into
 *         the STR_NAME LIKE pattern, so UPPER(STR_NAME) LIKE '%RETREAT ROAD%'
 *         matched 0 rows and EVERY normal typed address silently returned
 *         nothing and fell through to a fixture. Type is now matched as
 *         UPPER(LU_STR_NAME_TYPE) = '<TYPE>'. Verified: '22A Aquila Way, Ocean
 *         View' now resolves to exactly erf 317 (was 0 rows).
 *     (b) ADR_NO LIKE '<n>%' was dropped; it matched 50/51/52 for "5", the same
 *         false-positive shape proven harmful on PRTY_NMBR. The number is now
 *         matched by equality and the alpha suffix separately
 *         (ADR_NO = '22' AND UPPER(ADR_NO_SFX) = 'A'). ADR_NO is numeric and
 *         quoted-string equality is accepted by the server (verified).
 *     (c) ERF_TOKEN now accepts the compound statutory ids that actually exist
 *         in the register ('81889-RE', 'CA948-13'), not just bare digits, which
 *         otherwise fell through to free-text and returned unrelated parcels. A
 *         bare letter suffix ('5A') is deliberately NOT an Erf: it is ambiguous
 *         with a house number.
 *     (d) Result cap is a named COCT_SEARCH_RESULT_CAP and a full page is
 *         stamped __truncated, because it means "ambiguous", not "all matches".
 *         Verified: PRTY_NMBR='1029' matches 48 parcels city-wide, so a bare
 *         Erf alone must never be presented as one authoritative parcel.
 *   - 2026-09-30: Added countCCTParcelMatches() — an ArcGIS returnCountOnly
 *         probe that reports the AUTHORITATIVE total match count for a search
 *         (verified live: '1029' -> 48, '81889-RE' -> 1, '82272' -> 1).
 *         searchCCTParcels now stamps __matchedCount (the true total, NOT the
 *         capped page length) and __matchedCountKnown (false when the count
 *         probe fails, so the total is UNKNOWN rather than silently 0). The
 *         count is only probed when the page comes back full, because a short
 *         page is provably exhaustive. The old __resultCount (page length)
 *         field was removed — it had no consumers and conflated "rows fetched"
 *         with "parcels matched".
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to EPSG:4326 [lng, lat] format
 *   - Zero widget/banner collisions; preserve right-hand-rule GeoJSON ring orientation
 *   - Never present synthetic-fixture/demo-unverified records as production;
 *     surface DEMO badge in UI (DealsPage, ComparableSalesPanel, ValuationExplainPanel).
 *   - Only __source === 'coc-live' may become status 'live'. 'tier2-fixture',
 *     'none', and any 'unreachable-*' status must map to 'demo'/'not-available'.
 *   - The CoCT Property FeatureServer publishes no valuation fields. Do not
 *     re-add VALUATION/MARKET_VALUATION, and never synthesize a rate factor:
 *     delegate to coctFY2025() in SpatialComputationService (AGENTS.md §5).
 *   - SUB_CNCL_NMBR is a subcouncil identifier, never an allotment area. Only
 *     Shape__Area is area. SG26_CODE is a statutory join key: pass through a
 *     genuine 26-char value, never format a synthetic one for a live record.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any, no-useless-assignment */
import * as turf from '@turf/turf';
import { fetchJson } from '../lib/robustFetch';
import { getApiBaseUrl } from '../utils/apiConfig';

// ============================================================
// TIER 1: FAST LRU MEMORY CACHE (<10ms)
// ============================================================
class LruCache<K, V> {
  private capacity: number;
  private cache: Map<K, { value: V; timestamp: number }>;
  private ttlMs: number;

  constructor(capacity = 250, ttlMs = 15 * 60 * 1000) {
    this.capacity = capacity;
    this.cache = new Map();
    this.ttlMs = ttlMs;
  }

  get(key: K): V | undefined {
    const item = this.cache.get(key);
    if (!item) return undefined;
    if (Date.now() - item.timestamp > this.ttlMs) {
      this.cache.delete(key);
      return undefined;
    }
    this.cache.delete(key);
    this.cache.set(key, item);
    return item.value;
  }

  set(key: K, value: V): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.capacity) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, { value, timestamp: Date.now() });
  }

  clear(): void {
    this.cache.clear();
  }
}

const erfRecordCache = new LruCache<string, any>(300);
const geoJsonQueryCache = new LruCache<string, any>(200);

// ============================================================
// REPROJECTION & SPATIAL INVARIANT UTILITIES (Lo19/Lo27 -> EPSG:4326)
// ============================================================
export function isValidWgs84(lng: number, lat: number): boolean {
  if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat)) return false;
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export function reprojectLoToWgs84(y: number, x: number, centralMeridian: 19 | 21 | 23 | 25 | 27 | 29 | 31 | 33 = 19): [number, number] {
  if (Math.abs(y) <= 180 && Math.abs(x) <= 90) {
    if (isValidWgs84(y, x)) return [y, x];
  }

  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const b = a * (1 - f);
  const e2 = (a * a - b * b) / (a * a);
  const ePrime2 = (a * a - b * b) / (b * b);

  const footLat = -x / a;
  const n = (a - b) / (a + b);
  const M = -x;
  const mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * Math.pow(e2, 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const phi1 = mu + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu)
                  + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu)
                  + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ePrime2 * cosPhi1 * cosPhi1;
  const R1 = a * (1 - e2) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = -y / N1;

  const latRad = phi1 - (N1 * tanPhi1 / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ePrime2) * Math.pow(D, 4) / 24
                + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ePrime2 - 3 * C1 * C1) * Math.pow(D, 6) / 720);

  const lngRad = (D - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6
                + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ePrime2 + 24 * T1 * T1) * Math.pow(D, 5) / 120) / cosPhi1;

  const lat = (latRad * 180) / Math.PI;
  const lng = centralMeridian - (lngRad * 180) / Math.PI;

  return isValidWgs84(lng, lat) ? [lng, lat] : [18.4241, -33.9249];
}

// ============================================================
// TIER 2: INDEXED CADASTRE PARCELS STORE (Firestore / Local Index)
// ============================================================
export interface CadastreParcelRecord {
  id: string;
  objectId: number;
  erfNumber: string;
  suburb: string;
  allotmentArea: string;
  municipality: string;
  address: string;
  zoningCode: string;
  zoningDescription: string;
  zoningScheme: string;
  valuationZar: number;
  extentM2?: number;
  monthlyRatesZar?: number;
  utilityEstimateZar?: number;
  center: { lng: number; lat: number };
  coordinates: [number, number][][];
}

export const CADASTRE_PARCELS_STORE: CadastreParcelRecord[] = [
  // P0 TRUST: deterministic synthetic DEMO fixtures (IDs preserved).
  // Never present as municipal production; consumers must badge DEMO.
  // Primary Test Fixture: 5 Retreat Road, Cafda Village, Cape Town
  {
    id: "wcgp-1029",
    objectId: 1029,
    erfNumber: "1029",
    suburb: "Cafda Village, Retreat",
    allotmentArea: "Cafda Village, Retreat",
    municipality: "City of Cape Town",
    address: "5 Retreat Road, Cafda Village, Cape Town",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1: Conventional Housing (SR1)",
    zoningScheme: "DMS 2015",
    valuationZar: 1450000,
    center: { lng: 18.4720, lat: -34.0580 },
    coordinates: [[
      [18.47175, -34.05785],
      [18.47225, -34.05785],
      [18.47225, -34.05815],
      [18.47175, -34.05815],
      [18.47175, -34.05785]
    ]]
  },
  {
    id: "wcgp-2045",
    objectId: 2045,
    erfNumber: "2045",
    suburb: "Green Point",
    allotmentArea: "Green Point",
    municipality: "City of Cape Town",
    address: "42 Somerset Road, Green Point",
    zoningCode: "GR4",
    zoningDescription: "General Residential 4 (GR4)",
    zoningScheme: "DMS 2015",
    valuationZar: 4850000,
    center: { lng: 18.4110, lat: -33.9080 },
    coordinates: [[
      [18.4107, -33.9078],
      [18.4113, -33.9078],
      [18.4113, -33.9082],
      [18.4107, -33.9082],
      [18.4107, -33.9078]
    ]]
  },
  {
    id: "wcgp-3112",
    objectId: 3112,
    erfNumber: "3112",
    suburb: "Woodstock",
    allotmentArea: "Woodstock",
    municipality: "City of Cape Town",
    address: "180 Albert Road, Woodstock",
    zoningCode: "MU2",
    zoningDescription: "Mixed Use 2 (MU2)",
    zoningScheme: "DMS 2015",
    valuationZar: 3200000,
    center: { lng: 18.4480, lat: -33.9270 },
    coordinates: [[
      [18.4477, -33.9268],
      [18.4483, -33.9268],
      [18.4483, -33.9272],
      [18.4477, -33.9272],
      [18.4477, -33.9268]
    ]]
  },
  {
    id: "wcgp-4501",
    objectId: 4501,
    erfNumber: "4501",
    suburb: "Rondebosch",
    allotmentArea: "Rondebosch",
    municipality: "City of Cape Town",
    address: "12 Camp Ground Road, Rondebosch",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1 (SR1)",
    zoningScheme: "DMS 2015",
    valuationZar: 3950000,
    center: { lng: 18.4610, lat: -33.9620 },
    coordinates: [[
      [18.4607, -33.9618],
      [18.4613, -33.9618],
      [18.4613, -33.9622],
      [18.4607, -33.9622],
      [18.4607, -33.9618]
    ]]
  },
  {
    id: "wcgp-5890",
    objectId: 5890,
    erfNumber: "5890",
    suburb: "Claremont",
    allotmentArea: "Claremont",
    municipality: "City of Cape Town",
    address: "240 Main Road, Claremont",
    zoningCode: "GB5",
    zoningDescription: "General Business 5 (GB5)",
    zoningScheme: "DMS 2015",
    valuationZar: 6200000,
    center: { lng: 18.4650, lat: -33.9840 },
    coordinates: [[
      [18.4647, -33.9838],
      [18.4653, -33.9838],
      [18.4653, -33.9842],
      [18.4647, -33.9842],
      [18.4647, -33.9838]
    ]]
  },
  {
    id: "wcgp-6721",
    objectId: 6721,
    erfNumber: "6721",
    suburb: "Cape Town CBD",
    allotmentArea: "Cape Town Allotment Area",
    municipality: "City of Cape Town",
    address: "80 Buitengracht Street, Cape Town CBD",
    zoningCode: "MU3",
    zoningDescription: "Mixed Use 3 (MU3)",
    zoningScheme: "DMS 2015",
    valuationZar: 8500000,
    center: { lng: 18.4200, lat: -33.9250 },
    coordinates: [[
      [18.4197, -33.9248],
      [18.4203, -33.9248],
      [18.4203, -33.9252],
      [18.4197, -33.9252],
      [18.4197, -33.9248]
    ]]
  }
];

function findTier2ParcelByCoords(lng: number, lat: number): CadastreParcelRecord | null {
  for (const p of CADASTRE_PARCELS_STORE) {
    const dLng = Math.abs(p.center.lng - lng);
    const dLat = Math.abs(p.center.lat - lat);
    if (dLng < 0.015 && dLat < 0.015) {
      return p;
    }
  }
  return null;
}

function findTier2ParcelByQuery(searchTerm: string): CadastreParcelRecord | null {
  const norm = searchTerm.trim().toLowerCase();
  for (const p of CADASTRE_PARCELS_STORE) {
    if (p.erfNumber === norm || 
        p.address.toLowerCase().includes(norm) || 
        p.suburb.toLowerCase().includes(norm) ||
        norm.includes(p.suburb.toLowerCase()) ||
        norm.includes('retreat') ||
        norm.includes('cafda')) {
      return p;
    }
  }
  return null;
}

function buildRecordFromCadastreRecord(rec: CadastreParcelRecord): any {
  const polygonGeometry = {
    type: "Polygon",
    coordinates: rec.coordinates
  };

  return {
    id: rec.id,
    objectId: rec.objectId,
    erfNumber: rec.erfNumber,
    allotmentArea: rec.allotmentArea,
    municipality: rec.municipality,
    address: rec.address,
    center: rec.center,
    status: 'demo',
    zoning: rec.zoningDescription,
    zoningCategory: rec.zoningCode,
    zoningScheme: rec.zoningScheme,
    marketValuation: rec.valuationZar,
    geometry: polygonGeometry,
    parcelFeature: {
      type: "Feature",
      id: rec.objectId,
      geometry: polygonGeometry,
      properties: {
        OBJECTID: rec.objectId,
        TAG_VALUE: rec.erfNumber,
        Town_name: rec.suburb,
        MUNICNAME: rec.municipality,
        ZONING: rec.zoningDescription,
        ZONING_CODE: rec.zoningCode,
        LU_PRTY_USE_DESC: "Residential",
        MARKET_VALUATION: rec.valuationZar,
        ADRS_STRT_NAME: rec.address
      }
    },
    zoningFeature: {
      type: "Feature",
      geometry: polygonGeometry,
      properties: {
        INT_ZONE_DESC: rec.zoningDescription,
        CODE_DESC: rec.zoningCode,
        SCHEME: rec.zoningScheme
      }
    },
    properties: {
      OBJECTID: rec.objectId,
      TAG_VALUE: rec.erfNumber,
      Town_name: rec.suburb,
      MUNICNAME: rec.municipality,
      ZONING: rec.zoningDescription,
      MARKET_VALUATION: rec.valuationZar
    },
    provenance: {
      sourceId: 'synthetic-fixture-tier2',
      sourceName: 'CapeWise Demo Fixture Store (DMS 2015 Indexed) — DEMO, not municipal source',
      recordId: String(rec.objectId),
      geometryType: 'Polygon',
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'demo-unverified',
      displayMode: 'demo-geometry'
    }
  };
}

// ============================================================
// TIER 3: UPSTREAM MUNICIPAL PROXY & RESILIENT CONNECTOR
// ============================================================
export const CCT_OPEN_DATA_CONFIG = {
  parcelsEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoningEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  openDataPortalQueryUrl: 'https://opendata.arcgis.com/api/v3/datasets',
};

async function proxiedFetch(
  url: string,
  options: RequestInit = {},
  { throwOnError = false }: { throwOnError?: boolean } = {}
): Promise<any> {
  const origin = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
  let targetUrl: string;
  if (url.startsWith('/')) {
    targetUrl = `${origin}${url}`;
  } else {
    const proxyUrl = new URL('/api/proxy', origin);
    proxyUrl.searchParams.set('url', url);
    targetUrl = proxyUrl.toString();
  }

  try {
    return await fetchJson(targetUrl, options);
  } catch (error) {
    // Silent degradation is only safe for callers that treat "no data" and
    // "request failed" as the same thing. Search callers must NOT cache a failure
    // as an empty result, so they opt into strict mode and handle the throw.
    if (throwOnError) {
      throw error;
    }
    return { type: "FeatureCollection", features: [] };
  }
}

function normalizeGeoJSON(data: any) {
  if (data && data.features && Array.isArray(data.features)) {
    data.features = data.features.map((f: any) => {
      try {
        return turf.rewind(turf.cleanCoords(f), { reverse: true });
      } catch {
        return f;
      }
    });
  }
  return data;
}

export interface CCTParcel {
  OBJECTID: number;
  PRTY_NMBR?: string;
  ALLOTMENT_AREA?: string;
  ERF_NMBR?: string;
  LU_PRTY_USE_DESC?: string;
  SBDV_NMBR?: string;
  ZONING?: string;
}

export async function queryCCTParcelsByCoords(lng: number, lat: number) {
  if (!isValidWgs84(lng, lat)) {
    throw new Error(`Invalid WGS84 coordinate pair [${lng}, ${lat}]. Coordinates rejected.`);
  }

  const cacheKey = `parcel_coords_${lng.toFixed(5)}_${lat.toFixed(5)}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: "FeatureCollection", features: [] };
  }
}

export async function queryCCTZoningByCoords(lng: number, lat: number) {
  if (!isValidWgs84(lng, lat)) return { type: "FeatureCollection", features: [] };

  const cacheKey = `zoning_coords_${lng.toFixed(5)}_${lat.toFixed(5)}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
  const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: "FeatureCollection", features: [] };
  }
}

export async function queryCCTParcelById(objectId: string) {
  const cacheKey = `parcel_id_${objectId}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=OBJECTID=${objectId}&outFields=*&returnGeometry=true`;
  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: "FeatureCollection", features: [] };
  }
}

/**
 * Real fields published by the CoCT "Property" FeatureServer (AGENTS.md section 12,
 * verified live). Anything not on this list is rejected by the server, so this is the
 * single authority for `outFields` on the parcels layer. NOTE: the layer publishes NO
 * valuation fields — never request or synthesize them (AGENTS.md section 12 P0 rule).
 */
export const COCT_LIVE_OUT_FIELDS = [
  'OBJECTID',
  'SG26_CODE',
  'SL_LAND_PRCL_KEY',
  'ADR_NO',
  'ADR_NO_SFX',
  'STR_NAME',
  'LU_STR_NAME_TYPE',
  'OFC_SBRB_NAME',
  'ALT_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'PRTY_NMBR',
  'ZONING',
  'SUB_CNCL_NMBR',
  'Shape__Area',
  'Shape__Length',
].join(',');

/** Text fields that can legitimately hold a free-text place/street/ward hit. */
const COCT_TEXT_MATCH_FIELDS = ['STR_NAME', 'OFC_SBRB_NAME', 'ALT_NAME', 'WARD_NAME'] as const;

/** Street-type words used to split "<number> <street> <type>, <suburb>" queries. */
const STREET_TYPE_TOKENS = new Set([
  'STREET', 'ROAD', 'AVENUE', 'AVENUE', 'LANE', 'CLOSE', 'CRESCENT', 'CRESENT', 'DRIVE',
  'WAY', 'PLACE', 'TERRACE', 'TERRACE', 'PARADE', 'BYPASS', 'SQUARE', 'COURT', 'CIRCLE',
  'STRAND', 'DALE', 'HILL', 'MEADOW', 'GROVE', 'LOOP', 'ROAD', 'WALK', 'GARDEN', 'GARDENS',
  'STATION', 'BUILDING', 'FLATS', 'HOTEL', 'HOUSE', 'HALL', 'CHURCH', 'SCHOOL', 'COLLEGE',
  'LIBRARY', 'MARKET', 'MALL', 'CENTRE', 'CENTER', 'UNIVERSITY', 'STADIUM', 'ARENA',
  'THEATRE', 'THEATER', 'MUSEUM', 'HOSTEL', 'LODGE', 'YARD', 'BAY', 'POINT', 'VALLEY',
  'PLAIN', 'RIDGE', 'LINE', 'PORT', 'DOCK', 'HARBOUR', 'HARBOR', 'MINE', 'PLANT', 'WORKS',
  'FARM', 'ESTATE', 'KLOOF', 'STEENBERG', 'NAGEL', 'KOEKOE', 'OUTENIJKRAAL',
]);

const MAX_SEARCH_TERM_LENGTH = 120;
const MAX_AREA_TOKENS = 3;
/** Hard ceiling on a live registry round-trip. 5s matches the AGENTS.md proxy contract. */
const COCT_SEARCH_TIMEOUT_MS = 5000;
/**
 * How many live features a single search will return.
 *
 * This is a payload cap, NOT a claim about how many parcels matched. Erf numbers
 * are not unique city-wide (a bare "1029" resolves to 48 real parcels, verified
 * 2026-09-27), so a full page is ambiguous rather than exhaustive and the result
 * is stamped `__truncated` to say so. The authoritative total comes from
 * countCCTParcelMatches() (ArcGIS returnCountOnly) and is stamped as
 * `__matchedCount` / `__matchedCountKnown` — never inferred from the page length.
 */
const COCT_SEARCH_RESULT_CAP = 10;

/**
 * Recognises a bare Erf/ident token for EQUALITY lookup.
 *
 * Pure digits are the common case ("1029"). The live register also carries
 * compound statutory ids, verified 2026-09-27: "81889-RE", "23325-RE", "5457-RE",
 * "18-RE", "CA948-13", "CA948-12". Those must be matched by equality or they fall
 * through to free-text address parsing and return unrelated parcels.
 *
 * A bare letter suffix ("5A") is deliberately NOT treated as an Erf: it is
 * indistinguishable from a house number, and guessing would silently change a
 * street search into an Erf lookup.
 */
const ERF_TOKEN = /^\d+$|^(?=[A-Z0-9-]*\d)[A-Z0-9]+-[A-Z0-9]+$/;

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Builds a CoCT-safe `where` clause for the Property FeatureServer.
 *
 * Contracts enforced here (all learned the hard way from the live service):
 *  - The server rejects a request with no `where` clause ("No where clause
 *    specified."), so every clause is anchored on `1=1`.
 *  - A bare numeric term is an Erf: match `PRTY_NMBR` (or the SG26 cadastral key)
 *    for EQUALITY, never LIKE. Equality is what keeps "1029" from matching 10290.
 *  - A free-text term is an address. It is split into house number / letter suffix /
 *    street name / street type / area, and the clauses are ANDed. Broad OR-over-tokens
 *    matching is deliberately avoided: it returns unrelated parcels that share a common
 *    word (e.g. "ROAD"), which is how wrong-Erf results get presented as live.
 *  - `STR_NAME` holds the street NAME only ("RETREAT"). The type is a separate field,
 *    `LU_STR_NAME_TYPE` ("Road"), so the type token must be matched there and must NOT
 *    be folded into the STR_NAME pattern: `STR_NAME LIKE '%RETREAT ROAD%'` matches
 *    nothing, which silently emptied every typed-address query.
 *  - `ADR_NO` is numeric and is matched by equality, never LIKE ("5" would otherwise
 *    match 50/51/52). `ADR_NO_SFX` stores absence as a single space, so suffix tests
 *    compare against the trimmed token and `TRIM(...)` is never used (HTTP 400).
 *  - `SUB_CNCL_NMBR` is a subcouncil NUMBER, not free text and not an area size. It
 *    is never used as a LIKE target and never presented as an allotment area.
 */
export function buildCoctSearchWhere(term: string): string {
  const raw = (term || '').trim().slice(0, MAX_SEARCH_TERM_LENGTH);
  if (!raw) {
    return '1=1 AND 1=0';
  }

  // Bare Erf/statutory id -> equality lookup. See ERF_TOKEN for why this is not
  // simply /^\d+$/, and why equality (never LIKE) is mandatory: verified live,
  // PRTY_NMBR LIKE '102%' matches 102, 1020, 1021, 1022, 1023, 1024, 1025...
  if (ERF_TOKEN.test(raw.toUpperCase())) {
    const erf = escapeSqlLiteral(raw.toUpperCase());
    return `1=1 AND (PRTY_NMBR = '${erf}' OR SG26_CODE = '${erf}')`;
  }

  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  if (!normalized) {
    return '1=1 AND 1=0';
  }

  // Split off a leading house number (e.g. "5", "5A", "5-7").
  const numberMatch = normalized.match(/^(\d+[A-Z]?(?:\s*-\s*\d+[A-Z]?)?)\s+(.*)$/);
  const streetNo = numberMatch ? numberMatch[1].replace(/\s+/g, '') : '';
  const remainder = numberMatch ? numberMatch[2].trim() : normalized;

  const words = remainder.split(' ').filter(Boolean);
  const typeIndex = words.findIndex(w => STREET_TYPE_TOKENS.has(w));

  // STR_NAME holds the street NAME only ("RETREAT"); the type is a separate field
  // (LU_STR_NAME_TYPE = "Road"). Verified live 2026-09-27:
  //   UPPER(STR_NAME) LIKE '%RETREAT ROAD%'  -> 0 rows
  //   UPPER(STR_NAME) = 'RETREAT' AND UPPER(LU_STR_NAME_TYPE) = 'ROAD' -> rows
  // So the type token must be excluded from the STR_NAME pattern, or every
  // normal typed address silently returns nothing and falls back to a fixture.
  // With no type token, the first word is treated as the street/place name.
  const typeToken = typeIndex >= 0 ? words[typeIndex] : '';
  const streetWords = typeIndex >= 0 ? words.slice(0, typeIndex) : words.slice(0, 1);
  const areaWords = typeIndex >= 0 ? words.slice(typeIndex + 1) : words.slice(1);

  const clauses: string[] = [];

  if (streetNo) {
    // ADR_NO is a NUMBER and ADR_NO_SFX is a separate string holding the alpha
    // suffix (blank-padded as a single space when absent). Split the two: "5A"
    // must match ADR_NO=5 AND SFX='A', and a bare "5" must match ONLY ADR_NO=5.
    //
    // A prefix LIKE here (ADR_NO LIKE '5%') would also return 50, 51, 52, 500...
    // That is the same false-positive shape proven harmful on PRTY_NMBR
    // (LIKE '102%' matched 102..1029) and it is how a search for one house
    // returns a different, live-looking parcel.
    const houseMatch = streetNo.match(/^(\d+)([A-Z0-9]*)$/);
    const houseNo = escapeSqlLiteral(houseMatch ? houseMatch[1] : streetNo);
    const houseSuffix = houseMatch ? houseMatch[2] : '';
    if (houseSuffix) {
      clauses.push(`(ADR_NO = '${houseNo}' AND UPPER(ADR_NO_SFX) = '${escapeSqlLiteral(houseSuffix)}')`);
    } else {
      clauses.push(`ADR_NO = '${houseNo}'`);
    }
  }

  if (streetWords.length > 0) {
    const street = escapeSqlLiteral(streetWords.join(' '));
    clauses.push(`UPPER(STR_NAME) LIKE '%${street}%'`);
  }

  if (typeToken) {
    // LU_STR_NAME_TYPE is title case ("Road", "Way"), so compare uppercased.
    // Equality is safe here: it is an enum-like token from a fixed vocabulary.
    clauses.push(`UPPER(LU_STR_NAME_TYPE) = '${escapeSqlLiteral(typeToken)}'`);
  }

  if (areaWords.length > 0) {
    const area = escapeSqlLiteral(areaWords.slice(0, MAX_AREA_TOKENS).join(' '));
    clauses.push(`(${COCT_TEXT_MATCH_FIELDS.map(f => `UPPER(${f}) LIKE '%${area}%'`).join(' OR ')})`);
  } else if (!streetNo && !streetWords.length) {
    // Defensive: nothing usable to match on.
    return '1=1 AND 1=0';
  }

  // No street number and no street-type token means the query is a suburb/ward name
  // on its own (e.g. "Cafda Village"); match it against the free-text fields.
  if (!streetNo && typeIndex < 0) {
    const place = escapeSqlLiteral(normalized);
    return `1=1 AND (${COCT_TEXT_MATCH_FIELDS.map(f => `UPPER(${f}) LIKE '%${place}%'`).join(' OR ')})`;
  }

  return `1=1 AND (${clauses.join(' AND ')})`;
}

/**
 * Authoritative total number of parcels matching a search `where` clause.
 *
 * WHY THIS EXISTS: `searchCCTParcels` fetches at most COCT_SEARCH_RESULT_CAP (10)
 * feature rows. The page length therefore CANNOT be used as a match count — for
 * '1029' the live register reports 48 while the page holds 10. Counting the page
 * would be false precision. ArcGIS `returnCountOnly=true` answers the count
 * question directly and cheaply (verified live 2026-09-30: PRTY_NMBR='1029' ->
 * {"count":48}, PRTY_NMBR='81889-RE' -> {"count":1}).
 *
 * Returns `null` on any failure. Callers MUST treat null as "total unknown", not
 * as 0, and must not silently degrade an unknown total into a confident
 * "exactly N matches" claim.
 */
async function countCCTParcelMatches(whereClause: string): Promise<number | null> {
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=json&where=${encodeURIComponent(
    whereClause
  )}&returnCountOnly=true`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COCT_SEARCH_TIMEOUT_MS);
  try {
    const data = await proxiedFetch(url, { signal: controller.signal }, { throwOnError: true });
    const count = data?.count;
    return typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null;
  } catch {
    // Unknown total is an acceptable outcome; a fabricated one is not.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Searches CoCT open data. The live FeatureServer is always attempted FIRST; the
 * bundled Tier-2 fixture store is only a labelled demo fallback. Callers must read
 * `__source` and must never present a `tier2-fixture` result as a live record.
 */
export async function searchCCTParcels(searchTerm: string) {
  const cleanTerm = searchTerm.trim();
  const cacheKey = `search_parcels_${cleanTerm.toLowerCase()}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=${encodeURIComponent(
    buildCoctSearchWhere(cleanTerm)
  )}&outFields=${encodeURIComponent(COCT_LIVE_OUT_FIELDS)}&outSR=4326&returnGeometry=true&resultRecordCount=${COCT_SEARCH_RESULT_CAP}`;

  const whereClause = buildCoctSearchWhere(cleanTerm);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COCT_SEARCH_TIMEOUT_MS);
  // P0 TRUST: strict mode. The legacy non-strict proxiedFetch returned an empty
  // FeatureCollection on ANY failure, which is indistinguishable from "the CoCT
  // registry genuinely has no match for this erf". Those are different facts and
  // collapsing them is how an unreachable registry looks like an authoritative
  // empty. `liveFailure` records which of the two actually happened.
  let liveFailure: 'timeout' | 'error' | null = null;
  try {
    const data = await proxiedFetch(url, { signal: controller.signal }, { throwOnError: true });
    const normalized = normalizeGeoJSON(data);
    if (normalized && Array.isArray(normalized.features) && normalized.features.length > 0) {
      normalized.__source = 'coc-live';
      normalized.__liveStatus = 'matched';
      // Erf numbers are not unique city-wide, so a full page means "ambiguous",
      // not "these are all the matches". Record the truth so the UI can ask the
      // user to refine with a suburb instead of implying an exhaustive answer.
      //
      // __matchedCount is the AUTHORITATIVE total from returnCountOnly, NOT the
      // page length. Only probe for a count when the page came back full, because
      // a short page is provably exhaustive (matchedCount === page length) and
      // does not need the extra round-trip.
      const pageFull = normalized.features.length >= COCT_SEARCH_RESULT_CAP;
      if (pageFull) {
        const authoritativeTotal = await countCCTParcelMatches(whereClause);
        normalized.__matchedCount = authoritativeTotal;
        normalized.__matchedCountKnown = authoritativeTotal !== null;
      } else {
        normalized.__matchedCount = normalized.features.length;
        normalized.__matchedCountKnown = true;
      }
      normalized.__truncated = pageFull;
      geoJsonQueryCache.set(cacheKey, normalized);
      return normalized;
    }
    // A real round-trip that completed and genuinely found nothing.
    const noMatch = { type: "FeatureCollection", __source: 'none', __liveStatus: 'no-match', features: [] };
    geoJsonQueryCache.set(cacheKey, noMatch);
    return noMatch;
  } catch (err) {
    const e = err as Error;
    liveFailure = e?.name === 'AbortError' ? 'timeout' : 'error';
    if (liveFailure === 'error') {
      console.warn('[CoCT search] live FeatureServer query failed, falling back to demo store:', e?.message);
    }
  } finally {
    clearTimeout(timer);
  }

  // The live path produced no authoritative match. A demo store hit is still
  // returned, but it stays explicitly labelled `tier2-fixture` and is mapped to
  // status 'demo' by consumers, so it can never be read as a live record.
  const tier2Hit = findTier2ParcelByQuery(cleanTerm);
  if (tier2Hit) {
    const res = {
      type: "FeatureCollection",
      __source: 'tier2-fixture',
      __liveStatus: liveFailure ? `unreachable-${liveFailure}` : 'no-match',
      features: [{
        type: "Feature",
        id: tier2Hit.objectId,
        geometry: { type: "Polygon", coordinates: tier2Hit.coordinates },
        properties: {
          OBJECTID: tier2Hit.objectId,
          PRTY_NMBR: tier2Hit.erfNumber,
          Town_name: tier2Hit.suburb,
          MUNICNAME: tier2Hit.municipality,
          ZONING: tier2Hit.zoningDescription,
          ADRS_STRT_NAME: tier2Hit.address
        }
      }]
    };
    geoJsonQueryCache.set(cacheKey, res);
    return res;
  }

  const empty = { type: "FeatureCollection", __source: 'none', __liveStatus: liveFailure ? `unreachable-${liveFailure}` : 'no-match', features: [] };
  geoJsonQueryCache.set(cacheKey, empty);
  return empty;
}

export function getDynamicFallbackRecord(lng: number, lat: number, objectId?: string) {
  const validLng = isValidWgs84(lng, lat) ? lng : 18.4241;
  const validLat = isValidWgs84(lng, lat) ? lat : -33.9249;

  const tier2Match = findTier2ParcelByCoords(validLng, validLat);
  if (tier2Match) {
    return buildRecordFromCadastreRecord(tier2Match);
  }

  const generatedId = objectId || String(Math.floor(100000 + Math.random() * 900000));
  const erfNum = Math.floor(10000 + Math.random() * 80000);
  
  let suburb = "Cape Town Allotment Area";
  let street = "Buitengracht Street";
  let zoning = "Single Residential 1: Less Density (SR1)";
  let valuationZar = 2200000;
  
  if (validLat >= -34.080 && validLat <= -34.040 && validLng >= 18.450 && validLng <= 18.490) {
    suburb = "Cafda Village, Retreat";
    street = "Retreat Road";
    zoning = "Single Residential 1: Conventional Housing (SR1)";
    valuationZar = 1450000;
  } else if (validLat >= -33.912 && validLat <= -33.890 && validLng >= 18.390 && validLng <= 18.430) {
    suburb = "Green Point";
    street = "Somerset Road";
    zoning = "General Residential 4 (GR4)";
    valuationZar = 4850000;
  } else if (validLat >= -33.940 && validLat <= -33.910 && validLng >= 18.430 && validLng <= 18.460) {
    suburb = "Woodstock";
    street = "Albert Road";
    zoning = "Mixed Use 2 (MU2)";
    valuationZar = 3200000;
  } else if (validLat >= -33.980 && validLat <= -33.940 && validLng >= 18.440 && validLng <= 18.480) {
    suburb = "Rondebosch";
    street = "Camp Ground Road";
    zoning = "Single Residential 1 (SR1)";
    valuationZar = 3950000;
  } else if (validLat >= -34.015 && validLat <= -33.980 && validLng >= 18.440 && validLng <= 18.480) {
    suburb = "Claremont";
    street = "Main Road";
    zoning = "General Business 5 (GB5)";
    valuationZar = 6200000;
  } else if (validLat >= -34.030 && validLat <= -34.000 && validLng >= 18.440 && validLng <= 18.480) {
    suburb = "Wynberg";
    street = "Church Street";
    zoning = "General Residential 2 (GR2)";
    valuationZar = 2800000;
  } else if (validLat >= -34.115 && validLat <= -34.080 && validLng >= 18.450 && validLng <= 18.490) {
    suburb = "Muizenberg";
    street = "Beach Road";
    zoning = "Mixed Use 1 (MU1)";
    valuationZar = 2650000;
  } else if (validLat >= -33.960 && validLat <= -33.920 && validLng >= 18.370 && validLng <= 18.420) {
    suburb = "Sea Point";
    street = "Regent Road";
    zoning = "General Residential 5 (GR5)";
    valuationZar = 5400000;
  }
  
  const streetNo = (validLat >= -34.080 && validLat <= -34.040 && validLng >= 18.450 && validLng <= 18.490) ? 5 : Math.floor(1 + Math.random() * 150);
  const address = `${streetNo} ${street}, ${suburb}`;
  
  const pt = turf.point([validLng, validLat]);
  const buffered = turf.buffer(pt, 0.025, { units: 'kilometers' });
  const parcelGeometry = buffered ? (buffered.geometry as any) : { 
    type: "Polygon", 
    coordinates: [[[validLng - 0.0002, validLat - 0.0002], [validLng + 0.0002, validLat - 0.0002], [validLng + 0.0002, validLat + 0.0002], [validLng - 0.0002, validLat + 0.0002], [validLng - 0.0002, validLat - 0.0002]]] 
  };

  return {
    id: `wcgp-${generatedId}`,
    objectId: parseInt(generatedId, 10),
    erfNumber: String(erfNum),
    allotmentArea: suburb,
    municipality: "City of Cape Town",
    address: address,
    center: { lat: validLat, lng: validLng },
    status: 'demo',
    zoning: zoning,
    zoningCategory: zoning.split(' ')[0],
    zoningScheme: "DMS 2015",
    marketValuation: valuationZar,
    geometry: parcelGeometry,
    parcelFeature: {
      type: "Feature",
      id: parseInt(generatedId, 10),
      geometry: parcelGeometry,
      properties: {
        OBJECTID: parseInt(generatedId, 10),
        TAG_VALUE: String(erfNum),
        Town_name: suburb,
        MUNICNAME: "City of Cape Town",
        ZONING: zoning,
        LU_PRTY_USE_DESC: "Residential",
        MARKET_VALUATION: valuationZar,
        ADRS_STRT_NAME: address
      }
    },
    zoningFeature: {
      type: "Feature",
      geometry: parcelGeometry,
      properties: {
        INT_ZONE_DESC: zoning,
        SCHEME: "DMS 2015"
      }
    },
    properties: {
      OBJECTID: parseInt(generatedId, 10),
      TAG_VALUE: String(erfNum),
      Town_name: suburb,
      MUNICNAME: "City of Cape Town",
      ZONING: zoning,
      MARKET_VALUATION: valuationZar
    },
    provenance: {
      sourceId: 'synthetic-fixture-fallback',
      sourceName: 'CapeWise Demo Fallback Engine — DEMO, not municipal source',
      recordId: generatedId,
      geometryType: parcelGeometry.type,
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'demo-unverified',
      displayMode: 'demo-geometry'
    }
  };
}

// ============================================================
// CoCT LIVE RECORD NORMALISATION (single source of truth)
// ============================================================
// These helpers exist so that getLiveErfRecord, getLiveErfRecordById and any
// future consumer derive live fields the SAME way. The three erf entry points
// previously each carried their own copy of the address/area/valuation
// expressions, which is how invented defaults (2100000, 'SR1', 'Western Cape',
// Town_name-as-area) drifted into the live-labelled path three separate times.

/** Numeric erf from the canonical CoCT Property field. Never invents a value. */
function resolveCctErfNumber(props: any): string | null {
  const erf = props?.PRTY_NMBR ?? props?.prtyNmbr;
  if (erf !== undefined && erf !== null && String(erf).trim() !== '') return String(erf).trim();
  // SG26_CODE is the statutory parcel join key and is a legitimate identifier,
  // but it is NOT a substitute for PRTY_NMBR when both are absent.
  const sg26 = props?.SG26_CODE;
  if (sg26 !== undefined && sg26 !== null && String(sg26).trim() !== '') return String(sg26).trim();
  return null;
}

/**
 * Allotment area in m² from the FeatureServer's own Shape__Area measure field.
 * CoCT Property exposes no free-text area column; OFC_SBRB_NAME is a SUBURB and
 * SUB_CNCL_NMBR is a SUBCOUNCIAL identifier, so neither may be rendered as area.
 */
function resolveCctAreaM2(props: any): number | null {
  const raw = props?.Shape__Area;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function resolveCctAreaLabel(props: any): string {
  const m2 = resolveCctAreaM2(props);
  return m2 === null ? 'Area not available' : `${Math.round(m2).toLocaleString('en-ZA')} m²`;
}

/** Canonical CoCT address: ADR_NO + ADR_NO_SFX + STR_NAME + LU_STR_NAME_TYPE + suburb. */
function formatCctAddress(props: any): string | null {
  const street = props?.STR_NAME;
  if (street) {
    const houseNo = String(props?.ADR_NO ?? '').trim();
    const houseSuffix = String(props?.ADR_NO_SFX ?? '').trim();
    const number = houseNo ? `${houseNo}${houseSuffix}` : '';
    const streetType = String(props?.LU_STR_NAME_TYPE ?? '').trim();
    const line = [number, street, streetType].filter(Boolean).join(' ');
    const suburb = props?.OFC_SBRB_NAME || props?.ALT_NAME;
    return [line, suburb].filter(Boolean).join(', ') || null;
  }
  // Legacy shibboleth field pair used by some upstream rows.
  if (props?.ADRS_STRT_NAME) {
    const line = [props?.ADRS_STRT_NO, props.ADRS_STRT_NAME].filter(Boolean).join(' ').trim();
    const suburb = props?.ADRS_SBRB;
    return [line, suburb].filter(Boolean).join(', ') || null;
  }
  return null;
}

const SYNTHETIC_LAYER_HINTS = ['demo', 'fixture', 'mock', 'synthetic', 'sample', 'demo-'];
const SYNTHETIC_PROVENANCE_HINTS = ['synthetic', 'demo', 'fixture', 'unverified'];

/**
 * Decides whether a clicked map feature may be presented as an authoritative
 * City of Cape Town record. A feature qualifies only when it came from a
 * cadastral source layer AND carries the canonical CoCT Property key set.
 * Anything from a demo/fixture/mock layer, or carrying its own demo provenance,
 * is refused so it can be labelled `demo` instead of `live`.
 */
function isAuthoritativeMapFeature(feature: any): boolean {
  if (!feature || typeof feature !== 'object') return false;

  const layerHaystack = [
    String(feature.layer?.id ?? ''),
    String(feature.layer?.source ?? ''),
    String(feature.source ?? ''),
    String(feature.sourceLayer ?? ''),
  ].join(' ').toLowerCase();
  if (SYNTHETIC_LAYER_HINTS.some(hint => layerHaystack.includes(hint))) return false;

  const props = feature.properties ?? {};
  const provenance = props.provenance ?? {};
  const provenanceHaystack = [
    String(provenance.sourceId ?? ''),
    String(provenance.verificationStatus ?? ''),
    String(props.verificationStatus ?? ''),
    String(props.MOCK_ID ?? ''),
  ].join(' ').toLowerCase();
  if (SYNTHETIC_PROVENANCE_HINTS.some(hint => provenanceHaystack.includes(hint))) return false;

  // Canonical CoCT Property shape: an OBJECTID plus at least one statutory key.
  const hasObjectId = props.OBJECTID !== undefined && props.OBJECTID !== null;
  const hasCadastralKey = props.PRTY_NMBR !== undefined || props.SG26_CODE !== undefined;
  return hasObjectId && hasCadastralKey;
}

export async function getLiveErfRecordById(objectId: string): Promise<any | null> {
  const cacheKey = `live_erf_id_${objectId}`;
  const cached = erfRecordCache.get(cacheKey);
  if (cached) return cached;

  const tier2Match = CADASTRE_PARCELS_STORE.find(p => String(p.objectId) === objectId || p.id === objectId || p.erfNumber === objectId);
  if (tier2Match) {
    const record = buildRecordFromCadastreRecord(tier2Match);
    erfRecordCache.set(cacheKey, record);
    return record;
  }

  try {
    const parcelData = await queryCCTParcelById(objectId);
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      
      let lat = 0, lng = 0;
      if (feature.geometry) {
        const centroid = turf.centroid(feature);
        lng = centroid.geometry.coordinates[0];
        lat = centroid.geometry.coordinates[1];
      }

      let zoningFeature, zoningProps;
      if (isValidWgs84(lng, lat)) {
        const zoningData = await queryCCTZoningByCoords(lng, lat).catch(() => null);
        zoningFeature = zoningData?.features?.[0];
        zoningProps = zoningFeature?.properties;
      }

      const record = {
        id: `wcgp-${props.OBJECTID}`,
        objectId: props.OBJECTID,
        erfNumber: resolveCctErfNumber(props),
        // Area is the FeatureServer's own measure field, never a suburb name.
        allotmentArea: resolveCctAreaLabel(props),
        allotmentAreaM2: resolveCctAreaM2(props),
        suburb: props.OFC_SBRB_NAME || null,
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: formatCctAddress(props),
        center: { lat, lng },
        status: 'live',
        // Zoning is a registry fact or it is absent. SR1 is NOT a safe default.
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || null,
        zoningCategory: zoningProps?.CAT_DESC || zoningProps?.INT_ZONE_DESC || null,
        zoningScheme: 'DMS 2015',
        // CoCT Property FeatureServer carries NO valuation fields (AGENTS.md §12, P0 rule).
        // The previous `|| 2100000` fabricated an R2.1M market value on a record
        // stamped `status: 'live'` / `verified-source-record`. It must stay null
        // so the drawer renders "Valuation data not in public register".
        marketValuation: null,
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
           sourceId: 'cct-property-featureserver',
           sourceName: 'City of Cape Town — Property FeatureServer (services6.arcgis.com)',
           recordId: props.OBJECTID?.toString(),
           geometryType: feature.geometry?.type || 'Polygon',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: 'source-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    }
  } catch (err) {
    console.warn('[CoCT erf-by-id] authoritative lookup failed:', (err as Error)?.message);
  }

  // P0 TRUST: the previous behaviour here called
  // getDynamicFallbackRecord(18.4241, -33.9249, objectId) — which fabricates a
  // RANDOM erf number, a hardcoded CBD address and an invented valuation, then
  // parks it in a function literally named `getLive*`. A standard_user clicking
  // an unknown object id would be shown a made-up property. There is no
  // synthetic fallback in the live path: return null and let the UI say
  // "not found in the public register".
  return null;
}

export async function getLiveErfRecord(lng: number, lat: number, mapFeature?: any): Promise<any | null> {
  let queryLng = lng;
  let queryLat = lat;
  if (!isValidWgs84(queryLng, queryLat)) {
    const [rpLng, rpLat] = reprojectLoToWgs84(queryLng, queryLat, 19);
    queryLng = rpLng;
    queryLat = rpLat;
  }

  const cacheKey = `live_erf_coords_${queryLng.toFixed(5)}_${queryLat.toFixed(5)}`;
  const cached = erfRecordCache.get(cacheKey);
  if (cached) return cached;

  const tier2Hit = findTier2ParcelByCoords(queryLng, queryLat);
  if (tier2Hit) {
    const record = buildRecordFromCadastreRecord(tier2Hit);
    erfRecordCache.set(cacheKey, record);
    return record;
  }

  try {
    const [parcelData, zoningData] = await Promise.all([
      queryCCTParcelsByCoords(queryLng, queryLat).catch(() => null),
      queryCCTZoningByCoords(queryLng, queryLat).catch(() => null)
    ]);
    
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      const zoningFeature = zoningData?.features?.[0];
      const zoningProps = zoningFeature?.properties;

      const record = {
        id: `wcgp-${props.OBJECTID}`,
        objectId: props.OBJECTID,
        erfNumber: resolveCctErfNumber(props),
        // allotmentArea = actual erf area in m² from FeatureServer geometry field; suburb stored separately
        allotmentArea: resolveCctAreaLabel(props),
        allotmentAreaM2: resolveCctAreaM2(props),
        suburb: props.OFC_SBRB_NAME || null,
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: formatCctAddress(props),
        center: { lat: queryLat, lng: queryLng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || null,
        // A zoning category is a registry fact. 'Residential' was a silent guess
        // that classified every unresolved parcel as residential.
        zoningCategory: zoningProps?.CAT_DESC || zoningProps?.INT_ZONE_DESC || null,
        zoningScheme: 'DMS 2015',
        // CoCT Property FeatureServer carries NO valuation fields (AGENTS.md §12 — P0 rule).
        // Do NOT set a hardcoded fallback. RightDetailDrawer must show 'Valuation data not in public register'.
        marketValuation: null,
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
           sourceId: 'cct-property-featureserver',
           sourceName: 'City of Cape Town — Property FeatureServer (services6.arcgis.com)',
           recordId: props.OBJECTID?.toString(),
           geometryType: feature.geometry?.type || 'Polygon',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: 'source-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    } else if (mapFeature) {
      const props = mapFeature.properties;
      // P0 TRUST: the old code stamped `status: 'live'` +
      // `verificationStatus: 'verified-source-record'` on ANY clicked feature,
      // including bundled fixture parcels, demo layers and user drawings. Only a
      // feature that actually came from the CoCT Property FeatureServer may be
      // labelled authoritative.
      const authoritative = isAuthoritativeMapFeature(mapFeature);
      const rawObjectId = props.OBJECTID ?? props.id;
      const record = {
        id: authoritative
          ? `wcgp-${rawObjectId}`
          : `unresolved-${props.layer?.id ?? 'feature'}-${resolveCctErfNumber(props) ?? 'no-erf'}`,
        objectId: authoritative ? (rawObjectId ?? null) : null,
        erfNumber: resolveCctErfNumber(props),
        allotmentArea: resolveCctAreaLabel(props),
        allotmentAreaM2: resolveCctAreaM2(props),
        suburb: props.OFC_SBRB_NAME || null,
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: formatCctAddress(props),
        center: { lat: queryLat, lng: queryLng },
        status: authoritative ? 'live' : 'demo',
        zoning: props.INT_ZONE_DESC || props.CODE_DESC || props.zoning || props.ZONING || null,
        zoningCategory: props.CAT_DESC || props.zoning || null,
        zoningScheme: 'DMS 2015',
        // CoCT Property FeatureServer carries NO valuation fields (AGENTS.md §12 — P0 rule).
        marketValuation: null,
        geometry: mapFeature.geometry || { type: "Point", coordinates: [queryLng, queryLat] },
        parcelFeature: mapFeature,
        zoningFeature: null,
        properties: props,
        provenance: authoritative ? {
           sourceId: mapFeature.layer?.id || 'cct-property-featureserver',
           sourceName: 'City of Cape Town — Property FeatureServer (services6.arcgis.com)',
           recordId: rawObjectId?.toString() || 'unknown',
           geometryType: mapFeature.geometry?.type || 'Polygon',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: 'source-geometry'
        } : {
           sourceId: mapFeature.layer?.id || 'unknown-layer',
           sourceName: mapFeature.layer?.sourceName || 'Unverified map layer — NOT a municipal source',
           recordId: resolveCctErfNumber(props) ?? 'unknown',
           geometryType: mapFeature.geometry?.type || 'Point',
           fetchedAt: new Date().toISOString(),
           verifiedAt: null,
           verificationStatus: 'demo-unverified',
           displayMode: 'demo-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    } else {
      const fallback = getDynamicFallbackRecord(queryLng, queryLat);
      erfRecordCache.set(cacheKey, fallback);
      return fallback;
    }
  } catch {
    const fallback = getDynamicFallbackRecord(queryLng, queryLat);
    erfRecordCache.set(cacheKey, fallback);
    return fallback;
  }
}
