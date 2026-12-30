/**
 * ============================================================
 * FILE: src/server/commercial/coctErfLookupService.ts
 * PURPOSE:
 *   Live City of Cape Town (CoCT) ArcGIS FeatureServer erf lookup and
 *   suburb disambiguation service for paid commercial dossier checkout.
 *
 * RESPONSIBILITIES:
 *   - Query live CoCT Property FeatureServer (CCT_OPEN_DATA_CONFIG.parcelsEndpoint)
 *     by erf number (PRTY_NMBR) with strict input sanitization and timeout.
 *   - Enrich missing zoning codes from CoCT Zoning FeatureServer
 *     (CCT_OPEN_DATA_CONFIG.zoningEndpoint) via SL_LAND_PRCL_KEY or centroid point.
 *   - Extract valid EPSG:4326 [lng, lat] centroid coordinates (rejecting Null Island).
 *   - Return structured disambiguation (ERF_AMBIGUOUS) when multiple suburbs match.
 *   - Fail closed on upstream unavailability — NEVER fall back to synthetic demo fixtures.
 *
 * ARCHITECTURE ROLE:
 *   Server-side domain service consumed by GET /api/commercial/lookup/erf,
 *   GET /api/commercial/lookup/address, and commercial fulfillment workflows in server.ts.
 *
 * KEY ELEMENTS:
 *   - lookupLiveCoctErf
 *   - searchLiveCoctAddresses
 *   - parseCoctAddressQuery
 *   - LiveCoctParcelRecord
 *   - LiveCoctAddressMatch
 *   - CoctErfLookupResult
 *
 * DEPENDENCIES:
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *
 * DATA FLOW:
 *   Input: erfNumber, optional suburb, optional fetch implementation
 *   Output: CoctErfLookupResult (found | ambiguous | not_found | not_found_in_suburb)
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace demo-only CADASTRE_PARCELS_STORE filtering
 *     in GET /api/commercial/lookup/erf with live City of Cape Town cadastre queries.
 *   - 2026-12-28: Added bounded LRU TTL + single-flight coalescing cache, SQL suburb
 *     pushdown (resultRecordCount=5), returnGeometry=false un-suburbed disambiguation,
 *     and parallel OBJECTID geometry + SL_LAND_PRCL_KEY zoning enrichment.
 *
 * AI AGENT NOTES:
 *   - Never import or fall back to CADASTRE_PARCELS_STORE / DEMO_FIXTURE_CADASTRE.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude] with Null Island rejected.
 * ============================================================
 */

import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.js';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards.js';
import { BoundedTtlCoalescingCache } from '../cache/boundedTtlCoalescingCache.js';

export interface LiveCoctParcelRecord {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  extentM2: number | null;
  zoning: string;
  address: string;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  landParcelKey?: string;
  wardName?: string;
  source: 'coct-property-featureserver';
}

export type CoctErfLookupResult =
  | { status: 'found'; parcel: LiveCoctParcelRecord }
  | { status: 'ambiguous'; suburbs: string[] }
  | { status: 'not_found' }
  | { status: 'not_found_in_suburb' };

export interface CoctLookupOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  bypassCache?: boolean;
}

export class CoctCadastreUnavailableError extends Error {
  public readonly code = 'COCT_CADASTRE_UNAVAILABLE';
  public readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'CoctCadastreUnavailableError';
  }
}

const VALID_ERF_PATTERN = /^[A-Z0-9\-/ ]{1,32}$/i;
const COCT_ERF_CACHE_MAX_ENTRIES = 500;
const COCT_ERF_POSITIVE_TTL_MS = 15 * 60 * 1000;
const COCT_ERF_NEGATIVE_TTL_MS = 60 * 1000;
const ANY_SUBURB_SENTINEL = '__ANY_SUBURB__';

const PARCEL_OUT_FIELDS =
  'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,PRTY_NMBR,ZONING,Shape__Area';

const coctErfLookupCache = new BoundedTtlCoalescingCache<CoctErfLookupResult>(
  COCT_ERF_CACHE_MAX_ENTRIES,
  COCT_ERF_POSITIVE_TTL_MS,
);

function buildCacheKey(erfNumber: string, suburbFilter: string): string {
  return `${erfNumber}::${suburbFilter || ANY_SUBURB_SENTINEL}`;
}

function resolveResultTtlMs(result: CoctErfLookupResult): number {
  if (result.status === 'found' || result.status === 'ambiguous') {
    return COCT_ERF_POSITIVE_TTL_MS;
  }
  return COCT_ERF_NEGATIVE_TTL_MS;
}

export function clearCoctErfLookupCacheForTesting(): void {
  coctErfLookupCache.clear();
}

function extractCentroidFromGeometry(geometry: any): [number, number] | null {
  if (!geometry || typeof geometry !== 'object') return null;

  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
    const [lng, lat] = geometry.coordinates;
    return isValidLngLat(Number(lng), Number(lat), NULL_ISLAND_EPSILON_1E4) ? [Number(lng), Number(lat)] : null;
  }

  let ring: number[][] | null = null;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates?.[0])) {
    ring = geometry.coordinates[0];
  } else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates?.[0]?.[0])) {
    ring = geometry.coordinates[0][0];
  }

  if (!ring || ring.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
        sumLng += lng;
        sumLat += lat;
        count += 1;
      }
    }
  }

  if (count === 0) return null;
  const avgLng = Number((sumLng / count).toFixed(6));
  const avgLat = Number((sumLat / count).toFixed(6));
  return isValidLngLat(avgLng, avgLat, NULL_ISLAND_EPSILON_1E4) ? [avgLng, avgLat] : null;
}

function buildAddress(props: Record<string, any>): string {
  const streetNo = [props.ADR_NO, props.ADR_NO_SFX].filter(Boolean).join('').trim();
  const streetName = [props.STR_NAME, props.LU_STR_NAME_TYPE].filter(Boolean).join(' ').trim();
  const suburb = String(props.OFC_SBRB_NAME || props.ALT_NAME || '').trim();
  const streetLine = [streetNo, streetName].filter(Boolean).join(' ').trim();
  if (streetLine && suburb) return `${streetLine}, ${suburb}`;
  if (streetLine) return streetLine;
  if (suburb) return `Erf ${props.PRTY_NMBR || ''}, ${suburb}`.trim();
  return '';
}

function normalizeSuburb(props: Record<string, any>): string {
  return String(props.OFC_SBRB_NAME || props.ALT_NAME || '').trim();
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

async function fetchArcgisJson(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<any> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: any) {
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre service unreachable: ${err?.message || 'network error'}`
    );
  }

  if (!response.ok) {
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre service returned HTTP ${response.status}`
    );
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new CoctCadastreUnavailableError('City of Cape Town cadastre service returned invalid JSON');
  }

  if (data?.error) {
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre query error: ${data.error.message || 'upstream error'}`
    );
  }

  return data;
}

async function fetchParcelGeometryByObjectId(
  objectId: number,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<[number, number] | null> {
  const queryParams = new URLSearchParams({
    f: 'geojson',
    where: `OBJECTID = ${objectId}`,
    outFields: 'OBJECTID',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '1',
  });
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${queryParams.toString()}`;
  const data = await fetchArcgisJson(url, fetchFn, timeoutMs);
  const feature = Array.isArray(data?.features) ? data.features[0] : null;
  return extractCentroidFromGeometry(feature?.geometry);
}

async function fetchZoningForParcel(
  parcel: { landParcelKey?: string; coordinates: [number, number] | null },
  fetchFn: typeof fetch,
  timeoutMs: number
): Promise<string> {
  try {
    const params = new URLSearchParams({
      f: 'geojson',
      outFields: 'SL_LAND_PRCL_KEY,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE,LU_IZNG_CD_KEY',
      returnGeometry: 'false',
      resultRecordCount: '1',
    });

    if (parcel.landParcelKey) {
      const escapedKey = escapeSqlLiteral(String(parcel.landParcelKey).trim());
      params.set('where', `SL_LAND_PRCL_KEY = '${escapedKey}'`);
    } else if (parcel.coordinates) {
      const [lng, lat] = parcel.coordinates;
      params.set('where', '1=1');
      params.set('geometry', JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
      params.set('geometryType', 'esriGeometryPoint');
      params.set('inSR', '4326');
      params.set('spatialRel', 'esriSpatialRelIntersects');
    } else {
      return '';
    }

    const res = await fetchFn(`${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?${params.toString()}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return '';
    const json = (await res.json()) as any;
    const props = json?.features?.[0]?.properties;
    if (!props) return '';
    return String(props.INT_ZONE_CODE || props.INT_ZONE_VALUE || props.INT_ZONE_DESC || '').trim();
  } catch {
    return '';
  }
}

async function executeLiveCoctErfLookup(
  erfNumber: string,
  suburbFilter: string,
  rawSuburb: string | undefined,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<CoctErfLookupResult> {
  const escapedErf = escapeSqlLiteral(erfNumber);
  const where = suburbFilter
    ? `PRTY_NMBR = '${escapedErf}' AND (UPPER(OFC_SBRB_NAME) = '${escapeSqlLiteral(suburbFilter)}' OR UPPER(ALT_NAME) = '${escapeSqlLiteral(suburbFilter)}')`
    : `PRTY_NMBR = '${escapedErf}'`;

  const queryParams = new URLSearchParams({
    f: 'geojson',
    where,
    outFields: PARCEL_OUT_FIELDS,
    returnGeometry: suburbFilter ? 'true' : 'false',
    outSR: '4326',
    resultRecordCount: suburbFilter ? '5' : '50',
  });

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${queryParams.toString()}`;
  const data = await fetchArcgisJson(url, fetchFn, timeoutMs);

  const features: any[] = Array.isArray(data?.features) ? data.features : [];
  if (features.length === 0) {
    return suburbFilter ? { status: 'not_found_in_suburb' } : { status: 'not_found' };
  }

  const uniqueSuburbs = Array.from(
    new Set(
      features
        .map((f) => normalizeSuburb(f?.properties || {}).toUpperCase())
        .filter((s) => s.length > 0)
    )
  ).sort();

  if (uniqueSuburbs.length > 1 && !suburbFilter) {
    return {
      status: 'ambiguous',
      suburbs: uniqueSuburbs,
    };
  }

  const matchedFeature = suburbFilter
    ? features.find((f) => {
        const props = f?.properties || {};
        const official = String(props.OFC_SBRB_NAME || '').trim().toUpperCase();
        const alt = String(props.ALT_NAME || '').trim().toUpperCase();
        return official === suburbFilter || alt === suburbFilter;
      })
    : features[0];

  if (!matchedFeature) {
    return { status: 'not_found_in_suburb' };
  }

  const props = matchedFeature.properties || {};
  const landParcelKey = props.SL_LAND_PRCL_KEY ? String(props.SL_LAND_PRCL_KEY).trim() : undefined;
  const zoningTimeoutMs = Math.min(timeoutMs, 8000);

  let coordinates: [number, number] | null;
  let zoning = String(props.ZONING || '').trim();

  if (suburbFilter) {
    coordinates = extractCentroidFromGeometry(matchedFeature.geometry);
    if (!zoning) {
      zoning = await fetchZoningForParcel({ landParcelKey, coordinates }, fetchFn, zoningTimeoutMs);
    }
  } else {
    const rawObjectId = props.OBJECTID;
    const parsedObjectId =
      rawObjectId !== undefined && rawObjectId !== null && String(rawObjectId).trim() !== ''
        ? Number(rawObjectId)
        : NaN;
    const hasValidObjectId = Number.isSafeInteger(parsedObjectId);

    const geometryPromise: Promise<[number, number] | null> = hasValidObjectId
      ? fetchParcelGeometryByObjectId(parsedObjectId, fetchFn, timeoutMs)
      : Promise.resolve(extractCentroidFromGeometry(matchedFeature.geometry));

    const zoningByKeyPromise: Promise<string> =
      !zoning && landParcelKey
        ? fetchZoningForParcel({ landParcelKey, coordinates: null }, fetchFn, zoningTimeoutMs)
        : Promise.resolve(zoning);

    const [resolvedCoordinates, resolvedZoning] = await Promise.all([
      geometryPromise,
      zoningByKeyPromise,
    ]);
    coordinates = resolvedCoordinates;
    zoning = resolvedZoning;

    // Fall back to coordinate-based zoning only if SL_LAND_PRCL_KEY is absent
    if (!zoning && !landParcelKey && coordinates) {
      zoning = await fetchZoningForParcel({ coordinates }, fetchFn, zoningTimeoutMs);
    }
  }

  const rawArea = Number(props.Shape__Area ?? props['SHAPE.STArea()'] ?? props.AREA_SQM);
  const extentM2 = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : null;

  const sg26Code = String(
    props.SG26_CODE || props.SL_LAND_PRCL_KEY || props.OBJECTID || ''
  ).trim();

  const resolvedSuburb = normalizeSuburb(props) || (suburbFilter ? rawSuburb!.trim() : 'Cape Town');

  return {
    status: 'found',
    parcel: {
      sg26Code,
      erfNumber: String(props.PRTY_NMBR || erfNumber).trim(),
      suburb: resolvedSuburb,
      municipality: 'City of Cape Town',
      extentM2,
      zoning,
      address: buildAddress(props),
      coordinates,
      landParcelKey,
      wardName: props.WARD_NAME ? String(props.WARD_NAME).trim() : undefined,
      source: 'coct-property-featureserver',
    },
  };
}

/**
 * Queries live City of Cape Town ArcGIS Property & Zoning FeatureServers for an erf.
 * Never falls back to synthetic demo fixtures.
 */
export async function lookupLiveCoctErf(
  rawErfNumber: string,
  rawSuburb?: string,
  options?: CoctLookupOptions
): Promise<CoctErfLookupResult> {
  const erfNumber = String(rawErfNumber || '').trim().toUpperCase();
  const suburbFilter = String(rawSuburb || '').trim().toUpperCase();

  if (!erfNumber || !VALID_ERF_PATTERN.test(erfNumber)) {
    return { status: 'not_found' };
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 12000;
  const shouldBypassCache = options?.bypassCache ?? Boolean(options?.fetchFn);

  if (shouldBypassCache) {
    return executeLiveCoctErfLookup(erfNumber, suburbFilter, rawSuburb, fetchFn, timeoutMs);
  }

  const cacheKey = buildCacheKey(erfNumber, suburbFilter);
  return coctErfLookupCache.getOrLoad(
    cacheKey,
    async () => {
      const result = await executeLiveCoctErfLookup(
        erfNumber,
        suburbFilter,
        rawSuburb,
        fetchFn,
        timeoutMs,
      );
      // Warm the resolved suburb key on un-suburbed single matches so subsequent
      // webhook/fulfillment lookups with suburb specified hit the cache immediately.
      if (!suburbFilter && result.status === 'found' && result.parcel.suburb) {
        const resolvedSuburbKey = buildCacheKey(
          erfNumber,
          result.parcel.suburb.trim().toUpperCase(),
        );
        coctErfLookupCache.set(resolvedSuburbKey, result, COCT_ERF_POSITIVE_TTL_MS);
      }
      return result;
    },
    resolveResultTtlMs,
  );
}

export interface LiveCoctAddressMatch {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoning: string;
  extentM2: number | null;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  source: 'coct-property-featureserver';
}

export interface ParsedCoctAddressQuery {
  streetNumber: string | null;
  streetName: string;
  suburb: string | null;
}

const MAX_ADDRESS_RESULTS = 8;
const STREET_TYPE_SUFFIX_RE =
  /^(.+?)\s+(?:ROAD|RD|STREET|STR|ST|AVENUE|AVE|DRIVE|DR|LANE|LN|CLOSE|CL|CRESCENT|CRES|WAY|PLACE|PL|TERRACE|TCE|COURT|CT|BOULEVARD|BLVD|CIRCLE|CIR|WALK|MEWS|SQUARE|SQ)\.?$/i;

function sanitizeLikeFragment(raw: string): string {
  return raw
    .replace(/[%_;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a free-text Cape Town street address query into optional street number,
 * normalized street name (without trailing street type suffix), and optional suburb.
 */
export function parseCoctAddressQuery(
  rawQuery: string,
  rawSuburb?: string
): ParsedCoctAddressQuery {
  const cleaned = String(rawQuery || '')
    .replace(/\s+/g, ' ')
    .trim();

  const commaIndex = cleaned.indexOf(',');
  const rawStreetPart = (commaIndex >= 0 ? cleaned.slice(0, commaIndex) : cleaned).trim();
  const inlineSuburb = commaIndex >= 0 ? cleaned.slice(commaIndex + 1).trim() : '';

  const explicitSuburb = String(rawSuburb || '').trim();
  const resolvedSuburb = sanitizeLikeFragment(explicitSuburb || inlineSuburb).toUpperCase();

  let streetNumber: string | null = null;
  let streetCandidate = rawStreetPart;

  const numberMatch = rawStreetPart.match(/^(\d{1,6})(?:[A-Z])?\s+(.+)$/i);
  if (numberMatch) {
    streetNumber = numberMatch[1];
    streetCandidate = numberMatch[2].trim();
  } else if (/^\d{1,6}[A-Z]?$/i.test(rawStreetPart)) {
    const digitsOnly = rawStreetPart.match(/^(\d{1,6})/);
    streetNumber = digitsOnly ? digitsOnly[1] : null;
    streetCandidate = '';
  }

  let normalizedStreet = sanitizeLikeFragment(streetCandidate);
  const suffixMatch = normalizedStreet.match(STREET_TYPE_SUFFIX_RE);
  if (suffixMatch && suffixMatch[1].trim().length >= 2) {
    normalizedStreet = suffixMatch[1].trim();
  }

  return {
    streetNumber,
    streetName: normalizedStreet.toUpperCase(),
    suburb: resolvedSuburb.length >= 2 ? resolvedSuburb : null,
  };
}

/**
 * Searches live City of Cape Town ArcGIS Property FeatureServer by street address
 * (street number, street name, and optional suburb) and returns up to 8 parcel matches.
 * Never falls back to synthetic demo fixtures.
 */
export async function searchLiveCoctAddresses(
  rawQuery: string,
  rawSuburb?: string,
  options?: CoctLookupOptions
): Promise<LiveCoctAddressMatch[]> {
  const trimmed = String(rawQuery || '').trim();
  if (trimmed.length < 3 || trimmed.length > 120) {
    return [];
  }

  const parsed = parseCoctAddressQuery(trimmed, rawSuburb);
  if (parsed.streetName.length < 2) {
    return [];
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 10000;

  const whereClauses: string[] = [
    `UPPER(STR_NAME) LIKE '%${escapeSqlLiteral(parsed.streetName)}%'`,
  ];

  if (parsed.streetNumber && /^\d{1,6}$/.test(parsed.streetNumber)) {
    whereClauses.unshift(`ADR_NO = ${parsed.streetNumber}`);
  }

  if (parsed.suburb) {
    const escapedSuburb = escapeSqlLiteral(parsed.suburb);
    whereClauses.push(
      `(UPPER(OFC_SBRB_NAME) LIKE '%${escapedSuburb}%' OR UPPER(ALT_NAME) LIKE '%${escapedSuburb}%')`
    );
  }

  const queryParams = new URLSearchParams({
    f: 'geojson',
    where: whereClauses.join(' AND '),
    outFields:
      'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,PRTY_NMBR,ZONING,Shape__Area',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '20',
  });

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${queryParams.toString()}`;

  let response: Response;
  try {
    response = await fetchFn(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'network error';
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre service unreachable: ${message}`
    );
  }

  if (!response.ok) {
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre service returned HTTP ${response.status}`
    );
  }

  let data: {
    error?: { message?: string };
    features?: Array<{ properties?: Record<string, unknown>; geometry?: unknown }>;
  };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new CoctCadastreUnavailableError('City of Cape Town cadastre service returned invalid JSON');
  }

  if (data?.error) {
    throw new CoctCadastreUnavailableError(
      `City of Cape Town cadastre query error: ${data.error.message || 'upstream error'}`
    );
  }

  const features = Array.isArray(data?.features) ? data.features : [];
  const seenKeys = new Set<string>();
  const matches: LiveCoctAddressMatch[] = [];

  for (const feature of features) {
    if (matches.length >= MAX_ADDRESS_RESULTS) break;
    const props = feature?.properties || {};
    const erfNumber = String(props.PRTY_NMBR || '').trim();
    if (!erfNumber) continue;

    const suburb = normalizeSuburb(props) || 'Cape Town';
    const address = buildAddress(props);
    if (!address) continue;

    const dedupeKey = `${erfNumber.toUpperCase()}::${suburb.toUpperCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawArea = Number(props.Shape__Area ?? props['SHAPE.STArea()'] ?? props.AREA_SQM);
    const extentM2 = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : null;
    const sg26Code = String(
      props.SG26_CODE || props.SL_LAND_PRCL_KEY || props.OBJECTID || ''
    ).trim();

    matches.push({
      sg26Code,
      erfNumber,
      suburb,
      address,
      zoning: String(props.ZONING || '').trim(),
      extentM2,
      coordinates: extractCentroidFromGeometry(feature?.geometry),
      source: 'coct-property-featureserver',
    });
  }

  return matches;
}
