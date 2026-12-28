/**
 * ============================================================
 * FILE: src/services/comparisonDossierService.ts
 * PURPOSE:
 *   Canonical domain model, live hydration pipeline, deterministic scenario
 *   scoring, and multi-format export builders (CSV and RFC 7946 GeoJSON) for
 *   the multi-parcel `/app/compare` underwriting dossier workflow.
 *
 * RESPONSIBILITIES:
 *   - Define the versioned `ComparisonDossier` and `ComparisonDossierEntry` models
 *   - Hydrate parcel stubs via `getLiveErfRecordById`, resolve CoCT DMS 2015
 *     rules via `getDmsZoningRules`, and compute statutory rates via
 *     `SpatialComputationService.calculateValuation`
 *   - Strip bulky GeoJSON polygon geometries before `localStorage` persistence
 *   - Compute deterministic scenario scores from the canonical dossier snapshot
 *   - Build full-attribute RFC 4180 CSV (BOM UTF-8) and RFC 7946 GeoJSON
 *     FeatureCollection exports with provenance and CoCT DMS 2015 statutory notice
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth between `CompareContext`, `ComparePage`,
 *   `LiveCompareColumn`, `AIComparisonSummary`, `CompareExportDialog`, and
 *   `pdfGenerator.ts`.
 *
 * KEY ELEMENTS:
 *   - COMPARISON_DOSSIER_SCHEMA_VERSION, COCT_DMS_2015_STATUTORY_DISCLAIMER
 *   - ComparisonDossier, ComparisonDossierEntry, ScenarioWeights, ScenarioScore
 *   - extractDmsZoningCode, stripGeometryForStorage, normalizeParcelToDossierEntry
 *   - hydrateComparisonDossierItem, scoreComparisonDossierEntries, assembleComparisonDossier
 *   - buildComparisonDossierCsv, buildComparisonDossierGeoJson
 *   - exportComparisonDossierCsv, exportComparisonDossierGeoJson
 *
 * DEPENDENCIES:
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - @/services/SpatialComputationService (SpatialComputationService.calculateValuation)
 *   - @/utils/coordinateGuards (isValidWgs84, isNullIsland)
 *   - @/utils/blobDownload (downloadBlob)
 *
 * DATA FLOW:
 *   Input:
 *     CompareItem stubs + optional cached scalar data + live ODP records + scenario weights
 *   Output:
 *     Canonical ComparisonDossier snapshot, slim storage payloads, CSV/GeoJSON files
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extended hydrateComparisonDossierItem and normalization to
 *     auto-hydrate `type: 'area'` items via GET /api/suburbs with GV2025 metrics
 *     (zarPerSqm, propertyCount, valueChangePct) and verified provenance while
 *     stripping polygon geometry before localStorage persistence.
 *   - 2026-12-26: Created unified ComparisonDossier domain model, hydration,
 *     DMS 2015 rules resolution, municipal rates calculation, and CSV/GeoJSON exports.
 *
 * AI AGENT NOTES:
 *   - Never persist raw GeoJSON geometries to localStorage; always run
 *     `stripGeometryForStorage` before persisting `item.data`.
 *   - Never hardcode CoCT valuation rate factors; delegate to
 *     `SpatialComputationService.calculateValuation`.
 *   - EPSG:4326 `[lng, lat]` order only; reject Null Island `[0, 0]`.
 * ============================================================
 */

import type { Geometry, Feature, FeatureCollection, Position } from 'geojson';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { getDmsZoningRules, type DmsZoneRules } from '@/services/permitwise/dms2015RulesMatrix';
import { classifyZoningToRatesCategory, computeCoctRates } from '@/services/SpatialComputationService';
import { isValidWgs84Coord } from '@/types/spatial';
import { NULL_ISLAND_EPSILON_EXACT, isNullIsland } from '@/utils/coordinateGuards';
import { downloadBlob } from '@/utils/blobDownload';
import { fetchSuburbForAreaId, type SuburbLookupResult } from '@/utils/suburbLookup';

export const COMPARISON_DOSSIER_SCHEMA_VERSION = '1.0.0' as const;

export const COCT_DMS_2015_STATUTORY_DISCLAIMER =
  'Indicative statutory intelligence derived from the City of Cape Town Development Management Scheme (DMS 2015) and Municipal Planning By-Law (MPBL). Not a formal municipal zoning certificate; verify with the City of Cape Town Land Use Management office before transacting.';

export const DEFAULT_SCENARIO_WEIGHTS: ScenarioWeights = {
  extent: 4,
  affordability: 3,
  evidence: 3,
};

export type DossierItemType = 'parcel' | 'area' | 'saved-map' | 'bookmark';

export type DossierHydrationStatus = 'idle' | 'loading' | 'hydrated' | 'partial' | 'error';

export interface ScenarioWeights {
  extent: number;
  affordability: number;
  evidence: number;
}

export interface ScenarioScore {
  id: string;
  label: string;
  extent: number | null;
  affordability: number | null;
  evidence: number | null;
  total: number | null;
  rank: number;
  missing: string[];
}

export interface ComparisonDossierDmsRules {
  code: string;
  name: string;
  category: string;
  primaryUses: string[];
  additionalUses: string[];
  consentUses: string[];
  maxFloorFactor: number | null;
  maxCoveragePct: number | null;
  maxHeightM: number | null;
  statutoryNotice: string;
}

export interface ComparisonDossierProvenance {
  sourceId: string;
  sourceName: string;
  retrievedAt: string;
  verificationStatus: string;
  confidence?: number;
}

export interface ComparisonDossierEntry {
  id: string;
  type: DossierItemType;
  title: string;
  projectId: string | null;
  notes: string | null;
  hydrationStatus: DossierHydrationStatus;
  hydrationError: string | null;
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  allotmentArea: string | null;
  municipality: string | null;
  center: { lng: number; lat: number } | null;
  geometry: Geometry | null;
  extentM2: number | null;
  valuationZar: number | null;
  zarPerSqm?: number | null;
  propertyCount?: number | null;
  valueChangePct?: number | null;
  provenanceBadge?: string | null;
  monthlyRatesZar: number | null;
  totalMonthlyUtilityEstimateZar: number | null;
  valuationBand: string | null;
  zoningCode: string | null;
  zoningName: string | null;
  zoningCategory: string | null;
  zoningScheme: string | null;
  dmsRules: ComparisonDossierDmsRules | null;
  provenance: ComparisonDossierProvenance;
}

export interface ComparisonDossier {
  schemaVersion: typeof COMPARISON_DOSSIER_SCHEMA_VERSION;
  generatedAt: string;
  weights: ScenarioWeights;
  statutoryDisclaimer: string;
  entries: ComparisonDossierEntry[];
  scores: ScenarioScore[];
}

export interface DossierSourceItem {
  id: string;
  type: DossierItemType;
  title: string;
  subtitle?: string;
  projectId: string | null;
  notes?: string;
  data?: unknown;
}

export type LiveErfFetcher = (
  objectId: string,
  options?: { allowFallback?: boolean; signal?: AbortSignal }
) => Promise<Record<string, unknown> | null>;

export type LiveSuburbFetcher = (
  areaId: string,
  options?: { signal?: AbortSignal }
) => Promise<SuburbLookupResult>;

/**
 * Maximum number of items supported in a comparison dossier.
 * Mirrors MAX_COMPARE_ITEMS in CompareContext without introducing a circular import.
 */
const DOSSIER_MAX_ITEMS = 4;

import { stripGeometryForStorage } from '@/contexts/CompareContext';
export { stripGeometryForStorage };

/**
 * Extracts a canonical CoCT DMS 2015 zoning code (e.g. `SR1`, `GB1`, `MU2`)
 * from raw municipal strings such as `"Single Residential 1 (SR1)"` or `"GR4"`.
 */
export function extractDmsZoningCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /^unknown$/i.test(trimmed)) return null;

  const upper = trimmed.toUpperCase();

  // Check parenthesized code first: e.g. "Single Residential 1 (SR1)"
  const parenMatch = upper.match(/\(([A-Z]{2,3}\d{0,2})\)/);
  if (parenMatch?.[1]) {
    return parenMatch[1];
  }

  // Check known CoCT DMS 2015 zone code tokens
  const tokenMatch = upper.match(
    /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|LB[12]|CO[12]|OS[1-3]|TR[12]|AG|RU|UT)\b/
  );
  if (tokenMatch?.[1]) {
    return tokenMatch[1];
  }

  return upper;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num =
    typeof value === 'string'
      ? Number(value.replace(/[^0-9.-]/g, ''))
      : typeof value === 'number'
        ? value
        : Number.NaN;
  return typeof num === 'number' && Number.isFinite(num) ? num : null;
}

function toPositiveNumber(value: unknown): number | null {
  const num = toFiniteNumber(value);
  return num !== null && num > 0 ? num : null;
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /^unknown$/i.test(trimmed)) return null;
  return trimmed;
}

function resolveValidCenter(raw: unknown): { lng: number; lat: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as { lng?: unknown; lat?: unknown; lon?: unknown };
  const lng = typeof c.lng === 'number' ? c.lng : typeof c.lon === 'number' ? c.lon : Number.NaN;
  const lat = typeof c.lat === 'number' ? c.lat : Number.NaN;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (!isValidWgs84Coord([lng, lat]) || isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) return null;
  return { lng, lat };
}

function hasValidPosition(pos: unknown): pos is Position {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = Number(pos[0]);
  const lat = Number(pos[1]);
  return isValidWgs84Coord([lng, lat]) && !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT);
}

function resolveValidGeometry(raw: unknown): Geometry | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as { type?: unknown; coordinates?: unknown };
  if (typeof g.type !== 'string' || !Array.isArray(g.coordinates)) return null;

  if (g.type === 'Point') {
    return hasValidPosition(g.coordinates) ? (raw as Geometry) : null;
  }
  if (g.type === 'Polygon') {
    const rings = g.coordinates as unknown[];
    const valid =
      rings.length > 0 &&
      rings.every((ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(hasValidPosition));
    return valid ? (raw as Geometry) : null;
  }
  if (g.type === 'MultiPolygon') {
    const polys = g.coordinates as unknown[];
    const valid =
      polys.length > 0 &&
      polys.every(
        (poly) =>
          Array.isArray(poly) &&
          poly.length > 0 &&
          poly.every((ring) => Array.isArray(ring) && ring.length >= 4 && ring.every(hasValidPosition))
      );
    return valid ? (raw as Geometry) : null;
  }
  return null;
}

function mapDmsRules(rules: DmsZoneRules): ComparisonDossierDmsRules {
  return {
    code: rules.code,
    name: rules.name,
    category: rules.category,
    primaryUses: rules.primaryUses.map((u) => u.useName),
    additionalUses: rules.additionalUses.map((u) => u.useName),
    consentUses: rules.consentUses.map((u) => u.useName),
    maxFloorFactor: typeof rules.maxFloorFactor === 'number' ? rules.maxFloorFactor : null,
    maxCoveragePct: typeof rules.maxCoveragePct === 'number' ? rules.maxCoveragePct : null,
    maxHeightM: typeof rules.maxHeightM === 'number' ? rules.maxHeightM : null,
    statutoryNotice: rules.statutoryNotice || COCT_DMS_2015_STATUTORY_DISCLAIMER,
  };
}

function unwrapItemData(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const obj = data as Record<string, unknown>;
  if (obj.liveData && typeof obj.liveData === 'object' && !Array.isArray(obj.liveData)) {
    return { ...obj, ...(obj.liveData as Record<string, unknown>) };
  }
  return obj;
}

/**
 * Normalizes a CompareItem plus optional live ODP record into a single
 * `ComparisonDossierEntry`, resolving DMS 2015 zoning rules and statutory
 * CoCT monthly rates via `SpatialComputationService.calculateValuation`.
 */
export function normalizeParcelToDossierEntry(
  item: DossierSourceItem,
  liveRecord?: Record<string, unknown> | null,
  status?: DossierHydrationStatus,
  hydrationError: string | null = null
): ComparisonDossierEntry {
  const itemData = unwrapItemData(item.data);
  const src: Record<string, unknown> = {
    ...itemData,
    ...(liveRecord ?? {}),
  };

  const props =
    src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)
      ? (src.properties as Record<string, unknown>)
      : {};

  const erfNumber =
    toNonEmptyString(src.erfNumber) ??
    toNonEmptyString(src.erf_number) ??
    toNonEmptyString(props.TAG_VALUE) ??
    toNonEmptyString(props.ERF_NMBR) ??
    (item.type === 'parcel' ? item.id.replace(/^(cct|wcgp)-/i, '') : null);

  const address = toNonEmptyString(src.address);
  const suburb =
    toNonEmptyString(src.suburb) ??
    toNonEmptyString(props.OFC_SBRB_NAME) ??
    toNonEmptyString(props.ADRS_SBRB);
  const allotmentArea =
    toNonEmptyString(src.allotmentArea) ??
    toNonEmptyString(props.ALLOTMENT_AREA) ??
    toNonEmptyString(props.Town_name);
  const municipality =
    toNonEmptyString(src.municipality) ??
    toNonEmptyString(props.MUNICNAME) ??
    (liveRecord ? 'City of Cape Town' : null);

  const extentM2 = toPositiveNumber(
    src.extentM2 ?? src.areaSqm ?? src.extent ?? src.AREA ?? props.Shape__Area
  );
  const valuationZar = toPositiveNumber(
    src.marketValuation ??
      src.valuationZar ??
      src.medianValueZar ??
      src.officialValue ??
      src.lastValuation ??
      src.value ??
      props.MARKET_VALUATION ??
      props.VALUATION
  );
  const zarPerSqm = toPositiveNumber(src.zarPerSqm);
  const rawPropertyCount = toFiniteNumber(src.propertyCount);
  const propertyCount =
    rawPropertyCount !== null && rawPropertyCount >= 0 ? Math.round(rawPropertyCount) : null;
  const valueChangePct = toFiniteNumber(src.valueChangePct);
  const provenanceBadge = toNonEmptyString(src.provenanceBadge);

  const rawZoning =
    toNonEmptyString(src.zoningCode) ??
    toNonEmptyString(src.zoning) ??
    toNonEmptyString(src.ZONING) ??
    toNonEmptyString(props.ZONING);
  const zoningCode = extractDmsZoningCode(rawZoning);
  const dmsRules = zoningCode ? mapDmsRules(getDmsZoningRules(zoningCode)) : null;

  const zoningName =
    toNonEmptyString(src.zoning) ??
    dmsRules?.name ??
    zoningCode;
  const zoningCategory =
    toNonEmptyString(src.zoningCategory) ??
    dmsRules?.category ??
    null;
  const zoningScheme =
    toNonEmptyString(src.zoningScheme) ??
    (dmsRules ? 'CoCT DMS 2015' : null);

  let monthlyRatesZar: number | null = null;
  let totalMonthlyUtilityEstimateZar: number | null = null;
  let valuationBand: string | null = null;

  if (valuationZar !== null && Number.isFinite(valuationZar) && valuationZar >= 0 && item.type !== 'area') {
    const category = classifyZoningToRatesCategory(zoningCode ?? rawZoning ?? 'SR1');
    const calc = computeCoctRates({
      marketValueZar: valuationZar,
      category,
      includeFixedUtilities: true,
    });
    monthlyRatesZar = Math.round(calc.monthlyRatesZar);
    totalMonthlyUtilityEstimateZar = Math.round(calc.totalMonthlyInclVatZar);
    valuationBand = 'FY2026/27 Post-SAPOA Uniform';
  }

  const center = resolveValidCenter(src.center);
  const rawGeom =
    src.geometry ??
    (src.parcelFeature && typeof src.parcelFeature === 'object'
      ? (src.parcelFeature as Record<string, unknown>).geometry
      : null);
  const geometry = resolveValidGeometry(rawGeom);

  const rawProv =
    src.provenance && typeof src.provenance === 'object' && !Array.isArray(src.provenance)
      ? (src.provenance as Record<string, unknown>)
      : null;

  const retrievedAt =
    toNonEmptyString(rawProv?.retrievalTimestamp) ??
    toNonEmptyString(rawProv?.retrievedAt) ??
    toNonEmptyString(rawProv?.fetchedAt) ??
    toNonEmptyString(rawProv?.verifiedAt) ??
    new Date().toISOString();

  const provenance: ComparisonDossierProvenance = {
    sourceId:
      toNonEmptyString(rawProv?.sourceId) ??
      (liveRecord ? `cct_odp_${String(src.id ?? item.id)}` : 'unverified-stub'),
    sourceName:
      toNonEmptyString(rawProv?.sourceName) ??
      (liveRecord ? 'City of Cape Town Open Data' : 'Pending live municipal lookup'),
    retrievedAt,
    verificationStatus:
      toNonEmptyString(rawProv?.verificationStatus) ??
      (liveRecord ? 'verified-source-record' : 'unverified'),
    ...(typeof rawProv?.confidence === 'number' ? { confidence: rawProv.confidence } : {}),
  };

  const hasCoreData =
    extentM2 !== null ||
    valuationZar !== null ||
    zoningCode !== null ||
    (item.type === 'area' && (propertyCount !== null || zarPerSqm !== null));
  const hasCompleteParcel =
    item.type === 'area'
      ? suburb !== null && (valuationZar !== null || propertyCount !== null)
      : extentM2 !== null && valuationZar !== null && zoningCode !== null && geometry !== null;
  const hasHydratedArea =
    item.type === 'area' &&
    suburb !== null &&
    (valuationZar !== null || propertyCount !== null) &&
    provenance.verificationStatus !== 'unverified';

  const resolvedStatus: DossierHydrationStatus =
    status ??
    (hydrationError
      ? hasCoreData
        ? 'partial'
        : 'error'
      : liveRecord
        ? hasCompleteParcel
          ? 'hydrated'
          : 'partial'
        : hasHydratedArea
          ? 'hydrated'
          : hasCoreData
            ? 'partial'
            : 'idle');

  const resolvedTitle =
    item.type === 'area'
      ? suburb ?? (item.title || item.id)
      : item.title && !/^Erf\s+/i.test(item.title) && item.title !== item.id
        ? item.title
        : erfNumber
          ? `Erf ${erfNumber}${suburb ? ` (${suburb})` : ''}`
          : item.title || item.id;

  return {
    id: item.id,
    type: item.type,
    title: resolvedTitle,
    projectId: item.projectId ?? null,
    notes: toNonEmptyString(item.notes ?? src.notes),
    hydrationStatus: resolvedStatus,
    hydrationError,
    erfNumber,
    address,
    suburb,
    allotmentArea,
    municipality,
    center,
    geometry,
    extentM2,
    valuationZar,
    zarPerSqm,
    propertyCount,
    valueChangePct,
    provenanceBadge,
    monthlyRatesZar,
    totalMonthlyUtilityEstimateZar,
    valuationBand,
    zoningCode,
    zoningName,
    zoningCategory,
    zoningScheme,
    dmsRules,
    provenance,
  };
}

/**
 * Extracts slim scalar attributes from a hydrated `ComparisonDossierEntry`
 * suitable for persisting in `CompareItem.data` without raw GeoJSON geometry.
 */
export function buildSlimStorageData(entry: ComparisonDossierEntry): Record<string, unknown> {
  return (
    stripGeometryForStorage({
      erfNumber: entry.erfNumber,
      address: entry.address,
      suburb: entry.suburb,
      allotmentArea: entry.allotmentArea,
      municipality: entry.municipality,
      center: entry.center,
      extentM2: entry.extentM2,
      areaSqm: entry.extentM2,
      marketValuation: entry.valuationZar,
      valuationZar: entry.valuationZar,
      medianValueZar: entry.type === 'area' ? entry.valuationZar : undefined,
      zarPerSqm: entry.zarPerSqm ?? undefined,
      propertyCount: entry.propertyCount ?? undefined,
      valueChangePct: entry.valueChangePct ?? undefined,
      provenanceBadge: entry.provenanceBadge ?? undefined,
      monthlyRatesZar: entry.monthlyRatesZar,
      totalMonthlyUtilityEstimateZar: entry.totalMonthlyUtilityEstimateZar,
      valuationBand: entry.valuationBand,
      zoning: entry.zoningName,
      zoningCode: entry.zoningCode,
      zoningCategory: entry.zoningCategory,
      zoningScheme: entry.zoningScheme,
      dmsRules: entry.dmsRules,
      provenance: entry.provenance,
    }) ?? {}
  );
}

/**
 * Hydrates a single compare item through `getLiveErfRecordById` (for parcels)
 * or `GET /api/suburbs` (for areas) and returns a normalized
 * `ComparisonDossierEntry`. Partial or failed upstream lookups degrade
 * gracefully without throwing.
 */
export async function hydrateComparisonDossierItem(
  item: DossierSourceItem,
  options: {
    fetcher?: LiveErfFetcher;
    suburbFetcher?: LiveSuburbFetcher;
    signal?: AbortSignal;
  } = {}
): Promise<ComparisonDossierEntry> {
  if (item.type === 'area') {
    const suburbFetcher = options.suburbFetcher ?? fetchSuburbForAreaId;
    try {
      const result = await suburbFetcher(item.id, { signal: options.signal });
      if (!result.suburb) {
        return normalizeParcelToDossierEntry(
          item,
          null,
          'partial',
          'Live municipal suburb record not found.'
        );
      }

      const liveSuburbRecord: Record<string, unknown> = {
        suburb: result.suburb.suburb,
        municipality: 'City of Cape Town',
        medianValueZar: result.suburb.medianValueZar,
        marketValuation: result.suburb.medianValueZar,
        valuationZar: result.suburb.medianValueZar,
        zarPerSqm: result.suburb.zarPerSqm,
        propertyCount: result.suburb.propertyCount,
        valueChangePct: result.suburb.valueChangePct,
        provenanceBadge: result.suburb.provenanceBadge,
        geometry: result.suburb.geometry ?? null,
        provenance: {
          sourceId: 'coct-valuations-suburbs-gv2025',
          sourceName:
            result.source ||
            'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
          retrievalTimestamp: new Date().toISOString(),
          verificationStatus: 'verified-source-record',
        },
      };

      return normalizeParcelToDossierEntry(item, liveSuburbRecord, 'hydrated', null);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to fetch live municipal suburb record.';
      return normalizeParcelToDossierEntry(item, null, 'error', message);
    }
  }

  if (item.type !== 'parcel') {
    return normalizeParcelToDossierEntry(item, null, 'hydrated', null);
  }

  const fetcher = options.fetcher ?? (getLiveErfRecordById as LiveErfFetcher);
  const lookupId = item.id.replace(/^cct-/i, '');

  try {
    const liveRecord = await fetcher(lookupId, { signal: options.signal });
    if (!liveRecord) {
      return normalizeParcelToDossierEntry(
        item,
        null,
        'partial',
        'Live municipal parcel record not found.'
      );
    }
    return normalizeParcelToDossierEntry(item, liveRecord);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to fetch live municipal record.';
    return normalizeParcelToDossierEntry(item, null, 'error', message);
  }
}

/**
 * Deterministically scores a list of `ComparisonDossierEntry` records using
 * observed extent, valuation, and zoning fields only.
 */
export function scoreComparisonDossierEntries(
  entries: ComparisonDossierEntry[],
  weights: ScenarioWeights
): ScenarioScore[] {
  const rows = entries.map((entry) => {
    const missing: string[] = [];
    if (entry.extentM2 === null) missing.push('extent');
    if (entry.valuationZar === null) missing.push('valuation');
    if (!entry.zoningCode && !entry.zoningName) missing.push('zoning');
    const evidence = Math.round(((3 - missing.length) / 3) * 100);
    return {
      id: entry.id,
      label: entry.title || entry.id,
      extent: entry.extentM2,
      valuation: entry.valuationZar,
      evidence,
      missing,
    };
  });

  const maxExtent = Math.max(0, ...rows.map((r) => r.extent ?? 0));
  const minVal = Math.min(...rows.map((r) => r.valuation ?? Number.POSITIVE_INFINITY));

  const scored = rows.map((r) => {
    const extentScore =
      r.extent !== null && maxExtent > 0 ? Math.round((r.extent / maxExtent) * 100) : null;
    const affordScore =
      r.valuation !== null &&
      Number.isFinite(minVal) &&
      minVal !== Number.POSITIVE_INFINITY &&
      r.valuation > 0
        ? Math.round((minVal / r.valuation) * 100)
        : null;

    const wSum = weights.extent + weights.affordability + weights.evidence;
    const parts: Array<{ s: number | null; w: number }> = [
      { s: extentScore, w: weights.extent },
      { s: affordScore, w: weights.affordability },
      { s: r.evidence, w: weights.evidence },
    ];
    const used = parts.filter((p) => p.s !== null && p.w > 0);
    const usedW = used.reduce((acc, p) => acc + p.w, 0);
    const total =
      usedW > 0 && wSum > 0
        ? Math.round(used.reduce((acc, p) => acc + (p.s as number) * p.w, 0) / wSum)
        : null;

    return { ...r, extentScore, affordScore, total };
  });

  const ranked = [...scored].sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  return ranked.map((r, idx) => ({
    id: r.id,
    label: r.label,
    extent: r.extentScore,
    affordability: r.affordScore,
    evidence: r.evidence,
    total: r.total,
    rank: idx + 1,
    missing: r.missing,
  }));
}

/**
 * Assembles the single canonical `ComparisonDossier` snapshot from compare items,
 * hydrated in-memory dossier entries, and current scenario weights. Enforces
 * `DOSSIER_MAX_ITEMS` (4).
 */
export function assembleComparisonDossier(
  items: DossierSourceItem[],
  hydratedEntries: Record<string, ComparisonDossierEntry>,
  weights: ScenarioWeights = DEFAULT_SCENARIO_WEIGHTS,
  generatedAt: string = new Date().toISOString()
): ComparisonDossier {
  const capped = items.slice(0, DOSSIER_MAX_ITEMS);
  const entries = capped.map(
    (item) => hydratedEntries[item.id] ?? normalizeParcelToDossierEntry(item)
  );
  const scores = entries.length >= 2 ? scoreComparisonDossierEntries(entries, weights) : [];

  return {
    schemaVersion: COMPARISON_DOSSIER_SCHEMA_VERSION,
    generatedAt,
    weights: { ...weights },
    statutoryDisclaimer: COCT_DMS_2015_STATUTORY_DISCLAIMER,
    entries,
    scores,
  };
}

// ---------------------------------------------------------------------------
// Export Builders — Full-Attribute CSV & RFC 7946 GeoJSON FeatureCollection
// ---------------------------------------------------------------------------

export const COMPARISON_CSV_HEADERS = [
  'Rank',
  'Scenario Score (/100)',
  'Extent Score',
  'Affordability Score',
  'Evidence Score',
  'Missing Fields',
  'Item ID',
  'Item Type',
  'Title',
  'Erf Number',
  'Address',
  'Suburb',
  'Allotment Area',
  'Municipality',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Extent (m²)',
  'Official Valuation (ZAR)',
  'Monthly Municipal Rates (ZAR)',
  'Total Monthly Utility + Rates Est. (ZAR)',
  'Valuation Band',
  'Base Zone Code',
  'Zoning Description',
  'Zoning Category',
  'Zoning Scheme',
  'DMS 2015 Primary Uses',
  'DMS 2015 Consent Uses',
  'Max Floor Factor',
  'Max Coverage (%)',
  'Max Height (m)',
  'Source Name',
  'Retrieved At (ISO)',
  'Verification Status',
  'Statutory Disclaimer',
] as const;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Builds a BOM-prefixed UTF-8 RFC 4180 CSV spreadsheet containing scenario
 * scores, full parcel attributes, municipal rates, DMS 2015 zoning controls,
 * provenance timestamps, verification status, and statutory disclaimer.
 */
export function buildComparisonDossierCsv(dossier: ComparisonDossier): string {
  const scoreById = new Map(dossier.scores.map((s) => [s.id, s]));
  const headerLine = COMPARISON_CSV_HEADERS.map(escapeCsvCell).join(',');

  // Order rows by rank when scored, otherwise preserve entry order.
  const orderedEntries = [...dossier.entries].sort((a, b) => {
    const rankA = scoreById.get(a.id)?.rank ?? Number.MAX_SAFE_INTEGER;
    const rankB = scoreById.get(b.id)?.rank ?? Number.MAX_SAFE_INTEGER;
    return rankA - rankB;
  });

  const rows = orderedEntries.map((entry) => {
    const score = scoreById.get(entry.id);
    const cells: unknown[] = [
      score?.rank ?? '',
      score?.total ?? '',
      score?.extent ?? '',
      score?.affordability ?? '',
      score?.evidence ?? '',
      score ? score.missing.join('; ') : '',
      entry.id,
      entry.type,
      entry.title,
      entry.erfNumber ?? 'Not available',
      entry.address ?? 'Not available',
      entry.suburb ?? 'Not available',
      entry.allotmentArea ?? 'Not available',
      entry.municipality ?? 'Not available',
      entry.center ? entry.center.lng.toFixed(6) : '',
      entry.center ? entry.center.lat.toFixed(6) : '',
      entry.extentM2 !== null ? Math.round(entry.extentM2) : '',
      entry.valuationZar !== null ? Math.round(entry.valuationZar) : '',
      entry.monthlyRatesZar !== null ? Math.round(entry.monthlyRatesZar) : '',
      entry.totalMonthlyUtilityEstimateZar !== null
        ? Math.round(entry.totalMonthlyUtilityEstimateZar)
        : '',
      entry.valuationBand ?? 'Not available',
      entry.zoningCode ?? 'Not available',
      entry.zoningName ?? 'Not available',
      entry.zoningCategory ?? 'Not available',
      entry.zoningScheme ?? 'Not available',
      entry.dmsRules ? entry.dmsRules.primaryUses.join('; ') : 'Not available',
      entry.dmsRules && entry.dmsRules.consentUses.length > 0
        ? entry.dmsRules.consentUses.join('; ')
        : 'None listed',
      entry.dmsRules?.maxFloorFactor ?? '',
      entry.dmsRules?.maxCoveragePct ?? '',
      entry.dmsRules?.maxHeightM ?? '',
      entry.provenance.sourceName,
      entry.provenance.retrievedAt,
      entry.provenance.verificationStatus,
      entry.dmsRules?.statutoryNotice ?? dossier.statutoryDisclaimer,
    ];
    return cells.map(escapeCsvCell).join(',');
  });

  return `\uFEFF${[headerLine, ...rows].join('\n')}`;
}

export interface ComparisonGeoJsonCollection extends FeatureCollection {
  metadata: {
    schemaVersion: string;
    generatedAt: string;
    crs: 'EPSG:4326';
    weights: ScenarioWeights;
    statutoryDisclaimer: string;
  };
}

/**
 * Builds a valid RFC 7946 GeoJSON FeatureCollection containing each parcel's
 * polygon geometry (falling back to a valid EPSG:4326 Point or null when
 * geometry is unavailable) and full normalized comparison properties.
 */
export function buildComparisonDossierGeoJson(
  dossier: ComparisonDossier
): ComparisonGeoJsonCollection {
  const scoreById = new Map(dossier.scores.map((s) => [s.id, s]));

  const features: Feature[] = dossier.entries.map((entry) => {
    const score = scoreById.get(entry.id);
    let geometry: Geometry | null = entry.geometry;
    let geometrySource: 'polygon' | 'centroid-point' | 'missing' = 'polygon';

    if (!geometry && entry.center) {
      geometry = {
        type: 'Point',
        coordinates: [entry.center.lng, entry.center.lat],
      };
      geometrySource = 'centroid-point';
    } else if (!geometry) {
      geometrySource = 'missing';
    }

    return {
      type: 'Feature',
      id: entry.id,
      geometry: geometry as Geometry,
      properties: {
        id: entry.id,
        type: entry.type,
        title: entry.title,
        erfNumber: entry.erfNumber,
        address: entry.address,
        suburb: entry.suburb,
        allotmentArea: entry.allotmentArea,
        municipality: entry.municipality,
        lng: entry.center?.lng ?? null,
        lat: entry.center?.lat ?? null,
        geometrySource,
        extentM2: entry.extentM2,
        valuationZar: entry.valuationZar,
        monthlyRatesZar: entry.monthlyRatesZar,
        totalMonthlyUtilityEstimateZar: entry.totalMonthlyUtilityEstimateZar,
        valuationBand: entry.valuationBand,
        zoningCode: entry.zoningCode,
        zoningName: entry.zoningName,
        zoningCategory: entry.zoningCategory,
        zoningScheme: entry.zoningScheme,
        primaryUses: entry.dmsRules?.primaryUses ?? [],
        consentUses: entry.dmsRules?.consentUses ?? [],
        maxFloorFactor: entry.dmsRules?.maxFloorFactor ?? null,
        maxCoveragePct: entry.dmsRules?.maxCoveragePct ?? null,
        maxHeightM: entry.dmsRules?.maxHeightM ?? null,
        rank: score?.rank ?? null,
        totalScore: score?.total ?? null,
        extentScore: score?.extent ?? null,
        affordabilityScore: score?.affordability ?? null,
        evidenceScore: score?.evidence ?? null,
        missingFields: score?.missing ?? [],
        hydrationStatus: entry.hydrationStatus,
        sourceId: entry.provenance.sourceId,
        sourceName: entry.provenance.sourceName,
        retrievedAt: entry.provenance.retrievedAt,
        verificationStatus: entry.provenance.verificationStatus,
        statutoryDisclaimer: entry.dmsRules?.statutoryNotice ?? dossier.statutoryDisclaimer,
      },
    };
  });

  return {
    type: 'FeatureCollection',
    metadata: {
      schemaVersion: dossier.schemaVersion,
      generatedAt: dossier.generatedAt,
      crs: 'EPSG:4326',
      weights: { ...dossier.weights },
      statutoryDisclaimer: dossier.statutoryDisclaimer,
    },
    features,
  };
}

export function getComparisonExportFilename(
  format: 'csv' | 'geojson' | 'pdf',
  dateStr: string = new Date().toISOString().slice(0, 10)
): string {
  return `capewise-underwriting-dossier-${dateStr}.${format}`;
}

export function exportComparisonDossierCsv(dossier: ComparisonDossier): string {
  const csv = buildComparisonDossierCsv(dossier);
  const filename = getComparisonExportFilename('csv', dossier.generatedAt.slice(0, 10));
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, filename);
  return filename;
}

export function exportComparisonDossierGeoJson(dossier: ComparisonDossier): string {
  const fc = buildComparisonDossierGeoJson(dossier);
  const filename = getComparisonExportFilename('geojson', dossier.generatedAt.slice(0, 10));
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
  downloadBlob(blob, filename);
  return filename;
}
