/**
 * ============================================================
 * FILE: src/server/commercial/csgNsdiCadastreLookupService.ts
 * PURPOSE:
 *   Cleared national cadastre lookup adapter backed by Chief Surveyor-General
 *   (DALRRD) / National Spatial Data Infrastructure (NSDI) sources (DATA-031)
 *   for Tier 1 commercial factual dossiers while City of Cape Town commercial
 *   clearance (COCT_COMMERCIAL_CLEARANCE_APPROVED) is pending.
 *
 * RESPONSIBILITIES:
 *   - Query cleared CSG/NSDI national cadastral services by erf number and
 *     optional allotment/suburb using explicit non-PII field allowlists.
 *   - Reject any City of Cape Town or Western Cape Government (DATA-028)
 *     endpoint URLs so commercial Tier 1 fallback can never route to uncleared
 *     municipal or provincial services.
 *   - Extract valid EPSG:4326 [lng, lat] centroid coordinates (rejecting Null Island).
 *   - Return structured disambiguation (ambiguous) when multiple suburbs match.
 *   - Fail closed with CsgNsdiCadastreUnavailableError (HTTP 503) when upstream
 *     is unavailable — NEVER fall back to CoCT or synthetic demo fixtures.
 *
 * ARCHITECTURE ROLE:
 *   Server-side commercial cadastre connector consumed by GET /api/commercial/lookup/erf,
 *   POST /api/commercial/webhook/payment, and POST /api/commercial/admin/fulfill-concierge
 *   via commercialClearancePolicy.ts when COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 *
 * KEY ELEMENTS:
 *   - CSG_NSDI_DATASET_ID ('DATA-031')
 *   - DEFAULT_CSG_NSDI_CADASTRE_QUERY_URL
 *   - CsgNsdiParcelRecord / CsgNsdiErfLookupResult
 *   - CsgNsdiCadastreUnavailableError
 *   - assertClearedNationalCadastreUrl
 *   - lookupCsgNsdiErf
 *
 * DEPENDENCIES:
 *   - ../../utils/coordinateGuards (NULL_ISLAND_EPSILON_1E4, isValidLngLat)
 *
 * DATA FLOW:
 *   Input: erfNumber, optional suburb, optional fetchFn / serviceUrl / timeoutMs
 *   Output: CsgNsdiErfLookupResult (found | ambiguous | not_found | not_found_in_suburb)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created cleared national CSG/NSDI cadastre lookup adapter
 *     (DATA-031) separate from lookupLiveCoctErf and WCG DATA-028.
 *
 * AI AGENT NOTES:
 *   - Never import lookupLiveCoctErf, CCT_OPEN_DATA_CONFIG, or Western Cape
 *     Government DATA-028 URLs in this module.
 *   - Never return municipal zoning, valuation, rates, or heritage attributes.
 *   - Fail closed on upstream unavailability; never synthesize parcel records.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards.js';

export const CSG_NSDI_DATASET_ID = 'DATA-031' as const;

export const DEFAULT_CSG_NSDI_CADASTRE_QUERY_URL =
  'https://csg.dalrrd.gov.za/arcgis/rest/services/Cadastre/Erf/FeatureServer/0';

export const CSG_NSDI_PROVENANCE_LABEL =
  'Chief Surveyor-General (DALRRD) / National Spatial Data Infrastructure (NSDI) — SDI Act 54 of 2003';

export interface CsgNsdiParcelRecord {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  extentM2: number | null;
  address: string;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  source: 'csg-nsdi-national-cadastre';
  datasetId: typeof CSG_NSDI_DATASET_ID;
  provenanceLabel: string;
}

export type CsgNsdiErfLookupResult =
  | { status: 'found'; parcel: CsgNsdiParcelRecord }
  | { status: 'ambiguous'; suburbs: string[] }
  | { status: 'not_found' }
  | { status: 'not_found_in_suburb' };

export interface CsgNsdiLookupOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  serviceUrl?: string;
}

export class CsgNsdiCadastreUnavailableError extends Error {
  public readonly code = 'CSG_NSDI_CADASTRE_UNAVAILABLE';
  public readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'CsgNsdiCadastreUnavailableError';
  }
}

const VALID_ERF_PATTERN = /^[A-Z0-9\-/ ]{1,32}$/i;

/**
 * Host suffixes and ArcGIS org path segments that MUST NEVER be used by the
 * cleared national CSG/NSDI commercial adapter (City of Cape Town ODP/ArcGIS
 * and Western Cape Government DATA-028).
 */
const DISALLOWED_COMMERCIAL_HOST_SUFFIXES = [
  'capetown.gov.za',
  'gis.westerncape.gov.za',
] as const;

const DISALLOWED_ARCGIS_ORG_SEGMENTS: ReadonlySet<string> = new Set([
  'nyyfo9sxhu2chqd9',
]);

function isDisallowedCommercialCadastreUrl(parsed: URL): boolean {
  const hostname = parsed.hostname.toLowerCase();
  const pathnameLower = parsed.pathname.toLowerCase();

  for (const suffix of DISALLOWED_COMMERCIAL_HOST_SUFFIXES) {
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
      return true;
    }
  }

  if (hostname === 'services6.arcgis.com' || hostname.endsWith('.arcgis.com')) {
    const segments = pathnameLower.split('/').filter(Boolean);
    if (segments.some((segment) => DISALLOWED_ARCGIS_ORG_SEGMENTS.has(segment))) {
      return true;
    }
  }

  if (pathnameLower.includes('sg_planningcadastre')) {
    return true;
  }

  return false;
}

/**
 * Verifies that the configured national cadastre endpoint is not an uncleared
 * City of Cape Town or Western Cape Government (DATA-028) service.
 */
export function assertClearedNationalCadastreUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new CsgNsdiCadastreUnavailableError(
      'CSG/NSDI national cadastre endpoint is not configured.'
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CsgNsdiCadastreUnavailableError(
      'CSG/NSDI national cadastre endpoint URL is invalid.'
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new CsgNsdiCadastreUnavailableError(
      'CSG/NSDI national cadastre endpoint must use HTTP(S).'
    );
  }
  if (isDisallowedCommercialCadastreUrl(parsed)) {
    throw new CsgNsdiCadastreUnavailableError(
      'Configured cadastre URL points to an uncleared municipal or provincial source (CoCT / WCG DATA-028) and is blocked in CSG/NSDI Tier 1 fallback mode.'
    );
  }
  return trimmed.replace(/\/+$/, '');
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function extractCentroidFromGeometry(geometry: unknown): [number, number] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const geom = geometry as { type?: string; coordinates?: unknown };

  if (
    geom.type === 'Point' &&
    Array.isArray(geom.coordinates) &&
    geom.coordinates.length >= 2
  ) {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat(Number(lng), Number(lat), NULL_ISLAND_EPSILON_1E4)
      ? [Number(lng), Number(lat)]
      : null;
  }

  let ring: unknown[] | null = null;
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && Array.isArray(geom.coordinates[0])) {
    ring = geom.coordinates[0] as unknown[];
  } else if (
    geom.type === 'MultiPolygon' &&
    Array.isArray(geom.coordinates) &&
    Array.isArray(geom.coordinates[0]) &&
    Array.isArray((geom.coordinates[0] as unknown[])[0])
  ) {
    ring = (geom.coordinates[0] as unknown[])[0] as unknown[];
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

function normalizeAllotmentOrSuburb(props: Record<string, unknown>): string {
  const candidate =
    props.MAJOR_REGION ||
    props.ALLOTMENT ||
    props.ALLOTMENT_NAME ||
    props.TOWNSHIP ||
    props.SUBURB ||
    props.LOCALITY ||
    '';
  return String(candidate).trim();
}

function extractErfNumber(props: Record<string, unknown>, fallbackErf: string): string {
  const candidate = props.PARCEL_NO || props.ERF_NO || props.TAG_VALUE || props.ERF_NUMBER;
  const value = String(candidate || '').trim();
  return value || fallbackErf;
}

function extractSg26Code(props: Record<string, unknown>): string {
  const candidate = props.SG26_CODE || props.ID || props.SG_CODE || props.PRCL_KEY || props.OBJECTID;
  return String(candidate || '').trim();
}

function extractExtentM2(props: Record<string, unknown>): number | null {
  const raw = Number(props.AREA_SQM ?? props.GEOM_AREA ?? props.Shape__Area ?? props.EXTENT_M2);
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
}

function extractMunicipality(props: Record<string, unknown>): string {
  const candidate = props.MUNICIPALITY || props.LOCAL_MUNIC || props.MUNIC_NAME || props.PROVINCE;
  const value = String(candidate || '').trim();
  return value || 'South Africa (National CSG/NSDI Cadastre)';
}

/**
 * Queries the cleared national CSG/NSDI cadastre service for a parcel by erf
 * number and optional allotment/suburb. Never calls CoCT or WCG DATA-028, and
 * fails closed with CsgNsdiCadastreUnavailableError when upstream is unavailable.
 */
export async function lookupCsgNsdiErf(
  rawErfNumber: string,
  rawSuburb?: string,
  options?: CsgNsdiLookupOptions
): Promise<CsgNsdiErfLookupResult> {
  const erfNumber = String(rawErfNumber || '').trim().toUpperCase();
  const suburbFilter = String(rawSuburb || '').trim().toUpperCase();

  if (!erfNumber || !VALID_ERF_PATTERN.test(erfNumber)) {
    return { status: 'not_found' };
  }

  const baseServiceUrl = assertClearedNationalCadastreUrl(
    options?.serviceUrl ??
      process.env.CSG_NSDI_CADASTRE_URL ??
      DEFAULT_CSG_NSDI_CADASTRE_QUERY_URL
  );
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 12000;

  const escapedErf = escapeSqlLiteral(erfNumber);
  const queryParams = new URLSearchParams({
    f: 'geojson',
    where: `PARCEL_NO = '${escapedErf}' OR ERF_NO = '${escapedErf}'`,
    outFields:
      'OBJECTID,SG26_CODE,ID,PARCEL_NO,ERF_NO,ALLOTMENT,ALLOTMENT_NAME,TOWNSHIP,SUBURB,MAJOR_REGION,MUNICIPALITY,LOCAL_MUNIC,AREA_SQM,GEOM_AREA,Shape__Area',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '50',
  });

  const queryEndpoint = baseServiceUrl.endsWith('/query')
    ? `${baseServiceUrl}?${queryParams.toString()}`
    : `${baseServiceUrl}/query?${queryParams.toString()}`;

  let response: Response;
  try {
    response = await fetchFn(queryEndpoint, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'network error';
    throw new CsgNsdiCadastreUnavailableError(
      `CSG/NSDI national cadastre service unreachable: ${message}`
    );
  }

  if (!response.ok) {
    throw new CsgNsdiCadastreUnavailableError(
      `CSG/NSDI national cadastre service returned HTTP ${response.status}`
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CsgNsdiCadastreUnavailableError(
      'CSG/NSDI national cadastre service returned invalid JSON'
    );
  }

  const payload = data as { error?: { message?: string }; features?: unknown[] };
  if (payload?.error) {
    throw new CsgNsdiCadastreUnavailableError(
      `CSG/NSDI national cadastre query error: ${payload.error.message || 'upstream error'}`
    );
  }

  const features = Array.isArray(payload?.features) ? payload.features : [];
  if (features.length === 0) {
    return { status: 'not_found' };
  }

  const typedFeatures = features as Array<{
    properties?: Record<string, unknown>;
    geometry?: unknown;
  }>;

  const uniqueSuburbs = Array.from(
    new Set(
      typedFeatures
        .map((f) => normalizeAllotmentOrSuburb(f?.properties || {}).toUpperCase())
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
    ? typedFeatures.find((f) => {
        const props = f?.properties || {};
        const candidates = [
          props.MAJOR_REGION,
          props.ALLOTMENT,
          props.ALLOTMENT_NAME,
          props.TOWNSHIP,
          props.SUBURB,
          props.LOCALITY,
        ]
          .filter(Boolean)
          .map((v) => String(v).trim().toUpperCase());
        return candidates.includes(suburbFilter);
      })
    : typedFeatures[0];

  if (!matchedFeature) {
    return { status: 'not_found_in_suburb' };
  }

  const props = matchedFeature.properties || {};
  const resolvedErf = extractErfNumber(props, erfNumber);
  const resolvedSuburb =
    normalizeAllotmentOrSuburb(props) || (suburbFilter ? String(rawSuburb).trim() : 'National Cadastre');
  const sg26Code = extractSg26Code(props);
  const coordinates = extractCentroidFromGeometry(matchedFeature.geometry);
  const extentM2 = extractExtentM2(props);
  const municipality = extractMunicipality(props);
  const address = resolvedSuburb ? `Erf ${resolvedErf}, ${resolvedSuburb}` : `Erf ${resolvedErf}`;

  return {
    status: 'found',
    parcel: {
      sg26Code,
      erfNumber: resolvedErf,
      suburb: resolvedSuburb,
      municipality,
      extentM2,
      address,
      coordinates,
      source: 'csg-nsdi-national-cadastre',
      datasetId: CSG_NSDI_DATASET_ID,
      provenanceLabel: CSG_NSDI_PROVENANCE_LABEL,
    },
  };
}
