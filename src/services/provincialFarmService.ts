/**
 * ============================================================
 * FILE: src/services/provincialFarmService.ts
 * PURPOSE:
 *   Provincial Western Cape farm lookup, normalization, and spatial bounding
 *   box service backed by the Western Cape Surveyor-General cadastre seed
 *   dataset (src/data/wcg_provincial_cadastre_seed.json) and live WCG features.
 *
 * RESPONSIBILITIES:
 *   - Resolve Western Cape farm portions by SG 21-digit/26-char PRCL_KEY,
 *     FARM_NAME, PORTION_NO, RD_name, or DISTRICT
 *   - Normalize PRCL_KEY, FARM_NAME, PORTION_NO, RD_name, DISTRICT, CSG_link,
 *     and AREA_M2 without falling back to City of Cape Town urban defaults
 *   - Compute valid EPSG:4326 [longitude, latitude] centroids and bounding boxes
 *     while rejecting Null Island [0, 0]
 *   - Convert provincial farm records to ParcelDetailRecord for ParcelDetailPage
 *
 * ARCHITECTURE ROLE:
 *   Shared browser- and server-safe domain service consumed by WesternCapeProvider,
 *   ParcelDetailContext, ParcelDetailPage, and EnvironmentTab.
 *
 * KEY ELEMENTS:
 *   - ProvincialFarmRecord, ProvincialFarmFeatureProperties
 *   - isProvincialFarmProperties, normalizeProvincialFarmFeature
 *   - computeFeatureBboxLngLat, searchProvincialFarms, resolveProvincialFarmByKeyOrName
 *   - toParcelDetailRecord
 *
 * DEPENDENCIES:
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E3)
 *   - @/contexts/ParcelDetailContext (type-only: ParcelDetailRecord)
 *   - @/data/wcg_provincial_cadastre_seed.json (lazy dynamic import)
 *
 * DATA FLOW:
 *   Input:
 *     PRCL_KEY, FARM_NAME query string, or raw GeoJSON Feature / properties bag
 *   Output:
 *     Normalized ProvincialFarmRecord or ParcelDetailRecord with EPSG:4326 coordinates
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify Western Cape provincial farm resolution across
 *     WesternCapeProvider, ParcelDetailContext, ParcelDetailPage, and dossiers.
 *
 * AI AGENT NOTES:
 *   - Keep the seed JSON dynamically imported so initial browser bundles stay lean.
 *   - Always exchange coordinates as EPSG:4326 [longitude, latitude] and reject [0, 0].
 * ============================================================
 */

import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E3,
} from '@/utils/coordinateGuards';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

export type Wgs84Bbox = [number, number, number, number];

export interface ProvincialFarmFeatureProperties {
  OBJECTID?: number;
  PRCL_KEY?: string;
  TAG_VALUE?: string;
  MUNICNAME?: string;
  MUNICIPALITY?: string;
  DISTRICT_N?: string;
  DISTRICT?: string;
  GEOM_AREA?: number;
  AREA_M2?: number;
  CSG_link?: string;
  RD_name?: string;
  CATEGORY?: string;
  PROVENANCE?: string;
  ERF_NO?: string;
  FARM_NAME?: string;
  PORTION_NO?: string;
  ZONING?: string;
  zoning?: string;
  [key: string]: unknown;
}

export interface ProvincialFarmRecord {
  id: string;
  objectId: number | null;
  prclKey: string;
  farmName: string;
  portionNo: string;
  rdName: string;
  district: string;
  municipality: string;
  csgLink: string | null;
  areaM2: number | null;
  provenance: string;
  /** EPSG:4326 [longitude, latitude] centroid, validated against Null Island */
  coordinates: [number, number] | null;
  /** EPSG:4326 [minLon, minLat, maxLon, maxLat] bounding box */
  bbox: Wgs84Bbox | null;
  geometry: Geometry | null;
  rawProperties: ProvincialFarmFeatureProperties;
}

let cachedSeedCollection: FeatureCollection<Geometry, ProvincialFarmFeatureProperties> | null = null;
let pendingSeedLoad: Promise<FeatureCollection<Geometry, ProvincialFarmFeatureProperties>> | null = null;

type SeedCollectionLoader = () => Promise<FeatureCollection<Geometry, ProvincialFarmFeatureProperties>>;

const defaultSeedCollectionLoader: SeedCollectionLoader = async () => {
  const mod = await import('@/data/wcg_provincial_cadastre_seed.json');
  const data = (mod.default ?? mod) as unknown as FeatureCollection<Geometry, ProvincialFarmFeatureProperties>;
  if (!data || !Array.isArray(data.features)) {
    throw new Error('Western Cape provincial cadastre seed data is invalid.');
  }
  return data;
};

let activeSeedCollectionLoader: SeedCollectionLoader = defaultSeedCollectionLoader;

/**
 * Resets cached provincial farm cadastre seed state (primarily for tests).
 */
export function resetProvincialFarmSeedCacheForTest(): void {
  cachedSeedCollection = null;
  pendingSeedLoad = null;
}

/**
 * Overrides the dynamic seed collection loader (primarily for unit tests).
 * Pass null to restore the default dynamic JSON chunk loader.
 */
export function setProvincialFarmSeedLoaderForTest(loader: SeedCollectionLoader | null): void {
  activeSeedCollectionLoader = loader ?? defaultSeedCollectionLoader;
  resetProvincialFarmSeedCacheForTest();
}

export async function loadSeedCollection(): Promise<FeatureCollection<Geometry, ProvincialFarmFeatureProperties>> {
  if (cachedSeedCollection) return cachedSeedCollection;
  if (pendingSeedLoad) return pendingSeedLoad;

  const loadPromise = activeSeedCollectionLoader()
    .then((data) => {
      if (!data || !Array.isArray(data.features)) {
        throw new Error('Western Cape provincial cadastre seed data is invalid.');
      }
      cachedSeedCollection = data;
      pendingSeedLoad = null;
      return data;
    })
    .catch((err) => {
      cachedSeedCollection = null;
      pendingSeedLoad = null;
      throw err;
    });

  pendingSeedLoad = loadPromise;
  return loadPromise;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asPositiveFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function collectPositions(geometry: Geometry | null | undefined, out: [number, number][]): void {
  if (!geometry) return;
  const pushPos = (pos: Position) => {
    if (
      Array.isArray(pos) &&
      pos.length >= 2 &&
      isValidLngLat(pos[0], pos[1], NULL_ISLAND_EPSILON_1E3)
    ) {
      out.push([pos[0], pos[1]]);
    }
  };

  switch (geometry.type) {
    case 'Point':
      pushPos(geometry.coordinates);
      break;
    case 'MultiPoint':
    case 'LineString':
      geometry.coordinates.forEach(pushPos);
      break;
    case 'MultiLineString':
    case 'Polygon':
      geometry.coordinates.forEach((ring) => ring.forEach(pushPos));
      break;
    case 'MultiPolygon':
      geometry.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach(pushPos)));
      break;
    case 'GeometryCollection':
      geometry.geometries.forEach((child) => collectPositions(child, out));
      break;
  }
}

/**
 * Computes a validated EPSG:4326 [minLon, minLat, maxLon, maxLat] bounding box
 * from a GeoJSON geometry or fallback [longitude, latitude] coordinate.
 * Rejects Null Island [0, 0] and ensures min < max with a small pad when needed.
 */
export function computeFeatureBboxLngLat(
  geometry?: Geometry | null,
  fallbackLngLat?: [number, number] | null,
  padDegrees = 0.005
): Wgs84Bbox | null {
  const positions: [number, number][] = [];
  collectPositions(geometry, positions);

  if (positions.length > 0) {
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of positions) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
    if (minLon === maxLon) {
      minLon = Math.max(-180, minLon - padDegrees);
      maxLon = Math.min(180, maxLon + padDegrees);
    }
    if (minLat === maxLat) {
      minLat = Math.max(-90, minLat - padDegrees);
      maxLat = Math.min(90, maxLat + padDegrees);
    }
    if (minLon < maxLon && minLat < maxLat) {
      return [minLon, minLat, maxLon, maxLat];
    }
  }

  if (
    fallbackLngLat &&
    isValidLngLat(fallbackLngLat[0], fallbackLngLat[1], NULL_ISLAND_EPSILON_1E3)
  ) {
    const [lon, lat] = fallbackLngLat;
    const minLon = Math.max(-180, lon - padDegrees);
    const maxLon = Math.min(180, lon + padDegrees);
    const minLat = Math.max(-90, lat - padDegrees);
    const maxLat = Math.min(90, lat + padDegrees);
    if (minLon < maxLon && minLat < maxLat) {
      return [minLon, minLat, maxLon, maxLat];
    }
  }

  return null;
}

function computeGeometryCentroidLngLat(geometry?: Geometry | null): [number, number] | null {
  const positions: [number, number][] = [];
  collectPositions(geometry, positions);
  if (positions.length === 0) return null;

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of positions) {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  }

  const centerLon = (minLon + maxLon) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!isValidLngLat(centerLon, centerLat, NULL_ISLAND_EPSILON_1E3)) {
    return null;
  }
  return [centerLon, centerLat];
}

/**
 * Determines whether a parcel/feature property bag represents a Western Cape
 * provincial farm parcel rather than a standard City of Cape Town urban erf.
 */
export function isProvincialFarmProperties(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const record = input as Record<string, unknown>;
  const nested =
    record.properties && typeof record.properties === 'object'
      ? (record.properties as Record<string, unknown>)
      : record;

  if (record.isProvincialFarm === true || nested.isProvincialFarm === true) return true;
  if (record.jurisdictionMode === 'provincial_farm' || nested.jurisdictionMode === 'provincial_farm') {
    return true;
  }

  const prclKey = asNonEmptyString(nested.PRCL_KEY ?? record.PRCL_KEY ?? record.prclKey);
  const farmName = asNonEmptyString(nested.FARM_NAME ?? record.FARM_NAME ?? record.farmName);
  const rdName = asNonEmptyString(nested.RD_name ?? record.RD_name ?? record.rdName);
  const portionNo = asNonEmptyString(nested.PORTION_NO ?? record.PORTION_NO ?? record.portionNo);
  const municipality = asNonEmptyString(
    nested.MUNICNAME ?? nested.MUNICIPALITY ?? record.municipality ?? record.MUNICNAME
  );
  const district = asNonEmptyString(
    nested.DISTRICT ?? nested.DISTRICT_N ?? record.district ?? record.DISTRICT
  );
  const zoning = asNonEmptyString(nested.ZONING ?? nested.zoning ?? record.zoning);

  if (municipality && !/city of cape town|cape town metro/i.test(municipality)) {
    return true;
  }
  if (district && !/city of cape town|cape town metro/i.test(district)) {
    return true;
  }
  if (prclKey && (farmName || rdName || portionNo)) {
    return true;
  }
  if (farmName && /farm|plaas/i.test(farmName)) {
    return true;
  }
  if (zoning && /\b(ag|ag1|ag2|agricultural|rural|farm)\b/i.test(zoning)) {
    return true;
  }

  return false;
}

/**
 * Normalizes a raw WCG provincial cadastre GeoJSON feature into a structured ProvincialFarmRecord.
 */
export function normalizeProvincialFarmFeature(
  feature: Feature<Geometry, ProvincialFarmFeatureProperties>
): ProvincialFarmRecord {
  const props = (feature.properties ?? {}) as ProvincialFarmFeatureProperties;
  const prclKey = asNonEmptyString(props.PRCL_KEY) ?? `WCG-${String(feature.id ?? props.OBJECTID ?? 'UNKNOWN')}`;
  const rdName = asNonEmptyString(props.RD_name) ?? 'Unknown Registration Division';
  const farmName = asNonEmptyString(props.FARM_NAME) ?? `${rdName} Farm`;
  const portionNo = asNonEmptyString(props.PORTION_NO ?? props.TAG_VALUE ?? props.ERF_NO) ?? 'Unverified Portion';
  const municipality =
    asNonEmptyString(props.MUNICNAME ?? props.MUNICIPALITY) ?? 'Western Cape Municipality';
  const district =
    asNonEmptyString(props.DISTRICT ?? props.DISTRICT_N) ?? municipality;
  const csgLink = asNonEmptyString(props.CSG_link);
  const areaM2 = asPositiveFiniteNumber(props.AREA_M2 ?? props.GEOM_AREA);
  const provenance = asNonEmptyString(props.PROVENANCE) ?? 'WCG_SURVEYOR_GENERAL_LIVE';
  const objectId = typeof props.OBJECTID === 'number' && Number.isFinite(props.OBJECTID)
    ? props.OBJECTID
    : typeof feature.id === 'number' && Number.isFinite(feature.id)
      ? feature.id
      : null;

  const coordinates = computeGeometryCentroidLngLat(feature.geometry ?? null);
  const bbox = computeFeatureBboxLngLat(feature.geometry ?? null, coordinates);

  return {
    id: `wcgp-${prclKey}`,
    objectId,
    prclKey,
    farmName,
    portionNo,
    rdName,
    district,
    municipality,
    csgLink,
    areaM2,
    provenance,
    coordinates,
    bbox,
    geometry: feature.geometry ?? null,
    rawProperties: props,
  };
}

function normalizeLookupToken(value: string): string {
  return value.trim().replace(/^wcgp-/i, '').replace(/^farm-/i, '').toLowerCase();
}

/**
 * Searches provincial farm records from a supplied FeatureCollection (synchronous).
 */
export function searchProvincialFarmsInCollection(
  collection: FeatureCollection<Geometry, ProvincialFarmFeatureProperties>,
  query: string,
  limit = 15
): ProvincialFarmRecord[] {
  const token = normalizeLookupToken(query);
  const features = Array.isArray(collection?.features) ? collection.features : [];

  if (!token) {
    return features.slice(0, limit).map(normalizeProvincialFarmFeature);
  }

  const exactMatches: ProvincialFarmRecord[] = [];
  const partialMatches: ProvincialFarmRecord[] = [];

  for (const feature of features) {
    const props = feature.properties ?? {};
    const prclKey = String(props.PRCL_KEY ?? '').toLowerCase();
    const farmName = String(props.FARM_NAME ?? '').toLowerCase();
    const portionNo = String(props.PORTION_NO ?? props.TAG_VALUE ?? '').toLowerCase();
    const rdName = String(props.RD_name ?? '').toLowerCase();
    const district = String(props.DISTRICT ?? props.DISTRICT_N ?? '').toLowerCase();
    const municipality = String(props.MUNICNAME ?? props.MUNICIPALITY ?? '').toLowerCase();

    if (prclKey === token || (prclKey.length >= 21 && prclKey.endsWith(token))) {
      exactMatches.push(normalizeProvincialFarmFeature(feature));
    } else if (
      prclKey.includes(token) ||
      farmName.includes(token) ||
      portionNo.includes(token) ||
      rdName.includes(token) ||
      district.includes(token) ||
      municipality.includes(token)
    ) {
      partialMatches.push(normalizeProvincialFarmFeature(feature));
    }
  }

  return [...exactMatches, ...partialMatches].slice(0, limit);
}

/**
 * Searches Western Cape provincial farms by SG 21-digit/26-char PRCL_KEY,
 * FARM_NAME, PORTION_NO, RD_name, or DISTRICT.
 */
export async function searchProvincialFarms(
  query: string,
  limit = 15
): Promise<ProvincialFarmRecord[]> {
  const collection = await loadSeedCollection();
  return searchProvincialFarmsInCollection(collection, query, limit);
}

/**
 * Resolves a single provincial farm record by PRCL_KEY (including wcgp-/farm- prefixes)
 * or exact/best-match FARM_NAME.
 */
export async function resolveProvincialFarmByKeyOrName(
  query: string,
  collectionOverride?: FeatureCollection<Geometry, ProvincialFarmFeatureProperties>
): Promise<ProvincialFarmRecord | null> {
  const token = normalizeLookupToken(query);
  if (!token) return null;

  const collection = collectionOverride ?? (await loadSeedCollection());
  const matches = searchProvincialFarmsInCollection(collection, token, 5);
  return matches.length > 0 ? matches[0] : null;
}

/**
 * Converts a ProvincialFarmRecord into a ParcelDetailRecord consumable by
 * ParcelDetailContext, ParcelDetailPage, and RightDetailDrawer tabs.
 */
export function toParcelDetailRecord(farm: ProvincialFarmRecord): ParcelDetailRecord {
  const lng = farm.coordinates ? farm.coordinates[0] : 0;
  const lat = farm.coordinates ? farm.coordinates[1] : 0;
  const allotment =
    farm.rdName && farm.rdName !== 'Unknown Registration Division'
      ? `${farm.rdName} RD (${farm.municipality})`
      : farm.municipality || farm.district || 'Western Cape Province';

  return {
    id: farm.id,
    objectId: farm.objectId ?? undefined,
    erfNumber: farm.portionNo,
    allotmentArea: allotment,
    suburb: farm.municipality,
    municipality: farm.municipality,
    district: farm.district,
    address: `${farm.farmName}, Portion ${farm.portionNo}, ${farm.municipality}`,
    center: { lat, lng },
    centroidLat: lat,
    centroidLng: lng,
    status: 'Provincial Cadastre',
    zoning: String(farm.rawProperties.ZONING ?? farm.rawProperties.zoning ?? 'Agricultural (Unverified)'),
    zoningCategory: 'Agricultural',
    lastValuation: null,
    areaSqm: farm.areaM2 ?? undefined,
    extentM2: farm.areaM2,
    geometry: farm.geometry,
    isProvincialFarm: true,
    jurisdictionMode: 'provincial_farm',
    prclKey: farm.prclKey,
    farmName: farm.farmName,
    portionNo: farm.portionNo,
    rdName: farm.rdName,
    csgLink: farm.csgLink,
    bbox: farm.bbox,
    properties: {
      ...farm.rawProperties,
      OBJECTID: farm.objectId ?? undefined,
      PRCL_KEY: farm.prclKey,
      FARM_NAME: farm.farmName,
      PORTION_NO: farm.portionNo,
      RD_name: farm.rdName,
      DISTRICT: farm.district,
      MUNICNAME: farm.municipality,
      MUNICIPALITY: farm.municipality,
      CSG_link: farm.csgLink ?? undefined,
      AREA_M2: farm.areaM2 ?? undefined,
      SHAPE_Area: farm.areaM2 ?? undefined,
      OFFICIAL_VALUE: null,
      Town_name: farm.municipality,
      isProvincialFarm: true,
      jurisdictionMode: 'provincial_farm',
    },
    provenance: {
      sourceId: 'wcg_provincial_cadastre',
      sourceName: 'Western Cape Provincial Cadastre (Chief Surveyor-General)',
      recordId: farm.prclKey,
      geometryType: farm.geometry?.type ?? 'Point',
      fetchedAt: new Date().toISOString(),
      verifiedAt: null,
      verificationStatus: 'provincial_cadastre_seed',
      displayMode: 'provincial_farm',
    },
  };
}
