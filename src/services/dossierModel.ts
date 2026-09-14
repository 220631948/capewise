/**
 * ============================================================
 * FILE: src/services/dossierModel.ts
 * PURPOSE:
 *   Pure, dependency-free builder for the client-ready PDF dossier model.
 *   Guarantees every figure in an exported dossier is either a genuine
 *   official record or an explicit null/unknown — nothing is invented to
 *   fill gaps (no ERF-digit arithmetic, no hardcoded money, distances, or
 *   growth rates).
 *
 * RESPONSIBILITIES:
 *   - Normalize parcel identifiers (ERF, allotment, zoning) from raw props
 *   - Extract official valuation / area / measured coast distance, else null
 *   - Derive the flood-flag risk band (the ONLY permitted risk signal)
 *   - Emit valuation history ONLY when anchored to an official value, with
 *     every back-calculated point labeled estimated
 *
 * ARCHITECTURE ROLE:
 *   Shared dossier-model layer consumed by
 *   src/components/report/PropertyPDFReport.tsx (props unchanged). Pure and
 *   memoizable: no I/O, no date/network dependence except the anchor year
 *   for back-calculated series.
 *
 * KEY ELEMENTS:
 *   - DossierRiskTrend, DossierHistoryPoint, DossierDataQuality, DossierModel
 *   - FLOOD_FLAG_RISK_SCORE (fixed ordinal band marker, not a measurement)
 *   - buildDossierModel(properties, lngLat): DossierModel
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript, no imports)
 *
 * DATA FLOW:
 *   Input:
 *     properties (raw parcel attribute bag), lngLat ([lng, lat] EPSG:4326,
 *     accepted for signature stability; coordinates are echoed by the
 *     renderer, never derived here)
 *   Output:
 *     DossierModel with null/unknown states wherever records are absent
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for dossier de-fabrication (Task 1). Replaces
 *     ERF-digit risk math, the hardcoded 1.8km coast distance, the R1.85M
 *     fallback value, and the invented 3.8% p.a. history previously computed
 *     inline in PropertyPDFReport.
 *   - Flood-flag parcels keep a derived band (score 78 / High); every other
 *     parcel reports riskScore null + trend 'unknown'.
 *   - History is [] unless an official value exists; caller-supplied series
 *     or caller-supplied growth rates are the only history sources.
 *
 * AI AGENT NOTES:
 *   - NEVER add fallback money, distances, rates, or digit-math here; P0
 *     TRUST rule (property-data-integrity): unknown must stay null/unknown.
 *   - NEVER widen the risk rule beyond zoning-includes-OS / floodRisk-High.
 *   - Keep this module import-free so tsx suites and tests stay hermetic.
 * ============================================================
 */

export type DossierRiskTrend = 'High' | 'Moderate' | 'Low' | 'unknown';

export interface DossierHistoryPoint {
  year: number;
  value: number;
  /** True when back-calculated from the official anchor (estimate, not record). */
  estimated: boolean;
}

export interface DossierDataQuality {
  valuation: 'official' | 'unknown';
  risk: 'derived-flood-flag' | 'unknown';
  coast: 'measured' | 'unknown';
  history: 'official-anchored' | 'unavailable';
}

export interface DossierModel {
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  officialValueZar: number | null;
  areaSqm: number | null;
  riskScore: number | null;
  riskTrend: DossierRiskTrend;
  distanceToCoastKm: number | null;
  history: DossierHistoryPoint[];
  dataQuality: DossierDataQuality;
}

/**
 * Fixed ordinal marker for the flood-flag risk band. This is a categorical
 * band label (kept stable so the one genuine signal does not regress), NOT
 * a measured score — it is only ever emitted alongside
 * dataQuality.risk === 'derived-flood-flag'.
 */
export const FLOOD_FLAG_RISK_SCORE = 78;

/** Parcel keys that may carry the official municipal valuation (ZAR). */
const OFFICIAL_VALUE_KEYS = [
  'OFFICIAL_VALUE',
  'official_value',
  'officialValue',
  'valuation',
  'marketValue',
] as const;

/** Parcel keys that may carry the erf extent area (square metres). */
const AREA_KEYS = [
  'SHAPE_Area',
  'Shape_Area',
  'Shape__Area',
  'areaSqm',
  'area',
] as const;

/** Parcel keys that may carry a measured shoreline distance (kilometres). */
const COAST_DISTANCE_KEYS = [
  'distanceToCoastKm',
  'distanceToCoast',
  'coastDistanceKm',
] as const;

/** Parcel keys that may carry an explicit valuation history series. */
const HISTORY_SERIES_KEYS = [
  'valuationHistory',
  'historicalTrends',
  'valueHistory',
] as const;

/** Parcel keys that may carry a caller-supplied annual growth rate (decimal). */
const GROWTH_RATE_KEYS = [
  'annualGrowthRatePa',
  'growthRatePa',
  'valuationGrowthRate',
] as const;

/** Years of backfill preceding the anchor year for estimated trajectories. */
const HISTORY_BACKFILL_YEARS = 5;

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstFiniteNumber(source: any, keys: readonly string[]): number | null {
  if (!source || typeof source !== 'object') return null;
  for (const key of keys) {
    const parsed = asFiniteNumber(source[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function asDisplayString(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function readExplicitSeries(source: any): { year: number; value: number }[] | null {
  if (!source || typeof source !== 'object') return null;
  for (const key of HISTORY_SERIES_KEYS) {
    const candidate = source[key];
    if (!Array.isArray(candidate) || candidate.length === 0) continue;
    const points: { year: number; value: number }[] = [];
    for (const entry of candidate) {
      if (!entry || typeof entry !== 'object') continue;
      const year = asFiniteNumber(entry.year);
      const value = asFiniteNumber(entry.value);
      if (year === null || value === null) continue;
      points.push({ year: Math.trunc(year), value });
    }
    if (points.length > 0) {
      points.sort((a, b) => a.year - b.year);
      return points;
    }
  }
  return null;
}

/**
 * Build the honest dossier model: real records pass through, every gap is
 * an explicit null/unknown. No ERF-digit math, no hardcoded money,
 * distances, or rates anywhere on this path.
 */
export function buildDossierModel(properties: any, lngLat: [number, number]): DossierModel {
  void lngLat;
  const source = properties && typeof properties === 'object' ? properties : {};

  const erfNumber = asDisplayString(
    source.erfNumber ?? source.ERF_NO ?? source.OBJECTID,
    'N/A',
  );
  const allotmentArea = asDisplayString(
    source.allotmentArea ?? source.ALLOTMENT_,
    'Cape Town Metro',
  );
  const zoningCode = asDisplayString(
    source.zoning ?? source.ZONING ?? source.INT_ZONE_C,
    'N/A',
  );

  const officialValueZar = firstFiniteNumber(source, OFFICIAL_VALUE_KEYS);
  const areaSqm = firstFiniteNumber(source, AREA_KEYS);
  const distanceToCoastKm = firstFiniteNumber(source, COAST_DISTANCE_KEYS);

  // The ONLY permitted risk signal: flood-flag derivation. Anything else —
  // including ERF digits — must not influence risk.
  const zoningText = zoningCode === 'N/A' ? '' : zoningCode;
  const isFloodFlag =
    zoningText.includes('OS') || source.floodRisk === 'High';
  const riskScore = isFloodFlag ? FLOOD_FLAG_RISK_SCORE : null;
  const riskTrend: DossierRiskTrend = isFloodFlag ? 'High' : 'unknown';

  // History is emitted ONLY when anchored to a genuine official value.
  let history: DossierHistoryPoint[] = [];
  if (officialValueZar !== null) {
    const explicit = readExplicitSeries(source);
    if (explicit) {
      // Caller-supplied records render as given; only back-calculated
      // points are labeled estimated.
      history = explicit.map((point) => ({ ...point, estimated: false }));
    } else {
      const rate = firstFiniteNumber(source, GROWTH_RATE_KEYS);
      if (rate !== null && rate > -1 && rate < 5) {
        const anchorYear = new Date().getFullYear();
        history = Array.from(
          { length: HISTORY_BACKFILL_YEARS + 1 },
          (_, index) => {
            const year = anchorYear - HISTORY_BACKFILL_YEARS + index;
            return {
              year,
              value: Math.round(
                officialValueZar * Math.pow(1 + rate, year - anchorYear),
              ),
              estimated: year !== anchorYear,
            };
          },
        );
      }
    }
  }

  return {
    erfNumber,
    allotmentArea,
    zoningCode,
    officialValueZar,
    areaSqm,
    riskScore,
    riskTrend,
    distanceToCoastKm,
    history,
    dataQuality: {
      valuation: officialValueZar !== null ? 'official' : 'unknown',
      risk: isFloodFlag ? 'derived-flood-flag' : 'unknown',
      coast: distanceToCoastKm !== null ? 'measured' : 'unknown',
      history:
        officialValueZar !== null && history.length > 0
          ? 'official-anchored'
          : 'unavailable',
    },
  };
}
