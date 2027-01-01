/**
 * ============================================================
 * FILE: src/services/cadastreTableNormalizer.ts
 * PURPOSE:
 *   Single typed normalization, priority resolution, zoning classification,
 *   and provenance engine for the CapeWise cadastral attribute table
 *   (CadastreDataTableModal) and MapPage live viewport binding.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical `CadastreParcelRecord` contract with explicit
 *     `null` sentinels for missing zoning, area, valuation, and rates fields.
 *   - Normalize GeoJSON features (Open Data imports, parametric buffers,
 *     map selections, rendered MapLibre viewport features), hydrated
 *     IndexedDB cache records, and geoprocessing parcel inputs through one
 *     typed pipeline with EPSG:4326 [lng, lat] and Null-Island rejection.
 *   - Compute missing polygon area via Turf (`area`) when upstream area is
 *     absent; emit `null` instead of `0` or retired `SR1` when unavailable.
 *   - Resolve active table rows in priority order:
 *     Open Data import > active buffer > map selection > live viewport
 *     (zoom >= 14) > fail-closed empty state (zero synthetic rows).
 *   - Classify dataset provenance (`verified_live` | `unverified` |
 *     `synthetic_demo`) via `isSyntheticFeatureOrRecord` and
 *     `CADASTRE_PARCELS_STORE_PROVENANCE`.
 *   - Match post-October 2025 CoCT residential zoning codes (`R1`, `R2`)
 *     alongside `GR` and legacy `SR` codes.
 *
 * ARCHITECTURE ROLE:
 *   Pure service layer consumed by `MapPage.tsx`, `CadastreDataTableModal.tsx`,
 *   and `cadastreExportService.ts`. Framework-free for fast unit testing.
 *
 * KEY ELEMENTS:
 *   - CadastreParcelRecord, CadastreTableSourceScope, CadastreDatasetProvenance
 *   - isResidentialZoningCode, isBusinessZoningCode, isOpenSpaceZoningCode, isUtilityZoningCode
 *   - normalizeGeoJsonFeatureToParcelRecord
 *   - normalizeOfflineRecordToParcelRecord
 *   - normalizeParcelRecordInput
 *   - resolveCadastreTableDataset
 *   - classifyDatasetProvenance
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/centroid (modular Turf subpackages; avoids @turf/turf barrel)
 *   - @/services/cadastreProvenance (CADASTRE_PARCELS_STORE_PROVENANCE,
 *     OfflineCadastreRecordProvenance, isSyntheticFeatureOrRecord)
 *   - @/services/SpatialComputationService (SpatialComputationService.coctFY2025)
 *   - @/utils/coordinateGuards (NULL_ISLAND_EPSILON_EXACT, isNullIsland)
 *   - @/hooks/useViewportCadastreHydration (MIN_VIEWPORT_HYDRATION_ZOOM)
 *   - @/services/offlineCadastreService (OfflineParcelMetadata type)
 *
 * DATA FLOW:
 *   Input:  Raw GeoJSON features, OfflineParcelMetadata[], or parcel inputs
 *   Output: Deduplicated CadastreParcelRecord[] + sourceScope + provenance summary
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to bind CadastreDataTableModal to live viewport,
 *     selection, buffer, and import records with explicit null sentinels
 *     and truthful provenance.
 *   - 2026-12-31: Switched from @turf/turf barrel to modular @turf/area and
 *     @turf/centroid imports to satisfy turfImportDiscipline.test.ts.
 *
 * AI AGENT NOTES:
 *   - Strictly EPSG:4326 [lng, lat] order with Null-Island [0, 0] rejection.
 *   - Never default missing zoning to retired 'SR1' or missing numbers to 0.
 *   - Never mix synthetic demo records with live records in the same dataset.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfCentroid from '@turf/centroid';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  OfflineCadastreRecordProvenance,
  isSyntheticFeatureOrRecord,
} from '@/services/cadastreProvenance';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland,
} from '@/utils/coordinateGuards';
import type { OfflineParcelMetadata } from '@/services/offlineCadastreService';
import { MIN_VIEWPORT_HYDRATION_ZOOM } from '@/hooks/useViewportCadastreHydration';

export type CadastreTableSourceScope =
  | 'import'
  | 'buffer'
  | 'selection'
  | 'viewport'
  | 'empty';

export type CadastreProvenanceStatus =
  | 'verified_live'
  | 'unverified'
  | 'synthetic_demo';

export interface CadastreParcelRecord {
  id: string;
  objectId?: number | null;
  erfNumber: string;
  address: string;
  suburb: string;
  municipality: string;
  allotmentArea: string;
  zoningCode: string | null;
  zoningDescription: string | null;
  zoningScheme?: string | null;
  extentM2: number | null;
  valuationZar: number | null;
  monthlyRatesZar: number | null;
  utilityEstimateZar?: number | null;
  center: { lat: number; lng: number } | { lng: number; lat: number };
  coordinates?: number[][][] | [number, number][][];
  dataProvenance?: string | null;
  recordProvenance?: OfflineCadastreRecordProvenance | string | null;
  sourceScope?: CadastreTableSourceScope;
  isDemoFixture?: boolean;
  verifiedLive?: boolean;
}

export interface CadastreDatasetProvenance {
  status: CadastreProvenanceStatus;
  scope: CadastreTableSourceScope;
  scopeLabel: string;
  badgeLabel: string;
  subtitle: string;
  footerStatement: string;
  exportSourceLabel: string;
  exportDatasetLabel: string;
  isOfficialVerified: boolean;
  isSyntheticDemo: boolean;
}

export interface ResolveCadastreTableDatasetInput {
  importParcels?: CadastreParcelRecord[] | null;
  bufferFeatures?: unknown[] | null;
  selectedFeatures?: unknown[] | null;
  renderedViewportFeatures?: unknown[] | null;
  hydratedCacheRecords?: OfflineParcelMetadata[] | null;
  zoom: number;
  maxViewportRecords?: number;
}

export interface ResolvedCadastreTableDataset {
  scope: CadastreTableSourceScope;
  parcels: CadastreParcelRecord[];
  provenance: CadastreDatasetProvenance;
}

const MISSING_ZONING_TOKENS = new Set([
  '',
  'unknown',
  'unspecified',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  '-',
  '—',
]);

/**
 * Matches post-October 2025 CoCT residential zoning codes (`R1`, `R2`),
 * General Residential (`GR*`), and legacy Single Residential (`SR*`).
 */
export function isResidentialZoningCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  if (!normalized) return false;
  return (
    normalized.startsWith('R1') ||
    normalized.startsWith('R2') ||
    normalized.startsWith('GR') ||
    normalized.startsWith('SR')
  );
}

export function isBusinessZoningCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  return normalized.startsWith('GB') || normalized.startsWith('MU') || normalized.startsWith('LB');
}

export function isOpenSpaceZoningCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  return normalized.startsWith('OS') || normalized.startsWith('POS');
}

export function isUtilityZoningCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  return normalized.startsWith('UT') || normalized.startsWith('TR');
}

function isUsableLngLat(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) return false;
  return true;
}

function parsePositiveFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function normalizeZoningCode(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  if (MISSING_ZONING_TOKENS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  if (MISSING_ZONING_TOKENS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function extractCenterFromGeometry(geometry: GeoJSON.Geometry | null | undefined): { lng: number; lat: number } | null {
  if (!geometry) return null;
  try {
    if (geometry.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
      const lng = Number(geometry.coordinates[0]);
      const lat = Number(geometry.coordinates[1]);
      return isUsableLngLat(lng, lat) ? { lng, lat } : null;
    }
    const c = turfCentroid({ type: 'Feature', geometry, properties: {} } as GeoJSON.Feature);
    const coords = c.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      return isUsableLngLat(lng, lat) ? { lng, lat } : null;
    }
  } catch {
    return null;
  }
  return null;
}

function extractPolygonCoordinates(
  geometry: GeoJSON.Geometry | null | undefined
): number[][][] | undefined {
  if (!geometry) return undefined;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0) {
    return geometry.coordinates as number[][][];
  }
  if (
    geometry.type === 'MultiPolygon' &&
    Array.isArray(geometry.coordinates) &&
    geometry.coordinates.length > 0 &&
    Array.isArray(geometry.coordinates[0])
  ) {
    return geometry.coordinates[0] as number[][][];
  }
  return undefined;
}

function computePolygonExtentM2(geometry: GeoJSON.Geometry | null | undefined): number | null {
  if (!geometry) return null;
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return null;
  try {
    const computed = turfArea({ type: 'Feature', geometry, properties: {} } as GeoJSON.Feature);
    if (Number.isFinite(computed) && computed > 0) {
      return Math.round(computed);
    }
  } catch {
    return null;
  }
  return null;
}

function computeMonthlyRatesOrNull(
  valuationZar: number | null,
  zoningCode: string | null,
  upstreamRates: unknown
): number | null {
  const existing = parsePositiveFiniteNumber(upstreamRates);
  if (existing !== null) return Math.round(existing);
  if (valuationZar !== null && valuationZar > 0 && zoningCode !== null) {
    const computed = SpatialComputationService.coctFY2025(valuationZar, zoningCode).monthlyPropertyRatesZar;
    if (Number.isFinite(computed) && computed >= 0) {
      return Math.round(computed);
    }
  }
  return null;
}

function isLiveVerifiedRecordMetadata(input: {
  isSynthetic: boolean;
  dataProvenance?: string | null;
  recordProvenance?: string | null;
  verifiedLive?: boolean;
}): boolean {
  if (input.isSynthetic) return false;
  if (input.verifiedLive === true) return true;
  if (input.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) return true;
  if (typeof input.dataProvenance === 'string') {
    const lower = input.dataProvenance.toLowerCase();
    if (
      lower.includes('live') &&
      (lower.includes('coct') || lower.includes('cape town') || lower.includes('gv2025') || lower.includes('wcg'))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes any GeoJSON feature (Open Data import, buffer result, map
 * selection, or rendered MapLibre viewport feature) into a strictly typed
 * `CadastreParcelRecord`. Returns `null` if coordinates are missing or
 * violate EPSG:4326 / Null-Island guards.
 */
export function normalizeGeoJsonFeatureToParcelRecord(
  rawFeature: unknown,
  options: {
    sourceScope: CadastreTableSourceScope;
    fallbackIndex?: number;
    datasetTitle?: string;
    datasetCategory?: string;
    verifiedLive?: boolean;
  }
): CadastreParcelRecord | null {
  if (!rawFeature || typeof rawFeature !== 'object') return null;
  const f = rawFeature as GeoJSON.Feature & {
    id?: string | number;
    properties?: Record<string, unknown> | null;
    layer?: { id?: string };
  };
  const props = (f.properties ?? {}) as Record<string, unknown>;

  let center = extractCenterFromGeometry(f.geometry);
  if (!center) {
    const propLng = Number(props.longitude ?? props.lng ?? props.LNG);
    const propLat = Number(props.latitude ?? props.lat ?? props.LAT);
    if (isUsableLngLat(propLng, propLat)) {
      center = { lng: propLng, lat: propLat };
    }
  }
  if (!center) return null;

  const isSynthetic = isSyntheticFeatureOrRecord(rawFeature);
  const rawObjectId = props.OBJECTID ?? props.SL_LAND_PRCL_KEY ?? props.objectId ?? f.id;
  const objectIdNum =
    typeof rawObjectId === 'number' && Number.isFinite(rawObjectId)
      ? rawObjectId
      : typeof rawObjectId === 'string' && /^\d+$/.test(rawObjectId.trim())
        ? Number(rawObjectId.trim())
        : null;

  const erfRaw =
    props.ERF_NO ??
    props.ERF_NUMBER ??
    props.ERF_NMBR ??
    props.PRTY_NMBR ??
    props.TAG_VALUE ??
    props.erfNumber ??
    props.erf_number ??
    props.OFFICIAL_SUBURB ??
    props.STATION_NAME ??
    props.STOP_NAME ??
    props.PARK_NAME ??
    props.LIBRARY_NAME ??
    (objectIdNum !== null ? String(objectIdNum) : null) ??
    (f.id !== undefined && f.id !== null ? String(f.id) : null) ??
    (options.fallbackIndex !== undefined ? `Feature #${options.fallbackIndex + 1}` : null);

  const erfNumber = erfRaw !== null && String(erfRaw).trim().length > 0 ? String(erfRaw).trim() : '—';
  const idBase = f.id ?? props.OBJECTID ?? props.SL_LAND_PRCL_KEY ?? props.FID ?? props.id ?? erfNumber;
  const id = String(idBase ?? `parcel-${options.fallbackIndex ?? 0}`).trim();

  const suburb =
    normalizeOptionalString(
      props.OFC_SBRB_NAME ??
        props.SUBURB ??
        props.suburb ??
        props.ADRS_SBRB ??
        props.OFFICIAL_SUBURB ??
        props.Town_name ??
        props.SUB_COUNCIL ??
        props.ALLOTMENT_AREA
    ) ?? 'Cape Town';

  const municipality =
    normalizeOptionalString(props.MUNICIPALITY ?? props.municipality ?? props.MUNICNAME) ??
    'City of Cape Town';

  const allotmentArea =
    normalizeOptionalString(
      props.ALLOTMENT_AREA ?? props.allotmentArea ?? props.Town_name ?? props.CATCHMENT ?? options.datasetCategory?.toUpperCase()
    ) ?? suburb;

  let address = '';
  const adrsStrt = normalizeOptionalString(props.ADRS_STRT_NAME);
  const strName = normalizeOptionalString(props.STR_NAME);
  const directAddress = normalizeOptionalString(props.address ?? props.ADDRESS);
  if (adrsStrt) {
    if (adrsStrt.includes(',')) {
      address = adrsStrt;
    } else {
      const num = props.ADRS_STRT_NO ? `${String(props.ADRS_STRT_NO).trim()} ` : '';
      address = `${num}${adrsStrt}, ${suburb}`.trim();
    }
  } else if (strName) {
    const num = [props.ADR_NO, props.ADR_NO_SFX].filter(Boolean).join('').trim();
    const type = props.LU_STR_NAME_TYPE ? ` ${String(props.LU_STR_NAME_TYPE).trim()}` : '';
    address = `${num ? `${num} ` : ''}${strName}${type}, ${suburb}`.trim();
  } else if (directAddress) {
    address = directAddress;
  } else if (options.datasetTitle) {
    address = options.datasetTitle;
  } else if (erfNumber !== '—') {
    address = `Erf ${erfNumber}, ${suburb}`;
  } else {
    address = suburb;
  }

  const zoningCode = normalizeZoningCode(
    props.ZONING_CODE ??
      props.ZONING ??
      props.zoningCode ??
      props.zoning ??
      props.INT_ZONING ??
      props.CATEGORY
  );

  const zoningDescription = normalizeOptionalString(
    props.ZONING_DESCRIPTION ??
      props.zoningDescription ??
      props.LU_LGL_STS_DSCR ??
      props.INT_ZONE_DESC ??
      props.USE_DESC ??
      (props.ZONING && props.ZONING !== zoningCode ? props.ZONING : null) ??
      options.datasetTitle
  );

  const zoningScheme = normalizeOptionalString(props.zoningScheme ?? props.ZONING_SCHEME);

  const upstreamExtent = parsePositiveFiniteNumber(
    props.Shape__Area ??
      props.SHAPE_Area ??
      props['SHAPE.STArea()'] ??
      props.MED_LAND_EXTENT_m2 ??
      props.extentM2 ??
      props.areaSqm
  );
  const extentM2 =
    upstreamExtent !== null ? Math.round(upstreamExtent) : computePolygonExtentM2(f.geometry);

  const valuationZar = parsePositiveFiniteNumber(
    props.GV2025_VAL ??
      props.MARKET_VALUATION ??
      props.OFFICIAL_VALUE ??
      props.VALUATION ??
      props.valuationZar ??
      props.GV2022_VAL
  );

  const monthlyRatesZar = computeMonthlyRatesOrNull(
    valuationZar,
    zoningCode,
    props.monthlyRatesZar ?? props.MONTHLY_RATES
  );

  const utilityEstimateZar = parsePositiveFiniteNumber(props.utilityEstimateZar);

  const dataProvenance = isSynthetic
    ? CADASTRE_PARCELS_STORE_PROVENANCE
    : normalizeOptionalString(props.dataProvenance ?? props.sourceProvenance ?? props.provenance);

  const recordProvenance = isSynthetic
    ? OfflineCadastreRecordProvenance.SYNTHETIC_SEED
    : normalizeOptionalString(props.recordProvenance);

  const verifiedLive = isLiveVerifiedRecordMetadata({
    isSynthetic,
    dataProvenance,
    recordProvenance,
    verifiedLive: options.verifiedLive,
  });

  const coordinates = extractPolygonCoordinates(f.geometry);

  const record: CadastreParcelRecord = {
    id,
    objectId: objectIdNum,
    erfNumber,
    address,
    suburb,
    municipality,
    allotmentArea,
    zoningCode,
    zoningDescription,
    zoningScheme,
    extentM2,
    valuationZar,
    monthlyRatesZar,
    utilityEstimateZar,
    center,
    dataProvenance,
    recordProvenance,
    sourceScope: options.sourceScope,
    isDemoFixture: isSynthetic,
    verifiedLive,
  };
  if (coordinates) {
    record.coordinates = coordinates;
  }
  return record;
}

/**
 * Normalizes a hydrated `OfflineParcelMetadata` record (from
 * `useViewportCadastreHydration` / `offlineCadastreService`) into a typed
 * `CadastreParcelRecord`. Rejects synthetic seeds and Null-Island centers.
 */
export function normalizeOfflineRecordToParcelRecord(
  rec: OfflineParcelMetadata,
  coordinates?: number[][][] | [number, number][][]
): CadastreParcelRecord | null {
  if (!rec || isSyntheticFeatureOrRecord(rec)) return null;
  if (rec.recordProvenance !== OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) return null;
  if (!rec.center || !isUsableLngLat(rec.center.lng, rec.center.lat)) return null;

  const zoningCode = normalizeZoningCode(rec.zoningCode);
  const zoningDescription = normalizeOptionalString(rec.zoningDescription);
  const extentM2 = parsePositiveFiniteNumber(rec.extentM2);
  const valuationZar = parsePositiveFiniteNumber(rec.valuationZar);
  const monthlyRatesZar = computeMonthlyRatesOrNull(valuationZar, zoningCode, null);

  const normalized: CadastreParcelRecord = {
    id: rec.id,
    objectId: rec.objectId ?? null,
    erfNumber: rec.erfNumber,
    address: rec.address,
    suburb: rec.suburb,
    municipality: rec.municipality || 'City of Cape Town',
    allotmentArea: rec.allotmentArea || rec.suburb || 'Cape Town',
    zoningCode,
    zoningDescription,
    zoningScheme: rec.zoningScheme ?? null,
    extentM2: extentM2 !== null ? Math.round(extentM2) : null,
    valuationZar,
    monthlyRatesZar,
    utilityEstimateZar: null,
    center: { lng: rec.center.lng, lat: rec.center.lat },
    dataProvenance: 'CoCT Live Viewport Cache',
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    sourceScope: 'viewport',
    isDemoFixture: false,
    verifiedLive: true,
  };
  if (coordinates && coordinates.length > 0) {
    normalized.coordinates = coordinates;
  }
  return normalized;
}

/**
 * Normalizes an already-shaped parcel input (e.g., from geoprocessing HUD or
 * callers) into a strictly typed `CadastreParcelRecord` with explicit null
 * sentinels and provenance flags preserved.
 */
export function normalizeParcelRecordInput(
  raw: unknown,
  options: { sourceScope: CadastreTableSourceScope; fallbackIndex?: number }
): CadastreParcelRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.type === 'Feature') {
    return normalizeGeoJsonFeatureToParcelRecord(raw, options);
  }

  const centerObj = r.center as { lng?: unknown; lat?: unknown } | null | undefined;
  const lng = Number(centerObj?.lng);
  const lat = Number(centerObj?.lat);
  if (!isUsableLngLat(lng, lat)) return null;

  const isSynthetic = isSyntheticFeatureOrRecord(raw);
  const erfNumber = normalizeOptionalString(r.erfNumber) ?? String(r.id ?? `parcel-${options.fallbackIndex ?? 0}`);
  const id = normalizeOptionalString(r.id) ?? erfNumber;
  const zoningCode = normalizeZoningCode(r.zoningCode);
  const zoningDescription = normalizeOptionalString(r.zoningDescription);
  const extentM2Raw = parsePositiveFiniteNumber(r.extentM2 ?? r.areaSqm);
  const extentM2 = extentM2Raw !== null ? Math.round(extentM2Raw) : null;
  const valuationZar = parsePositiveFiniteNumber(r.valuationZar);
  const monthlyRatesZar = computeMonthlyRatesOrNull(valuationZar, zoningCode, r.monthlyRatesZar);
  const utilityEstimateZar = parsePositiveFiniteNumber(r.utilityEstimateZar);

  const dataProvenance = isSynthetic
    ? CADASTRE_PARCELS_STORE_PROVENANCE
    : normalizeOptionalString(r.dataProvenance);
  const recordProvenance = isSynthetic
    ? OfflineCadastreRecordProvenance.SYNTHETIC_SEED
    : normalizeOptionalString(r.recordProvenance);

  const verifiedLive = isLiveVerifiedRecordMetadata({
    isSynthetic,
    dataProvenance,
    recordProvenance,
    verifiedLive: r.verifiedLive === true,
  });

  const normalized: CadastreParcelRecord = {
    id,
    objectId: typeof r.objectId === 'number' && Number.isFinite(r.objectId) ? r.objectId : null,
    erfNumber,
    address: normalizeOptionalString(r.address) ?? `Erf ${erfNumber}`,
    suburb: normalizeOptionalString(r.suburb) ?? 'Cape Town',
    municipality: normalizeOptionalString(r.municipality) ?? 'City of Cape Town',
    allotmentArea: normalizeOptionalString(r.allotmentArea) ?? normalizeOptionalString(r.suburb) ?? 'Cape Town',
    zoningCode,
    zoningDescription,
    zoningScheme: normalizeOptionalString(r.zoningScheme),
    extentM2,
    valuationZar,
    monthlyRatesZar,
    utilityEstimateZar,
    center: { lng, lat },
    dataProvenance,
    recordProvenance,
    sourceScope: options.sourceScope,
    isDemoFixture: isSynthetic,
    verifiedLive,
  };
  if (Array.isArray(r.coordinates) && r.coordinates.length > 0) {
    normalized.coordinates = r.coordinates as number[][][];
  }
  return normalized;
}

function richnessScore(rec: CadastreParcelRecord): number {
  let score = 0;
  if (rec.verifiedLive) score += 4;
  if (rec.zoningCode !== null) score += 2;
  if (rec.extentM2 !== null) score += 2;
  if (rec.valuationZar !== null) score += 2;
  if (rec.coordinates && rec.coordinates.length > 0) score += 1;
  return score;
}

function dedupeAndEnforceNoSyntheticMix(records: CadastreParcelRecord[]): CadastreParcelRecord[] {
  const hasLive = records.some((r) => !isSyntheticFeatureOrRecord(r));
  const filtered = hasLive ? records.filter((r) => !isSyntheticFeatureOrRecord(r)) : records;

  const byKey = new Map<string, CadastreParcelRecord>();
  for (const rec of filtered) {
    const key = rec.id || `${rec.erfNumber}:${rec.suburb}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, rec);
    } else if (richnessScore(rec) > richnessScore(existing)) {
      byKey.set(key, {
        ...existing,
        ...rec,
        coordinates: rec.coordinates ?? existing.coordinates,
      });
    }
  }
  return Array.from(byKey.values());
}

/**
 * Classifies provenance for a dataset of `CadastreParcelRecord`s using
 * `isSyntheticFeatureOrRecord` and `CADASTRE_PARCELS_STORE_PROVENANCE`.
 * Official CoCT GV2025 verification is only granted when records are non-empty,
 * non-synthetic, and carry verified live provenance metadata.
 */
export function classifyDatasetProvenance(
  records: readonly CadastreParcelRecord[],
  scope: CadastreTableSourceScope = 'empty'
): CadastreDatasetProvenance {
  const scopeLabels: Record<CadastreTableSourceScope, string> = {
    import: 'Open Data Import',
    buffer: 'Buffer Query',
    selection: 'Map Selection',
    viewport: 'Live Viewport',
    empty: 'No Active Parcels',
  };
  const scopeLabel = scopeLabels[scope];

  if (records.length === 0) {
    return {
      status: 'unverified',
      scope,
      scopeLabel,
      badgeLabel: 'Empty · Zoom ≥ 14 or Select',
      subtitle: 'No active parcels loaded · Zoom to level 14+, select parcels on the map, run a buffer, or import Open Data',
      footerStatement: 'Fail-closed empty table · No synthetic demo fixtures loaded · EPSG:4326',
      exportSourceLabel: 'No Active Records',
      exportDatasetLabel: 'Cadastre Parcels (Empty)',
      isOfficialVerified: false,
      isSyntheticDemo: false,
    };
  }

  const hasSynthetic = records.some((r) => isSyntheticFeatureOrRecord(r));
  if (hasSynthetic) {
    return {
      status: 'synthetic_demo',
      scope,
      scopeLabel,
      badgeLabel: CADASTRE_PARCELS_STORE_PROVENANCE,
      subtitle: `${scopeLabel} · Synthetic Demo Fixtures (${CADASTRE_PARCELS_STORE_PROVENANCE}) · Not official municipal production data`,
      footerStatement: `Synthetic Demo Dataset (${CADASTRE_PARCELS_STORE_PROVENANCE}) — for workflow demonstration only; not verified against CoCT GV2025`,
      exportSourceLabel: `${CADASTRE_PARCELS_STORE_PROVENANCE} (Synthetic Demo — Unverified)`,
      exportDatasetLabel: `Cadastre Parcels (${CADASTRE_PARCELS_STORE_PROVENANCE})`,
      isOfficialVerified: false,
      isSyntheticDemo: true,
    };
  }

  const allVerifiedLive = records.every(
    (r) =>
      r.verifiedLive === true ||
      r.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE
  );

  if (allVerifiedLive) {
    return {
      status: 'verified_live',
      scope,
      scopeLabel,
      badgeLabel: `${scopeLabel} · Verified Live CoCT`,
      subtitle: `${scopeLabel} · Official City of Cape Town Cadastre (GV2025 Roll) · Hartebeesthoek94 / EPSG:4326`,
      footerStatement: 'Statutory Verification: City of Cape Town General Valuation (GV2025) & WCG Cadastre Database · Live Verified Provenance',
      exportSourceLabel: 'City of Cape Town / WCG Surveyor-General (Verified Live)',
      exportDatasetLabel: 'Cadastre Parcels — Verified Live CoCT (GV2025)',
      isOfficialVerified: true,
      isSyntheticDemo: false,
    };
  }

  return {
    status: 'unverified',
    scope,
    scopeLabel,
    badgeLabel: `${scopeLabel} · Unverified Attributes`,
    subtitle: `${scopeLabel} · Live map/imported attributes (statutory GV2025 verification pending) · EPSG:4326`,
    footerStatement: `Source Scope: ${scopeLabel} · Attributes shown as reported by upstream layer (missing values marked —; statutory verification not asserted)`,
    exportSourceLabel: `${scopeLabel} — Live / Imported Attributes (Unverified)`,
    exportDatasetLabel: `Cadastre Parcels — ${scopeLabel} (Unverified)`,
    isOfficialVerified: false,
    isSyntheticDemo: false,
  };
}

/**
 * Resolves table parcels in strict priority order:
 * 1. Explicit Open Data import / explicit spreadsheet parcels (`import`)
 * 2. Active parametric buffer results (`buffer`)
 * 3. Active map selection `spatialSelection.selectedFeatures` (`selection`)
 * 4. Live viewport parcels (rendered map features + hydrated cache) gated to zoom >= 14 (`viewport`)
 * 5. Fail-closed empty state (`empty`, zero synthetic rows)
 */
export function resolveCadastreTableDataset(
  input: ResolveCadastreTableDatasetInput
): ResolvedCadastreTableDataset {
  const maxViewportRecords = input.maxViewportRecords ?? 250;

  // Priority 1: Explicit Open Data import / explicit spreadsheet parcels
  if (Array.isArray(input.importParcels) && input.importParcels.length > 0) {
    const normalized = input.importParcels
      .map((p, idx) => normalizeParcelRecordInput(p, { sourceScope: 'import', fallbackIndex: idx }))
      .filter((p): p is CadastreParcelRecord => p !== null);
    const parcels = dedupeAndEnforceNoSyntheticMix(normalized);
    if (parcels.length > 0) {
      return {
        scope: 'import',
        parcels,
        provenance: classifyDatasetProvenance(parcels, 'import'),
      };
    }
  }

  // Priority 2: Active parametric buffer results
  if (Array.isArray(input.bufferFeatures) && input.bufferFeatures.length > 0) {
    const normalized = input.bufferFeatures
      .map((f, idx) => normalizeGeoJsonFeatureToParcelRecord(f, { sourceScope: 'buffer', fallbackIndex: idx }))
      .filter((p): p is CadastreParcelRecord => p !== null);
    const parcels = dedupeAndEnforceNoSyntheticMix(normalized);
    if (parcels.length > 0) {
      return {
        scope: 'buffer',
        parcels,
        provenance: classifyDatasetProvenance(parcels, 'buffer'),
      };
    }
  }

  // Priority 3: Active map selection
  if (Array.isArray(input.selectedFeatures) && input.selectedFeatures.length > 0) {
    const normalized = input.selectedFeatures
      .map((f, idx) => normalizeGeoJsonFeatureToParcelRecord(f, { sourceScope: 'selection', fallbackIndex: idx }))
      .filter((p): p is CadastreParcelRecord => p !== null);
    const parcels = dedupeAndEnforceNoSyntheticMix(normalized);
    if (parcels.length > 0) {
      return {
        scope: 'selection',
        parcels,
        provenance: classifyDatasetProvenance(parcels, 'selection'),
      };
    }
  }

  // Priority 4: Live viewport parcels (strictly zoom >= 14 to respect COCT_COMMERCIAL_CLEARANCE_APPROVED=false)
  if (Number.isFinite(input.zoom) && input.zoom >= MIN_VIEWPORT_HYDRATION_ZOOM) {
    const viewportCandidates: CadastreParcelRecord[] = [];

    if (Array.isArray(input.hydratedCacheRecords)) {
      for (const rec of input.hydratedCacheRecords) {
        const norm = normalizeOfflineRecordToParcelRecord(rec);
        if (norm) viewportCandidates.push(norm);
      }
    }

    if (Array.isArray(input.renderedViewportFeatures)) {
      input.renderedViewportFeatures.forEach((f, idx) => {
        if (isSyntheticFeatureOrRecord(f)) return;
        const norm = normalizeGeoJsonFeatureToParcelRecord(f, {
          sourceScope: 'viewport',
          fallbackIndex: idx,
        });
        if (norm && !norm.isDemoFixture) {
          viewportCandidates.push(norm);
        }
      });
    }

    const parcels = dedupeAndEnforceNoSyntheticMix(viewportCandidates).slice(0, maxViewportRecords);
    if (parcels.length > 0) {
      return {
        scope: 'viewport',
        parcels,
        provenance: classifyDatasetProvenance(parcels, 'viewport'),
      };
    }
  }

  // Priority 5: Fail-closed empty state (zero synthetic rows)
  return {
    scope: 'empty',
    parcels: [],
    provenance: classifyDatasetProvenance([], 'empty'),
  };
}
