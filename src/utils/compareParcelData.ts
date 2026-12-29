/**
 * ============================================================
 * FILE: src/utils/compareParcelData.ts
 * PURPOSE:
 *   Canonical parcel normalization utilities for parcel comparison.
 *
 * RESPONSIBILITIES:
 *   - Normalize live CoCT ODP and drawer parcel records into a compact,
 *     canonical compare payload without bulky polygon geometry blobs.
 *
 * ARCHITECTURE ROLE:
 *   Pure shared domain helper consumed by ParcelDetailPage and
 *   LiveCompareColumn.
 *
 * KEY ELEMENTS:
 *   - CompareProvenanceSummary, NormalizedCompareParcelData
 *   - toPositiveFiniteNumber
 *   - normalizeCompareParcelRecord
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript domain helper)
 *
 * DATA FLOW:
 *   Input: Raw ODP / parcel records
 *   Output: Normalized compare payloads
 *
 * CHANGE NOTES:
 *   - Strips geometry/parcelFeature/zoningFeature keys so localStorage
 *     persistence stays well within browser storage quotas.
 *   - Rejects Null Island ([0, 0]) coordinates when normalizing center points.
 *
 * AI AGENT NOTES:
 *   - Never invent missing municipal values; unavailable fields stay null
 *     in normalized records.
 * ============================================================
 */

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
