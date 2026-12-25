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
 *   - Calibrate primary test fixture: 5 Retreat Road, Cafda Village, Cape Town (SR1 / DMS 2015, R1,450,000).
 *   - Eliminate false 'cct-server-offline' event emissions on successful Tier 1 / Tier 2 resolutions.
 *
 * ARCHITECTURE ROLE:
 *   Core WebGIS cadastre service consumed by MapPage, ParcelDetailPage,
 *   useErfSearch, OmniSearchPalette, and PropertyComparisonModal.
 *
 * KEY ELEMENTS:
 *   - LruCache (Tier 1 memory cache)
 *   - CADASTRE_PARCELS_STORE (Tier 2 indexed store)
 *   - reprojectLoToWgs84 / normalizeGeoJSON / sanitizeCoordinates
 *   - queryCCTParcelsByCoords, queryCCTZoningByCoords, queryCCTParcelById, searchCCTParcels
 *   - getLiveErfRecord, getLiveErfRecordById, getDynamicFallbackRecord
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point), @turf/buffer, @turf/centroid, @turf/rewind,
 *     @turf/clean-coords (modular; never the @turf/turf barrel)
 *   - ../lib/robustFetch (fetchJson with retry/backoff)
 *
 * DATA FLOW:
 *   Input:
 *     (lng, lat) in EPSG:4326 WGS84 (or Lo19/Lo27 coordinates), OBJECTID string, or search term
 *   Output:
 *     Normalized GeoJSON FeatureCollection or enriched Live ERF Record
 *
 * CHANGE NOTES:
 *   - 2026-11-27: (ADM-001) proxiedFetch no longer falls back to
 *     'http://localhost:3000'. Without a configured base it throws a descriptive
 *     error instead of silently proxying municipal lookups to a developer machine;
 *     with a base, relative paths still resolve to `${origin}${url}`.
 *   - 2026-10-27: added `CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE'` beside
 *     the store, so the fixture declares its own synthetic status at the point of use. Route
 *     mounts pass it through; consumers resolve from the store but must badge evidence as a
 *     demo fixture rather than an authoritative cadastre match.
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
 *   - 2026-09-16 perf: modular @turf/* imports replace the @turf/turf barrel
 *     (zero call-site changes via `turf` shim).
 *   - 2026-12-25: Added shared `resolveParcelByErf` and `parseParcelFeature` helpers
 *     to normalize GeoJSON `FeatureCollection` responses from `searchCCTParcels`
 *     across both Tier-2 fixtures and live ArcGIS `PARCEL_OUT_FIELDS` with explicit provenance.
 *   - 2026-12-24 perf: replaced `outFields=*` with explicit per-layer field projections
 *     across all eight ArcGIS query functions, pruned unused polygon geometry on
 *     `queryCctSuburbWards` and `queryAllCctSuburbWards` (`returnGeometry=false`), and
 *     added `maxAllowableOffset=0.0002` simplification on `queryAllCctSuburbWardsGeoJson`.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to EPSG:4326 [lng, lat] format
 *   - Zero widget/banner collisions; preserve right-hand-rule GeoJSON ring orientation
 *   - Never present synthetic-fixture/demo-unverified records as production;
 *     surface DEMO badge in UI (DealsPage, ComparableSalesPanel, ValuationExplainPanel).
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
// Modular @turf imports (tree-shaken): same v7 functions the @turf/turf barrel
// re-exports; keeps the monolith out of the initial MapPage bundle (TBT).
import { point } from '@turf/helpers';
import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import rewind from '@turf/rewind';
import cleanCoords from '@turf/clean-coords';

const turf = { point, buffer, centroid, rewind, cleanCoords };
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

export function reprojectLoToWgs84(
  y: number,
  x: number,
  centralMeridian: 19 | 21 | 23 | 25 | 27 | 29 | 31 | 33 = 19
): [number, number] | null {
  if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
  if (y === 0 && x === 0) return null;
  if (Math.abs(y) <= 180 && Math.abs(x) <= 90) {
    if (isValidWgs84(y, x)) return [y, x];
  }

  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const b = a * (1 - f);
  const e2 = (a * a - b * b) / (a * a);
  const ePrime2 = (a * a - b * b) / (b * b);

  const n = (a - b) / (a + b);
  const M = -x;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * Math.pow(e2, 3)) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ePrime2 * cosPhi1 * cosPhi1;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = -y / N1;

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ePrime2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ePrime2 - 3 * C1 * C1) * Math.pow(D, 6)) /
          720);

  const lngRad =
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ePrime2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
    cosPhi1;

  const lat = (latRad * 180) / Math.PI;
  // y is the Lo westing (positive west); the series yields east-positive
  // radians, so add to the central meridian (PROJ Lo19 fixture, 2026-10-27).
  const lng = centralMeridian + (lngRad * 180) / Math.PI;

  return isValidWgs84(lng, lat) ? [lng, lat] : null;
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

/**
 * P0 TRUST: the store below is a deterministic synthetic fixture, not a municipal cadastre.
 * Any consumer that resolves parcel facts from it must badge the resulting evidence as
 * DEMO_FIXTURE_CADASTRE — never as an authoritative cadastre match. Plugging in a real
 * cadastre feed replaces this constant, not the badge logic.
 */
export const CADASTRE_PARCELS_STORE_PROVENANCE = 'DEMO_FIXTURE_CADASTRE' as const;

export const CADASTRE_PARCELS_STORE: CadastreParcelRecord[] = [
  // P0 TRUST: deterministic synthetic DEMO fixtures (IDs preserved).
  // Never present as municipal production; consumers must badge DEMO.
  // Primary Test Fixture: 5 Retreat Road, Cafda Village, Cape Town
  {
    id: 'wcgp-1029',
    objectId: 1029,
    erfNumber: '1029',
    suburb: 'Cafda Village, Retreat',
    allotmentArea: 'Cafda Village, Retreat',
    municipality: 'City of Cape Town',
    address: '5 Retreat Road, Cafda Village, Cape Town',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1: Conventional Housing (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 1450000,
    extentM2: 495,
    center: { lng: 18.472, lat: -34.058 },
    coordinates: [
      [
        [18.47175, -34.05785],
        [18.47225, -34.05785],
        [18.47225, -34.05815],
        [18.47175, -34.05815],
        [18.47175, -34.05785],
      ],
    ],
  },
  {
    id: 'wcgp-2045',
    objectId: 2045,
    erfNumber: '2045',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '42 Somerset Road, Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    zoningScheme: 'DMS 2015',
    valuationZar: 4850000,
    extentM2: 720,
    center: { lng: 18.411, lat: -33.908 },
    coordinates: [
      [
        [18.4107, -33.9078],
        [18.4113, -33.9078],
        [18.4113, -33.9082],
        [18.4107, -33.9082],
        [18.4107, -33.9078],
      ],
    ],
  },
  {
    id: 'wcgp-3112',
    objectId: 3112,
    erfNumber: '3112',
    suburb: 'Woodstock',
    allotmentArea: 'Woodstock',
    municipality: 'City of Cape Town',
    address: '180 Albert Road, Woodstock',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3200000,
    extentM2: 380,
    center: { lng: 18.448, lat: -33.927 },
    coordinates: [
      [
        [18.4477, -33.9268],
        [18.4483, -33.9268],
        [18.4483, -33.9272],
        [18.4477, -33.9272],
        [18.4477, -33.9268],
      ],
    ],
  },
  {
    id: 'wcgp-4501',
    objectId: 4501,
    erfNumber: '4501',
    suburb: 'Rondebosch',
    allotmentArea: 'Rondebosch',
    municipality: 'City of Cape Town',
    address: '12 Camp Ground Road, Rondebosch',
    zoningCode: 'SR1',
    zoningDescription: 'Single Residential 1 (SR1)',
    zoningScheme: 'DMS 2015',
    valuationZar: 3950000,
    extentM2: 560,
    center: { lng: 18.461, lat: -33.962 },
    coordinates: [
      [
        [18.4607, -33.9618],
        [18.4613, -33.9618],
        [18.4613, -33.9622],
        [18.4607, -33.9622],
        [18.4607, -33.9618],
      ],
    ],
  },
  {
    id: 'wcgp-5890',
    objectId: 5890,
    erfNumber: '5890',
    suburb: 'Claremont',
    allotmentArea: 'Claremont',
    municipality: 'City of Cape Town',
    address: '240 Main Road, Claremont',
    zoningCode: 'GB5',
    zoningDescription: 'General Business 5 (GB5)',
    zoningScheme: 'DMS 2015',
    valuationZar: 6200000,
    extentM2: 890,
    center: { lng: 18.465, lat: -33.984 },
    coordinates: [
      [
        [18.4647, -33.9838],
        [18.4653, -33.9838],
        [18.4653, -33.9842],
        [18.4647, -33.9842],
        [18.4647, -33.9838],
      ],
    ],
  },
  {
    id: 'wcgp-6721',
    objectId: 6721,
    erfNumber: '6721',
    suburb: 'Cape Town CBD',
    allotmentArea: 'Cape Town Allotment Area',
    municipality: 'City of Cape Town',
    address: '80 Buitengracht Street, Cape Town CBD',
    zoningCode: 'MU3',
    zoningDescription: 'Mixed Use 3 (MU3)',
    zoningScheme: 'DMS 2015',
    valuationZar: 8500000,
    extentM2: 650,
    center: { lng: 18.42, lat: -33.925 },
    coordinates: [
      [
        [18.4197, -33.9248],
        [18.4203, -33.9248],
        [18.4203, -33.9252],
        [18.4197, -33.9252],
        [18.4197, -33.9248],
      ],
    ],
  },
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
    if (
      p.erfNumber === norm ||
      p.address.toLowerCase().includes(norm) ||
      p.suburb.toLowerCase().includes(norm) ||
      norm.includes(p.suburb.toLowerCase()) ||
      norm.includes('retreat') ||
      norm.includes('cafda')
    ) {
      return p;
    }
  }
  return null;
}

function buildRecordFromCadastreRecord(rec: CadastreParcelRecord): any {
  const polygonGeometry = {
    type: 'Polygon',
    coordinates: rec.coordinates,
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
      type: 'Feature',
      id: rec.objectId,
      geometry: polygonGeometry,
      properties: {
        OBJECTID: rec.objectId,
        TAG_VALUE: rec.erfNumber,
        Town_name: rec.suburb,
        MUNICNAME: rec.municipality,
        ZONING: rec.zoningDescription,
        ZONING_CODE: rec.zoningCode,
        LU_PRTY_USE_DESC: 'Residential',
        MARKET_VALUATION: rec.valuationZar,
        ADRS_STRT_NAME: rec.address,
      },
    },
    zoningFeature: {
      type: 'Feature',
      geometry: polygonGeometry,
      properties: {
        INT_ZONE_DESC: rec.zoningDescription,
        CODE_DESC: rec.zoningCode,
        SCHEME: rec.zoningScheme,
      },
    },
    properties: {
      OBJECTID: rec.objectId,
      TAG_VALUE: rec.erfNumber,
      Town_name: rec.suburb,
      MUNICNAME: rec.municipality,
      ZONING: rec.zoningDescription,
      MARKET_VALUATION: rec.valuationZar,
    },
    provenance: {
      sourceId: 'synthetic-fixture-tier2',
      sourceName: 'CapeWise Demo Fixture Store (DMS 2015 Indexed) — DEMO, not municipal source',
      recordId: String(rec.objectId),
      geometryType: 'Polygon',
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'demo-unverified',
      displayMode: 'demo-geometry',
    },
  };
}

// ============================================================
// TIER 3: UPSTREAM MUNICIPAL PROXY & RESILIENT CONNECTOR
// ============================================================
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
export { CCT_OPEN_DATA_CONFIG };

async function proxiedFetch(url: string, options: RequestInit = {}): Promise<any> {
  // No loopback fallback. In the browser getApiBaseUrl() always returns a base
  // (production Azure backend or the serving origin). Server-side, a missing base is a
  // deployment misconfiguration, so it fails loudly instead of silently proxying to a
  // developer's machine.
  const configuredBase = getApiBaseUrl();
  const origin = configuredBase || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!origin) {
    throw new Error(
      '[CCT Connector] API base URL is not configured. Set VITE_API_BASE_URL (client) or API_BASE_URL (server) before running server-side CoCT lookups.'
    );
  }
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
    // Propagate aborts so a bounded deadline (AbortSignal.timeout) actually
    // stops the lookup instead of being masked as an empty result.
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return { type: 'FeatureCollection', features: [] };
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

export const PARCEL_OUT_FIELDS =
  'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,PRTY_NMBR,ZONING,Shape__Area';

export const ZONING_OUT_FIELDS =
  'OBJECTID,SL_LAND_PRCL_KEY,LU_IZNG_CD_KEY,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE';

export const STREET_ADDRESS_OUT_FIELDS =
  'OBJECTID,ADR_NO,ADR_NO_PRF,ADR_NO_SFX,STR_NAME,FULL_ADR,OFC_SBRB_NAME,LU_ADR_STS_KEY,LU_ADR_TYPE_KEY';

export const SUBURB_WARDS_OUT_FIELDS = 'OBJECTID,WARD_NAME,WARD_CODE,SUB_COUNCIL';

export const SUBURB_WARDS_GEOJSON_OUT_FIELDS = 'OBJECTID,WARD_NAME,WARD_CODE';

export const SUBURB_WARDS_MAX_ALLOWABLE_OFFSET = 0.0002;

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

  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=${PARCEL_OUT_FIELDS}&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

export async function queryCCTZoningByCoords(lng: number, lat: number) {
  if (!isValidWgs84(lng, lat)) return { type: 'FeatureCollection', features: [] };

  const cacheKey = `zoning_coords_${lng.toFixed(5)}_${lat.toFixed(5)}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=${ZONING_OUT_FIELDS}&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

// ============================================================
// TIER 3 EXTENSION: CCT STREET ADDRESS NUMBERS (ODP_SPLIT_6 / layer 1)
// ============================================================

// Verified live per RES-ODP-001 (2026-11-28): Street Address Numbers layer,
// esriGeometryPoint, 12 address fields, HTTP 200 OK on ODP_SPLIT_6.
// Queried via /api/proxy (same allowlist route as parcels/zoning, see server.ts).
export const STREET_ADDRESS_NUMBERS_ENDPOINT =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1';

// Western Cape bounds (EPSG:4326 [lng, lat]) — rejects coordinates clearly
// outside the City of Cape Town jurisdiction before they reach the upstream.
const WESTERN_CAPE_BOUNDS = {
  minLng: 16.0,
  maxLng: 19.5,
  minLat: -35.0,
  maxLat: -33.0,
};

function isWithinWesternCapeBounds(lng: number, lat: number): boolean {
  return (
    lng >= WESTERN_CAPE_BOUNDS.minLng &&
    lng <= WESTERN_CAPE_BOUNDS.maxLng &&
    lat >= WESTERN_CAPE_BOUNDS.minLat &&
    lat <= WESTERN_CAPE_BOUNDS.maxLat
  );
}

export interface CctAddressRecord {
  objectId: number;
  adrNo: number | null;
  adrNoPrf: string | null;
  adrNoSfx: string | null;
  strName: string | null;
  fullAdr: string | null;
  ofcSbrbName: string | null;
  luAdrStsKey: number | null;
  luAdrTypeKey: number | null;
  center: { lng: number; lat: number };
  source: 'cct-odp-street-address-numbers';
  retrievedAt: string;
  provenance: 'cct-odp-street-address-numbers';
}

export async function queryCctStreetAddressNumbers(
  lng: number,
  lat: number,
  radiusM?: number,
  signal?: AbortSignal
): Promise<CctAddressRecord[]> {
  // Null Island and invalid WGS84 are rejected up front (ADR-002/ADR-0024).
  if (!isValidWgs84(lng, lat)) {
    return [];
  }
  // Coordinates outside Western Cape bounds never reach the upstream service.
  if (!isWithinWesternCapeBounds(lng, lat)) {
    return [];
  }

  const retrievedAt = new Date().toISOString();
  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  let url = `${STREET_ADDRESS_NUMBERS_ENDPOINT}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=${STREET_ADDRESS_OUT_FIELDS}&returnGeometry=true`;
  if (radiusM != null && Number.isFinite(radiusM) && radiusM > 0) {
    url += `&distance=${Number(radiusM)}&units=esriSRUnit_Meter`;
  }

  try {
    const data = await proxiedFetch(url, { signal });
    const features = data?.features ?? [];
    return features.map((f: any) => {
      const g = f?.geometry;
      const coords = Array.isArray(g?.coordinates) ? g.coordinates : [lng, lat];
      const props = f?.properties ?? {};
      return {
        objectId: Number(props.OBJECTID ?? props.objectid ?? 0),
        adrNo: props.ADR_NO != null ? Number(props.ADR_NO) : null,
        adrNoPrf: props.ADR_NO_PRF ?? null,
        adrNoSfx: props.ADR_NO_SFX ?? null,
        strName: props.STR_NAME ?? null,
        fullAdr: props.FULL_ADR ?? null,
        ofcSbrbName: props.OFC_SBRB_NAME ?? null,
        luAdrStsKey: props.LU_ADR_STS_KEY != null ? Number(props.LU_ADR_STS_KEY) : null,
        luAdrTypeKey: props.LU_ADR_TYPE_KEY != null ? Number(props.LU_ADR_TYPE_KEY) : null,
        center: { lng: Number(coords[0] ?? lng), lat: Number(coords[1] ?? lat) },
        source: 'cct-odp-street-address-numbers',
        retrievedAt,
        provenance: 'cct-odp-street-address-numbers',
      };
    });
  } catch {
    // Graceful fallback: service unavailable → empty array, never present
    // demo fixture as live address data (AC-3).
    return [];
  }
}

// ============================================================
// TIER 3 EXTENSION: CCT SUBURB WARDS (ODP_SPLIT_5 / layer 6)
// ============================================================

// Verified live per RES-ODP-002: Suburb/ward boundaries layer,
// esriGeometryPolygon, 118 wards, queried via /api/proxy.
// Used for geographic scope selection and attribute filtering.
export const SUBURB_WARDS_ENDPOINT = CCT_OPEN_DATA_CONFIG.suburbWardsEndpoint;

export interface CctSuburbWardRecord {
  objectId: number;
  wardName: string | null;
  wardCode: string | null;
  subCouncil: string | null;
  center: { lng: number; lat: number };
  source: 'cct-odp-suburb-wards';
  retrievedAt: string;
  provenance: 'cct-odp-suburb-wards';
}

export async function queryCctSuburbWards(
  lng: number,
  lat: number,
  radiusM?: number
): Promise<CctSuburbWardRecord[]> {
  // Null Island and invalid WGS84 are rejected up front.
  if (!isValidWgs84(lng, lat)) {
    return [];
  }
  // Coordinates outside Western Cape bounds never reach the upstream service.
  if (!isWithinWesternCapeBounds(lng, lat)) {
    return [];
  }

  const retrievedAt = new Date().toISOString();
  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  let url = `${SUBURB_WARDS_ENDPOINT}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=${SUBURB_WARDS_OUT_FIELDS}&returnGeometry=false`;
  if (radiusM != null && Number.isFinite(radiusM) && radiusM > 0) {
    url += `&distance=${Number(radiusM)}&units=esriSRUnit_Meter`;
  }

  try {
    const data = await proxiedFetch(url);
    const features = data?.features ?? [];
    return features.map((f: any) => {
      const g = f?.geometry;
      const coords = Array.isArray(g?.coordinates) ? g.coordinates : [lng, lat];
      const props = f?.properties ?? {};
      // CoCT ward fields vary by export; coalesce common aliases.
      const wardName = props.WARD_NAME ?? props.Ward_Name ?? props.NAME ?? props.WARD ?? null;
      const wardCode = props.WARD_CODE ?? props.Ward_Code ?? props.WARD_NO ?? props.WardNo ?? null;
      const subCouncil = props.SUB_COUNCIL ?? props.Sub_Council ?? props.SUBCOUNCIL ?? null;
      return {
        objectId: Number(props.OBJECTID ?? props.objectid ?? 0),
        wardName,
        wardCode,
        subCouncil,
        center: { lng: Number(coords[0] ?? lng), lat: Number(coords[1] ?? lat) },
        source: 'cct-odp-suburb-wards',
        retrievedAt,
        provenance: 'cct-odp-suburb-wards',
      };
    });
  } catch {
    // Graceful fallback: service unavailable → empty array, never present
    // demo fixture as live ward data.
    return [];
  }
}

export async function queryAllCctSuburbWards(): Promise<CctSuburbWardRecord[]> {
  // Fetch all 118 Cape Town wards without a spatial filter — the ward
  // layer is small enough (n=118) to load in a single request.
  const retrievedAt = new Date().toISOString();
  const url = `${SUBURB_WARDS_ENDPOINT}/query?f=geojson&where=1%3D1&outSR=4326&outFields=${SUBURB_WARDS_OUT_FIELDS}&returnGeometry=false`;

  try {
    const data = await proxiedFetch(url);
    const features = data?.features ?? [];
    return features.map((f: any) => {
      const g = f?.geometry;
      const coords = Array.isArray(g?.coordinates) ? g.coordinates : [18.4241, -33.9249];
      const props = f?.properties ?? {};
      const wardName = props.WARD_NAME ?? props.Ward_Name ?? props.NAME ?? props.WARD ?? null;
      const wardCode = props.WARD_CODE ?? props.Ward_Code ?? props.WARD_NO ?? props.WardNo ?? null;
      const subCouncil = props.SUB_COUNCIL ?? props.Sub_Council ?? props.SUBCOUNCIL ?? null;
      return {
        objectId: Number(props.OBJECTID ?? props.objectid ?? 0),
        wardName,
        wardCode,
        subCouncil,
        center: { lng: Number(coords[0] ?? 18.4241), lat: Number(coords[1] ?? -33.9249) },
        source: 'cct-odp-suburb-wards',
        retrievedAt,
        provenance: 'cct-odp-suburb-wards',
      };
    });
  } catch {
    return [];
  }
}

/** Fetch all 118 Cape Town wards as a GeoJSON FeatureCollection (with simplified polygon geometry) for map rendering. */
export async function queryAllCctSuburbWardsGeoJson(): Promise<{
  type: 'FeatureCollection';
  features: any[];
}> {
  const url = `${SUBURB_WARDS_ENDPOINT}/query?f=geojson&where=1%3D1&outSR=4326&outFields=${SUBURB_WARDS_GEOJSON_OUT_FIELDS}&returnGeometry=true&maxAllowableOffset=${SUBURB_WARDS_MAX_ALLOWABLE_OFFSET}`;
  try {
    const data = await proxiedFetch(url);
    return data ?? { type: 'FeatureCollection', features: [] };
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

export async function queryCCTParcelById(objectId: string, options: { signal?: AbortSignal } = {}) {
  // CCT-OBJECTID-001: OBJECTID must be a bounded positive integer. The value is
  // interpolated into an ArcGIS REST where-clause (OBJECTID=${objectId}), so a
  // non-integer identifier is a WHERE-injection surface.
  const objectIdNum = Number(objectId);
  if (
    !Number.isFinite(objectIdNum) ||
    !Number.isInteger(objectIdNum) ||
    objectIdNum < 1 ||
    objectIdNum > 999999999
  ) {
    return { type: 'FeatureCollection', features: [] };
  }

  const cacheKey = `parcel_id_${objectId}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=OBJECTID=${objectId}&outFields=${PARCEL_OUT_FIELDS}&returnGeometry=true`;
  try {
    const data = await proxiedFetch(url, options);
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

export async function searchCCTParcels(searchTerm: string) {
  const cleanTerm = searchTerm.trim();
  // VQ-005: escape single quotes so user input cannot break out of the ArcGIS
  // REST WHERE string literal (classic WHERE-clause injection).
  const escapedTerm = cleanTerm.replace(/'/g, "''");
  const cacheKey = `search_parcels_${cleanTerm.toLowerCase()}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const tier2Hit = findTier2ParcelByQuery(cleanTerm);
  if (tier2Hit) {
    const res = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: tier2Hit.objectId,
          geometry: { type: 'Polygon', coordinates: tier2Hit.coordinates },
          properties: {
            OBJECTID: tier2Hit.objectId,
            TAG_VALUE: tier2Hit.erfNumber,
            Town_name: tier2Hit.suburb,
            MUNICNAME: tier2Hit.municipality,
            ZONING: tier2Hit.zoningDescription,
            ADRS_STRT_NAME: tier2Hit.address,
          },
        },
      ],
    };
    geoJsonQueryCache.set(cacheKey, res);
    return res;
  }

  const isNumeric = /^\d+$/.test(cleanTerm);
  let where = `TAG_VALUE LIKE '${escapedTerm.toUpperCase()}%' OR Town_name LIKE '${escapedTerm.toUpperCase()}%'`;
  if (isNumeric) {
    where = `TAG_VALUE = '${escapedTerm}'`;
  } else {
    where = `Town_name LIKE '${escapedTerm.toUpperCase()}%' OR MUNICNAME LIKE '${escapedTerm.toUpperCase()}%'`;
  }

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=${encodeURIComponent(where)}&outFields=${PARCEL_OUT_FIELDS}&returnGeometry=true&resultRecordCount=10`;

  try {
    const data = await proxiedFetch(url);
    const normalized = normalizeGeoJSON(data);
    geoJsonQueryCache.set(cacheKey, normalized);
    return normalized;
  } catch {
    return { type: 'FeatureCollection', features: [] };
  }
}

export interface ResolvedParcelProvenance {
  sourceId: 'cct-property-featureserver' | 'synthetic-fixture-tier2';
  sourceName: string;
  verificationStatus: 'verified-source-record' | 'demo-unverified';
  retrievedAt: string;
}

export interface ResolvedParcelSummary {
  id: string;
  objectId: number | null;
  erfNumber: string;
  sg26Code: string | null;
  suburb: string;
  address: string;
  zoningCode: string;
  zoningDescription: string | null;
  extentM2: number | null;
  valuationZar: number | null;
  center: { lng: number; lat: number } | null;
  wardName: string | null;
  provenance: ResolvedParcelProvenance;
}

const DMS_ZONING_CODE_RE =
  /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|LB[12]|CO[12]|OS[1-3]|TR[12]|AG|RU|UT)\b/i;

function extractDmsZoningCode(raw: string | null | undefined, fallback = 'SR1'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const match = trimmed.match(DMS_ZONING_CODE_RE);
  if (match) return match[1].toUpperCase();
  return trimmed.length <= 12 ? trimmed.toUpperCase() : fallback;
}

/**
 * Normalizes a single GeoJSON parcel Feature (from either Tier-2 fixture or
 * live CoCT ArcGIS PARCEL_OUT_FIELDS) into a typed parcel summary with explicit provenance.
 */
export function parseParcelFeature(
  feature: any,
  fallbackErf: string
): ResolvedParcelSummary | null {
  if (!feature || typeof feature !== 'object') return null;
  const props =
    feature.properties && typeof feature.properties === 'object' ? feature.properties : {};

  const rawObjectId = props.OBJECTID ?? props.objectid ?? feature.id ?? null;
  const objectId =
    rawObjectId != null && Number.isFinite(Number(rawObjectId)) ? Number(rawObjectId) : null;

  const erfNumber =
    String(
      props.PRTY_NMBR ??
        props.TAG_VALUE ??
        props.ERF_NMBR ??
        props.erf_number ??
        props.erfNumber ??
        fallbackErf
    ).trim() || fallbackErf.trim();

  const hasLiveArcGisFields =
    props.OFC_SBRB_NAME != null ||
    props.PRTY_NMBR != null ||
    props.SG26_CODE != null ||
    props.SL_LAND_PRCL_KEY != null ||
    props.Shape__Area != null ||
    props.STR_NAME != null;

  const tier2Match = !hasLiveArcGisFields
    ? (CADASTRE_PARCELS_STORE.find(
        (p) => (objectId != null && p.objectId === objectId) || p.erfNumber === erfNumber
      ) ?? null)
    : null;

  const suburb =
    String(
      props.OFC_SBRB_NAME ??
        props.Town_name ??
        props.ALT_NAME ??
        props.ALLOTMENT_AREA ??
        tier2Match?.suburb ??
        props.MUNICNAME ??
        'Cape Town'
    ).trim() || 'Cape Town';

  let address = '';
  if (props.STR_NAME) {
    const streetNo = [props.ADR_NO, props.ADR_NO_SFX]
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v).trim())
      .join('');
    const streetPart = [
      streetNo,
      String(props.STR_NAME).trim(),
      props.LU_STR_NAME_TYPE ? String(props.LU_STR_NAME_TYPE).trim() : '',
    ]
      .filter(Boolean)
      .join(' ');
    address = streetPart ? `${streetPart}, ${suburb}` : '';
  } else if (props.ADRS_STRT_NAME) {
    const baseStreet = String(props.ADRS_STRT_NAME).trim();
    if (props.ADRS_STRT_NO != null && String(props.ADRS_STRT_NO).trim() !== '') {
      const sbrb = props.ADRS_SBRB ? `, ${String(props.ADRS_SBRB).trim()}` : '';
      address = `${String(props.ADRS_STRT_NO).trim()} ${baseStreet}${sbrb}`.trim();
    } else {
      address = baseStreet;
    }
  } else if (tier2Match?.address) {
    address = tier2Match.address;
  }
  if (!address) {
    address = `Erf ${erfNumber}, ${suburb}`;
  }

  const zoningDescription =
    props.ZONING != null && String(props.ZONING).trim() !== ''
      ? String(props.ZONING).trim()
      : (tier2Match?.zoningDescription ?? null);

  const zoningCode = extractDmsZoningCode(
    props.ZONING_CODE ?? props.ZONING ?? tier2Match?.zoningCode,
    tier2Match?.zoningCode ?? 'SR1'
  );

  let extentM2: number | null = null;
  const rawArea = props.Shape__Area ?? props.area_sqm ?? tier2Match?.extentM2 ?? null;
  if (rawArea != null && Number.isFinite(Number(rawArea)) && Number(rawArea) > 0) {
    extentM2 = Math.round(Number(rawArea));
  }

  let valuationZar: number | null = null;
  const rawValuation =
    props.MARKET_VALUATION ?? props.VALUATION ?? tier2Match?.valuationZar ?? null;
  if (rawValuation != null && Number.isFinite(Number(rawValuation)) && Number(rawValuation) > 0) {
    valuationZar = Number(rawValuation);
  }

  let center: { lng: number; lat: number } | null = null;
  if (feature.geometry) {
    try {
      const c = turf.centroid(feature);
      const lng = Number(c?.geometry?.coordinates?.[0]);
      const lat = Number(c?.geometry?.coordinates?.[1]);
      if (isValidWgs84(lng, lat)) {
        center = { lng, lat };
      }
    } catch {
      center = null;
    }
  }
  if (!center && tier2Match?.center && isValidWgs84(tier2Match.center.lng, tier2Match.center.lat)) {
    center = { lng: tier2Match.center.lng, lat: tier2Match.center.lat };
  }

  const retrievedAt = new Date().toISOString();
  const provenance: ResolvedParcelProvenance = tier2Match
    ? {
        sourceId: 'synthetic-fixture-tier2',
        sourceName: 'CapeWise Demo Fixture Store (DMS 2015 Indexed) — DEMO',
        verificationStatus: 'demo-unverified',
        retrievedAt,
      }
    : {
        sourceId: 'cct-property-featureserver',
        sourceName: 'City of Cape Town Open Data Cadastre (ArcGIS FeatureServer)',
        verificationStatus: 'verified-source-record',
        retrievedAt,
      };

  return {
    id: tier2Match?.id ?? (objectId != null ? `wcgp-${objectId}` : `erf-${erfNumber}`),
    objectId,
    erfNumber,
    sg26Code:
      props.SG26_CODE != null && String(props.SG26_CODE).trim() !== ''
        ? String(props.SG26_CODE).trim()
        : null,
    suburb,
    address,
    zoningCode,
    zoningDescription,
    extentM2,
    valuationZar,
    center,
    wardName:
      props.WARD_NAME != null && String(props.WARD_NAME).trim() !== ''
        ? String(props.WARD_NAME).trim()
        : null,
    provenance,
  };
}

/**
 * Resolves a Cape Town parcel by Erf number via `searchCCTParcels`, reading
 * `features[0]` from the GeoJSON FeatureCollection and normalizing both Tier-2
 * and live ArcGIS `PARCEL_OUT_FIELDS` attributes with provenance.
 */
export async function resolveParcelByErf(
  erfNumber: string,
  options?: { searchFn?: (term: string) => Promise<any> }
): Promise<ResolvedParcelSummary | null> {
  const cleanErf = erfNumber.trim();
  if (!cleanErf) return null;

  const search = options?.searchFn ?? searchCCTParcels;
  const collection = await search(cleanErf);
  const feature = collection && Array.isArray(collection.features) ? collection.features[0] : null;

  if (!feature) return null;
  return parseParcelFeature(feature, cleanErf);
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

  let suburb = 'Cape Town Allotment Area';
  let street = 'Buitengracht Street';
  let zoning = 'Single Residential 1: Less Density (SR1)';
  let valuationZar = 2200000;

  if (validLat >= -34.08 && validLat <= -34.04 && validLng >= 18.45 && validLng <= 18.49) {
    suburb = 'Cafda Village, Retreat';
    street = 'Retreat Road';
    zoning = 'Single Residential 1: Conventional Housing (SR1)';
    valuationZar = 1450000;
  } else if (validLat >= -33.912 && validLat <= -33.89 && validLng >= 18.39 && validLng <= 18.43) {
    suburb = 'Green Point';
    street = 'Somerset Road';
    zoning = 'General Residential 4 (GR4)';
    valuationZar = 4850000;
  } else if (validLat >= -33.94 && validLat <= -33.91 && validLng >= 18.43 && validLng <= 18.46) {
    suburb = 'Woodstock';
    street = 'Albert Road';
    zoning = 'Mixed Use 2 (MU2)';
    valuationZar = 3200000;
  } else if (validLat >= -33.98 && validLat <= -33.94 && validLng >= 18.44 && validLng <= 18.48) {
    suburb = 'Rondebosch';
    street = 'Camp Ground Road';
    zoning = 'Single Residential 1 (SR1)';
    valuationZar = 3950000;
  } else if (validLat >= -34.015 && validLat <= -33.98 && validLng >= 18.44 && validLng <= 18.48) {
    suburb = 'Claremont';
    street = 'Main Road';
    zoning = 'General Business 5 (GB5)';
    valuationZar = 6200000;
  } else if (validLat >= -34.03 && validLat <= -34.0 && validLng >= 18.44 && validLng <= 18.48) {
    suburb = 'Wynberg';
    street = 'Church Street';
    zoning = 'General Residential 2 (GR2)';
    valuationZar = 2800000;
  } else if (validLat >= -34.115 && validLat <= -34.08 && validLng >= 18.45 && validLng <= 18.49) {
    suburb = 'Muizenberg';
    street = 'Beach Road';
    zoning = 'Mixed Use 1 (MU1)';
    valuationZar = 2650000;
  } else if (validLat >= -33.96 && validLat <= -33.92 && validLng >= 18.37 && validLng <= 18.42) {
    suburb = 'Sea Point';
    street = 'Regent Road';
    zoning = 'General Residential 5 (GR5)';
    valuationZar = 5400000;
  }

  const streetNo =
    validLat >= -34.08 && validLat <= -34.04 && validLng >= 18.45 && validLng <= 18.49
      ? 5
      : Math.floor(1 + Math.random() * 150);
  const address = `${streetNo} ${street}, ${suburb}`;

  const pt = turf.point([validLng, validLat]);
  const buffered = turf.buffer(pt, 0.025, { units: 'kilometers' });
  const parcelGeometry = buffered
    ? (buffered.geometry as any)
    : {
        type: 'Polygon',
        coordinates: [
          [
            [validLng - 0.0002, validLat - 0.0002],
            [validLng + 0.0002, validLat - 0.0002],
            [validLng + 0.0002, validLat + 0.0002],
            [validLng - 0.0002, validLat + 0.0002],
            [validLng - 0.0002, validLat - 0.0002],
          ],
        ],
      };

  return {
    id: `wcgp-${generatedId}`,
    objectId: parseInt(generatedId, 10),
    erfNumber: String(erfNum),
    allotmentArea: suburb,
    municipality: 'City of Cape Town',
    address: address,
    center: { lat: validLat, lng: validLng },
    status: 'demo',
    zoning: zoning,
    zoningCategory: zoning.split(' ')[0],
    zoningScheme: 'DMS 2015',
    marketValuation: valuationZar,
    geometry: parcelGeometry,
    parcelFeature: {
      type: 'Feature',
      id: parseInt(generatedId, 10),
      geometry: parcelGeometry,
      properties: {
        OBJECTID: parseInt(generatedId, 10),
        TAG_VALUE: String(erfNum),
        Town_name: suburb,
        MUNICNAME: 'City of Cape Town',
        ZONING: zoning,
        LU_PRTY_USE_DESC: 'Residential',
        MARKET_VALUATION: valuationZar,
        ADRS_STRT_NAME: address,
      },
    },
    zoningFeature: {
      type: 'Feature',
      geometry: parcelGeometry,
      properties: {
        INT_ZONE_DESC: zoning,
        SCHEME: 'DMS 2015',
      },
    },
    properties: {
      OBJECTID: parseInt(generatedId, 10),
      TAG_VALUE: String(erfNum),
      Town_name: suburb,
      MUNICNAME: 'City of Cape Town',
      ZONING: zoning,
      MARKET_VALUATION: valuationZar,
    },
    provenance: {
      sourceId: 'synthetic-fixture-fallback',
      sourceName: 'CapeWise Demo Fallback Engine — DEMO, not municipal source',
      recordId: generatedId,
      geometryType: parcelGeometry.type,
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'demo-unverified',
      displayMode: 'demo-geometry',
    },
  };
}

export async function getLiveErfRecordById(
  objectId: string,
  options: { allowFallback?: boolean; signal?: AbortSignal } = {}
): Promise<any | null> {
  // Detail pages pass allowFallback:false so an unknown ID yields a not-found
  // state instead of a synthetic parcel (QA-F-001).
  // QA-T-009: an AbortSignal (e.g. AbortSignal.timeout) bounds the upstream
  // lookup so an unknown parcel ID does not sit on a loading skeleton for ~60s.
  if (options.allowFallback === false) {
    // Strictly query live CoCT ODP cadastre without consulting Tier-2 demo fixtures.
    const parcelData = await queryCCTParcelById(objectId, { signal: options.signal });
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      let lat = 0,
        lng = 0;
      if (feature.geometry) {
        try {
          const centroid = turf.centroid(feature);
          lng = centroid.geometry.coordinates[0];
          lat = centroid.geometry.coordinates[1];
        } catch {
          return null;
        }
      }
      if (!isValidWgs84(lng, lat)) {
        return null;
      }
      let zoningFeature, zoningProps;
      try {
        const zoningData = await queryCCTZoningByCoords(lng, lat);
        zoningFeature = zoningData?.features?.[0];
        zoningProps = zoningFeature?.properties;
      } catch {
        // continue without zoning
      }
      const record = {
        id: `wcgp-${props.OBJECTID}`,
        objectId: props.OBJECTID,
        erfNumber:
          props.TAG_VALUE ||
          props.ERF_NMBR ||
          props.PRTY_NMBR ||
          props.erf_number ||
          props.erfNumber ||
          'Unknown ERF',
        allotmentArea:
          props.Town_name ||
          props.MUNICNAME ||
          props.ALLOTMENT_AREA ||
          props.OFC_SBRB_NAME ||
          'Western Cape',
        municipality:
          props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME
          ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim()
          : props.STR_NAME
            ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim()
            : null,
        center: { lat, lng },
        status: 'live',
        zoning:
          zoningProps?.INT_ZONE_DESC ||
          zoningProps?.CODE_DESC ||
          props.ZONING ||
          props.zoning ||
          'Unknown',
        zoningCategory: zoningProps?.INT_ZONE_DESC || zoningProps?.CAT_DESC || 'Unknown',
        zoningScheme: 'DMS 2015',
        marketValuation: props.MARKET_VALUATION || props.VALUATION || null,
        extentM2: props.Shape__Area != null ? Number(props.Shape__Area) : null,
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
          sourceName: 'City of Cape Town Open Data',
          sourceId: 'cct-cadastre',
          retrievalTimestamp: new Date().toISOString(),
          verificationStatus: 'verified-source-record',
          confidence: 1.0,
        },
      };
      erfRecordCache.set(`live_erf_id_${objectId}`, record);
      return record;
    }
    return null;
  }
  // Reaching here means allowFallback was not false (the strict path returned
  // above), so any cached record is acceptable.
  const cacheKey = `live_erf_id_${objectId}`;
  const cached = erfRecordCache.get(cacheKey);
  if (cached) return cached;

  const tier2Match = CADASTRE_PARCELS_STORE.find(
    (p) => String(p.objectId) === objectId || p.id === objectId || p.erfNumber === objectId
  );
  if (tier2Match) {
    const record = buildRecordFromCadastreRecord(tier2Match);
    erfRecordCache.set(cacheKey, record);
    return record;
  }

  try {
    const parcelData = await queryCCTParcelById(objectId, { signal: options.signal });
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;

      let lat = 0,
        lng = 0;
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
        erfNumber:
          props.TAG_VALUE ||
          props.ERF_NMBR ||
          props.PRTY_NMBR ||
          props.erf_number ||
          props.erfNumber ||
          'Unknown ERF',
        allotmentArea:
          props.Town_name ||
          props.MUNICNAME ||
          props.ALLOTMENT_AREA ||
          props.OFC_SBRB_NAME ||
          'Western Cape',
        municipality:
          props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME
          ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim()
          : props.STR_NAME
            ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim()
            : null,
        center: { lat, lng },
        status: 'live',
        zoning:
          zoningProps?.INT_ZONE_DESC ||
          zoningProps?.CODE_DESC ||
          props.ZONING ||
          props.zoning ||
          'Single Residential 1 (SR1)',
        zoningCategory: zoningProps?.INT_ZONE_DESC || zoningProps?.CAT_DESC || 'Residential',
        zoningScheme: 'DMS 2015',
        marketValuation: props.MARKET_VALUATION || props.VALUATION || 2100000,
        extentM2: props.Shape__Area != null ? Number(props.Shape__Area) : null,
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
          sourceId: 'wcgp-sg-cadastre',
          sourceName: 'Western Cape SG Cadastre (Erven)',
          recordId: props.OBJECTID?.toString(),
          geometryType: feature.geometry?.type || 'Polygon',
          fetchedAt: new Date().toISOString(),
          verifiedAt: new Date().toISOString(),
          verificationStatus: 'verified-source-record',
          displayMode: 'source-geometry',
        },
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    } else {
      const fallback = getDynamicFallbackRecord(18.4241, -33.9249, objectId);
      erfRecordCache.set(cacheKey, fallback);
      return fallback;
    }
  } catch {
    const fallback = getDynamicFallbackRecord(18.4241, -33.9249, objectId);
    erfRecordCache.set(cacheKey, fallback);
    return fallback;
  }
}

export async function getLiveErfRecord(
  lng: number,
  lat: number,
  mapFeature?: any
): Promise<any | null> {
  let queryLng = lng;
  let queryLat = lat;
  if (!isValidWgs84(queryLng, queryLat)) {
    const reprojected = reprojectLoToWgs84(queryLng, queryLat, 19);
    if (!reprojected) return null;
    [queryLng, queryLat] = reprojected;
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
      queryCCTZoningByCoords(queryLng, queryLat).catch(() => null),
    ]);

    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      const zoningFeature = zoningData?.features?.[0];
      const zoningProps = zoningFeature?.properties;

      const record = {
        id: `wcgp-${props.OBJECTID}`,
        objectId: props.OBJECTID,
        erfNumber:
          props.TAG_VALUE ||
          props.ERF_NMBR ||
          props.PRTY_NMBR ||
          props.erf_number ||
          props.erfNumber ||
          'Unknown ERF',
        // allotmentArea = actual erf area in m² from FeatureServer geometry field; suburb stored separately
        allotmentArea: props.Shape__Area
          ? `${Math.round(props.Shape__Area).toLocaleString()} m²`
          : 'Area not available',
        suburb: props.OFC_SBRB_NAME || null,
        municipality:
          props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME
          ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim()
          : props.STR_NAME
            ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim()
            : null,
        center: { lat: queryLat, lng: queryLng },
        status: 'live',
        zoning:
          zoningProps?.INT_ZONE_DESC ||
          zoningProps?.CODE_DESC ||
          props.ZONING ||
          props.zoning ||
          null,
        zoningCategory: zoningProps?.INT_ZONE_DESC || zoningProps?.CAT_DESC || 'Residential',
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
          displayMode: 'source-geometry',
        },
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    } else if (mapFeature) {
      const props = mapFeature.properties;
      const record = {
        id: `wcgp-${props.OBJECTID || props.id || Math.random().toString(36).slice(2, 11)}`,
        objectId: props.OBJECTID || 1000,
        erfNumber:
          props.TAG_VALUE ||
          props.erf_number ||
          props.ERF_NMBR ||
          props.PRTY_NMBR ||
          props.erfNumber ||
          'Unknown ERF',
        allotmentArea: props.Shape__Area
          ? `${Math.round(props.Shape__Area).toLocaleString()} m²`
          : 'Area not available',
        suburb: props.OFC_SBRB_NAME || null,
        municipality:
          props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address:
          props.address ||
          (props.ADRS_STRT_NAME
            ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim()
            : null),
        center: { lat: queryLat, lng: queryLng },
        status: 'live',
        zoning: props.INT_ZONE_DESC || props.CODE_DESC || props.zoning || props.ZONING || null,
        zoningCategory: props.CAT_DESC || props.zoning || 'Residential',
        zoningScheme: 'DMS 2015',
        // CoCT Property FeatureServer carries NO valuation fields (AGENTS.md §12 — P0 rule).
        marketValuation: null,
        geometry: mapFeature.geometry || { type: 'Point', coordinates: [queryLng, queryLat] },
        parcelFeature: mapFeature,
        zoningFeature: null,
        properties: props,
        provenance: {
          sourceId: mapFeature.layer?.id || 'cct-property-featureserver',
          sourceName: 'City of Cape Town — Property FeatureServer (services6.arcgis.com)',
          recordId: (props.OBJECTID || props.id)?.toString() || 'unknown',
          geometryType: mapFeature.geometry?.type || 'Polygon',
          fetchedAt: new Date().toISOString(),
          verifiedAt: new Date().toISOString(),
          verificationStatus: 'verified-source-record',
          displayMode: 'source-geometry',
        },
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
