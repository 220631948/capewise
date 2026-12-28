/**
 * ============================================================
 * FILE: src/utils/overvaluationScreener.ts
 * PURPOSE:
 *   Pure domain engine and shareable URL query helpers for the public
 *   City of Cape Town GV2025 / SV01 overvaluation screener (/objections).
 *   Computes FY2026/27 post-SAPOA rates savings, deterministic Objection
 *   Strength verdicts, and transparent formula breakdowns with zero
 *   fabricated comparable sales.
 *
 * RESPONSIBILITIES:
 *   - Delegate all municipal rates math to computeCoctRates() in
 *     src/services/SpatialComputationService.ts (never hardcode factors)
 *   - Align optional GV2022 -> GV2025 roll jump thresholds with
 *     ValuationAppealService anomaly benchmarks (21.5% metro median)
 *   - Classify screening results into STRONG, MODERATE, or WEAK verdicts
 *   - Parse and build shareable /objections query strings (val, est, cat, erf, suburb)
 *   - Build /app/appeals handoff URLs preserving parcel and valuation context
 *
 * ARCHITECTURE ROLE:
 *   Pure client-side screening domain utility consumed by
 *   OvervaluationScreenerPage, RatesCalculatorPanel, and unit tests.
 *
 * KEY ELEMENTS:
 *   - ScreenerRatingCategory ('residential' | 'commercial')
 *   - ObjectionStrengthVerdict ('STRONG' | 'MODERATE' | 'WEAK')
 *   - evaluateOvervaluationScreening()
 *   - parseObjectionsQueryParams() / buildObjectionsPath() / buildAppealsHandoffPath()
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (computeCoctRates, ComputeCoctRatesResult)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: user-supplied municipal valuation, estimated market value,
 *     optional GV2022 valuation, optional live cadastre/suburb benchmark,
 *     and rating category
 *   Output: deterministic OvervaluationScreeningResult with savings, verdict,
 *     and transparent formula breakdown
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public GV2025 overvaluation screener (/objections).
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (zero DOM or network calls).
 *   - Never fabricate comparable sales or synthetic municipal roll values.
 *   - Never hardcode CoCT tariff factors; always delegate to computeCoctRates().
 * ============================================================
 */

import {
  computeCoctRates,
  type CoctRatesCategory,
  type ComputeCoctRatesResult,
} from '@/services/SpatialComputationService';
import { formatZar } from '@/utils/formatters';

export type ScreenerRatingCategory = 'residential' | 'commercial';
export type ObjectionStrengthVerdict = 'STRONG' | 'MODERATE' | 'WEAK';

/**
 * Matches the GV2022 -> GV2025 metro median growth benchmark and anomaly
 * thresholds in ValuationAppealService.analyzeParcelValuationAnomaly.
 */
export const COCT_GV2025_METRO_MEDIAN_GROWTH_PCT = 21.5;
export const OVERVALUATION_SCREENER_THRESHOLDS = {
  strongVariancePct: 20,
  strongCombinedVariancePct: 15,
  strongAnnualSavingsZar: 3_000,
  moderateVariancePct: 10,
  moderateCombinedVariancePct: 6,
  moderateAnnualSavingsZar: 1_500,
  criticalGvJumpPct: 40,
  criticalRelativeDeltaPct: 18,
  highGvJumpPct: 28,
  highRelativeDeltaPct: 8,
  ratesCrossLinkValuationZar: 1_500_000,
  ratesCrossLinkAnnualRatesZar: 8_000,
} as const;

export interface OvervaluationScreeningInput {
  municipalValuationZar: number;
  estimatedMarketValueZar: number;
  category: ScreenerRatingCategory;
  gv2022ValuationZar?: number | null;
  suburbMedianValuationZar?: number | null;
  suburbName?: string | null;
}

export interface FormulaBreakdownLine {
  label: string;
  value: string;
  detail: string;
}

export interface OvervaluationScreeningResult {
  verdict: ObjectionStrengthVerdict;
  verdictLabel: string;
  verdictHeadline: string;
  verdictRationale: string;
  municipalValuationZar: number;
  estimatedMarketValueZar: number;
  category: ScreenerRatingCategory;
  overvaluationAmountZar: number;
  variancePct: number;
  currentRates: ComputeCoctRatesResult;
  estimatedRates: ComputeCoctRatesResult;
  monthlySavingsZar: number;
  annualSavingsZar: number;
  fiveYearSavingsZar: number;
  gv2022JumpPct: number | null;
  relativeAnomalyDeltaPct: number | null;
  suburbVariancePct: number | null;
  formulaBreakdown: FormulaBreakdownLine[];
  disclaimers: string[];
}

export interface ObjectionsQueryInput {
  val?: number | null;
  est?: number | null;
  cat?: ScreenerRatingCategory | CoctRatesCategory | null;
  erf?: string | null;
  suburb?: string | null;
  gv2022?: number | null;
}

export interface ParsedObjectionsQuery {
  val?: number;
  est?: number;
  cat?: ScreenerRatingCategory;
  erf?: string;
  suburb?: string;
  gv2022?: number;
}

const WHOLE_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

export function parseObjectionsCategory(raw: string | null | undefined): ScreenerRatingCategory | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'residential') return 'residential';
  if (normalized === 'commercial' || normalized === 'industrial' || normalized === 'business') {
    return 'commercial';
  }
  return undefined;
}

export function parsePositiveZarParam(raw: string | null | undefined): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseObjectionsQueryParams(searchParams: URLSearchParams): ParsedObjectionsQuery {
  const val = parsePositiveZarParam(searchParams.get('val'));
  const est = parsePositiveZarParam(searchParams.get('est'));
  const gv2022 = parsePositiveZarParam(searchParams.get('gv2022'));
  const cat = parseObjectionsCategory(searchParams.get('cat'));
  const erf = searchParams.get('erf')?.trim() || undefined;
  const suburb = searchParams.get('suburb')?.trim() || undefined;
  return { val, est, cat, erf, suburb, gv2022 };
}

export function buildObjectionsSearchParams(input: ObjectionsQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  if (typeof input.val === 'number' && Number.isFinite(input.val) && input.val > 0) {
    params.set('val', String(Math.round(input.val)));
  }
  if (typeof input.est === 'number' && Number.isFinite(input.est) && input.est > 0) {
    params.set('est', String(Math.round(input.est)));
  }
  const normalizedCat = parseObjectionsCategory(input.cat ?? undefined);
  if (normalizedCat) {
    params.set('cat', normalizedCat);
  }
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  if (typeof input.gv2022 === 'number' && Number.isFinite(input.gv2022) && input.gv2022 > 0) {
    params.set('gv2022', String(Math.round(input.gv2022)));
  }
  return params;
}

export function buildObjectionsPath(input: ObjectionsQueryInput): string {
  const query = buildObjectionsSearchParams(input).toString();
  return query ? `/objections?${query}` : '/objections';
}

export function buildAppealsHandoffPath(input: ObjectionsQueryInput): string {
  const query = buildObjectionsSearchParams(input).toString();
  return query ? `/app/appeals?${query}` : '/app/appeals';
}

export function shouldHighlightObjectionCrossLink(
  marketValueZar: number,
  annualRatesZar: number
): boolean {
  return (
    marketValueZar >= OVERVALUATION_SCREENER_THRESHOLDS.ratesCrossLinkValuationZar ||
    annualRatesZar >= OVERVALUATION_SCREENER_THRESHOLDS.ratesCrossLinkAnnualRatesZar
  );
}

/**
 * Computes deterministic FY2026/27 post-SAPOA rates savings and an Objection
 * Strength verdict using only user-supplied valuations, canonical CoCT rate
 * formulas, and optional transparent GV2022 / suburb median benchmarks.
 */
export function evaluateOvervaluationScreening(
  input: OvervaluationScreeningInput
): OvervaluationScreeningResult {
  const { municipalValuationZar, estimatedMarketValueZar, category } = input;
  if (!Number.isFinite(municipalValuationZar) || municipalValuationZar <= 0) {
    throw new RangeError('Municipal valuation must be a positive finite ZAR amount.');
  }
  if (!Number.isFinite(estimatedMarketValueZar) || estimatedMarketValueZar <= 0) {
    throw new RangeError('Estimated market value must be a positive finite ZAR amount.');
  }

  const currentRates = computeCoctRates({
    marketValueZar: municipalValuationZar,
    category,
  });
  const estimatedRates = computeCoctRates({
    marketValueZar: estimatedMarketValueZar,
    category,
  });

  const overvaluationAmountZar = Math.max(0, Math.round(municipalValuationZar - estimatedMarketValueZar));
  const variancePct = Number(
    (((municipalValuationZar - estimatedMarketValueZar) / estimatedMarketValueZar) * 100).toFixed(1)
  );

  const monthlySavingsZar = Math.max(0, currentRates.monthlyRatesZar - estimatedRates.monthlyRatesZar);
  const annualSavingsZar = Math.max(0, currentRates.annualRatesZar - estimatedRates.annualRatesZar);
  const fiveYearSavingsZar = annualSavingsZar * 5;

  const gv2022Valid =
    typeof input.gv2022ValuationZar === 'number' &&
    Number.isFinite(input.gv2022ValuationZar) &&
    input.gv2022ValuationZar > 0;
  const gv2022JumpPct = gv2022Valid
    ? Number(
        (((municipalValuationZar - input.gv2022ValuationZar!) / input.gv2022ValuationZar!) * 100).toFixed(1)
      )
    : null;
  const relativeAnomalyDeltaPct =
    gv2022JumpPct !== null
      ? Number((gv2022JumpPct - COCT_GV2025_METRO_MEDIAN_GROWTH_PCT).toFixed(1))
      : null;

  const suburbMedianValid =
    typeof input.suburbMedianValuationZar === 'number' &&
    Number.isFinite(input.suburbMedianValuationZar) &&
    input.suburbMedianValuationZar > 0;
  const suburbVariancePct = suburbMedianValid
    ? Number(
        (
          ((municipalValuationZar - input.suburbMedianValuationZar!) /
            input.suburbMedianValuationZar!) *
          100
        ).toFixed(1)
      )
    : null;

  let verdict: ObjectionStrengthVerdict = 'WEAK';
  let verdictLabel = 'Weak';
  let verdictHeadline = 'Limited financial case for a formal valuation objection';
  let verdictRationale = '';

  const hasCriticalGvAnomaly =
    gv2022JumpPct !== null &&
    relativeAnomalyDeltaPct !== null &&
    (gv2022JumpPct >= OVERVALUATION_SCREENER_THRESHOLDS.criticalGvJumpPct ||
      relativeAnomalyDeltaPct >= OVERVALUATION_SCREENER_THRESHOLDS.criticalRelativeDeltaPct);

  const hasHighGvAnomaly =
    gv2022JumpPct !== null &&
    relativeAnomalyDeltaPct !== null &&
    (gv2022JumpPct >= OVERVALUATION_SCREENER_THRESHOLDS.highGvJumpPct ||
      relativeAnomalyDeltaPct >= OVERVALUATION_SCREENER_THRESHOLDS.highRelativeDeltaPct);

  if (municipalValuationZar <= estimatedMarketValueZar || annualSavingsZar <= 0) {
    verdict = 'WEAK';
    verdictLabel = 'Weak';
    verdictHeadline = 'Municipal valuation does not exceed your estimated market value';
    verdictRationale =
      'Because your GV2025/SV01 municipal valuation is at or below your estimated market value, lodging an MPRA Section 49 objection would not reduce your post-SAPOA property rates.';
  } else if (
    variancePct >= OVERVALUATION_SCREENER_THRESHOLDS.strongVariancePct ||
    (variancePct >= OVERVALUATION_SCREENER_THRESHOLDS.strongCombinedVariancePct &&
      annualSavingsZar >= OVERVALUATION_SCREENER_THRESHOLDS.strongAnnualSavingsZar) ||
    (hasCriticalGvAnomaly && variancePct >= OVERVALUATION_SCREENER_THRESHOLDS.moderateVariancePct)
  ) {
    verdict = 'STRONG';
    verdictLabel = 'Strong';
    verdictHeadline = 'High-impact overvaluation signal with material rates savings';
    verdictRationale = `Your municipal valuation sits ${variancePct.toFixed(1)}% (${formatZar(overvaluationAmountZar, WHOLE_ZAR_OPTIONS)}) above your estimated market value, creating an estimated ${formatZar(annualSavingsZar, WHOLE_ZAR_OPTIONS)}/year (${formatZar(fiveYearSavingsZar, WHOLE_ZAR_OPTIONS)} over 5 years) in post-SAPOA rates savings.`;
  } else if (
    variancePct >= OVERVALUATION_SCREENER_THRESHOLDS.moderateVariancePct ||
    (variancePct >= OVERVALUATION_SCREENER_THRESHOLDS.moderateCombinedVariancePct &&
      annualSavingsZar >= OVERVALUATION_SCREENER_THRESHOLDS.moderateAnnualSavingsZar) ||
    (hasHighGvAnomaly && variancePct >= 5)
  ) {
    verdict = 'MODERATE';
    verdictLabel = 'Moderate';
    verdictHeadline = 'Meaningful valuation variance worth verifying before objecting';
    verdictRationale = `Your municipal valuation is ${variancePct.toFixed(1)}% (${formatZar(overvaluationAmountZar, WHOLE_ZAR_OPTIONS)}) above your market estimate, with ${formatZar(annualSavingsZar, WHOLE_ZAR_OPTIONS)}/year in potential post-SAPOA rates relief. Supporting market evidence will be decisive.`;
  } else {
    verdict = 'WEAK';
    verdictLabel = 'Weak';
    verdictHeadline = 'Small valuation gap relative to typical objection effort';
    verdictRationale = `The ${variancePct.toFixed(1)}% (${formatZar(overvaluationAmountZar, WHOLE_ZAR_OPTIONS)}) variance yields ${formatZar(annualSavingsZar, WHOLE_ZAR_OPTIONS)}/year in estimated savings. Unless there is a clear factual error on the roll (extent, zoning, or category), an objection may deliver limited net benefit.`;
  }

  const formulaBreakdown: FormulaBreakdownLine[] = [
    {
      label: 'Municipal Valuation Variance',
      value: `${variancePct >= 0 ? '+' : ''}${variancePct.toFixed(1)}% (${formatZar(overvaluationAmountZar, WHOLE_ZAR_OPTIONS)})`,
      detail: `(${formatZar(municipalValuationZar, WHOLE_ZAR_OPTIONS)} municipal − ${formatZar(estimatedMarketValueZar, WHOLE_ZAR_OPTIONS)} estimated market) ÷ ${formatZar(estimatedMarketValueZar, WHOLE_ZAR_OPTIONS)}`,
    },
    {
      label: 'Current Post-SAPOA Annual Rates (FY2026/27)',
      value: `${formatZar(currentRates.annualRatesZar, WHOLE_ZAR_OPTIONS)} / yr (${formatZar(currentRates.monthlyRatesZar, WHOLE_ZAR_OPTIONS)} / mo)`,
      detail: `${formatZar(currentRates.rateableValueZar, WHOLE_ZAR_OPTIONS)} rateable value × ${currentRates.rateFactor} ${category} factor${
        currentRates.exemptValueZar > 0
          ? ` (after ${formatZar(currentRates.exemptValueZar, WHOLE_ZAR_OPTIONS)} residential exemption)`
          : currentRates.rebateCapExceeded
            ? ' (residential exemption cap exceeded above R 7,000,000)'
            : ' (no residential exemption)'
      }`,
    },
    {
      label: 'Estimated Market Annual Rates (FY2026/27)',
      value: `${formatZar(estimatedRates.annualRatesZar, WHOLE_ZAR_OPTIONS)} / yr (${formatZar(estimatedRates.monthlyRatesZar, WHOLE_ZAR_OPTIONS)} / mo)`,
      detail: `${formatZar(estimatedRates.rateableValueZar, WHOLE_ZAR_OPTIONS)} rateable value × ${estimatedRates.rateFactor} ${category} factor${
        estimatedRates.exemptValueZar > 0
          ? ` (after ${formatZar(estimatedRates.exemptValueZar, WHOLE_ZAR_OPTIONS)} residential exemption)`
          : estimatedRates.rebateCapExceeded
            ? ' (residential exemption cap exceeded above R 7,000,000)'
            : ' (no residential exemption)'
      }`,
    },
    {
      label: 'Estimated Post-SAPOA Rates Savings',
      value: `${formatZar(annualSavingsZar, WHOLE_ZAR_OPTIONS)} / yr · ${formatZar(fiveYearSavingsZar, WHOLE_ZAR_OPTIONS)} / 5 yrs`,
      detail: `${formatZar(monthlySavingsZar, WHOLE_ZAR_OPTIONS)}/month difference × 12 months × 5-year valuation cycle`,
    },
  ];

  if (gv2022JumpPct !== null && relativeAnomalyDeltaPct !== null) {
    formulaBreakdown.push({
      label: 'GV2022 to GV2025 Roll Change',
      value: `${gv2022JumpPct >= 0 ? '+' : ''}${gv2022JumpPct.toFixed(1)}% (${relativeAnomalyDeltaPct >= 0 ? '+' : ''}${relativeAnomalyDeltaPct.toFixed(1)}% vs metro benchmark)`,
      detail: `Compared against the ${COCT_GV2025_METRO_MEDIAN_GROWTH_PCT}% Cape Town metro GV2022→GV2025 median growth benchmark`,
    });
  }

  if (suburbVariancePct !== null && suburbMedianValid) {
    const suburbLabel = input.suburbName?.trim() || 'suburb';
    formulaBreakdown.push({
      label: `Suburb Median Benchmark (${suburbLabel})`,
      value: `${formatZar(input.suburbMedianValuationZar!, WHOLE_ZAR_OPTIONS)} (${suburbVariancePct >= 0 ? '+' : ''}${suburbVariancePct.toFixed(1)}%)`,
      detail: `Your municipal valuation compared against the published ${suburbLabel} median valuation benchmark`,
    });
  }

  return {
    verdict,
    verdictLabel,
    verdictHeadline,
    verdictRationale,
    municipalValuationZar,
    estimatedMarketValueZar,
    category,
    overvaluationAmountZar,
    variancePct,
    currentRates,
    estimatedRates,
    monthlySavingsZar,
    annualSavingsZar,
    fiveYearSavingsZar,
    gv2022JumpPct,
    relativeAnomalyDeltaPct,
    suburbVariancePct,
    formulaBreakdown,
    disclaimers: [
      ...currentRates.disclaimers,
      'Zero synthetic comparable sales are generated. Screening relies strictly on your supplied figures, live City of Cape Town cadastre metadata (when looked up), and statutory FY2026/27 post-SAPOA rating formulas.',
      'Advisory only: this screener does not replace official City of Cape Town GV2025/SV01 valuation notices, registered valuer opinions, or formal legal advice under MPRA Section 49.',
    ],
  };
}
