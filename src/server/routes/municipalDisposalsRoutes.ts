/**
 * ============================================================
 * FILE: src/server/routes/municipalDisposalsRoutes.ts
 * PURPOSE:
 *   Authenticated, tenant-isolated Express route handlers for the
 *   Municipal Property Disposals workbench (/app/disposals).
 *   Fetches City of Cape Town MATR disposal releases from allowlisted
 *   ArcGIS FeatureServer endpoints, joins ERF_NO + SUBURB against
 *   authoritative cadastre polygons (CCT_UPSTREAMS.parcels), runs
 *   server-side spatial joins against MyCiTi stations, parking zones,
 *   and SARS Section 13quat UDZ boundaries, and computes fail-closed
 *   DMS 2015 bulk rights, coctFY2025() municipal rates, and live
 *   HousingSuitabilityService scores.
 *
 * RESPONSIBILITIES:
 *   - GET /api/disposals: Return cached, provenance-stamped table records
 *     and matched EPSG:4326 GeoJSON with explicit UNMATCHED_CADASTRE flags
 *   - GET /api/disposals/:id/underwriting: Return full underwriting detail
 *     for a single municipal disposal parcel
 *   - POST /api/disposals/:id/bid-brief/seal: Seal a MATR Bid Underwriting
 *     Brief PDF artifact via ReportSealEngine and persist to ReportSealStore
 *     so /verify resolves the short code
 *
 * ARCHITECTURE ROLE:
 *   Server-side handler factory module mounted in server.ts behind inline
 *   planningLimiter and requireAuth() middleware alongside
 *   planningWorkspaceRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - DISPOSAL_UPSTREAMS (frozen allowlisted CoCT endpoints)
 *   - createMunicipalDisposalsListHandler(deps)
 *   - createMunicipalDisposalUnderwritingHandler(deps)
 *   - createMunicipalDisposalSealHandler(deps)
 *   - resetMunicipalDisposalsCacheForTest()
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - firebase-admin/firestore (Firestore)
 *   - @turf/distance, @turf/boolean-point-in-polygon, @turf/helpers
 *   - ./cctCadastreProxyRoute.ts (CCT_UPSTREAMS)
 *   - ./planningWorkspaceRoutes.ts (resolveVerifiedPlanningAuth, validatePlanningLngLat)
 *   - ../../services/planning/DevelopmentRightsService.ts
 *   - ../../services/planning/HousingSuitabilityService.ts
 *   - ../../services/tax/UdzTaxService.ts
 *   - ../../services/municipalRatesService.ts (coctFY2025)
 *   - ../../services/reports/ReportSealEngine.ts
 *   - ../../services/reports/ReportSealStore.ts
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input:  Authenticated Express requests with verified req.auth identity
 *   Output: Provenance-stamped EPSG:4326 GeoJSON, underwriting payloads, and
 *           cryptographic seal records
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation for server-joined municipal disposal
 *     workbench with deal and PDF handoff.
 *
 * AI AGENT NOTES:
 *   - Derive tenantId and uid strictly from req.auth; never from req.query/req.body.
 *   - Strictly reject Null Island [0, 0] and out-of-range coordinates.
 *   - Fail closed (null) on missing cadastre match, zoning, erf extent, or reserve price.
 *   - Respect COCT_COMMERCIAL_CLEARANCE_APPROVED (default false).
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import type { Feature, FeatureCollection, Point, Polygon, MultiPolygon } from 'geojson';
import distance from '@turf/distance';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point as turfPoint, polygon as turfPolygon } from '@turf/helpers';
import { sendSafeError } from '../http/sendSafeError.ts';
import { CCT_UPSTREAMS } from './cctCadastreProxyRoute.ts';
import {
  resolveVerifiedPlanningAuth,
  validatePlanningLngLat,
} from './planningWorkspaceRoutes.ts';
import { DevelopmentRightsService } from '../../services/planning/DevelopmentRightsService.ts';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
  type HousingSuitabilitySpatialContext,
} from '../../services/planning/HousingSuitabilityService.ts';
import { UdzTaxService } from '../../services/tax/UdzTaxService.ts';
import { coctFY2025 } from '../../services/municipalRatesService.ts';
import {
  createReportSealRecord,
  createReportSealRecordWithArtifact,
} from '../../services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import type { CanonicalSealPayload } from '../../services/reports/types.ts';
import type {
  DisposalCommercialClearance,
  DisposalProvenance,
  DisposalRatesEstimate,
  DisposalSpatialContextSummary,
  DisposalUnderwritingDetailResponse,
  MatrBidBriefSealResponse,
  MunicipalDisposalRecord,
  MunicipalDisposalsResponse,
  MunicipalDisposalUnderwriting,
  ParkingZoneClass,
} from '../../types/disposals.ts';

export const DISPOSAL_UPSTREAMS = Object.freeze({
  disposals:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property_Disposals_Jan_2025_to_June_2026/FeatureServer/0',
  mycitiStations:
    'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10',
  parkingZones:
    'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/6',
});

const UPSTREAM_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 16;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 150;
const CADASTRE_BATCH_SIZE = 20;

const COCT_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Property Management, Corporate GIS, Urban Mobility & Transport Directorates';
const COCT_POLICY = 'City of Cape Town Open Data Policy (approved 3 December 2020)';
const GV2025_DISCLAIMER =
  'Indicative municipal rates estimate derived via CoCT FY2025 tariff schedule (GV2025). Verify against the official City of Cape Town Valuation Roll and rates clearance certificate before bidding.';
const MATR_DISCLAIMER =
  'Advisory screening brief only. Municipal land disposals are governed by the Municipal Asset Transfer Regulations (MATR) and City of Cape Town Immovable Property By-Law; this brief is not legal, financial, or tender advice and does not constitute bid submission.';

interface CachedDisposalsBundle {
  expiresAt: number;
  fetchedAt: string;
  items: MunicipalDisposalRecord[];
  partialFailures: string[];
}

const disposalsCache = new Map<string, CachedDisposalsBundle>();

export function resetMunicipalDisposalsCacheForTest(): void {
  disposalsCache.clear();
}

export interface MunicipalDisposalsDependencies {
  getDb: () => Firestore | null;
  fetchImpl?: typeof fetch;
  isCommercialClearanceApproved?: () => boolean;
  now?: () => Date;
  sealStoreFactory?: (db: Firestore) => ReportSealStore;
}

interface TransitStationPoint {
  name: string;
  coord: [number, number];
}

interface ParkingZonePolygon {
  name: string;
  zoneClass: ParkingZoneClass;
  rings: number[][][];
}

interface CadastreJoinResult {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string | null;
  zoningCode: string | null;
  erfAreaSqm: number | null;
  centroid: [number, number];
  geometry: Polygon | MultiPolygon | Point;
}

function normalizeLookupKey(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function parseFinitePositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[R,\s]/gi, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractFirstString(attrs: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
    const raw = attrs[key];
    if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
      return String(raw).trim();
    }
  }
  return '';
}

function extractFirstNumber(attrs: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
    const parsed = parseFinitePositiveNumber(attrs[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function sanitizeArcGisNumericErf(erf: string): string | null {
  const digits = erf.replace(/[^\d]/g, '');
  if (!digits || digits.length > 10) return null;
  return digits;
}

function isCapeTownRangeCoord(coord: [number, number]): boolean {
  const [lng, lat] = coord;
  return lng >= 16 && lng <= 21 && lat >= -36 && lat <= -30;
}

function convertArcGisGeometryToGeoJson(
  rawGeom: unknown,
): { geometry: Polygon | MultiPolygon | Point; centroid: [number, number] } | null {
  if (!rawGeom || typeof rawGeom !== 'object') return null;
  const g = rawGeom as Record<string, unknown>;

  // ArcGIS Point
  if (typeof g.x === 'number' && typeof g.y === 'number') {
    const v = validatePlanningLngLat(g.x, g.y);
    if (v.ok === false || !isCapeTownRangeCoord(v.coord)) return null;
    return {
      geometry: { type: 'Point', coordinates: v.coord },
      centroid: v.coord,
    };
  }

  // GeoJSON Point
  if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
    const v = validatePlanningLngLat(g.coordinates[0], g.coordinates[1]);
    if (v.ok === false || !isCapeTownRangeCoord(v.coord)) return null;
    return {
      geometry: { type: 'Point', coordinates: v.coord },
      centroid: v.coord,
    };
  }

  // ArcGIS Polygon rings or GeoJSON Polygon coordinates
  const rawRings = Array.isArray(g.rings)
    ? g.rings
    : g.type === 'Polygon' && Array.isArray(g.coordinates)
      ? g.coordinates
      : null;

  if (rawRings && rawRings.length > 0) {
    const validRings: [number, number][][] = [];
    let sumLng = 0;
    let sumLat = 0;
    let count = 0;

    for (const ring of rawRings) {
      if (!Array.isArray(ring) || ring.length < 4) continue;
      const convertedRing: [number, number][] = [];
      let ringValid = true;
      for (const pt of ring) {
        if (!Array.isArray(pt) || pt.length < 2) {
          ringValid = false;
          break;
        }
        const v = validatePlanningLngLat(pt[0], pt[1]);
        if (v.ok === false || !isCapeTownRangeCoord(v.coord)) {
          ringValid = false;
          break;
        }
        convertedRing.push(v.coord);
        if (validRings.length === 0) {
          sumLng += v.coord[0];
          sumLat += v.coord[1];
          count += 1;
        }
      }
      if (ringValid && convertedRing.length >= 4) {
        const first = convertedRing[0];
        const last = convertedRing[convertedRing.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          convertedRing.push([first[0], first[1]]);
        }
        validRings.push(convertedRing);
      }
    }

    if (validRings.length === 0 || count === 0) return null;
    const c = validatePlanningLngLat(sumLng / count, sumLat / count);
    if (c.ok === false) return null;
    return {
      geometry: { type: 'Polygon', coordinates: validRings },
      centroid: c.coord,
    };
  }

  return null;
}

function classifyParkingZone(attrs: Record<string, unknown>): {
  name: string;
  zoneClass: ParkingZoneClass;
} {
  const name =
    extractFirstString(attrs, ['ZONE_NAME', 'TARIFF_TIER', 'PT_ZONE', 'ZONE', 'NAME']) ||
    'Municipal Parking Zone';
  const combined = `${name} ${extractFirstString(attrs, ['TARIFF_TIER', 'PT_ZONE', 'CATEGORY', 'DESCRIPTION'])}`.toUpperCase();
  if (combined.includes('PT2') || combined.includes('PT 2') || combined.includes('CBD') || combined.includes('TIER 1')) {
    return { name, zoneClass: 'PT2' };
  }
  if (combined.includes('PT1') || combined.includes('PT 1') || combined.includes('TIER 2') || combined.includes('CORRIDOR')) {
    return { name, zoneClass: 'PT1' };
  }
  return { name, zoneClass: 'Standard' };
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) return { ok: false };
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as Record<string, unknown>;
    if (!data || typeof data !== 'object' || 'error' in data) return { ok: false };
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

async function fetchDisposalsTableRows(
  limit: number,
  fetchImpl: typeof fetch,
): Promise<{ rows: Array<Record<string, unknown>>; ok: boolean }> {
  const url = new URL(`${DISPOSAL_UPSTREAMS.disposals}/query`);
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', '*');
  url.searchParams.set('returnGeometry', 'false');
  url.searchParams.set('resultRecordCount', String(limit));
  url.searchParams.set('f', 'json');

  const res = await fetchJsonSafe(url.toString(), fetchImpl);
  if (res.ok === false) return { rows: [], ok: false };

  const features = Array.isArray(res.data.features) ? res.data.features : [];
  const rows: Array<Record<string, unknown>> = [];
  for (const f of features) {
    const attrs = (f as { attributes?: Record<string, unknown>; properties?: Record<string, unknown> })?.attributes
      ?? (f as { properties?: Record<string, unknown> })?.properties;
    if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
      rows.push(attrs);
    }
  }
  return { rows, ok: true };
}

async function fetchCadastreBatch(
  erfNumbers: string[],
  fetchImpl: typeof fetch,
): Promise<{ byKey: Map<string, CadastreJoinResult>; byErfOnly: Map<string, CadastreJoinResult>; ok: boolean }> {
  const byKey = new Map<string, CadastreJoinResult>();
  const byErfOnly = new Map<string, CadastreJoinResult>();

  const sanitizedErfs = Array.from(
    new Set(
      erfNumbers
        .map(sanitizeArcGisNumericErf)
        .filter((v): v is string => v !== null),
    ),
  );
  if (sanitizedErfs.length === 0) {
    return { byKey, byErfOnly, ok: true };
  }

  let anyFailed = false;
  for (let i = 0; i < sanitizedErfs.length; i += CADASTRE_BATCH_SIZE) {
    const chunk = sanitizedErfs.slice(i, i + CADASTRE_BATCH_SIZE);
    const inList = chunk.map((e) => `'${e}'`).join(',');
    const url = new URL(`${CCT_UPSTREAMS.parcels}/query`);
    url.searchParams.set('where', `PRTY_NMBR IN (${inList})`);
    url.searchParams.set(
      'outFields',
      'OBJECTID,PRTY_NMBR,ADR_NO,STR_NAME,OFC_SBRB_NAME,ZONING,Shape__Area',
    );
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('returnGeometry', 'true');
    url.searchParams.set('resultRecordCount', String(chunk.length * 4));
    url.searchParams.set('f', 'json');

    const res = await fetchJsonSafe(url.toString(), fetchImpl);
    if (res.ok === false) {
      anyFailed = true;
      continue;
    }

    const features = Array.isArray(res.data.features) ? res.data.features : [];
    for (const rawFeature of features) {
      const feature = rawFeature as { attributes?: Record<string, unknown>; geometry?: unknown };
      if (!feature?.attributes) continue;
      const converted = convertArcGisGeometryToGeoJson(feature.geometry);
      if (!converted) continue;

      const attrs = feature.attributes;
      const erfNumber = extractFirstString(attrs, ['PRTY_NMBR', 'ERF_NUMBER', 'ERF_NO']);
      if (!erfNumber) continue;
      const suburb = extractFirstString(attrs, ['OFC_SBRB_NAME', 'SUBURB', 'ALLOTMENT_AREA']);
      const streetNo = extractFirstString(attrs, ['ADR_NO']);
      const streetName = extractFirstString(attrs, ['STR_NAME']);
      const address = streetName
        ? `${streetNo ? `${streetNo} ` : ''}${streetName}${suburb ? `, ${suburb}` : ''}`
        : suburb
          ? `Erf ${erfNumber}, ${suburb}`
          : null;
      const zoningRaw = extractFirstString(attrs, ['ZONING', 'ZONING_CODE', 'ZONE_CODE']);
      const zoningCode = zoningRaw && zoningRaw.toUpperCase() !== 'UNSPECIFIED' ? zoningRaw.toUpperCase() : null;
      const erfAreaSqm = extractFirstNumber(attrs, ['Shape__Area', 'SHAPE.STArea()', 'AREA_SQM']);
      const objectId = extractFirstString(attrs, ['OBJECTID']);

      const joined: CadastreJoinResult = {
        parcelId: objectId ? `cct-${objectId}` : `cct-erf-${erfNumber}`,
        erfNumber,
        suburb,
        address,
        zoningCode,
        erfAreaSqm: erfAreaSqm !== null ? Math.round(erfAreaSqm) : null,
        centroid: converted.centroid,
        geometry: converted.geometry,
      };

      const normErf = sanitizeArcGisNumericErf(erfNumber) ?? normalizeLookupKey(erfNumber);
      const normSuburb = normalizeLookupKey(suburb);
      if (normSuburb) {
        byKey.set(`${normErf}::${normSuburb}`, joined);
      }
      if (!byErfOnly.has(normErf)) {
        byErfOnly.set(normErf, joined);
      }
    }
  }

  return { byKey, byErfOnly, ok: !anyFailed };
}

async function fetchMyCiTiStations(
  fetchImpl: typeof fetch,
): Promise<{ stations: TransitStationPoint[]; ok: boolean }> {
  const url = new URL(`${DISPOSAL_UPSTREAMS.mycitiStations}/query`);
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', 'STOP_NAME,ROUTE_CODE,NAME');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('returnGeometry', 'true');
  url.searchParams.set('resultRecordCount', '500');
  url.searchParams.set('f', 'json');

  const res = await fetchJsonSafe(url.toString(), fetchImpl);
  if (res.ok === false) return { stations: [], ok: false };

  const features = Array.isArray(res.data.features) ? res.data.features : [];
  const stations: TransitStationPoint[] = [];
  for (const rawFeature of features) {
    const feature = rawFeature as { attributes?: Record<string, unknown>; geometry?: unknown };
    const converted = convertArcGisGeometryToGeoJson(feature?.geometry);
    if (!converted) continue;
    const name =
      extractFirstString(feature?.attributes ?? {}, ['STOP_NAME', 'NAME', 'STATION_NAME']) ||
      'MyCiTi Stop';
    stations.push({ name, coord: converted.centroid });
  }
  return { stations, ok: true };
}

async function fetchParkingZones(
  fetchImpl: typeof fetch,
): Promise<{ zones: ParkingZonePolygon[]; ok: boolean }> {
  const url = new URL(`${DISPOSAL_UPSTREAMS.parkingZones}/query`);
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', 'ZONE_NAME,TARIFF_TIER,BAY_COUNT');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('returnGeometry', 'true');
  url.searchParams.set('resultRecordCount', '200');
  url.searchParams.set('f', 'json');

  const res = await fetchJsonSafe(url.toString(), fetchImpl);
  if (res.ok === false) return { zones: [], ok: false };

  const features = Array.isArray(res.data.features) ? res.data.features : [];
  const zones: ParkingZonePolygon[] = [];
  for (const rawFeature of features) {
    const feature = rawFeature as { attributes?: Record<string, unknown>; geometry?: unknown };
    const converted = convertArcGisGeometryToGeoJson(feature?.geometry);
    if (!converted || converted.geometry.type !== 'Polygon') continue;
    const { name, zoneClass } = classifyParkingZone(feature?.attributes ?? {});
    zones.push({
      name,
      zoneClass,
      rings: converted.geometry.coordinates,
    });
  }
  return { zones, ok: true };
}

function findNearestTransitStation(
  centroid: [number, number],
  stations: TransitStationPoint[],
): { distanceM: number | null; stopName: string | null } {
  if (stations.length === 0) return { distanceM: null, stopName: null };
  const fromPt = turfPoint(centroid);
  let bestMeters = Infinity;
  let bestName: string | null = null;

  for (const st of stations) {
    const distKm = distance(fromPt, turfPoint(st.coord), { units: 'kilometers' });
    const distM = distKm * 1000;
    if (Number.isFinite(distM) && distM < bestMeters) {
      bestMeters = distM;
      bestName = st.name;
    }
  }

  return Number.isFinite(bestMeters)
    ? { distanceM: Math.round(bestMeters), stopName: bestName }
    : { distanceM: null, stopName: null };
}

function findParkingZoneForPoint(
  centroid: [number, number],
  zones: ParkingZonePolygon[],
  nearestTransitDistanceM: number | null,
): { zoneClass: ParkingZoneClass | null; zoneName: string | null } {
  const pt = turfPoint(centroid);
  for (const zone of zones) {
    try {
      const poly = turfPolygon(zone.rings);
      if (booleanPointInPolygon(pt, poly)) {
        return { zoneClass: zone.zoneClass, zoneName: zone.name };
      }
    } catch {
      // Skip malformed upstream polygon
    }
  }

  if (zones.length > 0) {
    return { zoneClass: 'Standard', zoneName: 'Standard Municipal Parking Area' };
  }

  // If parking zones upstream was unavailable, do not fabricate a zone class unless
  // verified transit proximity is absent -> stay null (fail closed)
  if (nearestTransitDistanceM === null) {
    return { zoneClass: null, zoneName: null };
  }
  return { zoneClass: null, zoneName: null };
}

function buildCommercialClearance(approved: boolean): DisposalCommercialClearance {
  return approved
    ? {
        approved: true,
        status: 'approved',
        policy: COCT_POLICY,
        notice: 'Commercial derivative release approved under City of Cape Town Open Data Policy.',
      }
    : {
        approved: false,
        status: 'gated',
        policy: COCT_POLICY,
        notice:
          'Commercial derivative release is gated pending item-level City of Cape Town Open Data Policy clearance (COCT_COMMERCIAL_CLEARANCE_APPROVED). Internal evaluation only.',
      };
}

function buildProvenance(
  fetchedAt: string,
  cacheHit: boolean,
  tenantId: string,
): DisposalProvenance {
  return {
    disposalsDatasetId: 'cct-property-disposals',
    cadastreDatasetId: 'cct-land-parcels',
    transitDatasetId: 'cct-myciti-stations',
    parkingDatasetId: 'cct-parking-zones',
    attribution: COCT_ATTRIBUTION,
    license: COCT_POLICY,
    fetchedAt,
    cacheHit,
    tenantId,
    disclaimers: {
      gv2025: GV2025_DISCLAIMER,
      matr: MATR_DISCLAIMER,
    },
  };
}

function buildUnderwritingForMatchedParcel(
  recordId: string,
  cadastre: CadastreJoinResult,
  reservePriceZar: number | null,
  disposalMethod: string,
  spatialContext: DisposalSpatialContextSummary,
): MunicipalDisposalUnderwriting {
  const hasZoning = Boolean(cadastre.zoningCode);
  const hasExtent = cadastre.erfAreaSqm !== null && cadastre.erfAreaSqm > 0;

  let developmentRights = null;
  let maxGfaSqm: number | null = null;
  let coveragePct: number | null = null;
  let maxCoverageSqm: number | null = null;
  let parkingBaysRequired: number | null = null;

  if (hasZoning && hasExtent && cadastre.zoningCode && cadastre.erfAreaSqm) {
    developmentRights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: cadastre.zoningCode,
      erfAreaSqm: cadastre.erfAreaSqm,
      parkingZone: spatialContext.parkingZone ?? 'Standard',
    });
    maxGfaSqm = developmentRights.maxGfaSqm;
    coveragePct = developmentRights.coveragePct;
    maxCoverageSqm = developmentRights.maxCoverageSqm;
    parkingBaysRequired = developmentRights.parkingStandard.totalBaysRequired;
  }

  const reservePricePerBulkSqmZar =
    reservePriceZar !== null && maxGfaSqm !== null && maxGfaSqm > 0
      ? Math.round(reservePriceZar / maxGfaSqm)
      : null;

  let ratesEstimate: DisposalRatesEstimate | null = null;
  if (reservePriceZar !== null && hasZoning && cadastre.zoningCode) {
    const matrix = coctFY2025(reservePriceZar, cadastre.zoningCode);
    ratesEstimate = {
      valuationBasisZar: reservePriceZar,
      taxableValueZar: matrix.taxableValueZar,
      exemptValueZar: matrix.exemptValueZar,
      monthlyPropertyRatesZar: matrix.monthlyPropertyRatesZar,
      monthlyWaterBaseZar: matrix.monthlyWaterBaseZar,
      monthlyElectricityBaseZar: matrix.monthlyElectricityBaseZar,
      monthlyRefuseBaseZar: matrix.monthlyRefuseBaseZar,
      totalMonthlyUtilityEstimateZar: matrix.totalMonthlyUtilityEstimateZar,
      valuationTier: matrix.band.tier,
      fiscalYear: 'FY2025',
      formulaReference: `CoCT MPRA FY2025 (${matrix.band.tier})`,
    };
  }

  const suitabilityContext: HousingSuitabilitySpatialContext = {
    isMunicipalDisposal: true,
    disposalMethod,
    nearestTransitDistanceM: spatialContext.nearestTransitDistanceM,
    nearestTransitStopName: spatialContext.nearestTransitStopName,
    parkingZone: spatialContext.parkingZone,
    inUdz: spatialContext.udz ? spatialContext.udz.isEligible : null,
    udzDistanceM: spatialContext.udz ? spatialContext.udz.distanceMeters : null,
  };

  const housingSuitability = HousingSuitabilityService.evaluateParcelSuitability(
    {
      id: cadastre.parcelId || recordId,
      erfNumber: cadastre.erfNumber,
      allotmentArea: cadastre.suburb || 'Cape Town',
      suburb: cadastre.suburb || 'Cape Town',
      address: cadastre.address ?? undefined,
      zoning: cadastre.zoningCode ?? undefined,
      areaSqm: cadastre.erfAreaSqm ?? undefined,
      owner: 'City of Cape Town',
      center: { lng: cadastre.centroid[0], lat: cadastre.centroid[1] },
    },
    DEFAULT_HOUSING_WEIGHTS,
    'municipal-disposal',
    suitabilityContext,
  );

  return {
    developmentRights,
    maxGfaSqm,
    coveragePct,
    maxCoverageSqm,
    parkingZone: spatialContext.parkingZone,
    parkingBaysRequired,
    reservePricePerBulkSqmZar,
    ratesEstimate,
    housingSuitability,
  };
}

function buildEmptyUnderwriting(): MunicipalDisposalUnderwriting {
  return {
    developmentRights: null,
    maxGfaSqm: null,
    coveragePct: null,
    maxCoverageSqm: null,
    parkingZone: null,
    parkingBaysRequired: null,
    reservePricePerBulkSqmZar: null,
    ratesEstimate: null,
    housingSuitability: null,
  };
}

function buildMatchedGeoJson(
  items: MunicipalDisposalRecord[],
): FeatureCollection<Polygon | MultiPolygon | Point> {
  const features: Array<Feature<Polygon | MultiPolygon | Point>> = [];
  for (const item of items) {
    if (item.cadastreMatchStatus !== 'MATCHED' || !item.geometry || !item.centroid) {
      continue;
    }
    const v = validatePlanningLngLat(item.centroid[0], item.centroid[1]);
    if (v.ok === false) continue;

    features.push({
      type: 'Feature',
      id: item.id,
      geometry: item.geometry,
      properties: {
        id: item.id,
        erfNumber: item.erfNumber,
        suburb: item.suburb,
        disposalMethod: item.disposalMethod,
        reservePriceZar: item.reservePriceZar,
        zoningCode: item.zoningCode,
        erfAreaSqm: item.erfAreaSqm,
        maxGfaSqm: item.underwriting.maxGfaSqm,
        reservePricePerBulkSqmZar: item.underwriting.reservePricePerBulkSqmZar,
        parkingZone: item.spatialContext.parkingZone,
        udzEligible: item.spatialContext.udz?.isEligible ?? false,
        suitabilityScore: item.underwriting.housingSuitability?.compositeScore ?? null,
        cadastreMatchStatus: item.cadastreMatchStatus,
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

async function loadJoinedDisposals(
  limit: number,
  deps: MunicipalDisposalsDependencies,
): Promise<{ bundle: CachedDisposalsBundle; cacheHit: boolean }> {
  const now = deps.now ?? (() => new Date());
  const nowMs = now().getTime();
  const cacheKey = `limit:${limit}`;
  const cached = disposalsCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return { bundle: cached, cacheHit: true };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const partialFailures: string[] = [];

  const [disposalsRes, stationsRes, parkingRes] = await Promise.all([
    fetchDisposalsTableRows(limit, fetchImpl),
    fetchMyCiTiStations(fetchImpl),
    fetchParkingZones(fetchImpl),
  ]);

  if (!disposalsRes.ok) {
    partialFailures.push('Municipal property disposals feed (cct-property-disposals) is temporarily unavailable.');
  }
  if (!stationsRes.ok) {
    partialFailures.push('MyCiTi stations feed (cct-myciti-stations) unavailable; transit proximity marked Unavailable.');
  }
  if (!parkingRes.ok) {
    partialFailures.push('Parking management zones feed (cct-parking-zones) unavailable; parking relief marked Unavailable.');
  }

  const erfCandidates = disposalsRes.rows
    .map((row) => extractFirstString(row, ['ERF_NO', 'ERF_NUMBER', 'PRTY_NMBR', 'ERF']))
    .filter(Boolean);

  const cadastreRes = await fetchCadastreBatch(erfCandidates, fetchImpl);
  if (!cadastreRes.ok) {
    partialFailures.push('Some cadastral parcel boundaries could not be joined from cct-land-parcels.');
  }

  const items: MunicipalDisposalRecord[] = disposalsRes.rows.map((row, idx) => {
    const objectIdNum = extractFirstNumber(row, ['OBJECTID', 'FID', 'ID']);
    const erfNumber =
      extractFirstString(row, ['ERF_NO', 'ERF_NUMBER', 'PRTY_NMBR', 'ERF']) || `UNKNOWN-${idx + 1}`;
    const suburb =
      extractFirstString(row, ['SUBURB', 'OFC_SBRB_NAME', 'ALLOTMENT_AREA', 'AREA']) || 'Unspecified';
    const disposalMethod =
      extractFirstString(row, ['DISPOSAL_METHOD', 'METHOD', 'TRANSACTION_TYPE', 'DISPOSAL_TYPE']) ||
      'Unspecified';
    const reservePriceZar = extractFirstNumber(row, [
      'RESERVE_PRICE_ZAR',
      'RESERVE_PRICE',
      'UPSET_PRICE',
      'MARKET_VALUE_ZAR',
    ]);
    const auctionDate =
      extractFirstString(row, ['AUCTION_DATE', 'CLOSING_DATE', 'DISPOSAL_DATE', 'RELEASE_DATE']) || null;
    const id = `disp-${objectIdNum ?? idx + 1}-${sanitizeArcGisNumericErf(erfNumber) ?? 'unmatched'}`;

    const normErf = sanitizeArcGisNumericErf(erfNumber);
    const normSuburb = normalizeLookupKey(suburb);
    const matchedCadastre = normErf
      ? cadastreRes.byKey.get(`${normErf}::${normSuburb}`) ??
        (normSuburb === '' || normSuburb === 'UNSPECIFIED'
          ? cadastreRes.byErfOnly.get(normErf)
          : undefined)
      : undefined;

    if (!matchedCadastre) {
      return {
        id,
        objectId: objectIdNum,
        erfNumber,
        suburb,
        address: null,
        disposalMethod,
        reservePriceZar,
        auctionDate,
        cadastreMatchStatus: 'UNMATCHED_CADASTRE',
        cadastreParcelId: null,
        zoningCode: null,
        erfAreaSqm: null,
        centroid: null,
        geometry: null,
        spatialContext: {
          nearestTransitDistanceM: null,
          nearestTransitStopName: null,
          parkingZone: null,
          parkingZoneName: null,
          udz: null,
        },
        underwriting: buildEmptyUnderwriting(),
        rawAttributes: row,
      };
    }

    const transit = findNearestTransitStation(matchedCadastre.centroid, stationsRes.stations);
    const parking = findParkingZoneForPoint(
      matchedCadastre.centroid,
      parkingRes.zones,
      transit.distanceM,
    );
    let udz = null;
    try {
      udz = UdzTaxService.checkEligibility(matchedCadastre.geometry);
    } catch {
      udz = null;
    }

    const spatialContext: DisposalSpatialContextSummary = {
      nearestTransitDistanceM: transit.distanceM,
      nearestTransitStopName: transit.stopName,
      parkingZone: parking.zoneClass,
      parkingZoneName: parking.zoneName,
      udz,
    };

    const underwriting = buildUnderwritingForMatchedParcel(
      id,
      matchedCadastre,
      reservePriceZar,
      disposalMethod,
      spatialContext,
    );

    return {
      id,
      objectId: objectIdNum,
      erfNumber: matchedCadastre.erfNumber,
      suburb: matchedCadastre.suburb || suburb,
      address: matchedCadastre.address,
      disposalMethod,
      reservePriceZar,
      auctionDate,
      cadastreMatchStatus: 'MATCHED',
      cadastreParcelId: matchedCadastre.parcelId,
      zoningCode: matchedCadastre.zoningCode,
      erfAreaSqm: matchedCadastre.erfAreaSqm,
      centroid: matchedCadastre.centroid,
      geometry: matchedCadastre.geometry,
      spatialContext,
      underwriting,
      rawAttributes: row,
    };
  });

  const bundle: CachedDisposalsBundle = {
    expiresAt: nowMs + CACHE_TTL_MS,
    fetchedAt: now().toISOString(),
    items,
    partialFailures,
  };

  if (disposalsCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = disposalsCache.keys().next().value;
    if (oldestKey) disposalsCache.delete(oldestKey);
  }
  disposalsCache.set(cacheKey, bundle);

  return { bundle, cacheHit: false };
}

/**
 * GET /api/disposals
 */
export function createMunicipalDisposalsListHandler(
  deps: MunicipalDisposalsDependencies,
): RequestHandler {
  const isCleared =
    deps.isCommercialClearanceApproved ??
    (() => process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true');

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return sendSafeError(res, null, {
          status: 401,
          message: 'Authentication required to access municipal disposal underwriting.',
          code: 'UNAUTHORIZED',
        });
      }

      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(MAX_LIMIT, Math.round(rawLimit)))
        : DEFAULT_LIMIT;

      const suburbFilter = normalizeLookupKey(req.query.suburb);
      const methodFilter = normalizeLookupKey(req.query.method);
      const udzFilter = String(req.query.udz ?? '').toLowerCase().trim();
      const maxPricePerSqmRaw = Number(req.query.maxReservePerBulkSqm);
      const maxPricePerSqm =
        Number.isFinite(maxPricePerSqmRaw) && maxPricePerSqmRaw > 0 ? maxPricePerSqmRaw : null;

      const { bundle, cacheHit } = await loadJoinedDisposals(limit, deps);

      const filteredItems = bundle.items.filter((item) => {
        if (suburbFilter && !normalizeLookupKey(item.suburb).includes(suburbFilter)) {
          return false;
        }
        if (methodFilter && !normalizeLookupKey(item.disposalMethod).includes(methodFilter)) {
          return false;
        }
        if (udzFilter === 'eligible' && !item.spatialContext.udz?.isEligible) {
          return false;
        }
        if (udzFilter === 'outside' && item.spatialContext.udz?.isEligible) {
          return false;
        }
        if (maxPricePerSqm !== null) {
          const perSqm = item.underwriting.reservePricePerBulkSqmZar;
          if (perSqm === null || perSqm > maxPricePerSqm) return false;
        }
        return true;
      });

      const geojson = buildMatchedGeoJson(filteredItems);
      const matchedCount = filteredItems.filter((i) => i.cadastreMatchStatus === 'MATCHED').length;
      const unmatchedCount = filteredItems.length - matchedCount;
      const udzEligibleCount = filteredItems.filter((i) => i.spatialContext.udz?.isEligible).length;
      const ptReliefCount = filteredItems.filter(
        (i) => i.spatialContext.parkingZone === 'PT1' || i.spatialContext.parkingZone === 'PT2',
      ).length;

      const payload: MunicipalDisposalsResponse = {
        items: filteredItems,
        geojson,
        summary: {
          totalRecords: filteredItems.length,
          matchedCount,
          unmatchedCount,
          udzEligibleCount,
          ptReliefCount,
        },
        commercialClearance: buildCommercialClearance(isCleared()),
        provenance: buildProvenance(bundle.fetchedAt, cacheHit, verified.tenantId),
        partialFailures: bundle.partialFailures,
      };

      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(payload);
    } catch (err) {
      return sendSafeError(res, err, {
        status: 500,
        message: 'Failed to load municipal property disposals.',
        code: 'DISPOSALS_LOAD_FAILED',
      });
    }
  };
}

/**
 * GET /api/disposals/:id/underwriting
 */
export function createMunicipalDisposalUnderwritingHandler(
  deps: MunicipalDisposalsDependencies,
): RequestHandler {
  const isCleared =
    deps.isCommercialClearanceApproved ??
    (() => process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true');

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return sendSafeError(res, null, {
          status: 401,
          message: 'Authentication required to inspect disposal underwriting.',
          code: 'UNAUTHORIZED',
        });
      }

      const id = String(req.params.id ?? '').trim();
      if (!id || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) {
        return sendSafeError(res, null, {
          status: 400,
          message: 'Invalid municipal disposal identifier.',
          code: 'INVALID_DISPOSAL_ID',
        });
      }

      const { bundle, cacheHit } = await loadJoinedDisposals(DEFAULT_LIMIT, deps);
      const item = bundle.items.find((entry) => entry.id === id);
      if (!item) {
        return sendSafeError(res, null, {
          status: 404,
          message: 'Municipal disposal record not found.',
          code: 'DISPOSAL_NOT_FOUND',
        });
      }

      const feature: Feature<Polygon | MultiPolygon | Point> | null =
        item.cadastreMatchStatus === 'MATCHED' && item.geometry
          ? {
              type: 'Feature',
              id: item.id,
              geometry: item.geometry,
              properties: {
                id: item.id,
                erfNumber: item.erfNumber,
                suburb: item.suburb,
                disposalMethod: item.disposalMethod,
                reservePriceZar: item.reservePriceZar,
              },
            }
          : null;

      const payload: DisposalUnderwritingDetailResponse = {
        item,
        feature,
        commercialClearance: buildCommercialClearance(isCleared()),
        provenance: buildProvenance(bundle.fetchedAt, cacheHit, verified.tenantId),
      };

      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.json(payload);
    } catch (err) {
      return sendSafeError(res, err, {
        status: 500,
        message: 'Failed to load municipal disposal underwriting.',
        code: 'DISPOSAL_UNDERWRITING_FAILED',
      });
    }
  };
}

/**
 * POST /api/disposals/:id/bid-brief/seal
 * Seals a MATR Bid Underwriting Brief PDF artifact via ReportSealEngine and
 * persists the seal into ReportSealStore so /verify resolves the short code.
 */
export function createMunicipalDisposalSealHandler(
  deps: MunicipalDisposalsDependencies,
): RequestHandler {
  const isCleared =
    deps.isCommercialClearanceApproved ??
    (() => process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED === 'true');
  const now = deps.now ?? (() => new Date());

  return async (req: Request, res: Response) => {
    try {
      const verified = resolveVerifiedPlanningAuth(req);
      if (!verified) {
        return sendSafeError(res, null, {
          status: 401,
          message: 'Authentication required to seal a MATR bid brief.',
          code: 'UNAUTHORIZED',
        });
      }

      const id = String(req.params.id ?? '').trim();
      if (!id || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) {
        return sendSafeError(res, null, {
          status: 400,
          message: 'Invalid municipal disposal identifier.',
          code: 'INVALID_DISPOSAL_ID',
        });
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const erfNumber = String(body.erfNumber ?? '').trim();
      const allotmentArea = String(body.allotmentArea ?? '').trim();
      const zoningCode = String(body.zoningCode ?? 'UNAVAILABLE').trim();
      const valuationZar = Number(body.valuationZar ?? 0);
      const coordinates = body.coordinates as unknown;
      const pdfBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      const declaredArtifactSha =
        typeof body.pdfBinarySha256 === 'string' ? body.pdfBinarySha256.trim().toLowerCase() : '';

      if (!erfNumber || !allotmentArea) {
        return sendSafeError(res, null, {
          status: 400,
          message: 'Erf number and suburb are required to seal a MATR bid brief.',
          code: 'INVALID_SEAL_PAYLOAD',
        });
      }

      if (!Array.isArray(coordinates) || coordinates.length !== 2) {
        return sendSafeError(res, null, {
          status: 400,
          message: 'Valid parcel coordinates are required to seal a MATR bid brief.',
          code: 'INVALID_COORDINATES',
        });
      }

      const coordCheck = validatePlanningLngLat(coordinates[0], coordinates[1]);
      if (coordCheck.ok === false) {
        return sendSafeError(res, null, {
          status: 400,
          message: 'Parcel coordinates are invalid and cannot be sealed.',
          code: 'INVALID_COORDINATES',
        });
      }

      const db = deps.getDb();
      if (!db) {
        return sendSafeError(res, null, {
          status: 503,
          message: 'Report verification ledger is currently unreachable; brief was not sealed.',
          code: 'SEAL_STORE_UNAVAILABLE',
        });
      }

      // Compute canonical monthly rates server-side via coctFY2025()
      const safeValuation = Number.isFinite(valuationZar) && valuationZar > 0 ? valuationZar : 0;
      const serverRates =
        safeValuation > 0 && zoningCode && zoningCode !== 'UNAVAILABLE'
          ? coctFY2025(safeValuation, zoningCode).monthlyPropertyRatesZar
          : 0;

      const generatedAt = now().toISOString();
      const canonical: CanonicalSealPayload = {
        erfNumber,
        allotmentArea,
        valuationZar: safeValuation,
        monthlyRatesZar: serverRates,
        zoningCode: zoningCode || 'UNAVAILABLE',
        coordinates: coordCheck.coord,
        generatedAt,
        tenantId: verified.tenantId,
      };

      const sealOptions = {
        parcelId: id,
        reportType: 'matr_bid_brief' as const,
        generatedByUserId: verified.uid,
        expiresAt: null,
      };

      let sealRecord;
      if (pdfBase64) {
        const pdfBytes = Buffer.from(pdfBase64, 'base64');
        if (pdfBytes.length < 4 || pdfBytes.subarray(0, 4).toString('ascii') !== '%PDF') {
          return sendSafeError(res, null, {
            status: 400,
            message: 'Submitted artifact is not a valid PDF document.',
            code: 'INVALID_PDF_ARTIFACT',
          });
        }
        sealRecord = createReportSealRecordWithArtifact(canonical, sealOptions, pdfBytes);
      } else if (/^[a-f0-9]{64}$/.test(declaredArtifactSha)) {
        sealRecord = createReportSealRecord(canonical, sealOptions);
        sealRecord.pdfBinarySha256 = declaredArtifactSha;
      } else {
        return sendSafeError(res, null, {
          status: 400,
          message: 'A valid PDF artifact or SHA-256 digest is required to seal the MATR bid brief.',
          code: 'MISSING_PDF_ARTIFACT',
        });
      }

      const sealStore = deps.sealStoreFactory
        ? deps.sealStoreFactory(db)
        : new ReportSealStore({ db });
      await sealStore.saveSeal(sealRecord);

      const responsePayload: MatrBidBriefSealResponse = {
        status: 'sealed',
        sealId: sealRecord.id,
        shortCode: sealRecord.shortCode,
        pdfBinarySha256: sealRecord.pdfBinarySha256 ?? '',
        verificationPath: `/verify/${sealRecord.shortCode}`,
        generatedAt,
        commercialClearance: buildCommercialClearance(isCleared()),
      };

      return res.json(responsePayload);
    } catch (err) {
      return sendSafeError(res, err, {
        status: 500,
        message: 'Failed to seal MATR bid underwriting brief.',
        code: 'DISPOSAL_SEAL_FAILED',
      });
    }
  };
}
