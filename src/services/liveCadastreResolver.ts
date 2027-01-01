/**
 * ============================================================
 * FILE: src/services/liveCadastreResolver.ts
 * PURPOSE:
 *   Shared live-first cadastre resolver and demo-fixture gate used across
 *   both the CapeWise MCP server (`src/mcp/capewiseMcpServer.ts`) and
 *   OmniSearch (`src/hooks/useOmniSearchController.ts`).
 *
 * RESPONSIBILITIES:
 *   - Query live City of Cape Town endpoints (`queryCCTParcelsByCoords`,
 *     `queryCCTZoningByCoords`, `searchCCTParcels`, and injected `getSuburbList`)
 *     before consulting any `CADASTRE_PARCELS_STORE` demo fixtures.
 *   - Gate every `CADASTRE_PARCELS_STORE` and fallback suburb read behind
 *     `isSyntheticSeedHydrationAllowed()` (fail-closed in production).
 *   - Attach canonical demo provenance fields (`provenance: 'DEMO_FIXTURE_CADASTRE'`,
 *     `recordProvenance: 'synthetic_seed'`, `status: 'demo'`, `isDemoFixture: true`)
 *     to every demo fixture returned in explicit demo mode.
 *   - Extract live parcel identity and non-fabricated coordinates from GeoJSON
 *     features while rejecting Null-Island `[0, 0]` and invalid coordinates.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for live-first cadastre resolution and demo gating
 *   shared by browser UI hooks and server-side MCP handlers. Browser-safe with
 *   no direct `fetch` or Node built-in imports.
 *
 * KEY ELEMENTS:
 *   - DEMO_CADASTRE_PROVENANCE_FIELDS
 *   - extractLiveCadastreIdentity()
 *   - extractFeatureRepresentativeCoord()
 *   - resolveParcelByCoords()
 *   - resolveParcelByErf()
 *   - searchCadastreParcels()
 *   - resolveDossierIdentity()
 *   - listGatedDemoParcels()
 *   - buildFallbackSuburbList()
 *   - resolveSuburbList()
 *   - resolveSuburbContext()
 *   - searchDemoCadastreFallbackForOmniSearch()
 *
 * DEPENDENCIES:
 *   - ../fixtures/cadastreDemoFixtures.ts (CADASTRE_PARCELS_STORE, type CadastreParcelRecord)
 *   - ../source_connectors/cctOpenDataClient.ts
 *   - ./offlineCadastreService.ts (isSyntheticSeedHydrationAllowed)
 *   - ./cadastreProvenance.ts (CADASTRE_PARCELS_STORE_PROVENANCE, OfflineCadastreRecordProvenance, isSyntheticFeatureOrRecord)
 *   - ../types/suburb.ts (type SuburbListItem)
 *
 * DATA FLOW:
 *   Input: coordinates [lon, lat], ERF number, address/suburb query, and optional injectable deps
 *   Output: Live-first resolved parcel/dossier/suburb records or explicitly badged demo fixtures
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Imported CADASTRE_PARCELS_STORE and CadastreParcelRecord from
 *     ../fixtures/cadastreDemoFixtures.ts after extracting demo fixtures out of cctOpenDataClient.ts.
 *   - 2026-12-31: Created unified live-first cadastre resolver and demo gate
 *     for MCP tools, MCP resources, and OmniSearch.
 *
 * AI AGENT NOTES:
 *   - Keep this module browser- and server-safe (never import `node:*` or call `fetch` directly).
 *   - Never bypass `isSyntheticSeedHydrationAllowed()` when reading `CADASTRE_PARCELS_STORE`.
 *   - Preserve WGS84 EPSG:4326 `[longitude, latitude]` ordering and Null-Island `[0, 0]` rejection.
 * ============================================================
 */

import {
  CADASTRE_PARCELS_STORE,
  type CadastreParcelRecord,
} from '../fixtures/cadastreDemoFixtures.ts';
import {
  queryCCTParcelsByCoords,
  queryCCTZoningByCoords,
  searchCCTParcels,
} from '../source_connectors/cctOpenDataClient.ts';
import { isSyntheticSeedHydrationAllowed } from './offlineCadastreService.ts';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  OfflineCadastreRecordProvenance,
  isSyntheticFeatureOrRecord,
} from './cadastreProvenance.ts';
import type { SuburbListItem } from '../types/suburb.ts';
import { computeGeodesicAreaSqm } from '../utils/geodesicArea.ts';

export interface DemoCadastreProvenanceFields {
  readonly provenance: typeof CADASTRE_PARCELS_STORE_PROVENANCE;
  readonly recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  readonly status: 'demo';
  readonly isDemoFixture: true;
}

export const DEMO_CADASTRE_PROVENANCE_FIELDS: DemoCadastreProvenanceFields = Object.freeze({
  provenance: CADASTRE_PARCELS_STORE_PROVENANCE,
  recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  status: 'demo',
  isDemoFixture: true,
});

export interface LiveCadastreResolverDeps {
  queryParcelsByCoords?: typeof queryCCTParcelsByCoords;
  queryZoningByCoords?: typeof queryCCTZoningByCoords;
  searchParcels?: typeof searchCCTParcels;
  getSuburbList?: () => Promise<SuburbListItem[]>;
  /** Optional explicit override for isSyntheticSeedHydrationAllowed() (primarily for hermetic tests). */
  allowSyntheticSeeds?: boolean | (() => boolean);
}

export interface ResolvedLiveCadastreIdentity {
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  marketValuationZar: number | null;
}

interface RawGeoJsonFeature {
  type?: string;
  id?: string | number;
  geometry?: { type: string; coordinates: unknown } | null;
  properties?: Record<string, unknown>;
}

export interface ResolvedCadastreFeature {
  source: 'live' | 'demo';
  isDemoFixture: boolean;
  provenance: 'cct-remote-unverified' | typeof CADASTRE_PARCELS_STORE_PROVENANCE;
  recordProvenance?: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  status?: 'demo';
  feature: {
    type: 'Feature';
    id?: string | number;
    geometry: { type: string; coordinates: unknown } | null;
    properties: Record<string, unknown>;
  };
  record?: CadastreParcelRecord;
  identity: ResolvedLiveCadastreIdentity;
}

export interface ResolvedCadastreParcel {
  id: string;
  objectId: number;
  erfNumber: string;
  suburb: string;
  allotmentArea: string;
  municipality: string;
  address: string;
  zoningCode: string | null;
  zoningDescription: string | null;
  zoningScheme?: string;
  valuationZar: number | null;
  extentM2: number | null;
  coordinates: [number, number] | null;
  geometry: { type: string; coordinates: unknown } | null;
  isSplitZoning: boolean;
  isDemoFixture: boolean;
  provenance: 'cct-remote-unverified' | typeof CADASTRE_PARCELS_STORE_PROVENANCE;
  recordProvenance?: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  status?: 'demo';
  rawProperties: Record<string, unknown>;
}

export interface ResolvedDossierIdentity {
  coordinates: [number, number];
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  marketValuationZar: number | null;
  isDemoFixture: boolean;
  provenance?: typeof CADASTRE_PARCELS_STORE_PROVENANCE;
  recordProvenance?: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  status?: 'demo';
}

export interface FallbackSuburbRecord extends DemoCadastreProvenanceFields {
  suburb: string;
  parcelCount: number;
  medianValuationZar: number | null;
  medianExtentM2: number | null;
  zoningCodes: string[];
}

export interface ResolvedSuburbList {
  source: 'live' | 'demo';
  isDemoFixture: boolean;
  suburbs: Array<SuburbListItem | FallbackSuburbRecord>;
}

export interface ResolvedSuburbContext {
  source: 'live' | 'demo';
  isDemoFixture: boolean;
  suburb: SuburbListItem | FallbackSuburbRecord;
  provenance: 'coct-valuation-roll' | typeof CADASTRE_PARCELS_STORE_PROVENANCE;
  recordProvenance?: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  status?: 'demo';
}

export interface OmniSearchDemoFallbackHit extends DemoCadastreProvenanceFields {
  objectID: string;
  id: string;
  name: string;
  formattedAddress: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  zoning: string;
  zoningDescription: string;
  lastValuation: number;
  valuationZar: number;
  extentM2?: number;
  extentSqm?: number;
  areaSqm?: number;
  center: { lng: number; lat: number };
  lng: number;
  lat: number;
  geometry: { type: 'Polygon'; coordinates: [number, number][][] };
  properties: {
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
    dataProvenance: typeof CADASTRE_PARCELS_STORE_PROVENANCE;
    isDemoFixture: true;
  };
}

function resolveAllowSynthetic(deps?: Pick<LiveCadastreResolverDeps, 'allowSyntheticSeeds'>): boolean {
  if (typeof deps?.allowSyntheticSeeds === 'function') {
    return deps.allowSyntheticSeeds();
  }
  if (typeof deps?.allowSyntheticSeeds === 'boolean') {
    return isSyntheticSeedHydrationAllowed({ allowSyntheticSeeds: deps.allowSyntheticSeeds });
  }
  return isSyntheticSeedHydrationAllowed();
}

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidNonNullIslandPair(lon: unknown, lat: unknown): [number, number] | null {
  if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    return null;
  }
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    return null;
  }
  if (Math.abs(lon) < 1e-4 && Math.abs(lat) < 1e-4) {
    return null;
  }
  return [lon, lat];
}

/**
 * Extracts a representative WGS84 [lon, lat] coordinate from Polygon, MultiPolygon,
 * or Point geometry without fabricating coordinates. Rejects Null-Island [0, 0].
 */
export function extractFeatureRepresentativeCoord(
  geometry: { type?: string; coordinates?: unknown } | null | undefined,
): [number, number] | null {
  if (!geometry || typeof geometry.type !== 'string' || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  if (geometry.type === 'Point') {
    return isValidNonNullIslandPair(geometry.coordinates[0], geometry.coordinates[1]);
  }
  if (geometry.type === 'Polygon') {
    const firstRing = geometry.coordinates[0];
    if (!Array.isArray(firstRing) || !Array.isArray(firstRing[0])) return null;
    return isValidNonNullIslandPair(firstRing[0][0], firstRing[0][1]);
  }
  if (geometry.type === 'MultiPolygon') {
    const firstPoly = geometry.coordinates[0];
    if (!Array.isArray(firstPoly) || !Array.isArray(firstPoly[0]) || !Array.isArray(firstPoly[0][0])) {
      return null;
    }
    return isValidNonNullIslandPair(firstPoly[0][0][0], firstPoly[0][0][1]);
  }
  return null;
}

/**
 * Extracts a Polygon ring's first coordinate ONLY when real Polygon geometry is present.
 * Mirrors capewiseMcpServer's strict zero-invention polygon coordinate rule.
 */
function extractPolygonVertexCoord(
  geometry: { type?: string; coordinates?: unknown } | null | undefined,
): [number, number] | null {
  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const firstRing = geometry.coordinates[0];
  if (!Array.isArray(firstRing) || !Array.isArray(firstRing[0])) return null;
  return isValidNonNullIslandPair(firstRing[0][0], firstRing[0][1]);
}

/**
 * Extracts normalized cadastre identity attributes from a live City of Cape Town
 * parcel feature and optional zoning feature.
 */
export function extractLiveCadastreIdentity(
  parcelFeature: { properties?: Record<string, unknown> } | undefined,
  zoningFeature?: { properties?: Record<string, unknown> },
): ResolvedLiveCadastreIdentity {
  const props = parcelFeature?.properties ?? {};
  const zoningProps = zoningFeature?.properties ?? {};

  const erfNumber =
    normalizeNonEmptyString(props.TAG_VALUE) ||
    normalizeNonEmptyString(props.ERF_NMBR) ||
    normalizeNonEmptyString(props.PRTY_NMBR) ||
    normalizeNonEmptyString(props.erf_number) ||
    normalizeNonEmptyString(props.erfNumber);

  const suburb =
    normalizeNonEmptyString(props.OFC_SBRB_NAME) ||
    normalizeNonEmptyString(props.ADRS_SBRB) ||
    normalizeNonEmptyString(props.Town_name) ||
    normalizeNonEmptyString(props.suburb);

  let address: string | null = null;
  if (props.ADRS_STRT_NAME) {
    const streetPart = `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}`.replace(/\s+/g, ' ').trim();
    const suburbPart = normalizeNonEmptyString(props.ADRS_SBRB);
    address = suburbPart ? `${streetPart}, ${suburbPart}` : streetPart || null;
  } else if (props.STR_NAME) {
    const numberPart = `${props.ADR_NO || ''}${props.ADR_NO_SFX || ''}`.trim();
    const streetPart = `${numberPart} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}`
      .replace(/\s+/g, ' ')
      .trim();
    const suburbPart = normalizeNonEmptyString(props.OFC_SBRB_NAME);
    address = suburbPart ? `${streetPart}, ${suburbPart}` : streetPart || null;
  } else {
    address = normalizeNonEmptyString(props.FULL_ADR) || normalizeNonEmptyString(props.address);
  }

  const zoningCode =
    normalizeNonEmptyString(zoningProps.INT_ZONE_CODE) ||
    normalizeNonEmptyString(zoningProps.CODE_DESC) ||
    normalizeNonEmptyString(zoningProps.INT_ZONE_DESC) ||
    normalizeNonEmptyString(props.INT_ZONE_CODE) ||
    normalizeNonEmptyString(props.ZONING_CODE) ||
    normalizeNonEmptyString(props.ZONING) ||
    normalizeNonEmptyString(props.zoning) ||
    normalizeNonEmptyString(props.zoningCode);

  const rawValuation = props.MARKET_VALUATION ?? props.VALUATION ?? props.marketValuationZar;
  const parsedValuation = typeof rawValuation === 'number' ? rawValuation : Number(rawValuation);
  const marketValuationZar =
    Number.isFinite(parsedValuation) && parsedValuation > 0 ? parsedValuation : null;

  return {
    erfNumber,
    address,
    suburb,
    zoningCode,
    marketValuationZar,
  };
}

function findDemoParcelByErf(erfNumber: string): CadastreParcelRecord | undefined {
  const norm = erfNumber.trim().toLowerCase();
  if (!norm) return undefined;
  return CADASTRE_PARCELS_STORE.find(
    (p) => p.erfNumber.toLowerCase() === norm || p.id.toLowerCase() === norm,
  );
}

function findDemoParcelByCoords(lng: number, lat: number): CadastreParcelRecord | undefined {
  let best: CadastreParcelRecord | undefined;
  let bestDistSq = 0.01 * 0.01; // ~1km threshold in degrees
  for (const p of CADASTRE_PARCELS_STORE) {
    const dx = p.center.lng - lng;
    const dy = p.center.lat - lat;
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = p;
    }
  }
  return best;
}

function findDemoParcelsByQuery(cleanQuery: string): CadastreParcelRecord[] {
  const norm = cleanQuery.trim().toLowerCase();
  if (!norm) return [];
  return CADASTRE_PARCELS_STORE.filter((p) => {
    const erfHit = p.erfNumber.toLowerCase() === norm || p.erfNumber.toLowerCase().includes(norm);
    const addrHit = p.address.toLowerCase().includes(norm);
    const subHit = p.suburb.toLowerCase().includes(norm) || norm.includes(p.suburb.toLowerCase());
    const allotHit = p.allotmentArea ? p.allotmentArea.toLowerCase().includes(norm) : false;
    return erfHit || addrHit || subHit || allotHit;
  });
}

function buildDemoResolvedFeature(record: CadastreParcelRecord): ResolvedCadastreFeature {
  const hasPolygon =
    Array.isArray(record.coordinates) &&
    record.coordinates.length > 0 &&
    Array.isArray(record.coordinates[0]) &&
    record.coordinates[0].length >= 4;

  const properties: Record<string, unknown> = {
    id: record.id,
    objectId: record.objectId,
    erfNumber: record.erfNumber,
    suburb: record.suburb,
    allotmentArea: record.allotmentArea,
    municipality: record.municipality,
    address: record.address,
    zoningCode: record.zoningCode,
    zoningDescription: record.zoningDescription,
    zoningScheme: record.zoningScheme,
    valuationZar: record.valuationZar,
    extentM2: record.extentM2 ?? null,
    center: [record.center.lng, record.center.lat],
    ...DEMO_CADASTRE_PROVENANCE_FIELDS,
  };

  return {
    source: 'demo',
    ...DEMO_CADASTRE_PROVENANCE_FIELDS,
    feature: {
      type: 'Feature',
      id: record.id,
      geometry: hasPolygon
        ? { type: 'Polygon', coordinates: record.coordinates }
        : { type: 'Point', coordinates: [record.center.lng, record.center.lat] },
      properties,
    },
    record,
    identity: {
      erfNumber: record.erfNumber,
      address: record.address,
      suburb: record.suburb,
      zoningCode: record.zoningCode,
      marketValuationZar: typeof record.valuationZar === 'number' ? record.valuationZar : null,
    },
  };
}

function buildDemoResolvedParcel(record: CadastreParcelRecord): ResolvedCadastreParcel {
  const hasPolygon =
    Array.isArray(record.coordinates) &&
    record.coordinates.length > 0 &&
    Array.isArray(record.coordinates[0]) &&
    record.coordinates[0].length >= 4;

  return {
    id: record.id,
    objectId: record.objectId,
    erfNumber: record.erfNumber,
    suburb: record.suburb,
    allotmentArea: record.allotmentArea,
    municipality: record.municipality,
    address: record.address,
    zoningCode: record.zoningCode || null,
    zoningDescription: record.zoningDescription || null,
    zoningScheme: record.zoningScheme,
    valuationZar: typeof record.valuationZar === 'number' ? record.valuationZar : null,
    extentM2: typeof record.extentM2 === 'number' && record.extentM2 > 0 ? record.extentM2 : null,
    coordinates: [record.center.lng, record.center.lat],
    geometry: hasPolygon
      ? { type: 'Polygon', coordinates: record.coordinates }
      : { type: 'Point', coordinates: [record.center.lng, record.center.lat] },
    isSplitZoning: false,
    ...DEMO_CADASTRE_PROVENANCE_FIELDS,
    rawProperties: {
      id: record.id,
      objectId: record.objectId,
      erfNumber: record.erfNumber,
      suburb: record.suburb,
      allotmentArea: record.allotmentArea,
      municipality: record.municipality,
      address: record.address,
      zoningCode: record.zoningCode,
      zoningDescription: record.zoningDescription,
      zoningScheme: record.zoningScheme,
      valuationZar: record.valuationZar,
      extentM2: record.extentM2 ?? null,
      ...DEMO_CADASTRE_PROVENANCE_FIELDS,
    },
  };
}

function mapRemoteFeatureToResolvedParcel(
  feature: { id?: string | number; geometry?: { type: string; coordinates: unknown } | null; properties?: Record<string, unknown> },
  fallbackQuery: string,
): ResolvedCadastreParcel {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const isDemo = isSyntheticFeatureOrRecord(feature);
  const identity = extractLiveCadastreIdentity(feature);
  const polygonCoords = extractPolygonVertexCoord(feature.geometry);
  const zoning = identity.zoningCode;
  const geodesicArea = computeGeodesicAreaSqm(feature.geometry);
  const extent = geodesicArea !== undefined ? Math.round(geodesicArea) : null;
  const valuation =
    typeof props.VALUATION === 'number' && props.VALUATION > 0
      ? Number(props.VALUATION)
      : identity.marketValuationZar;
  const isSplitZoning = Boolean(props.SPLIT_ZONING || String(zoning ?? '').includes('/'));

  const base: ResolvedCadastreParcel = {
    id: String(props.OBJECTID || feature.id || 'cct-remote'),
    objectId: Number(props.OBJECTID || 0),
    erfNumber: String(identity.erfNumber || fallbackQuery),
    suburb: String(identity.suburb || 'Cape Town'),
    allotmentArea: String(props.Town_name || identity.suburb || 'Cape Town'),
    municipality: String(props.MUNICNAME || 'City of Cape Town'),
    address: String(identity.address || fallbackQuery),
    zoningCode: zoning,
    zoningDescription: zoning,
    valuationZar: valuation,
    extentM2: extent,
    coordinates: polygonCoords,
    geometry: feature.geometry ?? null,
    isSplitZoning,
    isDemoFixture: isDemo,
    provenance: isDemo ? CADASTRE_PARCELS_STORE_PROVENANCE : 'cct-remote-unverified',
    rawProperties: isDemo
      ? { ...props, ...DEMO_CADASTRE_PROVENANCE_FIELDS }
      : { ...props, provenance: 'cct-remote-unverified' },
  };

  if (isDemo) {
    return {
      ...base,
      ...DEMO_CADASTRE_PROVENANCE_FIELDS,
    };
  }
  return base;
}

/**
 * Resolves a parcel by WGS84 [lng, lat] coordinates: queries live City of Cape Town
 * `queryParcelsByCoords` first, and consults `CADASTRE_PARCELS_STORE` ONLY when
 * `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function resolveParcelByCoords(
  lng: number,
  lat: number,
  deps?: LiveCadastreResolverDeps,
): Promise<ResolvedCadastreFeature | null> {
  const queryParcels = deps?.queryParcelsByCoords ?? queryCCTParcelsByCoords;
  const allowSynthetic = resolveAllowSynthetic(deps);

  try {
    const live = await queryParcels(lng, lat);
    const features: RawGeoJsonFeature[] = Array.isArray(live?.features)
      ? (live.features as RawGeoJsonFeature[])
      : [];
    const matched = features.find((f) => allowSynthetic || !isSyntheticFeatureOrRecord(f));
    if (matched) {
      const isDemo = isSyntheticFeatureOrRecord(matched);
      const props = (matched.properties ?? {}) as Record<string, unknown>;
      return {
        source: isDemo ? 'demo' : 'live',
        isDemoFixture: isDemo,
        provenance: isDemo ? CADASTRE_PARCELS_STORE_PROVENANCE : 'cct-remote-unverified',
        ...(isDemo
          ? {
              recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
              status: 'demo' as const,
            }
          : {}),
        feature: {
          type: 'Feature',
          id: matched.id,
          geometry: (matched.geometry as { type: string; coordinates: unknown } | null) ?? null,
          properties: isDemo
            ? { ...props, ...DEMO_CADASTRE_PROVENANCE_FIELDS }
            : { ...props, provenance: 'cct-remote-unverified' },
        },
        identity: extractLiveCadastreIdentity(matched),
      };
    }
  } catch {
    // Fail soft on upstream live query errors
  }

  if (allowSynthetic) {
    const demoParcel = findDemoParcelByCoords(lng, lat);
    if (demoParcel) {
      return buildDemoResolvedFeature(demoParcel);
    }
  }

  return null;
}

/**
 * Resolves a single parcel by ERF number: queries live `searchCCTParcels` first,
 * and consults `CADASTRE_PARCELS_STORE` ONLY when `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function resolveParcelByErf(
  erfNumber: string,
  deps?: LiveCadastreResolverDeps,
): Promise<ResolvedCadastreParcel | null> {
  const cleanErf = erfNumber.trim();
  if (!cleanErf) return null;

  const searchParcels = deps?.searchParcels ?? searchCCTParcels;
  const allowSynthetic = resolveAllowSynthetic(deps);

  try {
    const live = await searchParcels(cleanErf);
    const features: RawGeoJsonFeature[] = Array.isArray(live?.features)
      ? (live.features as RawGeoJsonFeature[])
      : [];
    const eligible = features.filter((f) => allowSynthetic || !isSyntheticFeatureOrRecord(f));
    const norm = cleanErf.toLowerCase();
    const exactMatch = eligible.find((f) => {
      const id = extractLiveCadastreIdentity(f);
      return id.erfNumber?.toLowerCase() === norm;
    });
    const chosen = exactMatch ?? eligible[0];
    if (chosen) {
      return mapRemoteFeatureToResolvedParcel(chosen, cleanErf);
    }
  } catch {
    // Fail soft on upstream live query errors
  }

  if (allowSynthetic) {
    const demoParcel = findDemoParcelByErf(cleanErf);
    if (demoParcel) {
      return buildDemoResolvedParcel(demoParcel);
    }
  }

  return null;
}

/**
 * Searches parcels by ERF number, street address, or suburb: queries live
 * `searchCCTParcels` first, and consults `CADASTRE_PARCELS_STORE` ONLY when
 * `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function searchCadastreParcels(
  query: string,
  options: { limit?: number; signal?: AbortSignal } = {},
  deps?: LiveCadastreResolverDeps,
): Promise<ResolvedCadastreParcel[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 10;
  const searchParcels = deps?.searchParcels ?? searchCCTParcels;
  const allowSynthetic = resolveAllowSynthetic(deps);

  try {
    const live = await searchParcels(cleanQuery, options.signal ? { signal: options.signal } : {});
    const features: RawGeoJsonFeature[] = Array.isArray(live?.features)
      ? (live.features as RawGeoJsonFeature[])
      : [];
    const eligible = features.filter((f) => allowSynthetic || !isSyntheticFeatureOrRecord(f));
    if (eligible.length > 0) {
      return eligible
        .slice(0, limit)
        .map((f) => mapRemoteFeatureToResolvedParcel(f, cleanQuery));
    }
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    // Fail soft on upstream live errors
  }

  if (allowSynthetic) {
    const demoMatches = findDemoParcelsByQuery(cleanQuery);
    if (demoMatches.length > 0) {
      return demoMatches.slice(0, limit).map(buildDemoResolvedParcel);
    }
  }

  return [];
}

/**
 * Resolves parcel coordinates and identity for property dossier assembly.
 *
 * - When `coordinates` are provided: queries live `queryParcelsByCoords` +
 *   `queryZoningByCoords` when `erfNumber` and `address` are omitted, and NEVER
 *   falls back to demo defaults (preserving coordinate-only fail-soft invariants).
 * - When `coordinates` are omitted and `erfNumber` or `address` is provided:
 *   queries live `searchCCTParcels` first (extracting real coordinates & attributes),
 *   and consults `CADASTRE_PARCELS_STORE` ONLY when `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function resolveDossierIdentity(
  input: {
    coordinates?: [number, number];
    erfNumber?: string;
    address?: string;
    suburb?: string;
    zoningCode?: string;
    marketValuationZar?: number;
  },
  deps?: LiveCadastreResolverDeps,
): Promise<ResolvedDossierIdentity | null> {
  const queryParcels = deps?.queryParcelsByCoords ?? queryCCTParcelsByCoords;
  const queryZoning = deps?.queryZoningByCoords ?? queryCCTZoningByCoords;
  const searchParcels = deps?.searchParcels ?? searchCCTParcels;
  const allowSynthetic = resolveAllowSynthetic(deps);

  if (input.coordinates) {
    const coords = input.coordinates;
    let liveIdentity: ResolvedLiveCadastreIdentity | null = null;

    if (!input.erfNumber && !input.address) {
      try {
        const parcelData = await queryParcels(coords[0], coords[1]);
        const features: RawGeoJsonFeature[] = Array.isArray(parcelData?.features)
          ? (parcelData.features as RawGeoJsonFeature[])
          : [];
        const matchedFeature = features.find((f) => !isSyntheticFeatureOrRecord(f));
        if (matchedFeature) {
          let zoningFeature: { properties?: Record<string, unknown> } | undefined;
          const prelim = extractLiveCadastreIdentity(matchedFeature);
          if (!prelim.zoningCode && !input.zoningCode) {
            try {
              const zoningData = await queryZoning(coords[0], coords[1]);
              zoningFeature = zoningData?.features?.[0];
            } catch {
              // Continue without zoning if upstream zoning query fails
            }
          }
          liveIdentity = extractLiveCadastreIdentity(matchedFeature, zoningFeature);
        }
      } catch {
        liveIdentity = null;
      }
    }

    return {
      coordinates: coords,
      erfNumber: input.erfNumber ?? liveIdentity?.erfNumber ?? null,
      address: input.address ?? liveIdentity?.address ?? null,
      suburb: input.suburb ?? liveIdentity?.suburb ?? null,
      zoningCode: input.zoningCode ?? liveIdentity?.zoningCode ?? null,
      marketValuationZar: input.marketValuationZar ?? liveIdentity?.marketValuationZar ?? null,
      isDemoFixture: false,
    };
  }

  const queriesToTry: string[] = [];
  if (input.erfNumber?.trim()) queriesToTry.push(input.erfNumber.trim());
  if (input.address?.trim() && input.address.trim() !== input.erfNumber?.trim()) {
    queriesToTry.push(input.address.trim());
  }

  if (queriesToTry.length === 0) {
    return null;
  }

  // 1. Live-first lookup by ERF number or address
  for (const term of queriesToTry) {
    try {
      const live = await searchParcels(term);
      const features: RawGeoJsonFeature[] = Array.isArray(live?.features)
        ? (live.features as RawGeoJsonFeature[])
        : [];
      const eligible = features.filter((f) => allowSynthetic || !isSyntheticFeatureOrRecord(f));
      for (const feature of eligible) {
        const featureCoords = extractFeatureRepresentativeCoord(feature.geometry);
        if (!featureCoords) continue;

        const isDemo = isSyntheticFeatureOrRecord(feature);
        let zoningFeature: { properties?: Record<string, unknown> } | undefined;
        const prelim = extractLiveCadastreIdentity(feature);
        if (!isDemo && !prelim.zoningCode && !input.zoningCode) {
          try {
            const zoningData = await queryZoning(featureCoords[0], featureCoords[1]);
            zoningFeature = zoningData?.features?.[0];
          } catch {
            // Continue without zoning if upstream zoning query fails
          }
        }
        const identity = extractLiveCadastreIdentity(feature, zoningFeature);
        return {
          coordinates: featureCoords,
          erfNumber: input.erfNumber ?? identity.erfNumber ?? null,
          address: input.address ?? identity.address ?? null,
          suburb: input.suburb ?? identity.suburb ?? null,
          zoningCode: input.zoningCode ?? identity.zoningCode ?? null,
          marketValuationZar: input.marketValuationZar ?? identity.marketValuationZar ?? null,
          isDemoFixture: isDemo,
          ...(isDemo ? DEMO_CADASTRE_PROVENANCE_FIELDS : {}),
        };
      }
    } catch {
      // Fail soft and try next term or gated demo fallback
    }
  }

  // 2. Gated demo fallback ONLY when explicit demo mode is enabled
  if (allowSynthetic) {
    const q = (input.erfNumber || input.address || '').toLowerCase().trim();
    const demoParcel = CADASTRE_PARCELS_STORE.find(
      (p) =>
        p.erfNumber.toLowerCase() === q ||
        p.address.toLowerCase().includes(q) ||
        (input.erfNumber && p.erfNumber === input.erfNumber),
    );
    if (demoParcel) {
      return {
        coordinates: [demoParcel.center.lng, demoParcel.center.lat],
        erfNumber: input.erfNumber ?? demoParcel.erfNumber,
        address: input.address ?? demoParcel.address,
        suburb: input.suburb ?? demoParcel.suburb,
        zoningCode: input.zoningCode ?? demoParcel.zoningCode,
        marketValuationZar: input.marketValuationZar ?? demoParcel.valuationZar,
        ...DEMO_CADASTRE_PROVENANCE_FIELDS,
      };
    }
  }

  return null;
}

/**
 * Returns `CADASTRE_PARCELS_STORE` ONLY when `isSyntheticSeedHydrationAllowed()` is true;
 * otherwise returns an empty array so production resource listings never expose demo fixtures.
 */
export function listGatedDemoParcels(
  deps?: Pick<LiveCadastreResolverDeps, 'allowSyntheticSeeds'>,
): readonly CadastreParcelRecord[] {
  if (!resolveAllowSynthetic(deps)) {
    return [];
  }
  return CADASTRE_PARCELS_STORE;
}

/**
 * Builds fallback suburb baseline records from `CADASTRE_PARCELS_STORE` with
 * canonical demo provenance fields. Callers must gate behind `isSyntheticSeedHydrationAllowed()`.
 */
export function buildFallbackSuburbList(): FallbackSuburbRecord[] {
  const bySuburb = new Map<string, CadastreParcelRecord[]>();
  for (const parcel of CADASTRE_PARCELS_STORE) {
    const key = parcel.suburb.trim();
    if (!key) continue;
    const list = bySuburb.get(key) ?? [];
    list.push(parcel);
    bySuburb.set(key, list);
  }

  return Array.from(bySuburb.entries()).map(([suburb, records]) => {
    const valuations = records
      .map((r) => r.valuationZar)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
    const extents = records
      .map((r) => r.extentM2)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
    const medianValuationZar =
      valuations.length > 0 ? valuations[Math.floor(valuations.length / 2)] : null;
    const medianExtentM2 =
      extents.length > 0 ? extents[Math.floor(extents.length / 2)] : null;
    const zoningCodes = Array.from(new Set(records.map((r) => r.zoningCode).filter(Boolean)));
    return {
      suburb,
      parcelCount: records.length,
      medianValuationZar,
      medianExtentM2,
      zoningCodes,
      ...DEMO_CADASTRE_PROVENANCE_FIELDS,
    };
  });
}

/**
 * Live-first suburb list resolution: queries `deps.getSuburbList()` first,
 * falling back to `buildFallbackSuburbList()` ONLY when `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function resolveSuburbList(
  deps?: Pick<LiveCadastreResolverDeps, 'getSuburbList' | 'allowSyntheticSeeds'>,
): Promise<ResolvedSuburbList> {
  if (deps?.getSuburbList) {
    try {
      const liveSuburbs = await deps.getSuburbList();
      if (Array.isArray(liveSuburbs) && liveSuburbs.length > 0) {
        return {
          source: 'live',
          isDemoFixture: false,
          suburbs: liveSuburbs,
        };
      }
    } catch {
      // Fall through to gated demo fallback if enabled
    }
  }

  if (resolveAllowSynthetic(deps)) {
    return {
      source: 'demo',
      isDemoFixture: true,
      suburbs: buildFallbackSuburbList(),
    };
  }

  return {
    source: 'live',
    isDemoFixture: false,
    suburbs: [],
  };
}

/**
 * Live-first suburb context lookup: queries `deps.getSuburbList()` first,
 * falling back to `buildFallbackSuburbList()` ONLY when `isSyntheticSeedHydrationAllowed()` is true.
 */
export async function resolveSuburbContext(
  requestedSuburb: string,
  deps?: Pick<LiveCadastreResolverDeps, 'getSuburbList' | 'allowSyntheticSeeds'>,
): Promise<ResolvedSuburbContext | null> {
  const norm = requestedSuburb.trim().toLowerCase();
  if (!norm) return null;

  if (deps?.getSuburbList) {
    try {
      const liveSuburbs = await deps.getSuburbList();
      if (Array.isArray(liveSuburbs)) {
        const match =
          liveSuburbs.find((s) => s.suburb.toLowerCase() === norm) ??
          liveSuburbs.find((s) => s.suburb.toLowerCase().includes(norm));
        if (match) {
          return {
            source: 'live',
            isDemoFixture: false,
            suburb: match,
            provenance: 'coct-valuation-roll',
          };
        }
      }
    } catch {
      // Fall through to gated demo fallback if enabled
    }
  }

  if (resolveAllowSynthetic(deps)) {
    const fallbackSuburbs = buildFallbackSuburbList();
    const fallbackMatch =
      fallbackSuburbs.find((s) => s.suburb.toLowerCase() === norm) ??
      fallbackSuburbs.find(
        (s) => s.suburb.toLowerCase().includes(norm) || norm.includes(s.suburb.toLowerCase()),
      );
    if (fallbackMatch) {
      return {
        source: 'demo',
        suburb: fallbackMatch,
        ...DEMO_CADASTRE_PROVENANCE_FIELDS,
      };
    }
  }

  return null;
}

/**
 * Gated demo cadastre fallback for OmniSearch.
 * Returns `[]` whenever `isSyntheticSeedHydrationAllowed()` is false.
 * In explicit demo mode, attaches all canonical demo provenance markers expected
 * by `OmniSearchPalette.isDemoFixtureHit()`.
 */
export function searchDemoCadastreFallbackForOmniSearch(
  query: string,
  deps?: Pick<LiveCadastreResolverDeps, 'allowSyntheticSeeds'>,
): OmniSearchDemoFallbackHit[] {
  if (!resolveAllowSynthetic(deps)) {
    return [];
  }

  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) return [];

  const matchedParcels = CADASTRE_PARCELS_STORE.filter(
    (p) =>
      p.address.toLowerCase().includes(cleanQuery) ||
      p.erfNumber.toLowerCase().includes(cleanQuery) ||
      p.suburb.toLowerCase().includes(cleanQuery) ||
      p.allotmentArea.toLowerCase().includes(cleanQuery),
  );

  return matchedParcels.map((p) => {
    const record = p as unknown as Record<string, unknown>;
    const extent = (record.extentM2 ?? record.extentSqm ?? record.areaSqm) as number | undefined;
    const hit: OmniSearchDemoFallbackHit = {
      objectID: p.id,
      id: p.id,
      name: p.address,
      formattedAddress: p.address,
      erfNumber: p.erfNumber,
      suburb: p.suburb,
      municipality: p.municipality,
      zoning: p.zoningCode,
      zoningDescription: p.zoningDescription,
      lastValuation: p.valuationZar,
      valuationZar: p.valuationZar,
      center: p.center,
      lng: p.center.lng,
      lat: p.center.lat,
      geometry: { type: 'Polygon', coordinates: p.coordinates },
      ...DEMO_CADASTRE_PROVENANCE_FIELDS,
      properties: {
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        isDemoFixture: true,
      },
    };
    if (typeof record.extentM2 === 'number') {
      hit.extentM2 = record.extentM2;
    }
    if (typeof extent === 'number') {
      hit.extentSqm = extent;
      hit.areaSqm = extent;
    }
    return hit;
  });
}
