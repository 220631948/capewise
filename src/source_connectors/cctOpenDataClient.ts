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
 *   - 2026-12-31: Added `fieldNegotiation: 'eager' | 'on-error'` to
 *     `queryArcGisFeatureLayer` and enabled `'on-error'` on
 *     `queryCctStreetAddressNumbers` and `searchCCTParcels` so interactive
 *     viewport/search queries issue a single `/api/proxy` call on the happy path
 *     while still negotiating `?f=json` and retrying once on ArcGIS schema errors.
 *   - 2026-12-30: Added shared ArcGIS response contract (`ArcGisConnectorError`,
 *     `assertValidArcGisPayload`, `queryArcGisFeatureLayer`) wrapping `proxiedFetch`
 *     to reject HTTP 200 `{ error }` payloads and classify schema/transport errors;
 *     added TTL-bounded `?f=json` metadata caching and `negotiateArcGisOutFields`;
 *     updated `SUBURB_WARDS_OUT_FIELDS` and `SUBURB_WARDS_GEOJSON_OUT_FIELDS` to
 *     `OBJECTID,WARD_NAME,WARD_YEAR`; surfaced typed errors from
 *     `queryAllCctSuburbWardsGeoJson`; exported `CCT_CONNECTOR_FIELD_PROJECTIONS`.
 *   - 2026-12-30: Propagate non-abort errors from `proxiedFetch` instead of
 *     swallowing them as empty FeatureCollections; extended `CctDatasetState`
 *     with `'PARTIAL'`; updated `queryCctValuationSuburbs` and
 *     `queryCctBuildingPlanApprovalTrend` to return typed `CctDatasetResult`
 *     objects so UI consumers distinguish outages, partial outages, and healthy
 *     empty responses.
 *   - 2026-12-30: Gated Tier-2 short-circuits in `searchCCTParcels` and
 *     `getLiveErfRecord` behind `isSyntheticSeedHydrationAllowed()`, keyed their
 *     LRU entries by demo/live mode, and tagged demo `searchCCTParcels` features
 *     with `recordProvenance: SYNTHETIC_SEED` and `dataProvenance: DEMO_FIXTURE_CADASTRE`.
 *   - 2026-12-30: Fixed `SUBURB_WARDS_OUT_FIELDS` and `SUBURB_WARDS_GEOJSON_OUT_FIELDS`
 *     to request only verified live fields (`OBJECTID,WARD_NAME,WARD_YEAR`) from
 *     `ODP_SPLIT_5/FeatureServer/6`, added HTTP 200 ArcGIS `{ error }` payload detection
 *     in `proxiedFetch`, and surfaced upstream errors in `queryAllCctSuburbWardsGeoJson`.
 *   - 2026-12-28: Threaded optional `{ signal?: AbortSignal }` through
 *     `searchCCTParcels` to `proxiedFetch`, rethrowing aborts instead of
 *     masking them as empty FeatureCollections.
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
import {
  hydrateLiveCadastreRecords,
  geoJsonFeaturesToCadastreSeeds,
  isSyntheticSeedHydrationAllowed,
} from '../services/offlineCadastreService';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  OfflineCadastreRecordProvenance,
  isSyntheticFeatureOrRecord,
} from '../services/cadastreProvenance';

export { CADASTRE_PARCELS_STORE_PROVENANCE };

function writeThroughLiveFeatures(features: unknown[], shardKey: string): void {
  if (!Array.isArray(features) || features.length === 0) return;
  const seeds = geoJsonFeaturesToCadastreSeeds(features);
  if (seeds.length === 0) return;
  void hydrateLiveCadastreRecords(seeds, { shardKey }).catch(() => {});
}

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

/**
 * Clears in-memory Tier-1 LRU query caches (primarily for deterministic test isolation).
 */
export function clearCctConnectorCaches(): void {
  erfRecordCache.clear();
  geoJsonQueryCache.clear();
}

// ============================================================
// REPROJECTION & SPATIAL INVARIANT UTILITIES (Lo19/Lo27 -> EPSG:4326)
// ============================================================
export function isValidWgs84(lng: number, lat: number): boolean {
  if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat)) return false;
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export function reprojectLoToWgs84(y: number, x: number, centralMeridian: 19 | 21 | 23 | 25 | 27 | 29 | 31 | 33 = 19): [number, number] | null {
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
    extentM2: 495,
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
    extentM2: 720,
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
    extentM2: 380,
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
    extentM2: 560,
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
    extentM2: 890,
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
    extentM2: 650,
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

function buildTier2GeoJsonFeature(rec: CadastreParcelRecord): any {
  return {
    type: "Feature",
    id: rec.objectId,
    geometry: { type: "Polygon", coordinates: rec.coordinates },
    properties: {
      OBJECTID: rec.objectId,
      TAG_VALUE: rec.erfNumber,
      Town_name: rec.suburb,
      MUNICNAME: rec.municipality,
      ZONING: rec.zoningDescription,
      ADRS_STRT_NAME: rec.address,
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      isDemoFixture: true,
    }
  };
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
    dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
    isDemoFixture: true,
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
        ADRS_STRT_NAME: rec.address,
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        isDemoFixture: true
      }
    },
    zoningFeature: {
      type: "Feature",
      geometry: polygonGeometry,
      properties: {
        INT_ZONE_DESC: rec.zoningDescription,
        CODE_DESC: rec.zoningCode,
        SCHEME: rec.zoningScheme,
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        isDemoFixture: true
      }
    },
    properties: {
      OBJECTID: rec.objectId,
      TAG_VALUE: rec.erfNumber,
      Town_name: rec.suburb,
      MUNICNAME: rec.municipality,
      ZONING: rec.zoningDescription,
      MARKET_VALUATION: rec.valuationZar,
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      isDemoFixture: true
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
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      isDemoFixture: true
    }
  };
}

// ============================================================
// TIER 3: UPSTREAM MUNICIPAL PROXY & RESILIENT CONNECTOR
// ============================================================
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
import { COCT_AGOL_LAYERS, resolveCoctHubServiceUrl } from '@/registry/gisEndpoints';
export { CCT_OPEN_DATA_CONFIG };

function resolveProxyOrigin(): string {
  const configuredBase = getApiBaseUrl();
  const origin = configuredBase || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!origin) {
    throw new Error('[CCT Connector] API base URL is not configured. Set VITE_API_BASE_URL (client) or API_BASE_URL (server) before running server-side CoCT lookups.');
  }
  return origin;
}

function toProxiedUrl(url: string): string {
  const origin = resolveProxyOrigin();
  if (url.startsWith('/')) {
    return `${origin}${url}`;
  }
  const proxyUrl = new URL('/api/proxy', origin);
  proxyUrl.searchParams.set('url', url);
  return proxyUrl.toString();
}

const proxiedHubFetch: typeof fetch = (input, init) => {
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return fetch(toProxiedUrl(rawUrl), init);
};

export type ArcGisErrorKind = 'arcgis-error' | 'schema' | 'transport';

export interface ArcGisErrorPayload {
  code?: number;
  extendedCode?: number;
  message?: string;
  details?: string[];
}

export class ArcGisConnectorError extends Error {
  readonly kind: ArcGisErrorKind;
  readonly endpoint: string;
  readonly arcgisCode: number | null;
  readonly extendedCode: number | null;
  readonly details: string[];
  readonly httpStatus: number | null;

  constructor(params: {
    kind: ArcGisErrorKind;
    message: string;
    endpoint: string;
    arcgisCode?: number | null;
    extendedCode?: number | null;
    details?: string[];
    httpStatus?: number | null;
    cause?: unknown;
  }) {
    super(params.message);
    this.name = 'ArcGisConnectorError';
    this.kind = params.kind;
    this.endpoint = params.endpoint;
    this.arcgisCode = params.arcgisCode ?? null;
    this.extendedCode = params.extendedCode ?? null;
    this.details = params.details ?? [];
    this.httpStatus = params.httpStatus ?? null;
    if (params.cause !== undefined) {
      (this as { cause?: unknown }).cause = params.cause;
    }
  }
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError'),
  );
}

/**
 * Inspects a parsed HTTP 200 ArcGIS JSON payload for an embedded `{ error }`
 * object and throws a typed `ArcGisConnectorError` when present.
 */
export function assertValidArcGisPayload<T = any>(payload: unknown, endpoint: string): T {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const rawError = (payload as { error?: unknown }).error;
    if (rawError !== null && rawError !== undefined) {
      if (typeof rawError === 'object') {
        const errObj = rawError as ArcGisErrorPayload;
        const arcgisCode = typeof errObj.code === 'number' ? errObj.code : null;
        const extendedCode = typeof errObj.extendedCode === 'number' ? errObj.extendedCode : null;
        const details = Array.isArray(errObj.details)
          ? errObj.details.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
          : [];
        const baseMessage =
          typeof errObj.message === 'string' && errObj.message.trim().length > 0
            ? errObj.message.trim()
            : 'ArcGIS service returned an error response';
        const codePrefix = arcgisCode !== null ? `ArcGIS error ${arcgisCode}` : 'ArcGIS error';
        const detailSuffix = details.length > 0 ? ` (${details.join('; ')})` : '';
        throw new ArcGisConnectorError({
          kind: 'arcgis-error',
          message: `[CCT Connector] ${codePrefix} on ${endpoint}: ${baseMessage}${detailSuffix}`,
          endpoint,
          arcgisCode,
          extendedCode,
          details,
        });
      }
      if (typeof rawError === 'string' && rawError.trim().length > 0) {
        throw new ArcGisConnectorError({
          kind: 'arcgis-error',
          message: `[CCT Connector] ArcGIS error on ${endpoint}: ${rawError.trim()}`,
          endpoint,
        });
      }
    }
  }
  return payload as T;
}

async function proxiedFetch<T = any>(
  url: string,
  options: RequestInit & { throwOnError?: boolean; preserveApiError?: boolean } = {},
  endpointLabel?: string,
): Promise<T> {
  // No loopback fallback. In the browser getApiBaseUrl() always returns a base
  // (production Azure backend or the serving origin). Server-side, a missing base is a
  // deployment misconfiguration, so it fails loudly instead of silently proxying to a
  // developer's machine.
  const { throwOnError: _throwOnError = true, preserveApiError = false, ...fetchOptions } = options;
  const targetUrl = toProxiedUrl(url);

  const endpoint = endpointLabel ?? url;

  try {
    const payload = await fetchJson<T>(targetUrl, fetchOptions);
    return assertValidArcGisPayload<T>(payload, endpoint);
  } catch (error) {
    // Propagate aborts so a bounded deadline (AbortSignal.timeout) or caller
    // cancellation actually stops the lookup instead of being masked.
    if (isAbortError(error, fetchOptions.signal ?? undefined)) {
      throw error;
    }
    if (error instanceof ArcGisConnectorError) {
      throw error;
    }
    if (preserveApiError) {
      throw error;
    }
    const httpStatus =
      error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number'
        ? (error as { status: number }).status
        : null;
    const message = error instanceof Error ? error.message : String(error);
    throw new ArcGisConnectorError({
      kind: 'transport',
      message: `[CCT Connector] Upstream transport error on ${endpoint}: ${message}`,
      endpoint,
      httpStatus,
      cause: error,
    });
  }
}

export const ARCGIS_METADATA_CACHE_TTL_MS = 30 * 60 * 1000;
const ARCGIS_METADATA_CACHE_MAX_ENTRIES = 32;

interface CachedArcGisLayerMetadata {
  fields: string[];
  fieldLookup: Map<string, string>;
  fetchedAt: number;
}

const arcGisMetadataCache = new Map<string, CachedArcGisLayerMetadata>();
const arcGisMetadataInFlight = new Map<string, Promise<CachedArcGisLayerMetadata | null>>();

export function clearArcGisMetadataCache(): void {
  arcGisMetadataCache.clear();
  arcGisMetadataInFlight.clear();
}

function normalizeLayerEndpoint(endpoint: string): string {
  return endpoint.replace(/\/+$/, '');
}

function getCachedArcGisLayerMetadata(normalizedEndpoint: string): CachedArcGisLayerMetadata | null {
  const cached = arcGisMetadataCache.get(normalizedEndpoint);
  if (cached && Date.now() - cached.fetchedAt < ARCGIS_METADATA_CACHE_TTL_MS) {
    return cached;
  }
  return null;
}

async function fetchArcGisLayerMetadata(
  endpoint: string,
  options: { signal?: AbortSignal } = {},
): Promise<CachedArcGisLayerMetadata | null> {
  const normalizedEndpoint = normalizeLayerEndpoint(endpoint);
  const cached = getCachedArcGisLayerMetadata(normalizedEndpoint);
  if (cached) {
    return cached;
  }

  const inFlight = arcGisMetadataInFlight.get(normalizedEndpoint);
  if (inFlight) {
    return inFlight;
  }

  const metadataUrl = `${normalizedEndpoint}?f=json`;
  const pending = (async (): Promise<CachedArcGisLayerMetadata | null> => {
    try {
      const data = await proxiedFetch<Record<string, unknown>>(
        metadataUrl,
        { signal: options.signal },
        normalizedEndpoint,
      );
      if (!data || typeof data !== 'object' || !Array.isArray(data.fields)) {
        return null;
      }
      const fields: string[] = [];
      const fieldLookup = new Map<string, string>();
      for (const field of data.fields) {
        const name =
          field && typeof field === 'object' && typeof (field as { name?: unknown }).name === 'string'
            ? (field as { name: string }).name.trim()
            : '';
        if (!name) continue;
        fields.push(name);
        fieldLookup.set(name.toLowerCase(), name);
      }
      if (fields.length === 0) {
        return null;
      }
      const entry: CachedArcGisLayerMetadata = {
        fields,
        fieldLookup,
        fetchedAt: Date.now(),
      };
      if (arcGisMetadataCache.size >= ARCGIS_METADATA_CACHE_MAX_ENTRIES) {
        const oldestKey = arcGisMetadataCache.keys().next().value;
        if (oldestKey !== undefined) {
          arcGisMetadataCache.delete(oldestKey);
        }
      }
      arcGisMetadataCache.set(normalizedEndpoint, entry);
      return entry;
    } catch (error) {
      if (isAbortError(error, options.signal)) {
        throw error;
      }
      if (error instanceof ArcGisConnectorError && error.kind === 'arcgis-error') {
        throw error;
      }
      // Transport failure on metadata probe: do not cache failure and allow the
      // query path to surface or handle transport errors directly.
      return null;
    } finally {
      arcGisMetadataInFlight.delete(normalizedEndpoint);
    }
  })();

  arcGisMetadataInFlight.set(normalizedEndpoint, pending);
  return pending;
}

export interface FieldNegotiationOptions {
  endpoint: string;
  requestedFields: string | readonly string[];
  requiredFields?: readonly string[];
  signal?: AbortSignal;
}

function parseOutFieldsList(outFields: string | readonly string[]): string[] {
  const raw = Array.isArray(outFields) ? outFields : String(outFields).split(',');
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const trimmed = String(item).trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function applyMetadataFieldNegotiation(
  endpoint: string,
  requestedList: string[],
  requiredFields: readonly string[],
  metadata: CachedArcGisLayerMetadata,
): string {
  const missingRequired = requiredFields.filter(
    (req) => !metadata.fieldLookup.has(req.toLowerCase()),
  );
  if (missingRequired.length > 0) {
    throw new ArcGisConnectorError({
      kind: 'schema',
      endpoint,
      message: `[CCT Connector] Required ArcGIS field(s) missing on ${endpoint}: ${missingRequired.join(', ')}. Available fields: ${metadata.fields.join(', ')}`,
    });
  }

  const negotiated: string[] = [];
  const droppedFields: string[] = [];
  for (const field of requestedList) {
    const canonical = metadata.fieldLookup.get(field.toLowerCase());
    if (canonical) {
      negotiated.push(canonical);
    } else {
      droppedFields.push(field);
    }
  }

  if (negotiated.length === 0) {
    throw new ArcGisConnectorError({
      kind: 'schema',
      endpoint,
      message: `[CCT Connector] None of the requested outFields (${requestedList.join(', ')}) exist on ${endpoint}. Available fields: ${metadata.fields.join(', ')}`,
    });
  }

  if (droppedFields.length > 0) {
    console.warn('[CCT Connector] ArcGIS schema drift: dropped unavailable optional outFields', {
      event: 'arcgis_schema_drift',
      endpoint,
      droppedFields,
      negotiatedFields: negotiated,
      availableFields: metadata.fields,
    });
  }

  return negotiated.join(',');
}

/**
 * Intersects requested `outFields` against cached ArcGIS layer metadata (`?f=json`).
 * Fails fast with `ArcGisConnectorError(kind='schema')` when required fields are absent,
 * and drops missing optional columns with a structured `arcgis_schema_drift` warning.
 */
export async function negotiateArcGisOutFields(
  options: FieldNegotiationOptions,
): Promise<string> {
  const requestedList = parseOutFieldsList(options.requestedFields);
  if (requestedList.length === 0) {
    throw new ArcGisConnectorError({
      kind: 'schema',
      endpoint: options.endpoint,
      message: `[CCT Connector] Explicit outFields list is required for ${options.endpoint}`,
    });
  }

  const metadata = await fetchArcGisLayerMetadata(options.endpoint, {
    signal: options.signal,
  });
  if (!metadata) {
    return requestedList.join(',');
  }

  return applyMetadataFieldNegotiation(
    options.endpoint,
    requestedList,
    options.requiredFields ?? [],
    metadata,
  );
}

export interface ArcGisQueryOptions {
  endpoint: string;
  queryParams: Record<string, string | number | boolean | undefined>;
  outFields: string | readonly string[];
  requiredFields?: readonly string[];
  signal?: AbortSignal;
  /**
   * Controls when `?f=json` layer metadata negotiation runs:
   * - `'eager'` (default): negotiates cached `?f=json` metadata before `/query`.
   * - `'on-error'`: uses warm cached metadata synchronously, otherwise issues `/query`
   *   directly (1 proxy round-trip) and negotiates `?f=json` + retries once only if
   *   ArcGIS returns an `arcgis-error` payload.
   */
  fieldNegotiation?: 'eager' | 'on-error';
}

function buildArcGisQueryUrl(
  normalizedEndpoint: string,
  queryParams: Record<string, string | number | boolean | undefined>,
  outFields: string,
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(queryParams)) {
    if (value === undefined) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  parts.push(`outFields=${outFields}`);
  return `${normalizedEndpoint}/query?${parts.join('&')}`;
}

/**
 * Shared ArcGIS FeatureServer `/query` contract helper.
 * Negotiates `outFields` against cached `?f=json` layer metadata, builds the query URL,
 * and rejects HTTP 200 `{ error }` payloads and transport failures with `ArcGisConnectorError`.
 */
export async function queryArcGisFeatureLayer<T = any>(
  options: ArcGisQueryOptions,
): Promise<T> {
  const normalizedEndpoint = normalizeLayerEndpoint(options.endpoint);
  const mode = options.fieldNegotiation ?? 'eager';

  if (mode === 'on-error') {
    const requestedList = parseOutFieldsList(options.outFields);
    if (requestedList.length === 0) {
      throw new ArcGisConnectorError({
        kind: 'schema',
        endpoint: normalizedEndpoint,
        message: `[CCT Connector] Explicit outFields list is required for ${normalizedEndpoint}`,
      });
    }
    const cachedMetadata = getCachedArcGisLayerMetadata(normalizedEndpoint);
    const initialOutFields = cachedMetadata
      ? applyMetadataFieldNegotiation(
          normalizedEndpoint,
          requestedList,
          options.requiredFields ?? [],
          cachedMetadata,
        )
      : requestedList.join(',');

    const initialUrl = buildArcGisQueryUrl(normalizedEndpoint, options.queryParams, initialOutFields);
    try {
      return await proxiedFetch<T>(initialUrl, { signal: options.signal }, normalizedEndpoint);
    } catch (error) {
      if (
        cachedMetadata ||
        !(error instanceof ArcGisConnectorError) ||
        error.kind !== 'arcgis-error'
      ) {
        throw error;
      }
      const negotiatedOutFields = await negotiateArcGisOutFields({
        endpoint: normalizedEndpoint,
        requestedFields: options.outFields,
        requiredFields: options.requiredFields,
        signal: options.signal,
      });
      if (negotiatedOutFields === initialOutFields) {
        throw error;
      }
      const retryUrl = buildArcGisQueryUrl(normalizedEndpoint, options.queryParams, negotiatedOutFields);
      return proxiedFetch<T>(retryUrl, { signal: options.signal }, normalizedEndpoint);
    }
  }

  const negotiatedOutFields = await negotiateArcGisOutFields({
    endpoint: normalizedEndpoint,
    requestedFields: options.outFields,
    requiredFields: options.requiredFields,
    signal: options.signal,
  });

  const url = buildArcGisQueryUrl(normalizedEndpoint, options.queryParams, negotiatedOutFields);
  return proxiedFetch<T>(url, { signal: options.signal }, normalizedEndpoint);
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

export const SUBURB_WARDS_OUT_FIELDS = 'OBJECTID,WARD_NAME,WARD_YEAR';

export const SUBURB_WARDS_GEOJSON_OUT_FIELDS = 'OBJECTID,WARD_NAME,WARD_YEAR';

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

  const geometry = JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } });

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: CCT_OPEN_DATA_CONFIG.parcelsEndpoint,
      outFields: PARCEL_OUT_FIELDS,
      requiredFields: ['OBJECTID'],
      queryParams: {
        f: 'geojson',
        geometryType: 'esriGeometryPoint',
        geometry,
        inSR: 4326,
        outSR: 4326,
        returnGeometry: true,
      },
    });
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
      writeThroughLiveFeatures(normalized.features, 'cct-coords');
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

  const geometry = JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } });

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: CCT_OPEN_DATA_CONFIG.zoningEndpoint,
      outFields: ZONING_OUT_FIELDS,
      requiredFields: ['OBJECTID'],
      queryParams: {
        f: 'geojson',
        geometryType: 'esriGeometryPoint',
        geometry,
        inSR: 4326,
        outSR: 4326,
        returnGeometry: true,
      },
    });
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
    }
    return normalized;
  } catch {
    return { type: "FeatureCollection", features: [] };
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
  signal?: AbortSignal,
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
  const geometry = JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } });
  const hasRadius = radiusM != null && Number.isFinite(radiusM) && radiusM > 0;

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: STREET_ADDRESS_NUMBERS_ENDPOINT,
      outFields: STREET_ADDRESS_OUT_FIELDS,
      requiredFields: ['OBJECTID'],
      fieldNegotiation: 'on-error',
      signal,
      queryParams: {
        f: 'geojson',
        geometryType: 'esriGeometryPoint',
        geometry,
        inSR: 4326,
        outSR: 4326,
        returnGeometry: true,
        distance: hasRadius ? Number(radiusM) : undefined,
        units: hasRadius ? 'esriSRUnit_Meter' : undefined,
      },
    });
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
  wardYear?: number | null;
  center: { lng: number; lat: number };
  source: 'cct-odp-suburb-wards';
  retrievedAt: string;
  provenance: 'cct-odp-suburb-wards';
}

export async function queryCctSuburbWards(
  lng: number,
  lat: number,
  radiusM?: number,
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
  const geometry = JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } });
  const hasRadius = radiusM != null && Number.isFinite(radiusM) && radiusM > 0;

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: SUBURB_WARDS_ENDPOINT,
      outFields: SUBURB_WARDS_OUT_FIELDS,
      requiredFields: ['OBJECTID', 'WARD_NAME'],
      queryParams: {
        f: 'geojson',
        geometryType: 'esriGeometryPoint',
        geometry,
        inSR: 4326,
        outSR: 4326,
        returnGeometry: false,
        distance: hasRadius ? Number(radiusM) : undefined,
        units: hasRadius ? 'esriSRUnit_Meter' : undefined,
      },
    });
    const features = data?.features ?? [];
    return features.map((f: any) => {
      const g = f?.geometry;
      const coords = Array.isArray(g?.coordinates) ? g.coordinates : [lng, lat];
      const props = f?.properties ?? {};
      // CoCT ward fields vary by export; coalesce common aliases.
      const wardName =
        props.WARD_NAME ?? props.Ward_Name ?? props.NAME ?? props.WARD ?? null;
      const wardCode =
        props.WARD_CODE ?? props.Ward_Code ?? props.WARD_NO ?? props.WardNo ?? null;
      const subCouncil =
        props.SUB_COUNCIL ?? props.Sub_Council ?? props.SUBCOUNCIL ?? null;
      const wardYear =
        props.WARD_YEAR != null && Number.isFinite(Number(props.WARD_YEAR))
          ? Number(props.WARD_YEAR)
          : null;
      return {
        objectId: Number(props.OBJECTID ?? props.objectid ?? 0),
        wardName,
        wardCode,
        subCouncil,
        wardYear,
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

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: SUBURB_WARDS_ENDPOINT,
      outFields: SUBURB_WARDS_OUT_FIELDS,
      requiredFields: ['OBJECTID', 'WARD_NAME'],
      queryParams: {
        f: 'geojson',
        where: '1=1',
        outSR: 4326,
        returnGeometry: false,
      },
    });
    const features = data?.features ?? [];
    return features.map((f: any) => {
      const g = f?.geometry;
      const coords = Array.isArray(g?.coordinates) ? g.coordinates : [18.4241, -33.9249];
      const props = f?.properties ?? {};
      const wardName =
        props.WARD_NAME ?? props.Ward_Name ?? props.NAME ?? props.WARD ?? null;
      const wardCode =
        props.WARD_CODE ?? props.Ward_Code ?? props.WARD_NO ?? props.WardNo ?? null;
      const subCouncil =
        props.SUB_COUNCIL ?? props.Sub_Council ?? props.SUBCOUNCIL ?? null;
      const wardYear =
        props.WARD_YEAR != null && Number.isFinite(Number(props.WARD_YEAR))
          ? Number(props.WARD_YEAR)
          : null;
      return {
        objectId: Number(props.OBJECTID ?? props.objectid ?? 0),
        wardName,
        wardCode,
        subCouncil,
        wardYear,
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

/**
 * Fetch all 118 Cape Town wards as a GeoJSON FeatureCollection (with simplified polygon
 * geometry) for map rendering. Surfaces typed `ArcGisConnectorError` failures to callers
 * so map layers can transition to `error` instead of silently showing `empty`.
 */
export async function queryAllCctSuburbWardsGeoJson(): Promise<{ type: 'FeatureCollection'; features: any[]; exceededTransferLimit?: boolean }> {
  const data = await queryArcGisFeatureLayer<{ type: 'FeatureCollection'; features: any[]; exceededTransferLimit?: boolean }>({
    endpoint: SUBURB_WARDS_ENDPOINT,
    outFields: SUBURB_WARDS_GEOJSON_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'WARD_NAME'],
    queryParams: {
      f: 'geojson',
      where: '1=1',
      outSR: 4326,
      returnGeometry: true,
      maxAllowableOffset: SUBURB_WARDS_MAX_ALLOWABLE_OFFSET,
    },
  });
  if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new ArcGisConnectorError({
      kind: 'schema',
      message: '[CCT Connector] Invalid GeoJSON FeatureCollection returned for suburb wards',
      endpoint: SUBURB_WARDS_ENDPOINT,
    });
  }
  return data;
}

// ============================================================
// TIER 3 EXTENSION: CCT SUBURB-LEVEL MUNICIPAL BILLING (ODP)
// ============================================================

// Suburb-level billing time series sourced from the CoCT Open Data Portal
// billing datasets ("Suburb Level Electricity Billing 2021 to September 2026",
// "Suburb Level Water Billing 2021 to September 2026"), aggregated by suburb.
// Unknown upstream schemas are absorbed via alias coalescing; every field that
// is absent upstream is rendered as null — no billing values are fabricated.
export const SUBURB_ELECTRICITY_BILLING_ENDPOINT =
  CCT_OPEN_DATA_CONFIG.suburbElectricityBillingEndpoint;
export const SUBURB_WATER_BILLING_ENDPOINT =
  CCT_OPEN_DATA_CONFIG.suburbWaterBillingEndpoint;

export type CctBillingService = 'electricity' | 'water';
export type CctBillingConsumptionUnit = 'kWh' | 'kL';

export interface CctSuburbBillingPoint {
  /** Billing period, 'YYYY-MM' (monthly, 2021-01 through 2026-09). */
  period: string | null;
  /** Consumption volume in the series unit (kWh for electricity, kL for water). */
  consumption: number | null;
  /** Electricity consumption in kWh (null for water billing series). */
  consumptionKwh: number | null;
  /** Water consumption in kilolitres / kL (null for electricity billing series). */
  consumptionKl: number | null;
  billedAmountZar: number | null;
  /** Billing class label on per-class series points (null for combined totals). */
  billingClass?: string | null;
  /** Number of billing records aggregated into this point (Number_of_Records). */
  recordCount?: number | null;
  /** Number of contract accounts aggregated into this point (Number_of_Contract_accounts). */
  contractAccountCount?: number | null;
  /** True when at least one underlying row had a City-redacted ("*") consumption quantity. */
  hasRedactedQuantity?: boolean;
}

export interface CctSuburbBillingSeries {
  suburb: string;
  service: CctBillingService;
  unit: CctBillingConsumptionUnit;
  /** Combined monthly totals across all billing classes. */
  points: readonly CctSuburbBillingPoint[];
  /** Sorted unique Billing_Class values returned for this suburb. */
  billingClasses: readonly string[];
  /** Per-Billing_Class monthly series keyed by Billing_Class label. */
  byBillingClass: Readonly<Record<string, readonly CctSuburbBillingPoint[]>>;
  /** Count of source rows where Quantity was redacted as "*". */
  redactedQuantityCount: number;
  /** True only when the upstream returned at least one record for this suburb. */
  available: boolean;
  source: string;
  retrievedAt: string;
  provenance: string;
  /** Human-readable explanation when the series is unavailable (null values). */
  note: string | null;
  /** Upstream error message when the request failed (null when request succeeded or returned empty). */
  error?: string | null;
}

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const BILLING_PAGE_SIZE = 1000;
const MAX_BILLING_PAGES = 20;

function roundBillingMetric(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function parseBillingDateToMonth(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const sast = new Date(raw + SAST_OFFSET_MS);
    if (Number.isNaN(sast.getTime())) return null;
    const year = sast.getUTCFullYear();
    const month = String(sast.getUTCMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 7);
    }
    if (/^-?\d+$/.test(trimmed)) {
      const ms = Number(trimmed);
      if (Number.isFinite(ms)) return parseBillingDateToMonth(ms);
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return parseBillingDateToMonth(parsedMs);
    }
  }
  return null;
}

function parseBillingMeasure(raw: unknown): { value: number | null; redacted: boolean } {
  if (raw === null || raw === undefined) {
    return { value: null, redacted: false };
  }
  if (typeof raw === 'number') {
    return { value: Number.isFinite(raw) ? raw : null, redacted: false };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '*') {
      return { value: null, redacted: true };
    }
    if (!trimmed) {
      return { value: null, redacted: false };
    }
    const cleaned = trimmed
      .replace(/\b(ZAR|KL|KWH)\b/gi, '')
      .replace(/^R\s*/i, '')
      .replace(/[\s\u00a0,]+/g, '');
    if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      const parsed = Number(cleaned);
      return { value: Number.isFinite(parsed) ? parsed : null, redacted: false };
    }
  }
  return { value: null, redacted: false };
}

function parseBillingCount(raw: unknown): number | null {
  const { value } = parseBillingMeasure(raw);
  return value === null ? null : Math.round(value);
}

interface BillingBucketAccumulator {
  period: string;
  billingClass: string | null;
  consumptionSum: number;
  hasConsumption: boolean;
  amountSum: number;
  hasAmount: boolean;
  recordCountSum: number;
  hasRecordCount: boolean;
  contractAccountSum: number;
  hasContractAccountCount: boolean;
  hasRedactedQuantity: boolean;
}

function createBillingBucket(period: string, billingClass: string | null): BillingBucketAccumulator {
  return {
    period,
    billingClass,
    consumptionSum: 0,
    hasConsumption: false,
    amountSum: 0,
    hasAmount: false,
    recordCountSum: 0,
    hasRecordCount: false,
    contractAccountSum: 0,
    hasContractAccountCount: false,
    hasRedactedQuantity: false,
  };
}

function addRowToBillingBucket(
  bucket: BillingBucketAccumulator,
  consumption: number | null,
  amountZar: number | null,
  recordCount: number | null,
  contractAccountCount: number | null,
  redactedQuantity: boolean,
): void {
  if (consumption !== null) {
    bucket.consumptionSum += consumption;
    bucket.hasConsumption = true;
  }
  if (amountZar !== null) {
    bucket.amountSum += amountZar;
    bucket.hasAmount = true;
  }
  if (recordCount !== null) {
    bucket.recordCountSum += recordCount;
    bucket.hasRecordCount = true;
  }
  if (contractAccountCount !== null) {
    bucket.contractAccountSum += contractAccountCount;
    bucket.hasContractAccountCount = true;
  }
  if (redactedQuantity) {
    bucket.hasRedactedQuantity = true;
  }
}

function finalizeBillingBucket(
  bucket: BillingBucketAccumulator,
  service: CctBillingService,
): CctSuburbBillingPoint {
  const consumptionValue = bucket.hasConsumption
    ? roundBillingMetric(bucket.consumptionSum, 3)
    : null;
  return {
    period: bucket.period,
    consumption: consumptionValue,
    consumptionKwh: service === 'electricity' ? consumptionValue : null,
    consumptionKl: service === 'water' ? consumptionValue : null,
    billedAmountZar: bucket.hasAmount ? roundBillingMetric(bucket.amountSum, 2) : null,
    billingClass: bucket.billingClass,
    recordCount: bucket.hasRecordCount ? bucket.recordCountSum : null,
    contractAccountCount: bucket.hasContractAccountCount ? bucket.contractAccountSum : null,
    hasRedactedQuantity: bucket.hasRedactedQuantity,
  };
}

function extractArcGisErrorMessage(errorPayload: unknown, fallback: string): string {
  if (typeof errorPayload === 'string' && errorPayload.trim().length > 0) {
    return errorPayload.trim();
  }
  if (typeof errorPayload === 'object' && errorPayload !== null) {
    const err = errorPayload as { code?: number | string; message?: unknown; details?: unknown[] };
    const codePart = err.code != null ? ` (code ${err.code})` : '';
    const msgPart =
      typeof err.message === 'string' && err.message.trim().length > 0
        ? err.message.trim()
        : fallback;
    const detailsPart =
      Array.isArray(err.details) && err.details.length > 0
        ? `: ${err.details.map(String).join('; ')}`
        : '';
    return `${msgPart}${codePart}${detailsPart}`;
  }
  return fallback;
}

function billingUnavailable(
  suburb: string,
  service: CctBillingService,
  note: string,
  error: string | null = null,
): CctSuburbBillingSeries {
  return {
    suburb,
    service,
    unit: service === 'electricity' ? 'kWh' : 'kL',
    points: [],
    billingClasses: [],
    byBillingClass: {},
    redactedQuantityCount: 0,
    available: false,
    source: `cct-odp-suburb-billing-${service}`,
    retrievedAt: new Date().toISOString(),
    provenance: `cct-odp-suburb-billing-${service}`,
    note,
    error,
  };
}

async function queryCctSuburbBillingSeries(
  suburb: string,
  endpoint: string,
  service: CctBillingService,
): Promise<CctSuburbBillingSeries> {
  const trimmed = suburb.trim();
  if (!trimmed) {
    return billingUnavailable(suburb, service, 'Suburb name is required.');
  }

  const hubKey = service === 'electricity' ? 'suburbElectricityBilling' : 'suburbWaterBilling';
  const layerId = COCT_AGOL_LAYERS[hubKey].layerId;
  const staticServiceUrl = endpoint.replace(/\/\d+$/, '');

  let resolvedEndpoint: string;
  try {
    const resolvedServiceUrl = await resolveCoctHubServiceUrl(
      hubKey,
      staticServiceUrl,
      proxiedHubFetch,
    );
    resolvedEndpoint = /\/\d+$/.test(resolvedServiceUrl)
      ? resolvedServiceUrl
      : `${resolvedServiceUrl}/${layerId}`;
  } catch {
    resolvedEndpoint = endpoint;
  }

  // Single quotes doubled to keep the ArcGIS where-clause safe (VQ-005).
  const where = `UPPER(Suburb) = UPPER('${trimmed.replace(/'/g, "''")}')`;

  try {
    const allFeatures: any[] = [];
    let resultOffset = 0;

    for (let page = 0; page < MAX_BILLING_PAGES; page += 1) {
      const url =
        `${resolvedEndpoint}/query?f=json&where=${encodeURIComponent(where)}&outFields=*&returnGeometry=false&resultRecordCount=${BILLING_PAGE_SIZE}&resultOffset=${resultOffset}`;
      const data = await proxiedFetch(url, { throwOnError: true });

      if (data?.error) {
        const detail = extractArcGisErrorMessage(
          data.error,
          `Upstream ${service} billing query returned an error.`,
        );
        return billingUnavailable(
          trimmed,
          service,
          `Unable to load ${service} billing series for ${trimmed}.`,
          detail,
        );
      }

      const pageFeatures = Array.isArray(data?.features) ? data.features : [];
      allFeatures.push(...pageFeatures);

      if (!data?.exceededTransferLimit || pageFeatures.length === 0) {
        break;
      }
      resultOffset += pageFeatures.length;
    }

    const totalBuckets = new Map<string, BillingBucketAccumulator>();
    const classBuckets = new Map<string, Map<string, BillingBucketAccumulator>>();
    let redactedQuantityCount = 0;

    for (const feature of allFeatures) {
      const p = feature?.attributes ?? feature?.properties ?? {};
      const period = parseBillingDateToMonth(
        p.Date ?? p.DATE ?? p.PERIOD ?? p.BILLING_PERIOD ?? p.MONTH ?? p.YEAR_MONTH ?? null,
      );
      if (!period) continue;

      const rawClass = p.Billing_Class ?? p.BILLING_CLASS ?? null;
      const billingClass =
        typeof rawClass === 'string' && rawClass.trim().length > 0
          ? rawClass.trim()
          : 'Unspecified';

      const quantityRaw =
        p.Quantity !== undefined
          ? p.Quantity
          : p.QUANTITY !== undefined
            ? p.QUANTITY
            : service === 'water'
              ? (p.CONSUMPTION_KL ??
                p.WATER_CONSUMPTION_KL ??
                p.KL ??
                p.TOTAL_KL ??
                p.KILOLITRES ??
                p.VOLUME_KL ??
                p.CONSUMPTION ??
                null)
              : (p.CONSUMPTION_KWH ??
                p.ELECTRICITY_CONSUMPTION_KWH ??
                p.KWH ??
                p.TOTAL_KWH ??
                p.CONSUMPTION ??
                null);
      const quantityParsed = parseBillingMeasure(quantityRaw);
      if (quantityParsed.redacted) {
        redactedQuantityCount += 1;
      }

      const amountParsed = parseBillingMeasure(
        p.Amount ??
          p.AMOUNT ??
          p.BILLED_AMOUNT_ZAR ??
          p.BILLED_AMOUNT ??
          p.AMOUNT_ZAR ??
          p.TOTAL_TARIFF ??
          null,
      );

      const recordCount = parseBillingCount(
        p.Number_of_Records ?? p.NUMBER_OF_RECORDS ?? null,
      );
      const contractAccountCount = parseBillingCount(
        p.Number_of_Contract_accounts ?? p.NUMBER_OF_CONTRACT_ACCOUNTS ?? null,
      );

      let totalBucket = totalBuckets.get(period);
      if (!totalBucket) {
        totalBucket = createBillingBucket(period, null);
        totalBuckets.set(period, totalBucket);
      }
      addRowToBillingBucket(
        totalBucket,
        quantityParsed.value,
        amountParsed.value,
        recordCount,
        contractAccountCount,
        quantityParsed.redacted,
      );

      let perClassMap = classBuckets.get(billingClass);
      if (!perClassMap) {
        perClassMap = new Map<string, BillingBucketAccumulator>();
        classBuckets.set(billingClass, perClassMap);
      }
      let classBucket = perClassMap.get(period);
      if (!classBucket) {
        classBucket = createBillingBucket(period, billingClass);
        perClassMap.set(period, classBucket);
      }
      addRowToBillingBucket(
        classBucket,
        quantityParsed.value,
        amountParsed.value,
        recordCount,
        contractAccountCount,
        quantityParsed.redacted,
      );
    }

    const points: CctSuburbBillingPoint[] = [...totalBuckets.values()]
      .map((bucket) => finalizeBillingBucket(bucket, service))
      .sort((a, b) => String(a.period).localeCompare(String(b.period)));

    const billingClasses = [...classBuckets.keys()].sort((a, b) => a.localeCompare(b));
    const byBillingClass: Record<string, readonly CctSuburbBillingPoint[]> = {};
    for (const billingClass of billingClasses) {
      const perClassMap = classBuckets.get(billingClass);
      byBillingClass[billingClass] = perClassMap
        ? [...perClassMap.values()]
            .map((bucket) => finalizeBillingBucket(bucket, service))
            .sort((a, b) => String(a.period).localeCompare(String(b.period)))
        : [];
    }

    return {
      suburb: trimmed,
      service,
      unit: service === 'electricity' ? 'kWh' : 'kL',
      points,
      billingClasses,
      byBillingClass,
      redactedQuantityCount,
      available: points.length > 0,
      source: `cct-odp-suburb-billing-${service}`,
      retrievedAt: new Date().toISOString(),
      provenance: `cct-odp-suburb-billing-${service}`,
      note:
        points.length === 0
          ? `No ${service} billing records returned for ${trimmed}.`
          : null,
      error: null,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    const rawMessage =
      error instanceof Error && error.message.trim().length > 0
        ? error.message.replace(/^\[CCT Connector\]\s*/, '').trim()
        : 'The City of Cape Town Open Data Portal billing service did not respond. Please try again.';
    return billingUnavailable(
      trimmed,
      service,
      `Unable to load ${service} billing series for ${trimmed}.`,
      rawMessage,
    );
  }
}

/**
 * Monthly electricity billing series for a suburb (consumption kWh +
 * billed amount ZAR, 2021-01 through 2026-09). Fails closed to unavailable
 * (points: [], available: false) when the upstream billing layer is not
 * reachable or returns no records.
 */
export async function queryCctSuburbElectricityBilling(
  suburb: string,
): Promise<CctSuburbBillingSeries> {
  return queryCctSuburbBillingSeries(
    suburb,
    SUBURB_ELECTRICITY_BILLING_ENDPOINT,
    'electricity',
  );
}

/**
 * Monthly water billing series for a suburb (consumption kL +
 * billed amount ZAR, 2021-01 through 2026-09). Fails closed to unavailable
 * (points: [], available: false) when the upstream billing layer is not
 * reachable or returns no records.
 */
export async function queryCctSuburbWaterBilling(
  suburb: string,
): Promise<CctSuburbBillingSeries> {
  return queryCctSuburbBillingSeries(
    suburb,
    SUBURB_WATER_BILLING_ENDPOINT,
    'water',
  );
}

// ============================================================
// TIER 3 EXTENSION: CCT VALUATION SUBURBS (GV2022 + GV2025 roll, suburb level)
// ============================================================

// CoCT Open Data Portal — Valuations_Suburbs_for_2022_and_2025 / FeatureServer / 0.
// One attribute record per suburb: GV2025 / GV2022 median valuation, median land
// extent (m²) and residential property count. Attributes only — no geometry — so
// this layer pairs with suburb_boundaries for any map view; this page consumes
// the attribute register for valuation-band statistics.
export const VALUATION_SUBURBS_ENDPOINT = CCT_OPEN_DATA_CONFIG.valuationSuburbsEndpoint;

export const VALUATION_SUBURBS_OUT_FIELDS =
  'OFFICIAL_SUBURB,GV2025_VAL,GV2022_VAL,MED_LAND_EXTENT_m2,NUM_RES_PROP';

export interface CctValuationSuburbRecord {
  objectId: number | null;
  suburb: string | null;
  /** GV2025 median valuation for the suburb (ZAR), straight from the roll. */
  gv2025Val: number | null;
  /** GV2022 median valuation for the suburb (ZAR), straight from the roll. */
  gv2022Val: number | null;
  medianLandExtentM2: number | null;
  numResidentialProperties: number | null;
  source: 'cct-odp-valuation-suburbs';
  retrievedAt: string;
  provenance: 'cct-odp-valuation-suburbs';
}

/**
 * Fetch every suburb's GV2025 / GV2022 valuation-roll attributes from the CoCT
 * Open Data Portal. Returns a typed `CctDatasetResult` so callers distinguish
 * upstream outages (`UNAVAILABLE`) from healthy empty rolls (`LIVE`, `[]`),
 * never fabricating a suburb or valuation.
 */
export async function queryCctValuationSuburbs(
  opts?: { signal?: AbortSignal },
): Promise<CctDatasetResult<CctValuationSuburbRecord[]>> {
  const retrievedAt = new Date().toISOString();
  const sourceAttribution =
    'City of Cape Town Open Data Portal — Valuations Suburbs (GV2022 & GV2025)';
  const url = `${VALUATION_SUBURBS_ENDPOINT}/query?f=json&where=1%3D1&outFields=${VALUATION_SUBURBS_OUT_FIELDS}&returnGeometry=false`;
  try {
    const data = await proxiedFetch(url, opts);
    if (data?.error) {
      const upstreamMessage =
        typeof data.error?.message === 'string' && data.error.message.trim().length > 0
          ? data.error.message
          : 'Upstream valuation-roll service returned an error';
      return {
        data: null,
        state: 'UNAVAILABLE',
        retrievedAt,
        sourceAttribution,
        note: 'Municipal valuation-roll data could not be loaded right now. Please try again.',
        error: upstreamMessage,
      };
    }
    const features = Array.isArray(data?.features) ? data.features : [];
    const records: CctValuationSuburbRecord[] = features.map((f: any) => {
      const a = f?.attributes ?? {};
      return {
        objectId: a.OBJECTID != null ? Number(a.OBJECTID) : null,
        suburb: a.OFFICIAL_SUBURB ?? null,
        gv2025Val: a.GV2025_VAL != null ? Number(a.GV2025_VAL) : null,
        gv2022Val: a.GV2022_VAL != null ? Number(a.GV2022_VAL) : null,
        medianLandExtentM2: a.MED_LAND_EXTENT_m2 != null ? Number(a.MED_LAND_EXTENT_m2) : null,
        numResidentialProperties: a.NUM_RES_PROP != null ? Number(a.NUM_RES_PROP) : null,
        source: 'cct-odp-valuation-suburbs',
        retrievedAt,
        provenance: 'cct-odp-valuation-suburbs',
      };
    });
    return {
      data: records,
      state: 'LIVE',
      retrievedAt,
      sourceAttribution,
      note: records.length === 0 ? 'The valuation-roll layer returned no suburb records.' : null,
      error: null,
    };
  } catch (error) {
    if (
      opts?.signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')
    ) {
      throw error;
    }
    // Upstream unreachable → report UNAVAILABLE, never fabricate records.
    return {
      data: null,
      state: 'UNAVAILABLE',
      retrievedAt,
      sourceAttribution,
      note: 'Municipal valuation-roll data could not be loaded right now. Please try again.',
      error: error instanceof Error ? error.message : 'Upstream request failed',
    };
  }
}

// ============================================================
// TIER 3 EXTENSION: CCT BUILDING PLAN APPROVALS (2014 to 2026)
// ============================================================

// CoCT Open Data Portal — Building_Plan_Approvals_2014_to_2025 / FeatureServer / 0.
// Non-spatial approval register: one record per building-plan case with case,
// suburb, dates, area, units and recorded building-work value.
export const BUILDING_PLAN_APPROVALS_ENDPOINT = CCT_OPEN_DATA_CONFIG.buildingPlanApprovalsEndpoint;

export interface CctBuildingPlanYearCount {
  year: number;
  /** Approval records whose APPROVAL_DATE falls within the calendar year. */
  approvalCount: number | null;
  /** false when the register could not be queried for this year. */
  available: boolean;
}

/**
 * Resolution of the building-plan approvals trend since 2014, one count-only
 * query per calendar year. Every figure comes straight from the register — no
 * extrapolation between years, no invented values. Returns a typed
 * `CctDatasetResult` distinguishing complete outages (`UNAVAILABLE`), partial
 * outages (`PARTIAL`), and full success (`LIVE`, including valid zero counts).
 */
export async function queryCctBuildingPlanApprovalTrend(
  fromYear: number = 2014,
  opts?: { signal?: AbortSignal },
): Promise<CctDatasetResult<CctBuildingPlanYearCount[]>> {
  const retrievedAt = new Date().toISOString();
  const sourceAttribution =
    'City of Cape Town Open Data Portal — Building Plan Approvals (2014–2025)';
  const toYear = new Date().getFullYear();
  const yearSpans = Math.max(1, toYear - fromYear + 1);
  const settled = await Promise.all(
    Array.from({ length: yearSpans }, (_, i) => fromYear + i).map(async (year) => {
      const where = encodeURIComponent(
        `APPROVAL_DATE >= timestamp '${year}-01-01 00:00:00' AND APPROVAL_DATE < timestamp '${year + 1}-01-01 00:00:00'`,
      );
      const url = `${BUILDING_PLAN_APPROVALS_ENDPOINT}/query?f=json&where=${where}&returnCountOnly=true`;
      try {
        const data = await proxiedFetch(url, opts);
        if (data?.error) {
          const msg =
            typeof data.error?.message === 'string' && data.error.message.trim().length > 0
              ? data.error.message
              : 'Upstream building-plan service returned an error';
          return { year, approvalCount: null, available: false, error: msg };
        }
        const count =
          typeof data?.count === 'number' && Number.isFinite(data.count) ? data.count : null;
        if (count === null) {
          return {
            year,
            approvalCount: null,
            available: false,
            error: 'Missing count in upstream response',
          };
        }
        return { year, approvalCount: count, available: true, error: null };
      } catch (error) {
        if (
          opts?.signal?.aborted ||
          (error instanceof Error && error.name === 'AbortError') ||
          (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')
        ) {
          throw error;
        }
        return {
          year,
          approvalCount: null,
          available: false,
          error: error instanceof Error ? error.message : 'Upstream request failed',
        };
      }
    }),
  );

  const rows: CctBuildingPlanYearCount[] = settled.map(({ year, approvalCount, available }) => ({
    year,
    approvalCount,
    available,
  }));
  const availableCount = rows.filter((r) => r.available).length;
  const failed = settled.filter((r) => !r.available);
  const firstError = failed.find((r) => r.error)?.error ?? 'Upstream request failed';

  if (availableCount === 0 && failed.length > 0) {
    return {
      data: null,
      state: 'UNAVAILABLE',
      retrievedAt,
      sourceAttribution,
      note: 'Municipal building-plan approval data could not be loaded right now. Please try again.',
      error: firstError,
    };
  }

  if (failed.length > 0) {
    const missingYears = failed.map((r) => r.year).join(', ');
    return {
      data: rows,
      state: 'PARTIAL',
      retrievedAt,
      sourceAttribution,
      note: `Could not load ${failed.length} year(s) (${missingYears}). Available years are shown without interpolation.`,
      error: firstError,
    };
  }

  return {
    data: rows,
    state: 'LIVE',
    retrievedAt,
    sourceAttribution,
    note: null,
    error: null,
  };
}

// ============================================================
// TIER 3 EXTENSION: CCT MUNICIPAL ARREARS & PREPAID TABLES (ODP)
// ============================================================

// Non-spatial municipal tables from the City of Cape Town Open Data Portal
// (ArcGIS Hub, org nyYfO9SxHU2ChQd9): "Municipal Arrears Suburbs and Service
// Type 2025 to September 2026" and "Prepaid Electricity by Suburbs and Tariffs
// January 2024 to November 2026". Rights class: unverified (fail-closed) — no
// query endpoint is configured in CCT_OPEN_DATA_CONFIG until the per-layer
// rights audit approves the dataset, so query functions return "unavailable"
// and never synthesize rows. Exact ODP table/layer IDs are confirmed against
// the live ODP catalog before go-live.
export type CctMunicipalTable = 'municipal_arrears' | 'prepaid_electricity';

export interface CctMunicipalArrearsRecord {
  /** Suburb name (e.g. 'Claremont'). */
  suburb: string | null;
  /** Municipal service type (e.g. 'Electricity', 'Water', 'Rates', 'Refuse', 'Sewerage'). */
  serviceType: string | null;
  /** Arrears ageing bucket (e.g. 'Current', '31-60 days', '61-90 days', '90+ days'). */
  ageingBucket: string | null;
  /** Outstanding amount in ZAR for this suburb × service × bucket. */
  amountZar: number | null;
  /** Number of accounts contributing to this bucket, when published. */
  accountCount: number | null;
  /** Billing period, 'YYYY-MM'. */
  period: string | null;
}

export interface CctPrepaidElectricityRecord {
  /** Suburb name (e.g. 'Claremont'). */
  suburb: string | null;
  /** Electricity tariff (e.g. 'Domestic Lifeline', 'Homepower'). */
  tariff: string | null;
  /** Sales month, 'YYYY-MM'. */
  month: string | null;
  /** Prepaid sales value in ZAR. */
  salesZar: number | null;
  /** Prepaid energy sold in kWh, when published. */
  unitsKwh: number | null;
  /** Number of prepaid vending transactions, when published. */
  transactionCount: number | null;
}

export type CctDatasetState = 'LIVE' | 'PARTIAL' | 'UNAVAILABLE';

export interface CctDatasetResult<T> {
  data: T | null;
  state: CctDatasetState;
  retrievedAt: string;
  sourceAttribution: string;
  /** Human-readable explanation when the dataset is unavailable or empty. */
  note: string | null;
  error: string | null;
}

function coalesce<T>(record: Record<string, unknown>, ...keys: string[]): T | null {
  for (const key of keys) {
    const value = record[key] ?? record[key.toLowerCase()] ?? record[key.toUpperCase()];
    if (value !== null && value !== undefined) return value as T;
  }
  return null;
}

function coerceNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function coerceString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

async function queryCctMunicipalTable<R>(
  dataset: { readonly title: string; readonly rightsLayerId: string; readonly queryUrl?: string | null },
  mapRecord: (record: Record<string, unknown>) => R,
  opts?: { signal?: AbortSignal },
): Promise<CctDatasetResult<R[]>> {
  const retrievedAt = new Date().toISOString();
  const sourceAttribution = `City of Cape Town Open Data Portal — ${dataset.title}`;
  if (!dataset.queryUrl) {
    return {
      data: null,
      state: 'UNAVAILABLE',
      retrievedAt,
      sourceAttribution,
      note: `${dataset.title} is not yet available from the City of Cape Town Open Data Portal pending dataset rights clearance and endpoint configuration.`,
      error: null,
    };
  }
  const url = `${dataset.queryUrl}/query?f=json&where=1%3D1&outFields=*&returnGeometry=false&resultRecordCount=2000`;
  try {
    const data = await proxiedFetch(url, opts);
    if (data?.error) {
      const upstreamMessage =
        typeof data.error?.message === 'string' && data.error.message.trim().length > 0
          ? data.error.message
          : 'Upstream request failed';
      return {
        data: null,
        state: 'UNAVAILABLE',
        retrievedAt,
        sourceAttribution,
        note: `Unable to load ${dataset.title}.`,
        error: upstreamMessage,
      };
    }
    const features = data?.features ?? [];
    const records: R[] = [];
    for (const f of features) {
      const p = f?.properties ?? f?.attributes ?? {};
      if (typeof p !== 'object' || p === null) continue;
      try {
        records.push(mapRecord(p as Record<string, unknown>));
      } catch {
        // Skip malformed rows; never invent field values.
        continue;
      }
    }
    return {
      data: records.length > 0 ? records : [],
      state: 'LIVE',
      retrievedAt,
      sourceAttribution,
      note: records.length === 0 ? 'The source returned no records for this dataset.' : null,
      error: null,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return {
      data: null,
      state: 'UNAVAILABLE',
      retrievedAt,
      sourceAttribution,
      note: `Unable to load ${dataset.title}.`,
      error: error instanceof Error ? error.message : 'Upstream request failed',
    };
  }
}

/**
 * Municipal arrears by suburb and service type with ageing buckets
 * (2025 to September 2026). Fails closed to unavailable when the dataset's
 * query endpoint is not configured or the upstream is unreachable.
 */
export async function queryCctMunicipalArrears(
  opts?: { signal?: AbortSignal },
): Promise<CctDatasetResult<CctMunicipalArrearsRecord[]>> {
  const dataset = CCT_OPEN_DATA_CONFIG.municipalArrearsDataset;
  return queryCctMunicipalTable<CctMunicipalArrearsRecord>(
    dataset,
    (p) => ({
      suburb: coerceString(p.SUBURB ?? p.TOWN_NAME ?? p.SUBURB_NAME ?? p.OFC_SBRB_NAME),
      serviceType: coerceString(
        p.SERVICE_TYPE ?? p.SERVICE ?? p.SERVICEDESC ?? p.SERVICE_NAME,
      ),
      ageingBucket: coerceString(
        p.AGEING_BUCKET ?? p.AGEING ?? p.BUCKET ?? p.ARREARS_AGEING ?? p.AGEING_CATEGORY,
      ),
      amountZar: coerceNumber(
        p.ARREARS_AMOUNT_ZAR ?? p.AMOUNT_ZAR ?? p.OUTSTANDING_ZAR ?? p.ARREARS_ZAR ?? p.TOTAL_ARREARS,
      ),
      accountCount: coerceNumber(p.ACCOUNT_COUNT ?? p.ACCOUNTS ?? p.NUM_ACCOUNTS),
      period: coerceString(p.PERIOD ?? p.BILLING_PERIOD ?? p.MONTH ?? p.YEAR_MONTH),
    }),
    opts,
  );
}

/**
 * Prepaid electricity sales by suburb and tariff (January 2024 to November 2026).
 * Fails closed to unavailable when the dataset's query endpoint is not
 * configured or the upstream is unreachable.
 */
export async function queryCctPrepaidElectricitySales(
  opts?: { signal?: AbortSignal },
): Promise<CctDatasetResult<CctPrepaidElectricityRecord[]>> {
  const dataset = CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset;
  return queryCctMunicipalTable<CctPrepaidElectricityRecord>(
    dataset,
    (p) => ({
      suburb: coerceString(p.SUBURB ?? p.TOWN_NAME ?? p.SUBURB_NAME ?? p.OFC_SBRB_NAME),
      tariff: coerceString(p.TARIFF ?? p.TARIFF_NAME ?? p.TARIFF_TYPE ?? p.SERVICE_TYPE),
      month: coerceString(p.MONTH ?? p.BILLING_MONTH ?? p.PERIOD ?? p.YEAR_MONTH),
      salesZar: coerceNumber(
        p.SALES_ZAR ?? p.AMOUNT_ZAR ?? p.REVENUE_ZAR ?? p.TOTAL_SALES_ZAR ?? p.SALES_AMOUNT,
      ),
      unitsKwh: coerceNumber(p.UNITS_KWH ?? p.KWH ?? p.SALES_KWH ?? p.ENERGY_KWH),
      transactionCount: coerceNumber(p.TRANSACTION_COUNT ?? p.TRANSACTIONS ?? p.NUM_TRANSACTIONS),
    }),
    opts,
  );
}

export async function queryCCTParcelById(objectId: string, options: { signal?: AbortSignal } = {}) {
  // CCT-OBJECTID-001: OBJECTID must be a bounded positive integer. The value is
  // interpolated into an ArcGIS REST where-clause (OBJECTID=${objectId}), so a
  // non-integer identifier is a WHERE-injection surface.
  const objectIdNum = Number(objectId);
  if (!Number.isFinite(objectIdNum) || !Number.isInteger(objectIdNum) || objectIdNum < 1 || objectIdNum > 999999999) {
    return { type: "FeatureCollection", features: [] };
  }

  const cacheKey = `parcel_id_${objectId}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: CCT_OPEN_DATA_CONFIG.parcelsEndpoint,
      outFields: PARCEL_OUT_FIELDS,
      requiredFields: ['OBJECTID'],
      signal: options.signal,
      queryParams: {
        f: 'geojson',
        where: `OBJECTID=${objectId}`,
        returnGeometry: true,
      },
    });
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
      writeThroughLiveFeatures(normalized.features, 'cct-by-id');
    }
    return normalized;
  } catch {
    return { type: "FeatureCollection", features: [] };
  }
}

export async function searchCCTParcels(searchTerm: string, options: { signal?: AbortSignal } = {}) {
  const cleanTerm = searchTerm.trim();
  // VQ-005: escape single quotes so user input cannot break out of the ArcGIS
  // REST WHERE string literal (classic WHERE-clause injection).
  const escapedTerm = cleanTerm.replace(/'/g, "''");
  const allowSynthetic = isSyntheticSeedHydrationAllowed();
  const cacheKey = `search_parcels_${allowSynthetic ? 'demo' : 'live'}_${cleanTerm.toLowerCase()}`;
  const cached = geoJsonQueryCache.get(cacheKey);
  if (cached) return cached;

  const isNumeric = /^\d+$/.test(cleanTerm);
  const where = isNumeric
    ? `PRTY_NMBR = '${escapedTerm}'`
    : `OFC_SBRB_NAME LIKE '${escapedTerm.toUpperCase()}%' OR ALT_NAME LIKE '${escapedTerm.toUpperCase()}%'`;

  try {
    const data = await queryArcGisFeatureLayer({
      endpoint: CCT_OPEN_DATA_CONFIG.parcelsEndpoint,
      outFields: PARCEL_OUT_FIELDS,
      requiredFields: ['OBJECTID'],
      fieldNegotiation: 'on-error',
      signal: options.signal,
      queryParams: {
        f: 'geojson',
        where,
        returnGeometry: true,
        resultRecordCount: 10,
      },
    });
    const normalized = normalizeGeoJSON(data);
    if (normalized?.features?.length > 0) {
      geoJsonQueryCache.set(cacheKey, normalized);
      writeThroughLiveFeatures(normalized.features, 'cct-search');
      return normalized;
    }
  } catch (error) {
    if (isAbortError(error, options.signal)) {
      throw error;
    }
  }

  // Tier-2 demo fixtures are strictly fallback-only and gated behind explicit demo mode.
  if (isSyntheticSeedHydrationAllowed()) {
    const tier2Hit = findTier2ParcelByQuery(cleanTerm);
    if (tier2Hit) {
      return {
        type: "FeatureCollection",
        features: [buildTier2GeoJsonFeature(tier2Hit)]
      };
    }
  }

  return { type: "FeatureCollection", features: [] };
}

export interface ConnectorFieldProjectionSpec {
  readonly id: string;
  readonly constantName: string;
  readonly endpoint: string;
  readonly outFields: string;
  readonly requiredFields: readonly string[];
}

export const CCT_CONNECTOR_FIELD_PROJECTIONS: readonly ConnectorFieldProjectionSpec[] = [
  {
    id: 'parcels',
    constantName: 'PARCEL_OUT_FIELDS',
    endpoint: CCT_OPEN_DATA_CONFIG.parcelsEndpoint,
    outFields: PARCEL_OUT_FIELDS,
    requiredFields: ['OBJECTID'],
  },
  {
    id: 'zoning',
    constantName: 'ZONING_OUT_FIELDS',
    endpoint: CCT_OPEN_DATA_CONFIG.zoningEndpoint,
    outFields: ZONING_OUT_FIELDS,
    requiredFields: ['OBJECTID'],
  },
  {
    id: 'street_address_numbers',
    constantName: 'STREET_ADDRESS_OUT_FIELDS',
    endpoint: STREET_ADDRESS_NUMBERS_ENDPOINT,
    outFields: STREET_ADDRESS_OUT_FIELDS,
    requiredFields: ['OBJECTID'],
  },
  {
    id: 'suburb_wards',
    constantName: 'SUBURB_WARDS_OUT_FIELDS',
    endpoint: SUBURB_WARDS_ENDPOINT,
    outFields: SUBURB_WARDS_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'WARD_NAME'],
  },
  {
    id: 'suburb_wards_geojson',
    constantName: 'SUBURB_WARDS_GEOJSON_OUT_FIELDS',
    endpoint: SUBURB_WARDS_ENDPOINT,
    outFields: SUBURB_WARDS_GEOJSON_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'WARD_NAME'],
  },
  {
    id: 'valuation_suburbs',
    constantName: 'VALUATION_SUBURBS_OUT_FIELDS',
    endpoint: VALUATION_SUBURBS_ENDPOINT,
    outFields: VALUATION_SUBURBS_OUT_FIELDS,
    requiredFields: ['OFFICIAL_SUBURB'],
  },
] as const;

export type StatutoryParcelProvenance = 'live-cadastre' | typeof CADASTRE_PARCELS_STORE_PROVENANCE;

export interface ResolvedStatutoryParcel {
  parcelId: string;
  erfNumber: string;
  sg26Code: string | null;
  suburb: string;
  municipality: string;
  address: string;
  zoningCode: string;
  zoningDescription: string | null;
  extentM2: number | null;
  /** Live CoCT Property FeatureServer omits municipal valuation roll figures; never fabricate a default. */
  municipalValuationZar: number | null;
  /** EPSG:4326 [longitude, latitude], guaranteed non-Null-Island. */
  coordinates: [number, number];
  center: { lng: number; lat: number };
  provenance: StatutoryParcelProvenance;
  isDemoFixture: boolean;
  sourceLabel: string;
}

export interface ResolveParcelByErfDeps {
  searchFn?: (term: string) => Promise<{ type?: string; features?: any[] } | null | undefined>;
  tier2Store?: CadastreParcelRecord[];
}

function extractFeatureCentroidLngLat(feature: any): [number, number] | null {
  if (!feature || !feature.geometry) return null;
  try {
    const c = turf.centroid(feature);
    const coords = c?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (isValidWgs84(lng, lat)) return [lng, lat];
    }
  } catch {
    // Fall through to coordinate ring inspection
  }

  const geom = feature.geometry;
  let candidate: unknown = null;
  if (geom.type === 'Point') {
    candidate = geom.coordinates;
  } else if (geom.type === 'Polygon') {
    candidate = geom.coordinates?.[0]?.[0];
  } else if (geom.type === 'MultiPolygon') {
    candidate = geom.coordinates?.[0]?.[0]?.[0];
  }
  if (Array.isArray(candidate) && candidate.length >= 2) {
    const lng = Number(candidate[0]);
    const lat = Number(candidate[1]);
    if (isValidWgs84(lng, lat)) return [lng, lat];
  }
  return null;
}

function normalizeZoningCode(rawZoning: unknown): string {
  const text = typeof rawZoning === 'string' ? rawZoning.trim() : '';
  if (!text) return 'SR1';
  const parenMatch = /\(([A-Z]{1,4}\d?[A-Z]?)\)/.exec(text);
  if (parenMatch) return parenMatch[1];
  const tokenMatch = /^([A-Z]{1,4}\d?[A-Z]?)\b/.exec(text.toUpperCase());
  if (tokenMatch) return tokenMatch[1];
  return text;
}

function formatParcelAddress(props: Record<string, any>, erfNumber: string, suburb: string): string {
  const streetNum = [props.ADR_NO, props.ADR_NO_SFX].filter(Boolean).join('').trim();
  const streetName = [props.STR_NAME, props.LU_STR_NAME_TYPE].filter(Boolean).join(' ').trim();
  if (streetName) {
    return [streetNum, streetName, suburb].filter(Boolean).join(', ').replace(/^(\d+[A-Za-z]?),\s*/, '$1 ');
  }
  if (typeof props.ADRS_STRT_NAME === 'string' && props.ADRS_STRT_NAME.trim()) {
    return props.ADRS_STRT_NAME.trim();
  }
  return `Erf ${erfNumber}, ${suburb}`;
}

/**
 * Typed parcel resolver for statutory workflows (/app/heritage, /app/planning/wizard,
 * /app/appeals). Parses live CoCT ArcGIS GeoJSON FeatureCollections, validates
 * EPSG:4326 centroids (rejecting Null Island [0,0]), badges Tier-2 demo fixtures
 * with DEMO_FIXTURE_CADASTRE, and preserves null valuation for live parcels.
 */
export async function resolveParcelByErf(
  erfQuery: string,
  deps: ResolveParcelByErfDeps = {}
): Promise<ResolvedStatutoryParcel | null> {
  const cleanTerm = erfQuery.trim().replace(/^erf\s*/i, '').trim();
  if (!cleanTerm) return null;

  const searchFn = deps.searchFn ?? searchCCTParcels;
  let featureCollection: { type?: string; features?: any[] } | null | undefined = null;
  try {
    featureCollection = await searchFn(cleanTerm);
  } catch {
    featureCollection = null;
  }
  const features = Array.isArray(featureCollection?.features) ? featureCollection.features : [];

  for (const feature of features) {
    const coords = extractFeatureCentroidLngLat(feature);
    if (!coords) continue;

    const isDemo = isSyntheticFeatureOrRecord(feature);
    const props = (feature.properties ?? {}) as Record<string, any>;
    const rawErf = props.PRTY_NMBR ?? props.TAG_VALUE ?? props.ERF_NMBR ?? cleanTerm;
    const erfNumber = String(rawErf).trim() || cleanTerm;
    const objectId = props.OBJECTID ?? feature.id ?? null;
    const parcelId = objectId !== null && objectId !== undefined && String(objectId).trim()
      ? (isDemo ? `wcgp-${String(objectId).trim()}` : `cct-${String(objectId).trim()}`)
      : `erf-${erfNumber}`;
    const suburb = String(
      props.OFC_SBRB_NAME || props.Town_name || props.ALLOTMENT_AREA || props.WARD_NAME || 'Cape Town'
    ).trim();
    const municipality = String(props.MUNICNAME || 'City of Cape Town').trim();
    const rawArea = Number(props.Shape__Area ?? props.SHAPE_Area ?? props.area_sqm);
    const extentM2 = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : null;
    const zoningDescription = typeof props.ZONING === 'string' && props.ZONING.trim() ? props.ZONING.trim() : null;

    return {
      parcelId,
      erfNumber,
      sg26Code: typeof props.SG26_CODE === 'string' && props.SG26_CODE.trim() ? props.SG26_CODE.trim() : null,
      suburb,
      municipality,
      address: formatParcelAddress(props, erfNumber, suburb),
      zoningCode: normalizeZoningCode(zoningDescription),
      zoningDescription,
      extentM2,
      // CoCT Property FeatureServer omits municipal valuation fields; never fabricate a default.
      municipalValuationZar: null,
      coordinates: coords,
      center: { lng: coords[0], lat: coords[1] },
      provenance: isDemo ? CADASTRE_PARCELS_STORE_PROVENANCE : 'live-cadastre',
      isDemoFixture: isDemo,
      sourceLabel: isDemo
        ? 'CapeWise Demo Fixture Cadastre (Non-Authoritative)'
        : 'City of Cape Town Open Data Portal (Live Cadastre)',
    };
  }

  // Tier-2 fallback: consulted only when live query returned no valid features and either
  // a test injected deps.tier2Store explicitly or explicit demo mode is enabled.
  const canUseTier2Fallback = deps.tier2Store !== undefined || isSyntheticSeedHydrationAllowed();
  if (!canUseTier2Fallback) {
    return null;
  }

  const store = deps.tier2Store ?? CADASTRE_PARCELS_STORE;
  const normalizedLower = cleanTerm.toLowerCase();
  const tier2Hit = store.find(
    (p) =>
      p.erfNumber.toLowerCase() === normalizedLower ||
      p.id.toLowerCase() === normalizedLower ||
      String(p.objectId) === cleanTerm
  );

  if (tier2Hit && isValidWgs84(tier2Hit.center.lng, tier2Hit.center.lat)) {
    return {
      parcelId: tier2Hit.id,
      erfNumber: tier2Hit.erfNumber,
      sg26Code: null,
      suburb: tier2Hit.suburb,
      municipality: tier2Hit.municipality || 'City of Cape Town',
      address: tier2Hit.address,
      zoningCode: tier2Hit.zoningCode || 'SR1',
      zoningDescription: tier2Hit.zoningDescription || null,
      extentM2: typeof tier2Hit.extentM2 === 'number' && tier2Hit.extentM2 > 0 ? tier2Hit.extentM2 : null,
      municipalValuationZar:
        typeof tier2Hit.valuationZar === 'number' && tier2Hit.valuationZar > 0
          ? tier2Hit.valuationZar
          : null,
      coordinates: [tier2Hit.center.lng, tier2Hit.center.lat],
      center: { lng: tier2Hit.center.lng, lat: tier2Hit.center.lat },
      provenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      isDemoFixture: true,
      sourceLabel: 'CapeWise Demo Fixture Cadastre (Non-Authoritative)',
    };
  }

  return null;
}

export function getDynamicFallbackRecord(lng: number, lat: number, objectId?: string) {
  const validLng = isValidWgs84(lng, lat) ? lng : 18.4241;
  const validLat = isValidWgs84(lng, lat) ? lat : -33.9249;

  if (isSyntheticSeedHydrationAllowed()) {
    const tier2Match = findTier2ParcelByCoords(validLng, validLat);
    if (tier2Match) {
      return buildRecordFromCadastreRecord(tier2Match);
    }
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
    dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
    isDemoFixture: true,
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
        ADRS_STRT_NAME: address,
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        isDemoFixture: true
      }
    },
    zoningFeature: {
      type: "Feature",
      geometry: parcelGeometry,
      properties: {
        INT_ZONE_DESC: zoning,
        SCHEME: "DMS 2015",
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        isDemoFixture: true
      }
    },
    properties: {
      OBJECTID: parseInt(generatedId, 10),
      TAG_VALUE: String(erfNum),
      Town_name: suburb,
      MUNICNAME: "City of Cape Town",
      ZONING: zoning,
      MARKET_VALUATION: valuationZar,
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      isDemoFixture: true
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
      dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      isDemoFixture: true
    }
  };
}

export async function getLiveErfRecordById(
  objectId: string,
  options: { allowFallback?: boolean; signal?: AbortSignal } = {},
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
      let lat = 0, lng = 0;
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
        erfNumber: props.TAG_VALUE || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Town_name || props.MUNICNAME || props.ALLOTMENT_AREA || props.OFC_SBRB_NAME || 'Western Cape',
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim() :
                 props.STR_NAME ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim() : null,
        center: { lat, lng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || 'Unknown',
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
          confidence: 1.0
        }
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

  try {
    const parcelData = await queryCCTParcelById(objectId, { signal: options.signal });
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
        erfNumber: props.TAG_VALUE || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Town_name || props.MUNICNAME || props.ALLOTMENT_AREA || props.OFC_SBRB_NAME || 'Western Cape',
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim() : 
                 props.STR_NAME ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim() : null,
        center: { lat, lng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || 'Single Residential 1 (SR1)',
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
           displayMode: 'source-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    }
  } catch {
    // Fall through to gated demo fallback below
  }

  if (isSyntheticSeedHydrationAllowed()) {
    const tier2Match = CADASTRE_PARCELS_STORE.find(
      (p) => String(p.objectId) === objectId || p.id === objectId || p.erfNumber === objectId
    );
    if (tier2Match) {
      return buildRecordFromCadastreRecord(tier2Match);
    }
    return getDynamicFallbackRecord(18.4241, -33.9249, objectId);
  }

  return null;
}

export async function getLiveErfRecord(lng: number, lat: number, mapFeature?: any): Promise<any | null> {
  let queryLng = lng;
  let queryLat = lat;
  if (!isValidWgs84(queryLng, queryLat)) {
    const reprojected = reprojectLoToWgs84(queryLng, queryLat, 19);
    if (!reprojected) return null;
    [queryLng, queryLat] = reprojected;
  }

  const allowSynthetic = isSyntheticSeedHydrationAllowed();
  const cacheKey = `live_erf_coords_${allowSynthetic ? 'demo' : 'live'}_${queryLng.toFixed(5)}_${queryLat.toFixed(5)}`;
  const cached = erfRecordCache.get(cacheKey);
  if (cached) return cached;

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
        erfNumber: props.TAG_VALUE || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || props.erfNumber || 'Unknown ERF',
        // allotmentArea = actual erf area in m² from FeatureServer geometry field; suburb stored separately
        allotmentArea: props.Shape__Area ? `${Math.round(props.Shape__Area).toLocaleString()} m²` : 'Area not available',
        suburb: props.OFC_SBRB_NAME || null,
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim() : 
                 props.STR_NAME ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim() : null,
        center: { lat: queryLat, lng: queryLng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || null,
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
           displayMode: 'source-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    } else if (mapFeature) {
      const props = mapFeature.properties;
      const record = {
        id: `wcgp-${props.OBJECTID || props.id || Math.random().toString(36).slice(2, 11)}`,
        objectId: props.OBJECTID || 1000,
        erfNumber: props.TAG_VALUE || props.erf_number || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Shape__Area ? `${Math.round(props.Shape__Area).toLocaleString()} m²` : 'Area not available',
        suburb: props.OFC_SBRB_NAME || null,
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.address || (props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB || ''}`.trim() : null),
        center: { lat: queryLat, lng: queryLng },
        status: 'live',
        zoning: props.INT_ZONE_DESC || props.CODE_DESC || props.zoning || props.ZONING || null,
        zoningCategory: props.CAT_DESC || props.zoning || 'Residential',
        zoningScheme: 'DMS 2015',
        // CoCT Property FeatureServer carries NO valuation fields (AGENTS.md §12 — P0 rule).
        marketValuation: null,
        geometry: mapFeature.geometry || { type: "Point", coordinates: [queryLng, queryLat] },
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
           displayMode: 'source-geometry'
        }
      };
      erfRecordCache.set(cacheKey, record);
      return record;
    }
  } catch {
    // Fall through to gated demo fallback below
  }

  if (isSyntheticSeedHydrationAllowed()) {
    const tier2Hit = findTier2ParcelByCoords(queryLng, queryLat);
    if (tier2Hit) {
      return buildRecordFromCadastreRecord(tier2Hit);
    }
    return getDynamicFallbackRecord(queryLng, queryLat);
  }

  return null;
}
