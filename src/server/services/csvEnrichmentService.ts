/**
 * ============================================================
 * FILE: src/server/services/csvEnrichmentService.ts
 * PURPOSE:
 *   Server-side batch enrichment engine for bulk CSV parcel imports.
 *   Resolves street addresses (via OpenCage primary / Nominatim fallback),
 *   erf + suburb pairs, WGS84 lat/lng coordinates, and legacy WKT/GeoJSON
 *   geometries against live City of Cape Town (CoCT) ArcGIS FeatureServers
 *   with bounded concurrency, per-request timeouts, and explicit provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0,0].
 *   - Preserve backward compatibility for WKT POINT and GeoJSON geometry rows.
 *   - Forward-geocode street addresses with TTL caching and timeouts.
 *   - Query live CoCT Property and Zoning FeatureServers for parcel polygons,
 *     zoning codes, extent (m²), and official addresses — never demo fixtures.
 *   - Leave valuation null when absent from public CoCT registers (no fabrication).
 *   - Process batches with bounded concurrency and per-row progress callbacks.
 *
 * ARCHITECTURE ROLE:
 *   Service layer consumed by src/server/routes/importRoutes.ts.
 *   Dependencies are injectable so route tests run deterministically offline.
 *
 * KEY ELEMENTS:
 *   - ImportColumnMapping, EnrichedRowResult, CsvEnrichmentDeps
 *   - enrichCsvBatch(rows, mapping, deps, onRowProcessed)
 *   - isValidLngLat, parseWktPoint, parseGeoJSONGeometry
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point), @turf/centroid
 *   - ../../config/cctOpenDataConfig.ts (live CoCT FeatureServer URLs)
 *   - ../../services/SpatialComputationService.ts (topology validation)
 *
 * DATA FLOW:
 *   Input: parsed CSV rows + optional columnMapping + optional injected deps
 *   Output: ordered EnrichedRowResult[] with geometry, zoning, status, provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation for bulk address/erf CSV import parity.
 *
 * AI AGENT NOTES:
 *   - Never import or fall back to CADASTRE_PARCELS_STORE / demo fixtures.
 *   - Never fabricate municipal valuations; leave valuationZar null when absent.
 *   - Always enforce [lng, lat] order and reject Null Island [0,0].
 * ============================================================
 */

import { point } from '@turf/helpers';
import centroid from '@turf/centroid';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.ts';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';

export type CsvRowValue = string | number | boolean | null;
export type CsvRowRecord = Record<string, CsvRowValue>;

export interface ImportColumnMapping {
  streetAddress?: string;
  erfNumber?: string;
  suburb?: string;
  latitude?: string;
  longitude?: string;
  wkt?: string;
  geojson?: string;
}

export type EnrichedRowStatus = 'matched' | 'ambiguous' | 'failed';

export interface EnrichedRowResult {
  row: number;
  status: EnrichedRowStatus;
  field: string | null;
  reason: string | null;
  originalRow: CsvRowRecord;
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  zoningDescription: string | null;
  extentM2: number | null;
  valuationZar: number | null;
  lng: number | null;
  lat: number | null;
  geometry: GeoJSON.Geometry | null;
  provenance: string;
  verificationStatus: 'verified-source-record' | 'user-supplied' | 'ambiguous' | 'unmatched';
  retrievedAt: string;
}

export interface GeocodeCandidate {
  lng: number;
  lat: number;
  address: string;
  source: 'opencage' | 'nominatim';
}

export interface CsvEnrichmentDeps {
  geocodeAddress?: (query: string) => Promise<GeocodeCandidate | null>;
  queryParcelsByPoint?: (lng: number, lat: number) => Promise<GeoJSON.Feature[]>;
  queryParcelsByErfSuburb?: (erfNumber: string, suburb: string) => Promise<GeoJSON.Feature[]>;
  queryZoningByPoint?: (lng: number, lat: number) => Promise<GeoJSON.Feature | null>;
  maxConcurrency?: number;
  timeoutMs?: number;
}

export const MAX_FIELDS_PER_ROW = 100;
export const DEFAULT_ENRICHMENT_CONCURRENCY = 5;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8000;

const GEOCODE_CACHE_TTL_MS = 10 * 60 * 1000;
const geocodeCache = new Map<string, { candidate: GeocodeCandidate | null; expiresAt: number }>();

export const isNullIsland = ([lng, lat]: [number, number]): boolean => lng === 0 && lat === 0;

export const isValidLngLat = ([lng, lat]: [number, number]): boolean =>
  Number.isFinite(lng) &&
  Number.isFinite(lat) &&
  !Number.isNaN(lng) &&
  !Number.isNaN(lat) &&
  lng >= -180 &&
  lng <= 180 &&
  lat >= -90 &&
  lat <= 90 &&
  !isNullIsland([lng, lat]);

/** Minimal WKT point parser: "POINT (lng lat)" handled as lng-first. */
export const parseWktPoint = (wkt: string): { lng: number; lat: number } | null => {
  const m = wkt.trim().match(/^POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (isValidLngLat([a, b])) return { lng: a, lat: b };
  if (isValidLngLat([b, a])) return { lng: b, lat: a };
  return null;
};

export const parseGeoJSONGeometry = (raw: string): GeoJSON.Geometry | null => {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.type && parsed?.coordinates) return parsed as GeoJSON.Geometry;
  } catch {
    // not JSON
  }
  return null;
};

/** Walk every coordinate in a geometry and invoke fn. */
export function coordEach(geom: GeoJSON.Geometry, fn: (coord: number[]) => void): void {
  const coords = (geom as { coordinates?: unknown }).coordinates;
  if (!coords) return;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') fn(c as number[]);
    else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(coords);
}

function getGeometryCenter(geom: GeoJSON.Geometry): { lng: number; lat: number } | null {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  }
  try {
    const c = centroid({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = c.geometry.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  } catch {
    return null;
  }
}

function getFieldValue(
  row: CsvRowRecord,
  mappedColumn: string | undefined,
  fallbackAliases: string[]
): string {
  if (mappedColumn && Object.prototype.hasOwnProperty.call(row, mappedColumn)) {
    const v = row[mappedColumn];
    return v == null ? '' : String(v).trim();
  }
  if (mappedColumn) return '';

  const lowerKeys = new Map<string, string>();
  for (const key of Object.keys(row)) {
    lowerKeys.set(key.toLowerCase().trim(), key);
  }
  for (const alias of fallbackAliases) {
    const actualKey = lowerKeys.get(alias.toLowerCase());
    if (actualKey !== undefined) {
      const v = row[actualKey];
      if (v != null && String(v).trim() !== '') {
        return String(v).trim();
      }
    }
  }
  return '';
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Upstream HTTP ${response.status}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

function getOpenCageKey(): string | null {
  const key = process.env.OPENCAGE_API_KEY || process.env.GEOCODING_API_KEY;
  if (!key) return null;
  const k = key.trim().toLowerCase();
  if (k.length <= 10 || k.includes('your_') || k.includes('placeholder') || k.includes('dummy')) {
    return null;
  }
  return key.trim();
}

async function defaultGeocodeAddress(
  query: string,
  timeoutMs: number
): Promise<GeocodeCandidate | null> {
  const cacheKey = query.toLowerCase().trim();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.candidate;
  }

  let candidate: GeocodeCandidate | null = null;
  const openCageKey = getOpenCageKey();

  if (openCageKey) {
    try {
      const url = new URL('https://api.opencagedata.com/geocode/v1/json');
      url.searchParams.set('q', query);
      url.searchParams.set('key', openCageKey);
      url.searchParams.set('limit', '1');
      url.searchParams.set('countrycode', 'za');
      const data = (await fetchJsonWithTimeout(
        url.toString(),
        {
          Accept: 'application/json',
          'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)',
        },
        timeoutMs
      )) as { results?: Array<{ formatted?: string; geometry?: { lat?: number; lng?: number } }> };
      const first = data?.results?.[0];
      const lat = Number(first?.geometry?.lat);
      const lng = Number(first?.geometry?.lng);
      if (isValidLngLat([lng, lat])) {
        candidate = {
          lng,
          lat,
          address: first?.formatted || query,
          source: 'opencage',
        };
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  if (!candidate) {
    try {
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.searchParams.set('q', query);
      url.searchParams.set('format', 'json');
      url.searchParams.set('limit', '1');
      url.searchParams.set('countrycodes', 'za');
      url.searchParams.set('accept-language', 'en');
      const data = (await fetchJsonWithTimeout(
        url.toString(),
        {
          Accept: 'application/json',
          'User-Agent': 'CapeWise/1.0 (contact: ops@capewise.example)',
        },
        timeoutMs
      )) as Array<{ lat?: string; lon?: string; display_name?: string }>;
      const first = Array.isArray(data) ? data[0] : undefined;
      const lat = Number(first?.lat);
      const lng = Number(first?.lon);
      if (isValidLngLat([lng, lat])) {
        candidate = {
          lng,
          lat,
          address: first?.display_name || query,
          source: 'nominatim',
        };
      }
    } catch {
      candidate = null;
    }
  }

  geocodeCache.set(cacheKey, { candidate, expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS });
  if (geocodeCache.size > 500) {
    const oldest = geocodeCache.keys().next().value;
    if (oldest !== undefined) geocodeCache.delete(oldest);
  }
  return candidate;
}

async function defaultQueryParcelsByPoint(
  lng: number,
  lat: number,
  timeoutMs: number
): Promise<GeoJSON.Feature[]> {
  if (!isValidLngLat([lng, lat])) return [];
  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true&resultRecordCount=5`;
  try {
    const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
      features?: GeoJSON.Feature[];
    };
    return Array.isArray(data?.features) ? data.features : [];
  } catch {
    return [];
  }
}

async function defaultQueryParcelsByErfSuburb(
  erfNumber: string,
  suburb: string,
  timeoutMs: number
): Promise<GeoJSON.Feature[]> {
  const cleanErf = erfNumber.trim();
  const cleanSuburb = suburb.trim();
  if (!cleanErf || !cleanSuburb) return [];
  if (!/^[A-Za-z0-9\-/ ]{1,40}$/.test(cleanErf)) return [];

  const escapedErf = cleanErf.replace(/'/g, "''");
  const escapedSuburb = cleanSuburb.toUpperCase().replace(/'/g, "''");
  const where = `PRTY_NMBR = '${escapedErf}' AND UPPER(OFC_SBRB_NAME) LIKE '%${escapedSuburb}%'`;
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=${encodeURIComponent(where)}&outSR=4326&outFields=*&returnGeometry=true&resultRecordCount=10`;

  try {
    const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
      features?: GeoJSON.Feature[];
      error?: unknown;
    };
    if (data?.error) return [];
    return Array.isArray(data?.features) ? data.features : [];
  } catch {
    return [];
  }
}

async function defaultQueryZoningByPoint(
  lng: number,
  lat: number,
  timeoutMs: number
): Promise<GeoJSON.Feature | null> {
  if (!isValidLngLat([lng, lat])) return null;
  const geometry = encodeURIComponent(
    JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
  );
  const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=false&resultRecordCount=1`;
  try {
    const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
      features?: GeoJSON.Feature[];
    };
    return Array.isArray(data?.features) && data.features.length > 0 ? data.features[0] : null;
  } catch {
    return null;
  }
}

function extractParcelAttributes(
  feature: GeoJSON.Feature,
  zoningFeature: GeoJSON.Feature | null,
  fallbackErf: string | null,
  fallbackAddress: string | null,
  fallbackSuburb: string | null
) {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const zProps = (zoningFeature?.properties ?? {}) as Record<string, unknown>;

  const erfNumber =
    stringOrNull(props.PRTY_NMBR) ??
    stringOrNull(props.TAG_VALUE) ??
    stringOrNull(props.ERF_NMBR) ??
    stringOrNull(props.erfNumber) ??
    fallbackErf;

  const suburb =
    stringOrNull(props.OFC_SBRB_NAME) ??
    stringOrNull(props.Town_name) ??
    stringOrNull(props.ALLOTMENT_AREA) ??
    stringOrNull(props.suburb) ??
    fallbackSuburb;

  let address: string | null = null;
  if (props.STR_NAME) {
    const parts = [props.ADR_NO, props.ADR_NO_SFX, props.STR_NAME, props.LU_STR_NAME_TYPE]
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v).trim());
    address = parts.join(' ') + (suburb ? `, ${suburb}` : '');
  } else if (props.ADRS_STRT_NAME) {
    const parts = [props.ADRS_STRT_NO, props.ADRS_STRT_NAME]
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v).trim());
    address = parts.join(' ') + (suburb ? `, ${suburb}` : '');
  } else {
    address = stringOrNull(props.FULL_ADR) ?? fallbackAddress;
  }

  const zoningCode =
    stringOrNull(zProps.INT_ZONE_CODE) ??
    stringOrNull(zProps.LU_IZNG_CD_KEY) ??
    stringOrNull(zProps.CODE_DESC) ??
    stringOrNull(props.ZONING) ??
    null;

  const zoningDescription =
    stringOrNull(zProps.INT_ZONE_DESC) ??
    stringOrNull(zProps.INT_ZONE_VALUE) ??
    stringOrNull(props.ZONING) ??
    zoningCode;

  const rawArea = props.Shape__Area ?? props.extentM2;
  const extentM2 =
    rawArea != null && Number.isFinite(Number(rawArea)) && Number(rawArea) > 0
      ? Math.round(Number(rawArea) * 100) / 100
      : null;

  // Never fabricate municipal valuations: only use explicit numeric valuation if present on live record.
  const rawVal = props.MARKET_VALUATION ?? props.VALUATION;
  const valuationZar =
    rawVal != null && Number.isFinite(Number(rawVal)) && Number(rawVal) > 0 ? Number(rawVal) : null;

  return {
    erfNumber,
    address,
    suburb,
    zoningCode,
    zoningDescription,
    extentM2,
    valuationZar,
  };
}

function stringOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function buildFailedResult(
  rowNum: number,
  originalRow: CsvRowRecord,
  field: string | null,
  reason: string,
  retrievedAt: string,
  status: 'failed' | 'ambiguous' = 'failed',
  partial?: Partial<EnrichedRowResult>
): EnrichedRowResult {
  return {
    row: rowNum,
    status,
    field,
    reason,
    originalRow,
    erfNumber: partial?.erfNumber ?? null,
    address: partial?.address ?? null,
    suburb: partial?.suburb ?? null,
    zoningCode: null,
    zoningDescription: null,
    extentM2: null,
    valuationZar: null,
    lng: partial?.lng ?? null,
    lat: partial?.lat ?? null,
    geometry: null,
    provenance:
      status === 'ambiguous'
        ? 'City of Cape Town Property FeatureServer (ambiguous match)'
        : 'Unmatched',
    verificationStatus: status === 'ambiguous' ? 'ambiguous' : 'unmatched',
    retrievedAt,
  };
}

function buildLiveProvenance(geocodeSource?: 'opencage' | 'nominatim'): string {
  const base = 'City of Cape Town Property FeatureServer (services6.arcgis.com)';
  if (!geocodeSource) return base;
  return `${base} + ${geocodeSource === 'opencage' ? 'OpenCage' : 'OSM Nominatim'} geocoder`;
}

async function enrichSingleRow(
  row: CsvRowRecord,
  rowNum: number,
  mapping: ImportColumnMapping | undefined,
  resolvedDeps: {
    geocodeAddress: (query: string) => Promise<GeocodeCandidate | null>;
    queryParcelsByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature[]>;
    queryParcelsByErfSuburb: (erfNumber: string, suburb: string) => Promise<GeoJSON.Feature[]>;
    queryZoningByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature | null>;
  }
): Promise<EnrichedRowResult> {
  const retrievedAt = new Date().toISOString();
  const objKeys = Object.keys(row);

  if (objKeys.length > MAX_FIELDS_PER_ROW) {
    return buildFailedResult(
      rowNum,
      row,
      null,
      `Too many fields (max ${MAX_FIELDS_PER_ROW})`,
      retrievedAt
    );
  }

  const erfNumber = getFieldValue(row, mapping?.erfNumber, [
    'erfNumber',
    'erf_number',
    'erf_no',
    'erf',
    'PRTY_NMBR',
    'ERF_NUMBER',
    'id',
  ]);
  const suburb = getFieldValue(row, mapping?.suburb, [
    'suburb',
    'OFC_SBRB_NAME',
    'town',
    'town_name',
    'allotment',
    'allotment_area',
  ]);
  const streetAddress = getFieldValue(row, mapping?.streetAddress, [
    'streetAddress',
    'street_address',
    'address',
    'full_address',
    'property_address',
    'location',
    'site_address',
  ]);
  const latRaw = getFieldValue(row, mapping?.latitude, ['latitude', 'lat']);
  const lngRaw = getFieldValue(row, mapping?.longitude, ['longitude', 'lng', 'lon', 'long']);
  const wktRaw = getFieldValue(row, mapping?.wkt, ['wkt', 'geometry_wkt', 'wkt_geometry']);
  const geojsonRaw = getFieldValue(row, mapping?.geojson, ['geojson', 'geometry', 'geom']);

  // ---- Path 1: Legacy WKT / GeoJSON geometry (100% backward compatible) ----
  if (wktRaw || geojsonRaw) {
    if (!erfNumber) {
      return buildFailedResult(rowNum, row, 'erfNumber', 'Missing erfNumber / id', retrievedAt);
    }
    let geometry: GeoJSON.Geometry | null = null;
    if (wktRaw) {
      const pt = parseWktPoint(wktRaw);
      if (!pt) {
        return buildFailedResult(
          rowNum,
          row,
          'wkt',
          'Invalid WKT point; expected POINT(lng lat)',
          retrievedAt
        );
      }
      if (!isValidLngLat([pt.lng, pt.lat])) {
        return buildFailedResult(
          rowNum,
          row,
          'wkt',
          'Coordinate out of range or null-island [0,0]',
          retrievedAt
        );
      }
      geometry = point([pt.lng, pt.lat]).geometry;
    } else if (geojsonRaw) {
      const geom = parseGeoJSONGeometry(geojsonRaw);
      if (!geom) {
        return buildFailedResult(rowNum, row, 'geojson', 'Invalid GeoJSON geometry', retrievedAt);
      }
      let bad = false;
      coordEach(geom, (coord) => {
        if (!isValidLngLat([coord[0], coord[1]])) bad = true;
      });
      if (bad) {
        return buildFailedResult(
          rowNum,
          row,
          'geojson',
          'Coordinate out of range or null-island [0,0]',
          retrievedAt
        );
      }
      geometry = geom;
    }

    if (!geometry) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        'Missing wkt or geojson geometry field',
        retrievedAt
      );
    }

    const topo = SpatialComputationService.validateGeometry(geometry);
    if (!topo.isValid) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        topo.errorReason || 'Invalid geometry (self-intersecting or malformed)',
        retrievedAt
      );
    }

    const center = getGeometryCenter(geometry);
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      erfNumber,
      address: streetAddress || null,
      suburb: suburb || null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: null,
      lng: center?.lng ?? null,
      lat: center?.lat ?? null,
      geometry,
      provenance: 'User-supplied geometry (WKT/GeoJSON)',
      verificationStatus: 'user-supplied',
      retrievedAt,
    };
  }

  // ---- Path 2: Explicit latitude + longitude coordinates ----
  if (latRaw !== '' || lngRaw !== '') {
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (latRaw === '' || lngRaw === '' || !isValidLngLat([lng, lat])) {
      return buildFailedResult(
        rowNum,
        row,
        'coordinates',
        'Invalid coordinates: expected valid WGS84 latitude/longitude and non-zero [0,0]',
        retrievedAt,
        'failed',
        { erfNumber: erfNumber || null, address: streetAddress || null, suburb: suburb || null }
      );
    }

    const parcels = await resolvedDeps.queryParcelsByPoint(lng, lat);
    if (parcels.length === 1 && parcels[0].geometry) {
      const feature = parcels[0];
      const topo = SpatialComputationService.validateGeometry(feature.geometry);
      if (topo.isValid) {
        const center = getGeometryCenter(feature.geometry) ?? { lng, lat };
        const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
        const attrs = extractParcelAttributes(
          feature,
          zoningFeature,
          erfNumber || null,
          streetAddress || null,
          suburb || null
        );
        return {
          row: rowNum,
          status: 'matched',
          field: null,
          reason: null,
          originalRow: row,
          ...attrs,
          lng: center.lng,
          lat: center.lat,
          geometry: feature.geometry,
          provenance: buildLiveProvenance(),
          verificationStatus: 'verified-source-record',
          retrievedAt,
        };
      }
    }

    // No CoCT polygon at coordinates: preserve validated user-supplied Point with honest provenance
    const ptGeom = point([lng, lat]).geometry;
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      erfNumber: erfNumber || `coord-${rowNum}`,
      address: streetAddress || null,
      suburb: suburb || null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: null,
      lng,
      lat,
      geometry: ptGeom,
      provenance: 'User-supplied coordinates (no CoCT cadastre polygon at point)',
      verificationStatus: 'user-supplied',
      retrievedAt,
    };
  }

  // ---- Path 3: Erf number + suburb lookup against live CoCT cadastre ----
  if (erfNumber && suburb) {
    const matches = await resolvedDeps.queryParcelsByErfSuburb(erfNumber, suburb);
    if (matches.length === 0) {
      return buildFailedResult(
        rowNum,
        row,
        'erfNumber',
        `No CoCT cadastre parcel found for Erf ${erfNumber} in ${suburb}`,
        retrievedAt,
        'failed',
        { erfNumber, suburb }
      );
    }
    if (matches.length > 1) {
      const matchedSuburbs = Array.from(
        new Set(
          matches
            .map((m) =>
              String((m.properties as Record<string, unknown>)?.OFC_SBRB_NAME ?? '').trim()
            )
            .filter(Boolean)
        )
      ).slice(0, 4);
      const detail = matchedSuburbs.length > 0 ? ` (${matchedSuburbs.join(', ')})` : '';
      return buildFailedResult(
        rowNum,
        row,
        'erfNumber',
        `Ambiguous Erf ${erfNumber} in ${suburb}: ${matches.length} candidate parcels matched${detail}`,
        retrievedAt,
        'ambiguous',
        { erfNumber, suburb }
      );
    }

    const feature = matches[0];
    if (!feature.geometry) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        `Matched Erf ${erfNumber} has no geometry in CoCT cadastre`,
        retrievedAt,
        'failed',
        { erfNumber, suburb }
      );
    }
    const topo = SpatialComputationService.validateGeometry(feature.geometry);
    if (!topo.isValid) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        topo.errorReason || 'Invalid parcel geometry from CoCT cadastre',
        retrievedAt,
        'failed',
        { erfNumber, suburb }
      );
    }
    const center = getGeometryCenter(feature.geometry);
    if (!center) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        'Could not compute valid WGS84 centroid for parcel',
        retrievedAt,
        'failed',
        { erfNumber, suburb }
      );
    }
    const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
    const attrs = extractParcelAttributes(
      feature,
      zoningFeature,
      erfNumber,
      streetAddress || null,
      suburb
    );
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      ...attrs,
      lng: center.lng,
      lat: center.lat,
      geometry: feature.geometry,
      provenance: buildLiveProvenance(),
      verificationStatus: 'verified-source-record',
      retrievedAt,
    };
  }

  // ---- Path 4: Street address geocoding + live CoCT cadastre match ----
  if (streetAddress) {
    let query = streetAddress;
    if (suburb && !query.toLowerCase().includes(suburb.toLowerCase())) {
      query = `${query}, ${suburb}`;
    }
    if (!/cape town|south africa/i.test(query)) {
      query = `${query}, Cape Town, South Africa`;
    }

    const geocoded = await resolvedDeps.geocodeAddress(query);
    if (!geocoded || !isValidLngLat([geocoded.lng, geocoded.lat])) {
      return buildFailedResult(
        rowNum,
        row,
        'streetAddress',
        `Could not geocode address "${streetAddress}"`,
        retrievedAt,
        'failed',
        { address: streetAddress, suburb: suburb || null, erfNumber: erfNumber || null }
      );
    }

    const parcels = await resolvedDeps.queryParcelsByPoint(geocoded.lng, geocoded.lat);
    if (parcels.length === 0) {
      return buildFailedResult(
        rowNum,
        row,
        'streetAddress',
        `Geocoded "${streetAddress}" to [${geocoded.lng.toFixed(5)}, ${geocoded.lat.toFixed(5)}] but no CoCT cadastre parcel found at location`,
        retrievedAt,
        'failed',
        {
          address: streetAddress,
          suburb: suburb || null,
          erfNumber: erfNumber || null,
          lng: geocoded.lng,
          lat: geocoded.lat,
        }
      );
    }

    let selected: GeoJSON.Feature | null = parcels.length === 1 ? parcels[0] : null;
    if (!selected && parcels.length > 1) {
      // Attempt disambiguation by erfNumber or suburb if provided
      const filtered = parcels.filter((f) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const pErf = String(p.PRTY_NMBR ?? p.TAG_VALUE ?? '').trim();
        const pSub = String(p.OFC_SBRB_NAME ?? '').toLowerCase();
        if (erfNumber && pErf === erfNumber) return true;
        if (suburb && pSub.includes(suburb.toLowerCase())) return true;
        return false;
      });
      if (filtered.length === 1) {
        selected = filtered[0];
      } else {
        return buildFailedResult(
          rowNum,
          row,
          'streetAddress',
          `Ambiguous cadastre match for "${streetAddress}": ${parcels.length} overlapping CoCT parcels found`,
          retrievedAt,
          'ambiguous',
          {
            address: streetAddress,
            suburb: suburb || null,
            erfNumber: erfNumber || null,
            lng: geocoded.lng,
            lat: geocoded.lat,
          }
        );
      }
    }

    if (!selected?.geometry) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        'Matched CoCT parcel has no geometry',
        retrievedAt,
        'failed',
        { address: streetAddress, lng: geocoded.lng, lat: geocoded.lat }
      );
    }
    const topo = SpatialComputationService.validateGeometry(selected.geometry);
    if (!topo.isValid) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        topo.errorReason || 'Invalid parcel geometry from CoCT cadastre',
        retrievedAt,
        'failed',
        { address: streetAddress, lng: geocoded.lng, lat: geocoded.lat }
      );
    }
    const center = getGeometryCenter(selected.geometry) ?? { lng: geocoded.lng, lat: geocoded.lat };
    const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
    const attrs = extractParcelAttributes(
      selected,
      zoningFeature,
      erfNumber || null,
      streetAddress,
      suburb || null
    );

    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      ...attrs,
      lng: center.lng,
      lat: center.lat,
      geometry: selected.geometry,
      provenance: buildLiveProvenance(geocoded.source),
      verificationStatus: 'verified-source-record',
      retrievedAt,
    };
  }

  // ---- No valid resolution path present ----
  return buildFailedResult(
    rowNum,
    row,
    'geometry',
    erfNumber
      ? 'Missing wkt/geojson geometry, coordinates, street address, or suburb for erf lookup'
      : 'Missing wkt or geojson geometry field (or street address / erf + suburb / coordinates)',
    retrievedAt,
    'failed',
    { erfNumber: erfNumber || null, suburb: suburb || null }
  );
}

/**
 * Enrich a batch of CSV rows using a bounded-concurrency worker pool.
 * Preserves input row order in the returned array and invokes onRowProcessed
 * as each individual row finishes.
 */
export async function enrichCsvBatch(
  rows: CsvRowRecord[],
  mapping?: ImportColumnMapping,
  deps?: CsvEnrichmentDeps,
  onRowProcessed?: (result: EnrichedRowResult) => void
): Promise<EnrichedRowResult[]> {
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const maxConcurrency = Math.max(
    1,
    Math.min(10, deps?.maxConcurrency ?? DEFAULT_ENRICHMENT_CONCURRENCY)
  );

  const resolvedDeps = {
    geocodeAddress: deps?.geocodeAddress ?? ((q: string) => defaultGeocodeAddress(q, timeoutMs)),
    queryParcelsByPoint:
      deps?.queryParcelsByPoint ??
      ((lng: number, lat: number) => defaultQueryParcelsByPoint(lng, lat, timeoutMs)),
    queryParcelsByErfSuburb:
      deps?.queryParcelsByErfSuburb ??
      ((erf: string, sub: string) => defaultQueryParcelsByErfSuburb(erf, sub, timeoutMs)),
    queryZoningByPoint:
      deps?.queryZoningByPoint ??
      ((lng: number, lat: number) => defaultQueryZoningByPoint(lng, lat, timeoutMs)),
  };

  const results: EnrichedRowResult[] = new Array(rows.length);
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < rows.length) {
      const idx = nextIndex++;
      const res = await enrichSingleRow(rows[idx], idx + 1, mapping, resolvedDeps);
      results[idx] = res;
      onRowProcessed?.(res);
    }
  };

  const workerCount = Math.min(maxConcurrency, rows.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
