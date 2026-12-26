/**
 * ============================================================
 * FILE: src/utils/compareParcelData.ts
 * PURPOSE:
 *   Canonical normalization, DMS 2015 zoning rule resolution, hydration
 *   detection, and RFC 4180 CSV export utilities for parcel comparison.
 *
 * RESPONSIBILITIES:
 *   - Normalize live CoCT ODP and drawer parcel records into a compact,
 *     canonical compare payload without bulky polygon geometry blobs.
 *   - Detect compare parcel stubs that require live municipal hydration.
 *   - Resolve indicative CoCT DMS 2015 primary and consent uses from
 *     zoning codes or descriptive zoning strings.
 *   - Generate RFC 4180-escaped CSV exports combining scenario scores
 *     with full normalized parcel attributes and statutory rates.
 *
 * ARCHITECTURE ROLE:
 *   Pure shared domain helper consumed by CompareContext, ComparePage,
 *   LiveCompareColumn, AIComparisonSummary, and ParcelDetailPage.
 *
 * KEY ELEMENTS:
 *   - NormalizedCompareParcelData, CompareScenarioScoreRow
 *   - normalizeCompareParcelRecord, stripLargeGeometryFields
 *   - needsParcelHydration, stripCompareParcelPrefix
 *   - resolveCompareDmsRules
 *   - escapeCsvCell, buildCompareCsv
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules, DmsZoneRules)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *
 * DATA FLOW:
 *   Input: Raw ODP / parcel records, compare items, scenario scores
 *   Output: Normalized compare payloads, DMS 2015 rule summaries, CSV text
 *
 * CHANGE NOTES:
 *   - Strips geometry/parcelFeature/zoningFeature keys so localStorage
 *     persistence stays well within browser storage quotas.
 *   - Rejects Null Island ([0, 0]) coordinates when normalizing center points.
 *
 * AI AGENT NOTES:
 *   - Never invent missing municipal values; unavailable fields stay null
 *     in normalized records and blank in CSV cells.
 *   - Statutory rates always delegate to SpatialComputationService.calculateValuation.
 * ============================================================
 */

import {
  getDmsZoningRules,
  type DmsZoneRules,
} from '@/services/permitwise/dms2015RulesMatrix';
import { SpatialComputationService } from '@/services/SpatialComputationService';

export interface CompareProvenanceSummary {
  sourceId?: string;
  sourceName?: string;
  recordId?: string;
  fetchedAt?: string;
  retrievalTimestamp?: string;
  verifiedAt?: string;
  verificationStatus?: string;
  confidence?: number;
}

export interface NormalizedCompareParcelData {
  id?: string;
  objectId?: string | number;
  erfNumber?: string | null;
  address?: string | null;
  suburb?: string | null;
  allotmentArea?: string | null;
  municipality?: string | null;
  zoning?: string | null;
  zoningCode?: string | null;
  zoningCategory?: string | null;
  zoningScheme?: string | null;
  areaSqm: number | null;
  extentM2: number | null;
  valuationZar: number | null;
  marketValuation: number | null;
  center?: { lat: number; lng: number } | null;
  status?: string;
  provenance?: CompareProvenanceSummary | null;
  hydrated?: boolean;
}

export interface CompareScenarioScoreRow {
  id: string;
  label: string;
  extent: number | null;
  affordability: number | null;
  evidence: number | null;
  total: number | null;
  rank: number;
  missing: string[];
}

const LARGE_GEOMETRY_KEYS = new Set([
  'geometry',
  'parcelFeature',
  'zoningFeature',
  'geojson',
  'feature',
]);

const DMS_CODE_PATTERN =
  /\b(SR[12]|GR[1-6]|GB[1-7]|MU[1-3]|GI[12]|LB[12]|CO[12]|OS[1-3]|AG|RU|TR[12]|UT|RI)\b/i;

/**
 * Strips leading `cct-` or `wcgp-` prefixes from parcel identifiers before
 * querying the CoCT ODP cadastre client.
 */
export function stripCompareParcelPrefix(id: string): string {
  return id.trim().replace(/^(?:cct|wcgp)-/i, '');
}

/**
 * Parses a positive finite number from numeric or formatted string values.
 * Returns null for missing, zero, negative, or non-finite values.
 */
export function toPositiveFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n =
    typeof value === 'string'
      ? Number(value.replace(/[^0-9.-]/g, ''))
      : typeof value === 'number'
        ? value
        : Number.NaN;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function toCleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidCoordinatePair(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false; // Null Island guard
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

function normalizeCenter(raw: unknown): { lat: number; lng: number } | null {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 2) {
    const lng = Number(raw[0]);
    const lat = Number(raw[1]);
    return isValidCoordinatePair(lng, lat) ? { lat, lng } : null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const lng = Number(obj.lng ?? obj.lon ?? obj.longitude);
    const lat = Number(obj.lat ?? obj.latitude);
    return isValidCoordinatePair(lng, lat) ? { lat, lng } : null;
  }
  return null;
}

function normalizeProvenance(raw: unknown): CompareProvenanceSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const summary: CompareProvenanceSummary = {};
  if (typeof p.sourceId === 'string') summary.sourceId = p.sourceId;
  if (typeof p.sourceName === 'string') summary.sourceName = p.sourceName;
  if (typeof p.recordId === 'string') summary.recordId = p.recordId;
  if (typeof p.fetchedAt === 'string') summary.fetchedAt = p.fetchedAt;
  if (typeof p.retrievalTimestamp === 'string') summary.retrievalTimestamp = p.retrievalTimestamp;
  if (typeof p.verifiedAt === 'string') summary.verifiedAt = p.verifiedAt;
  if (typeof p.verificationStatus === 'string') summary.verificationStatus = p.verificationStatus;
  if (typeof p.confidence === 'number' && Number.isFinite(p.confidence)) {
    summary.confidence = p.confidence;
  }
  return Object.keys(summary).length > 0 ? summary : null;
}

/**
 * Removes bulky polygon geometry and GeoJSON feature wrappers from a compare
 * item's `data` object before writing to `localStorage`.
 */
export function stripLargeGeometryFields(
  data: unknown
): Record<string, unknown> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const source = data as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (LARGE_GEOMETRY_KEYS.has(key)) continue;
    if (key === 'liveData' && val && typeof val === 'object' && !Array.isArray(val)) {
      cleaned[key] = stripLargeGeometryFields(val);
      continue;
    }
    cleaned[key] = val;
  }
  return cleaned;
}

/**
 * Normalizes a live ODP record or parcel feature payload into the canonical
 * compare format (`areaSqm`, `valuationZar`, plus ODP aliases and metadata)
 * without retaining large polygon geometries.
 */
export function normalizeCompareParcelRecord(
  raw: unknown
): NormalizedCompareParcelData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const outer = raw as Record<string, unknown>;
  const source =
    outer.liveData && typeof outer.liveData === 'object' && !Array.isArray(outer.liveData)
      ? (outer.liveData as Record<string, unknown>)
      : outer;
  const props =
    source.properties && typeof source.properties === 'object' && !Array.isArray(source.properties)
      ? (source.properties as Record<string, unknown>)
      : {};

  const areaSqm = toPositiveFiniteNumber(
    source.areaSqm ??
      source.extentM2 ??
      source.extent ??
      source.AREA ??
      props.Shape__Area ??
      props.SHAPE_Area ??
      props['SHAPE.STArea()']
  );

  const valuationZar = toPositiveFiniteNumber(
    source.valuationZar ??
      source.marketValuation ??
      source.officialValue ??
      source.value ??
      source.lastValuation ??
      props.MARKET_VALUATION ??
      props.VALUATION ??
      props.OFFICIAL_VALUE
  );

  const erfNumber = toCleanString(
    source.erfNumber ??
      source.erf_number ??
      props.TAG_VALUE ??
      props.ERF_NMBR ??
      props.PRTY_NMBR
  );
  const address = toCleanString(source.address ?? props.ADDRESS);
  const suburb = toCleanString(
    source.suburb ??
      props.OFC_SBRB_NAME ??
      props.ADRS_SBRB ??
      source.allotmentArea ??
      props.Town_name
  );
  const allotmentArea = toCleanString(
    source.allotmentArea ??
      props.ALLOTMENT_AREA ??
      props.Town_name ??
      source.suburb
  );
  const municipality = toCleanString(
    source.municipality ?? props.MUNICNAME ?? props.Town_name
  );
  const zoning = toCleanString(
    source.zoning ?? source.zoningCode ?? source.ZONING ?? props.ZONING
  );
  const zoningCode = toCleanString(source.zoningCode ?? zoning);
  const zoningCategory = toCleanString(source.zoningCategory);
  const zoningScheme = toCleanString(source.zoningScheme);
  const center = normalizeCenter(source.center ?? source.coordinates);
  const provenance = normalizeProvenance(source.provenance);
  const id = toCleanString(source.id);
  const objectId =
    typeof source.objectId === 'string' || typeof source.objectId === 'number'
      ? source.objectId
      : undefined;
  const status = toCleanString(source.status) ?? undefined;

  const hasAnySignal =
    areaSqm !== null ||
    valuationZar !== null ||
    zoning !== null ||
    erfNumber !== null ||
    address !== null ||
    suburb !== null ||
    center !== null ||
    provenance !== null ||
    source.hydrated === true;

  if (!hasAnySignal) return null;

  return {
    ...(id ? { id } : {}),
    ...(objectId !== undefined ? { objectId } : {}),
    erfNumber,
    address,
    suburb,
    allotmentArea,
    municipality,
    zoning,
    zoningCode,
    zoningCategory,
    ...(zoningScheme ? { zoningScheme } : {}),
    areaSqm,
    extentM2: areaSqm,
    valuationZar,
    marketValuation: valuationZar,
    center,
    ...(status ? { status } : {}),
    provenance,
    hydrated: true,
  };
}

/**
 * Returns true when a compare parcel item is a stub or missing live municipal
 * attributes (for example from `?erfs=`, saved-map restore, or quota-trimmed
 * localStorage) and should be hydrated from CoCT ODP.
 */
export function needsParcelHydration(item: {
  type: string;
  data?: unknown;
}): boolean {
  if (item.type !== 'parcel') return false;
  if (!item.data || typeof item.data !== 'object') return true;
  const raw = item.data as Record<string, unknown>;
  if (raw.hydrated === true) return false;
  const normalized = normalizeCompareParcelRecord(raw);
  if (!normalized) return true;
  const hasCoreMetrics =
    normalized.areaSqm !== null ||
    normalized.valuationZar !== null ||
    (normalized.zoning !== null && normalized.zoning.toLowerCase() !== 'unknown');
  return !hasCoreMetrics;
}

/**
 * Resolves CoCT DMS 2015 zoning rules for a zoning code or descriptive label
 * (e.g. "SR1" or "Single Residential 1 (SR1)"). Returns null when no valid
 * zoning string is present.
 */
export function resolveCompareDmsRules(
  zoning: string | null | undefined
): DmsZoneRules | null {
  const cleaned = toCleanString(zoning);
  if (!cleaned || cleaned.toLowerCase() === 'unknown') {
    return null;
  }

  const direct = getDmsZoningRules(cleaned);
  if (direct.category !== 'OTHER') {
    return direct;
  }

  const codeMatch = cleaned.match(DMS_CODE_PATTERN);
  if (codeMatch && codeMatch[1]) {
    const matched = getDmsZoningRules(codeMatch[1]);
    if (matched.category !== 'OTHER') {
      return matched;
    }
  }

  return direct;
}

/**
 * Escapes a single CSV cell in compliance with RFC 4180.
 * Missing values (`null`, `undefined`, `''`) emit an empty cell.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str === '') return '';
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const COMPARE_CSV_HEADERS = [
  'rank',
  'label',
  'total',
  'extent',
  'affordability',
  'evidence',
  'missing',
  'erf_number',
  'address',
  'suburb',
  'municipality',
  'longitude',
  'latitude',
  'extent_m2',
  'valuation_zar',
  'monthly_rates_zar',
  'total_monthly_utility_zar',
  'base_zoning',
  'zoning_category',
  'dms_permitted_uses',
  'dms_consent_uses',
  'provenance_source',
  'provenance_status',
] as const;

/**
 * Builds an RFC 4180 CSV document combining weighted scenario scores with full
 * normalized parcel attributes, DMS 2015 permitted/consent uses, calculated
 * monthly municipal rates, coordinates (EPSG:4326), and data provenance.
 */
export function buildCompareCsv(
  items: Array<{ id: string; title?: string; data?: unknown }>,
  scores: CompareScenarioScoreRow[]
): string {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const headerLine = COMPARE_CSV_HEADERS.join(',');

  const dataLines = scores.map((score) => {
    const item = itemsById.get(score.id);
    const normalized = item ? normalizeCompareParcelRecord(item.data) : null;

    const zoning = normalized?.zoning ?? null;
    const dmsRules = resolveCompareDmsRules(zoning);
    const permittedUses = dmsRules
      ? dmsRules.primaryUses.map((u) => u.useName).join('; ')
      : '';
    const consentUses = dmsRules
      ? dmsRules.consentUses.map((u) => u.useName).join('; ')
      : '';

    const valuationZar = normalized?.valuationZar ?? null;
    const rates =
      valuationZar !== null
        ? SpatialComputationService.calculateValuation({
            valuation: valuationZar,
            zoningCode: normalized?.zoningCode ?? zoning ?? undefined,
          })
        : null;

    const cells: unknown[] = [
      score.rank,
      score.label,
      score.total ?? '',
      score.extent ?? '',
      score.affordability ?? '',
      score.evidence ?? '',
      score.missing.join(';'),
      normalized?.erfNumber ?? '',
      normalized?.address ?? '',
      normalized?.suburb ?? normalized?.allotmentArea ?? '',
      normalized?.municipality ?? '',
      normalized?.center ? normalized.center.lng.toFixed(6) : '',
      normalized?.center ? normalized.center.lat.toFixed(6) : '',
      normalized?.areaSqm ?? '',
      valuationZar ?? '',
      rates ? Math.round(rates.monthlyPropertyRatesZar) : '',
      rates ? Math.round(rates.totalMonthlyUtilityEstimateZar) : '',
      zoning ?? '',
      normalized?.zoningCategory ?? '',
      permittedUses,
      consentUses,
      normalized?.provenance?.sourceName ?? '',
      normalized?.provenance?.verificationStatus ?? '',
    ];

    return cells.map(escapeCsvCell).join(',');
  });

  return [headerLine, ...dataLines].join('\r\n');
}
