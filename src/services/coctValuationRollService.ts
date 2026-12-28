/**
 * ============================================================
 * FILE: src/services/coctValuationRollService.ts
 * PURPOSE:
 *   Fail-closed helper for verified City of Cape Town general valuation
 *   roll cycles (GV2018, GV2022, GV2025), suburb-level median roll growth
 *   benchmarks from GET /api/suburbs (Valuations_Suburbs_for_2022_and_2025),
 *   and statutory MPRA Section 49 comparable sales compliance checks.
 *
 * RESPONSIBILITIES:
 *   - Extract only verified positive GV2018, GV2022, and GV2025 roll values
 *     from parcel records (never fabricating missing cycles)
 *   - Fetch and cache suburb-level GV2022 -> GV2025 median roll growth %
 *     from /api/suburbs with case-insensitive matching
 *   - Evaluate comparable sales against the statutory 1,000m radius and
 *     365-day window from the GV2025 base date (2025-07-01)
 *
 * ARCHITECTURE ROLE:
 *   Shared domain data helper consumed by ValuationAppealsPage,
 *   ValuationAppealStudioDrawer, FutureValuationMLPanel, and
 *   ComparableEvidenceManager.
 *
 * KEY ELEMENTS:
 *   - GV2025_BASE_DATE ('2025-07-01')
 *   - VERIFIED_COCT_ROLL_CYCLES ('GV2018' | 'GV2022' | 'GV2025')
 *   - extractVerifiedHistoricRolls()
 *   - fetchSuburbRollBenchmark()
 *   - evaluateComparableStatutoryCompliance()
 *
 * DEPENDENCIES:
 *   - @/types/suburb (SuburbListItem)
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input: Parcel attributes, suburb name, or ComparableAppealEvidence item.
 *   Output: Verified roll map, nullable SuburbRollBenchmark, or compliance flags.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of the fail-closed valuation and appeal
 *     evidence architecture to replace fabricated rolls and hardcoded 21.5%
 *     suburb benchmarks.
 *
 * AI AGENT NOTES:
 *   - Never fabricate missing roll cycles when a parcel was subdivided or
 *     absent from an earlier general valuation roll.
 *   - Never return a hardcoded fallback growth percentage when /api/suburbs
 *     is unreachable or lacks a matching suburb.
 * ============================================================
 */

import type { SuburbListItem } from '@/types/suburb';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';

export const GV2025_BASE_DATE = '2025-07-01';
export const STATUTORY_MAX_DISTANCE_METERS = 1000;
export const STATUTORY_MAX_AGE_DAYS = 365;

export type VerifiedCoctRollCycle = 'GV2018' | 'GV2022' | 'GV2025';

export type VerifiedHistoricRollMap = Partial<Record<VerifiedCoctRollCycle, number>>;

export interface SuburbRollBenchmark {
  suburb: string;
  medianValueZar: number | null;
  valueChangePct: number | null;
  propertyCount: number;
  provenanceBadge: string;
}

export interface ComparableStatutoryCompliance {
  withinRadius: boolean;
  withinDateWindow: boolean;
  isCompliant: boolean;
  ageDaysFromBaseDate: number | null;
  flags: string[];
}

function toPositiveFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Extracts only verified positive CoCT general valuation roll entries
 * (GV2018, GV2022, GV2025) from a parcel object or attribute bag.
 * Missing or zero cycles are strictly omitted — never fabricated.
 */
export function extractVerifiedHistoricRolls(
  source:
    | {
        historicValuations?: Record<string, number | null | undefined> | null;
        properties?: Record<string, unknown> | null;
        gv2018ValuationZar?: number | null;
        gv2022ValuationZar?: number | null;
        gv2025ValuationZar?: number | null;
      }
    | null
    | undefined
): VerifiedHistoricRollMap {
  if (!source || typeof source !== 'object') {
    return {};
  }

  const hv = source.historicValuations ?? {};
  const props = source.properties ?? {};

  const gv2018 =
    toPositiveFiniteNumber(hv.GV2018) ??
    toPositiveFiniteNumber(hv['2018']) ??
    toPositiveFiniteNumber(source.gv2018ValuationZar) ??
    toPositiveFiniteNumber(props.GV2018_VAL) ??
    toPositiveFiniteNumber(props.GV2018);

  const gv2022 =
    toPositiveFiniteNumber(hv.GV2022) ??
    toPositiveFiniteNumber(hv['2022']) ??
    toPositiveFiniteNumber(source.gv2022ValuationZar) ??
    toPositiveFiniteNumber(props.GV2022_VAL) ??
    toPositiveFiniteNumber(props.GV2022);

  const gv2025 =
    toPositiveFiniteNumber(hv.GV2025) ??
    toPositiveFiniteNumber(hv['2025']) ??
    toPositiveFiniteNumber(source.gv2025ValuationZar) ??
    toPositiveFiniteNumber(props.GV2025_VAL) ??
    toPositiveFiniteNumber(props.GV2025);

  const result: VerifiedHistoricRollMap = {};
  if (gv2018 !== null) result.GV2018 = Math.round(gv2018);
  if (gv2022 !== null) result.GV2022 = Math.round(gv2022);
  if (gv2025 !== null) result.GV2025 = Math.round(gv2025);
  return result;
}

/**
 * Evaluates a comparable sale against the statutory MPRA Section 49
 * evidence guardrails (<= 1,000m radius and <= 365 days from 2025-07-01).
 */
export function evaluateComparableStatutoryCompliance(
  comparable: Pick<ComparableAppealEvidence, 'distanceMeters' | 'saleDate'>,
  baseDate: string = GV2025_BASE_DATE
): ComparableStatutoryCompliance {
  const flags: string[] = [];
  const withinRadius =
    typeof comparable.distanceMeters === 'number' &&
    Number.isFinite(comparable.distanceMeters) &&
    comparable.distanceMeters >= 0 &&
    comparable.distanceMeters <= STATUTORY_MAX_DISTANCE_METERS;

  if (!withinRadius) {
    flags.push(`Exceeds ${STATUTORY_MAX_DISTANCE_METERS.toLocaleString('en-ZA')}m statutory radius`);
  }

  const baseMs = Date.parse(baseDate);
  const saleMs = Date.parse(comparable.saleDate);
  let ageDaysFromBaseDate: number | null = null;
  let withinDateWindow = false;

  if (Number.isFinite(baseMs) && Number.isFinite(saleMs)) {
    ageDaysFromBaseDate = Math.round(Math.abs(baseMs - saleMs) / (24 * 60 * 60 * 1000));
    withinDateWindow = ageDaysFromBaseDate <= STATUTORY_MAX_AGE_DAYS;
    if (!withinDateWindow) {
      flags.push(`Outside ${STATUTORY_MAX_AGE_DAYS}-day window from ${baseDate}`);
    }
  } else {
    flags.push('Invalid sale date');
  }

  return {
    withinRadius,
    withinDateWindow,
    isCompliant: withinRadius && withinDateWindow,
    ageDaysFromBaseDate,
    flags,
  };
}

interface SuburbBenchmarkCacheEntry {
  value: SuburbRollBenchmark | null;
  expiresAt: number;
}

const SUBURB_BENCHMARK_TTL_MS = 10 * 60 * 1000;
const suburbBenchmarkCache = new Map<string, SuburbBenchmarkCacheEntry>();

export function resetSuburbBenchmarkCache(): void {
  suburbBenchmarkCache.clear();
}

function normalizeSuburbName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchSuburbItem(suburbs: SuburbListItem[], targetRaw: string): SuburbListItem | null {
  const normalizedTarget = normalizeSuburbName(targetRaw);
  if (!normalizedTarget) return null;

  // 1. Exact match
  const exact = suburbs.find((item) => normalizeSuburbName(item.suburb) === normalizedTarget);
  if (exact) return exact;

  // 2. Comma-separated segment match (e.g., "Cafda Village, Retreat" -> "Retreat")
  const segments = normalizedTarget
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segMatch = suburbs.find((item) => normalizeSuburbName(item.suburb) === segments[i]);
    if (segMatch) return segMatch;
  }

  // 3. Contains match
  const partial = suburbs.find((item) => {
    const candidate = normalizeSuburbName(item.suburb);
    return normalizedTarget.includes(candidate) || candidate.includes(normalizedTarget);
  });
  return partial ?? null;
}

/**
 * Fetches verified CoCT suburb-level GV2022 -> GV2025 median valuation
 * roll growth from GET /api/suburbs. Returns null on network failure or
 * when the suburb is absent — never fabricates a default benchmark.
 */
export async function fetchSuburbRollBenchmark(
  suburb: string,
  signal?: AbortSignal
): Promise<SuburbRollBenchmark | null> {
  const key = normalizeSuburbName(suburb);
  if (!key) return null;

  const cached = suburbBenchmarkCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const segments = key
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const queryTerm = segments.length > 1 ? segments[segments.length - 1] : key;

  try {
    const params = new URLSearchParams({
      search: queryTerm,
      pageSize: '25',
    });
    const response = await fetch(`/api/suburbs?${params.toString()}`, { signal });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json();
    const rows: SuburbListItem[] = Array.isArray(payload?.suburbs) ? payload.suburbs : [];
    const matched = matchSuburbItem(rows, suburb);

    const benchmark: SuburbRollBenchmark | null = matched
      ? {
          suburb: matched.suburb,
          medianValueZar:
            typeof matched.medianValueZar === 'number' && Number.isFinite(matched.medianValueZar)
              ? matched.medianValueZar
              : null,
          valueChangePct:
            typeof matched.valueChangePct === 'number' && Number.isFinite(matched.valueChangePct)
              ? matched.valueChangePct
              : null,
          propertyCount: typeof matched.propertyCount === 'number' ? matched.propertyCount : 0,
          provenanceBadge:
            matched.provenanceBadge || 'CCT Open Data Portal — municipal valuation roll GV2025',
        }
      : null;

    suburbBenchmarkCache.set(key, {
      value: benchmark,
      expiresAt: Date.now() + SUBURB_BENCHMARK_TTL_MS,
    });
    return benchmark;
  } catch {
    return null;
  }
}
