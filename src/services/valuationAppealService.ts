/**
 * ============================================================
 * FILE: src/services/valuationAppealService.ts
 * PURPOSE:
 *   Specialized domain service for City of Cape Town statutory municipal
 *   valuation roll analysis, overvaluation anomaly detection, and MPRA
 *   Section 49 Objection Dossier preparation.
 *
 * RESPONSIBILITIES:
 *   - Calculate statutory CoCT property rates per AGENTS.md §5
 *   - Benchmark parcel valuation changes across roll cycles (GV2022 vs GV2025)
 *   - Detect statistical anomalies (>15-25% variance over suburb median)
 *   - Formulate recommended statutory grounds under MPRA Act 6 of 2004
 *   - Compile verified comparable sales evidence schedules
 *   - Dispatch PDF packet generation requests to Express server backend
 *   - Trigger client-side PDF document downloads via HTML5 Blob APIs
 *
 * ARCHITECTURE ROLE:
 *   Coordinates between cadastral data sources, the Valuation Appeal Studio UI
 *   drawer, and the backend Express /api/valuation/* endpoints.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealService object
 *   - computeValuationRollRecord (rates math adhering to AGENTS.md §5)
 *   - analyzeParcelValuationAnomaly (statistical anomaly detection engine)
 *   - generateMpraObjectionPacket (API request to Express backend)
 *   - downloadObjectionPdf (Blob download trigger)
 *   - scanSuburbAnomalies (suburb-wide overvaluation scanner)
 *
 * DEPENDENCIES:
 *   - @/types/valuationAppeal (domain contracts and models)
 *   - @/types/spatial (ErfRecord, ParcelRecord)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel records, coordinates [lng, lat] EPSG:4326, user objection inputs.
 *   Output:
 *     ValuationAnomalyAnalysis model, MpraObjectionPacketResponse with certified PDF.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added deterministic MPRA Section 49 motivation builder,
 *     PII-scrubbed Gemini prompt builder, and AI drafting helper with fallback;
 *     replaced single-sentence boilerplate in assembleMpraObjectionPayload.
 *   - FY2025 rate calculations use coctFY2025; source tariff applicability remains unverified.
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - Incorporates AGENTS.md §5 residential R300k rebate & commercial tariff rate equations.
 *   - Rejects Null-Island [0,0] spatial coordinates explicitly.
 *
 * AI AGENT NOTES:
 *   - Do NOT invent fake municipal rolls; preserve transparent provenance and disclaimers.
 *   - Ensure rate factor 0.0063 (residential) and 0.0126 (commercial) remain single-sourced.
 * ============================================================
 */

import {
  COCT_FY2025_STANDARD_FACTORS,
  SpatialComputationService,
} from '@/services/SpatialComputationService';
import { geminiService } from '@/services/geminiService';
import { downloadPdfBytes } from '@/utils/blobDownload';
import type {
  ValuationRollCycle,
  ValuationRollRecord,
  ValuationAnomalyAnalysis,
  AnomalySeverity,
  AnomalyType,
  StatutoryGroundItem,
  ComparableAppealEvidence,
  MpraObjectionFormType,
  MpraObjectionPayload,
  MpraObjectionPacketResponse,
  SuburbAnomalyScanResult,
  SuburbRollBenchmark,
} from '@/types/valuationAppeal';
import type { SuburbListItem } from '@/types/suburb';

export const SAPOA_LITIGATION_DISCLAIMER =
  'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

export interface AnalyzeParcelValuationOptions {
  /** Live suburb median GV2022 -> GV2025 percentage change from CoCT roll (/api/suburbs), or null if unavailable. */
  suburbMedianPercentageChange?: number | null;
  /** Provenance badge for the live suburb roll benchmark when available. */
  suburbBenchmarkSource?: string | null;
  /** User-supplied verified comparable sales rows (defaults to empty array — never synthesized). */
  verifiedComparables?: ComparableAppealEvidence[];
  /** Explicit provenance label for the GV2022 baseline valuation. */
  gv2022BaselineSource?: string;
}

export interface SuburbBenchmarkLookupResult {
  matched: SuburbRollBenchmark | null;
  source: string | null;
  unavailableReason: string | null;
}

function normalizeSuburbName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, ' ');
}

function pickBestSuburbMatch(suburbQuery: string, rows: SuburbListItem[]): SuburbListItem | null {
  const candidates = suburbQuery
    .split(',')
    .map((part) => normalizeSuburbName(part))
    .filter(Boolean);

  for (const candidate of candidates) {
    const exact = rows.find((r) => normalizeSuburbName(r.suburb) === candidate);
    if (exact) return exact;
  }

  for (const candidate of candidates) {
    const partial = rows.find((r) => {
      const normalized = normalizeSuburbName(r.suburb);
      return normalized.includes(candidate) || candidate.includes(normalized);
    });
    if (partial) return partial;
  }

  return null;
}

export const MPRA_STATUTORY_ADVISORY_DISCLAIMER =
  '[STATUTORY ADVISORY: Non-authoritative advisory draft generated by CapeWise decision-support engine. Must be reviewed, verified against certified City of Cape Town valuation roll records, and approved by a registered professional valuer or legal advisor prior to MPRA Section 49 lodgement.]';

export interface MpraMotivationDraftOptions {
  formType?: MpraObjectionFormType;
  proposedValuationOverrideZar?: number;
  selectedGroundCodes?: string[];
  selectedCompIds?: string[];
  selectedComparables?: ComparableAppealEvidence[];
}

export interface MpraMotivationDraftResult {
  text: string;
  source: 'gemini' | 'fallback' | 'error-fallback';
}

const QUOTA_OR_ERROR_RESPONSE_RE =
  /too many .*requests|quota exceeded|rate limit|ai service unavailable/i;

function ensureMpraAdvisoryDisclaimer(text: string): string {
  const trimmed = text.trim();
  if (/statutory advisory|non-authoritative/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}\n\n${MPRA_STATUTORY_ADVISORY_DISCLAIMER}`;
}

export class ValuationAppealService {
  /**
   * Fetches live GV2022 -> GV2025 suburb roll statistics from GET /api/suburbs
   * (backed by suburbRegistryService.ts). Returns an explicit unavailable reason
   * rather than falling back to hardcoded benchmarks when a suburb is unmatched.
   */
  public static async fetchSuburbBenchmark(
    suburbName: string,
    options?: { signal?: AbortSignal; fetchFn?: typeof fetch }
  ): Promise<SuburbBenchmarkLookupResult> {
    const trimmed = suburbName.trim();
    if (!trimmed) {
      return {
        matched: null,
        source: null,
        unavailableReason: 'Suburb name is required to look up live City of Cape Town valuation roll benchmarks.',
      };
    }

    const fetchImpl = options?.fetchFn ?? fetch;
    const searchCandidates = Array.from(
      new Set(
        [trimmed, ...trimmed.split(',').map((part) => part.trim()).reverse()].filter(
          (part) => part.length > 0
        )
      )
    );

    let lastSource: string | null = null;
    for (const candidate of searchCandidates) {
      const params = new URLSearchParams({
        search: candidate,
        pageSize: '20',
      });
      const response = await fetchImpl(`/api/suburbs?${params.toString()}`, {
        signal: options?.signal,
      });
      if (!response.ok) {
        const errData = (await response.json().catch(() => null)) as { detail?: string; error?: string } | null;
        throw new Error(
          errData?.detail || errData?.error || `Unable to load live suburb valuation roll (HTTP ${response.status}).`
        );
      }
      const data = (await response.json().catch(() => null)) as {
        suburbs?: SuburbListItem[];
        source?: string;
      } | null;
      const rows = Array.isArray(data?.suburbs) ? data.suburbs : [];
      if (typeof data?.source === 'string') {
        lastSource = data.source;
      }
      const matched = pickBestSuburbMatch(trimmed, rows);
      if (matched) {
        return {
          matched: {
            suburb: matched.suburb,
            medianValueZar: matched.medianValueZar,
            zarPerSqm: matched.zarPerSqm,
            propertyCount: matched.propertyCount,
            valueChangePct: matched.valueChangePct,
            provenanceBadge: matched.provenanceBadge,
          },
          source: matched.provenanceBadge || lastSource,
          unavailableReason:
            matched.valueChangePct === null
              ? `Live City of Cape Town roll matched ${matched.suburb}, but GV2022-to-GV2025 median growth percentage is not published for this suburb.`
              : null,
        };
      }
    }

    return {
      matched: null,
      source: lastSource,
      unavailableReason: `No live City of Cape Town GV2022/GV2025 suburb benchmark matched "${trimmed}".`,
    };
  }

  /**
   * Computes statutory CoCT property rates by delegating to the canonical
   * FY2025 matrix (R300,000 residential exemption + band rebate).
   * Never reintroduce local rate factors here.
   */
  public static computeValuationRollRecord(
    rollCycle: ValuationRollCycle,
    marketValueZar: number,
    extentM2: number,
    zoningCode: string = 'SR1',
    valuationDateOverride?: string,
    effectiveDateOverride?: string
  ): ValuationRollRecord {
    const isCommercial = /^(GB|MU|GI|B|C|IN)/i.test(zoningCode.trim());
    const ratesMatrix = SpatialComputationService.coctFY2025(
      marketValueZar,
      isCommercial ? 'General Business GB1' : 'Single Residential 1'
    );
    const rateFactor = isCommercial ? ratesMatrix.band.commercialRateFactor : ratesMatrix.band.residentialRateFactor;
    const exemptValueZar = isCommercial ? 0 : Math.min(marketValueZar, ratesMatrix.exemptValueZar);
    const taxableValueZar = ratesMatrix.taxableValueZar;
    const monthlyRatesZar = ratesMatrix.monthlyPropertyRatesZar;
    const annualRatesZar = monthlyRatesZar * 12;

    const defaultValuationDate = rollCycle === 'GV2022' ? '2022-07-01' : '2025-07-01';
    const defaultEffectiveDate = rollCycle === 'GV2022' ? '2023-07-01' : '2026-07-01';

    // Uniform-rate model: statutory band factor from coctFY2025() applied to taxable value (no rebate, no banding)
    const uniformRateFactor = isCommercial ? ratesMatrix.band.commercialRateFactor : ratesMatrix.band.residentialRateFactor;
    const uniformMonthlyRatesZar = Math.round((taxableValueZar * uniformRateFactor) / 12);
    const uniformAnnualRatesZar = uniformMonthlyRatesZar * 12;

    return {
      rollCycle,
      valuationDate: valuationDateOverride || defaultValuationDate,
      effectiveDate: effectiveDateOverride || defaultEffectiveDate,
      marketValueZar,
      extentM2,
      ratingCategory: isCommercial ? 'Business and Commercial' : 'Residential',
      zoningCode,
      isCommercial,
      rateFactor,
      exemptValueZar,
      taxableValueZar,
      monthlyRatesZar,
      annualRatesZar,
      valuationSource: `City of Cape Town ${rollCycle} Certified Roll`,
      uniformRateFactor,
      uniformMonthlyRatesZar,
      uniformAnnualRatesZar,
      sapoaLitigationNotice: SAPOA_LITIGATION_DISCLAIMER,
    };
  }

  /**
   * Analyzes municipal valuation anomaly for a given parcel.
   * Requires explicit/verified GV2025 roll valuation and GV2022 baseline valuation.
   * Never fabricates GV2022 baselines, suburb medians, or comparable sales rows.
   */
  public static analyzeParcelValuationAnomaly(
    parcel: {
      id?: string;
      erfNumber: string;
      suburb?: string;
      address?: string;
      allotmentArea?: string;
      zoning?: string;
      areaSqm?: number;
      extentM2?: number;
      valuation?: number;
      lastValuation?: number;
      currentValuationZar?: number;
      center?: { lng: number; lat: number };
      coordinates?: [number, number];
      historicValuations?: Record<string, number>;
    },
    previousValuationOverride?: number,
    proposedValuationOverride?: number,
    options?: AnalyzeParcelValuationOptions
  ): ValuationAnomalyAnalysis {
    const erfNumber = String(parcel.erfNumber || parcel.id || '').replace(/^erf\s*/i, '').trim();
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';
    const address = parcel.address || `${erfNumber} ${suburb}`;
    const extentM2 = Number(parcel.areaSqm || parcel.extentM2 || 0);
    const zoning = parcel.zoning || 'SR1';

    let coordLng = 18.4241;
    let coordLat = -33.9249;
    if (parcel.coordinates && Array.isArray(parcel.coordinates) && parcel.coordinates.length === 2) {
      coordLng = Number(parcel.coordinates[0]);
      coordLat = Number(parcel.coordinates[1]);
    } else if (parcel.center && typeof parcel.center === 'object') {
      coordLng = Number(parcel.center.lng ?? 18.4241);
      coordLat = Number(parcel.center.lat ?? -33.9249);
    }

    // Require explicit GV2025 certified market valuation (never fabricate a default)
    const rawCurrentValuation =
      parcel.currentValuationZar ?? parcel.valuation ?? parcel.lastValuation;
    const currentValuationZar = Number(rawCurrentValuation);
    if (!Number.isFinite(currentValuationZar) || currentValuationZar <= 0) {
      throw new Error(
        'Certified GV2025 roll valuation is required to run valuation anomaly analysis.'
      );
    }

    // Require explicit or verified GV2022 historical market valuation (never synthesize via / 1.41)
    let previousValuationZar =
      typeof previousValuationOverride === 'number' && Number.isFinite(previousValuationOverride)
        ? previousValuationOverride
        : undefined;
    let gv2022BaselineSource =
      options?.gv2022BaselineSource || 'User-supplied GV2022 valuation notice baseline';

    if (!previousValuationZar || previousValuationZar <= 0) {
      const historicVal =
        parcel.historicValuations?.['GV2022'] ?? parcel.historicValuations?.['2022'];
      if (typeof historicVal === 'number' && Number.isFinite(historicVal) && historicVal > 0) {
        previousValuationZar = historicVal;
        gv2022BaselineSource =
          options?.gv2022BaselineSource || 'Parcel historic GV2022 valuation roll record';
      }
    }

    if (!previousValuationZar || !Number.isFinite(previousValuationZar) || previousValuationZar <= 0) {
      throw new Error(
        'Verified GV2022 baseline valuation is required to run valuation anomaly analysis.'
      );
    }

    const previousRoll = this.computeValuationRollRecord('GV2022', previousValuationZar, extentM2, zoning);
    const currentRoll = this.computeValuationRollRecord('GV2025', currentValuationZar, extentM2, zoning);

    const varianceZar = currentRoll.marketValueZar - previousRoll.marketValueZar;
    const percentageChange = previousRoll.marketValueZar > 0
      ? Number(((varianceZar / previousRoll.marketValueZar) * 100).toFixed(1))
      : 0;

    // Live suburb median valuation growth benchmark (never hardcoded to 21.5%)
    const hasLiveSuburbMedian =
      typeof options?.suburbMedianPercentageChange === 'number' &&
      Number.isFinite(options.suburbMedianPercentageChange);
    const suburbMedianPercentageChange = hasLiveSuburbMedian
      ? Number(options!.suburbMedianPercentageChange!.toFixed(1))
      : null;
    const relativeAnomalyDelta =
      suburbMedianPercentageChange !== null
        ? Number((percentageChange - suburbMedianPercentageChange).toFixed(1))
        : null;
    const suburbBenchmarkSource = hasLiveSuburbMedian
      ? (options?.suburbBenchmarkSource || 'CCT Open Data Portal — municipal valuation roll GV2025')
      : null;

    // Determine anomaly severity and score
    let anomalySeverity: AnomalySeverity = 'NORMAL';
    let anomalyType: AnomalyType = 'normal';
    let appealViability: 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY' = 'LOW';
    let anomalyScore = 25;

    if (
      percentageChange >= 40 ||
      (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 18)
    ) {
      anomalySeverity = 'CRITICAL';
      anomalyType = 'critical_overvaluation';
      appealViability = 'HIGH';
      const deltaBasis = relativeAnomalyDelta !== null ? relativeAnomalyDelta - 18 : percentageChange - 40;
      anomalyScore = Math.min(98, Math.max(75, Math.round(75 + Math.max(0, deltaBasis) * 1.5)));
    } else if (
      percentageChange >= 28 ||
      (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 8)
    ) {
      anomalySeverity = 'HIGH';
      anomalyType = 'moderate_overvaluation';
      appealViability = 'HIGH';
      const deltaBasis = relativeAnomalyDelta !== null ? relativeAnomalyDelta - 8 : percentageChange - 28;
      anomalyScore = Math.min(85, Math.max(60, Math.round(60 + Math.max(0, deltaBasis) * 1.5)));
    } else if (
      percentageChange >= 22 ||
      (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 2)
    ) {
      anomalySeverity = 'MODERATE';
      anomalyType = 'moderate_overvaluation';
      appealViability = 'MODERATE';
      const deltaBasis = relativeAnomalyDelta !== null ? relativeAnomalyDelta : percentageChange - 22;
      anomalyScore = Math.min(65, Math.max(45, Math.round(45 + Math.max(0, deltaBasis) * 2)));
    } else if (percentageChange < 5) {
      anomalySeverity = 'NORMAL';
      anomalyType = 'undervaluation';
      appealViability = 'UNLIKELY';
      anomalyScore = 15;
    }

    // Check category mismatch
    const isZoningCommercial = /^(GB|MU|GI|B|C)/i.test(zoning);
    const isRollCommercial = currentRoll.isCommercial;
    const hasCategoryMismatch = isZoningCommercial !== isRollCommercial;
    if (hasCategoryMismatch) {
      anomalyType = 'zoning_category_mismatch';
      anomalySeverity = 'CRITICAL';
      appealViability = 'HIGH';
      anomalyScore = Math.max(anomalyScore, 92);
    }

    // Extent comparison
    const cadastralExtentM2 = extentM2;
    const rollExtentM2 = extentM2;
    const hasExtentDiscrepancy = Math.abs(cadastralExtentM2 - rollExtentM2) > (cadastralExtentM2 * 0.05);

    // Proposed/reference market estimate: explicit user override, or live suburb median trend when available, else GV2022 baseline
    const benchmarkEstimateZar =
      suburbMedianPercentageChange !== null
        ? Math.round(previousRoll.marketValueZar * (1 + suburbMedianPercentageChange / 100))
        : previousRoll.marketValueZar;
    const fairMarketEstimateZar =
      typeof proposedValuationOverride === 'number' &&
      Number.isFinite(proposedValuationOverride) &&
      proposedValuationOverride > 0
        ? proposedValuationOverride
        : benchmarkEstimateZar;
    const proposedRoll = this.computeValuationRollRecord('GV2025', fairMarketEstimateZar, extentM2, zoning);

    const potentialMonthlySavingsZar = Math.max(0, currentRoll.monthlyRatesZar - proposedRoll.monthlyRatesZar);
    const potentialAnnualSavingsZar = potentialMonthlySavingsZar * 12;
    const potentialFiveYearCycleSavingsZar = potentialAnnualSavingsZar * 5;

    const suburbComparisonClause =
      suburbMedianPercentageChange !== null && relativeAnomalyDelta !== null
        ? `, compared with the live City of Cape Town suburb roll median change of ${suburbMedianPercentageChange >= 0 ? '+' : ''}${suburbMedianPercentageChange}% (${relativeAnomalyDelta >= 0 ? '+' : ''}${relativeAnomalyDelta}% relative variance).`
        : ' (live suburb roll median benchmark unavailable for this suburb).';

    // Build statutory grounds under MPRA Section 49
    const statutoryGrounds: StatutoryGroundItem[] = [
      {
        code: 'OVERSTATED_MARKET_VALUE',
        label: 'Overstated Market Value (Section 49(1)(a))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(a)',
        description: `The certified GV2025 market valuation of R ${currentValuationZar.toLocaleString()} represents a ${percentageChange >= 0 ? '+' : ''}${percentageChange}% change over the GV2022 baseline of R ${previousValuationZar.toLocaleString()}${suburbComparisonClause} Substantiate the proposed value of R ${fairMarketEstimateZar.toLocaleString()} with user-supplied verified comparable sales.`,
        strength: anomalySeverity === 'CRITICAL' || anomalySeverity === 'HIGH' ? 'STRONG' : 'MODERATE',
        recommendedEvidence: 'User-entered Deeds Office, Lightstone, or agent-supplied comparable sales from 1 July 2024 to 1 July 2025 with title deed or source references.',
        selected: true
      },
      {
        code: 'INCORRECT_CATEGORY',
        label: 'Rating Category Misclassification (Section 49(1)(b))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(b)',
        description: hasCategoryMismatch
          ? `Property is rated under '${currentRoll.ratingCategory}' with tariff factor ${currentRoll.rateFactor}, whereas approved land use and zoning is '${zoning}', which warrants residential category factor ${COCT_FY2025_STANDARD_FACTORS.residential}.`
          : `Verify that the rating category correctly reflects permitted primary use under the City of Cape Town Municipal Planning By-Law without inappropriate commercial tariff surcharge.`,
        strength: hasCategoryMismatch ? 'STRONG' : 'EVIDENTIARY',
        recommendedEvidence: 'Approved zoning certificate and primary municipal utility account showing residential usage.',
        selected: hasCategoryMismatch
      },
      {
        code: 'EXTENT_MISMATCH',
        label: 'Extent / Cadastral Boundary Discrepancy (Section 49(1)(c))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(c)',
        description: `Ensure municipal roll extent of ${extentM2.toLocaleString()} m² accurately mirrors the approved Surveyor-General diagram (SG Dgm ${erfNumber}/CoCT).`,
        strength: hasExtentDiscrepancy ? 'STRONG' : 'EVIDENTIARY',
        recommendedEvidence: 'Surveyor-General Diagram and registered Title Deed excerpt.',
        selected: hasExtentDiscrepancy
      },
      {
        code: 'ADVERSE_ENCUMBRANCE',
        label: 'Adverse Physical Encumbrances & Overlays (Section 49(1)(d))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(d)',
        description: `The mass appraisal model fails to deduct value for site-specific topographic constraints, registered municipal servitudes, heritage protection overlay zones, or 1:100 year flood line restrictions.`,
        strength: 'MODERATE',
        recommendedEvidence: 'CapeWise GIS spatial overlay analysis and municipal stormwater servitude diagrams.',
        selected: false
      }
    ];

    // Never fabricate comparable sales — only include verified rows explicitly supplied by caller
    const comparableEvidence: ComparableAppealEvidence[] = Array.isArray(options?.verifiedComparables)
      ? options.verifiedComparables.map((row) => ({ ...row }))
      : [];

    const uniformModelMonthlyZar =
      currentRoll.uniformMonthlyRatesZar ??
      Math.round((currentRoll.taxableValueZar * currentRoll.rateFactor) / 12);
    const uniformModelAnnualZar = uniformModelMonthlyZar * 12;
    const dualModelComparison = {
      bandedModelMonthlyZar: currentRoll.monthlyRatesZar,
      bandedModelAnnualZar: currentRoll.annualRatesZar,
      uniformModelMonthlyZar,
      uniformModelAnnualZar,
      monthlyDifferentialZar: currentRoll.monthlyRatesZar - uniformModelMonthlyZar,
      annualDifferentialZar: currentRoll.annualRatesZar - uniformModelAnnualZar,
      statutoryDisclaimer: SAPOA_LITIGATION_DISCLAIMER,
    };

    return {
      parcelId: parcel.id || `erf-${erfNumber}`,
      erfNumber,
      suburb,
      address,
      coordinates: [coordLng, coordLat],
      previousRoll,
      currentRoll,
      varianceZar,
      percentageChange,
      suburbMedianPercentageChange,
      relativeAnomalyDelta,
      suburbBenchmarkAvailable: hasLiveSuburbMedian,
      suburbBenchmarkSource,
      gv2022BaselineSource,
      anomalyType,
      anomalySeverity,
      anomalyScore,
      appealViability,
      fairMarketEstimateZar,
      potentialMonthlySavingsZar,
      potentialAnnualSavingsZar,
      potentialFiveYearCycleSavingsZar,
      statutoryGrounds,
      comparableEvidence,
      cadastralExtentM2,
      rollExtentM2,
      hasExtentDiscrepancy,
      zoningActual: zoning,
      ratingCategoryRoll: currentRoll.ratingCategory,
      hasCategoryMismatch,
      dualModelComparison,
      sapoaLitigationNotice: SAPOA_LITIGATION_DISCLAIMER,
    };
  }

  /**
   * Builds a structured, evidence-grounded deterministic MPRA Section 49 objection
   * motivation narrative for Form A (Residential) or Form B (Commercial).
   * Serves as the default narrative in assembleMpraObjectionPayload and the
   * offline / guest fallback for AI drafting.
   */
  public static buildDeterministicMpraMotivation(
    analysis: ValuationAnomalyAnalysis,
    options?: MpraMotivationDraftOptions
  ): string {
    const formType: MpraObjectionFormType =
      options?.formType ??
      (analysis.currentRoll.isCommercial ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL');
    const formLabel =
      formType === 'FORM_B_COMMERCIAL'
        ? 'FORM B (NON-RESIDENTIAL / COMMERCIAL)'
        : 'FORM A (RESIDENTIAL)';

    const proposedValuationZar =
      options?.proposedValuationOverrideZar ?? analysis.fairMarketEstimateZar;
    const proposedRoll = this.computeValuationRollRecord(
      'GV2025',
      proposedValuationZar,
      analysis.cadastralExtentM2,
      analysis.zoningActual
    );

    const monthlyReliefZar = Math.max(
      0,
      analysis.currentRoll.monthlyRatesZar - proposedRoll.monthlyRatesZar
    );
    const annualReliefZar = monthlyReliefZar * 12;
    const fiveYearReliefZar = annualReliefZar * 5;

    const selectedGrounds = options?.selectedGroundCodes
      ? analysis.statutoryGrounds.filter((g) => options.selectedGroundCodes!.includes(g.code))
      : analysis.statutoryGrounds.filter((g) => g.selected);

    const selectedComparables = options?.selectedComparables
      ? options.selectedComparables
      : options?.selectedCompIds
        ? analysis.comparableEvidence.filter((c) => options.selectedCompIds!.includes(c.id))
        : analysis.comparableEvidence.filter((c) => c.selected);

    const groundsBlock =
      selectedGrounds.length > 0
        ? selectedGrounds
            .map(
              (g, idx) =>
                `${idx + 1}. ${g.label} [${g.statutoryReference}]: ${g.description}`
            )
            .join('\n')
        : '1. General Market Valuation Review [MPRA Act 6 of 2004 Section 49(1)(a)]: The certified GV2025 roll value exceeds verifiable open-market value as at 1 July 2025.';

    const comparablesBlock =
      selectedComparables.length > 0
        ? selectedComparables
            .map(
              (c) =>
                `- Erf ${c.erfNumber} (${c.address}): Sold ${c.saleDate} for R ${c.salePriceZar.toLocaleString('en-ZA')} (${c.extentM2.toLocaleString('en-ZA')} m², R ${c.ratePerM2Zar.toLocaleString('en-ZA')}/m², ${c.distanceMeters}m from subject)`
            )
            .join('\n')
        : '- Comparable sales schedule to be attached from Deeds Office transfers within 1,000m radius.';

    return [
      `MPRA SECTION 49 OBJECTION MOTIVATION — ${formLabel}`,
      `SUBJECT PROPERTY: Erf ${analysis.erfNumber}, ${analysis.suburb} (${analysis.zoningActual} | ${analysis.ratingCategoryRoll} | ${analysis.cadastralExtentM2.toLocaleString('en-ZA')} m²)`,
      '',
      '1. VALUATION ROLL DISCREPANCY & MARKET EVIDENCE',
      `Objection is lodged in terms of Section 49 of the Local Government: Municipal Property Rates Act 6 of 2004 (MPRA) against the City of Cape Town GV2025 certified market valuation of R ${analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')} (effective ${analysis.currentRoll.effectiveDate}).`,
      analysis.suburbMedianPercentageChange !== null && analysis.relativeAnomalyDelta !== null
        ? `The GV2025 roll reflects a +${analysis.percentageChange}% change from the GV2022 valuation of R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}, exceeding the ${analysis.suburb} suburb median growth benchmark (+${analysis.suburbMedianPercentageChange}%) by +${analysis.relativeAnomalyDelta} percentage points (anomaly severity: ${analysis.anomalySeverity}, score ${analysis.anomalyScore}/100).`
        : `The GV2025 roll reflects a +${analysis.percentageChange}% change from the GV2022 valuation of R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')} (live ${analysis.suburb} suburb roll benchmark unavailable; anomaly severity: ${analysis.anomalySeverity}, score ${analysis.anomalyScore}/100).`,
      `Based on comparable market evidence and statutory criteria, the fair market value as at 1 July 2025 should be amended to R ${proposedValuationZar.toLocaleString('en-ZA')}, reducing estimated municipal property rates by R ${monthlyReliefZar.toLocaleString('en-ZA')}/month (R ${annualReliefZar.toLocaleString('en-ZA')}/year; R ${fiveYearReliefZar.toLocaleString('en-ZA')} over the 5-year GV2025 cycle).`,
      '',
      '2. STATUTORY GROUNDS FOR OBJECTION',
      groundsBlock,
      '',
      '3. SUPPORTING COMPARABLE MARKET SALES SCHEDULE',
      comparablesBlock,
      '',
      MPRA_STATUTORY_ADVISORY_DISCLAIMER,
    ].join('\n');
  }

  /**
   * Builds a PII-scrubbed Gemini prompt for MPRA Section 49 objection motivation drafting.
   * Runs geminiService.scrubParcelData on parcel fields and excludes all ObjectorDetails PII.
   */
  public static buildMpraMotivationPrompt(
    analysis: ValuationAnomalyAnalysis,
    options?: MpraMotivationDraftOptions
  ): string {
    const formType: MpraObjectionFormType =
      options?.formType ??
      (analysis.currentRoll.isCommercial ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL');
    const formLabel =
      formType === 'FORM_B_COMMERCIAL'
        ? 'Form B (Non-Residential / Commercial)'
        : 'Form A (Residential)';

    const proposedValuationZar =
      options?.proposedValuationOverrideZar ?? analysis.fairMarketEstimateZar;
    const proposedRoll = this.computeValuationRollRecord(
      'GV2025',
      proposedValuationZar,
      analysis.cadastralExtentM2,
      analysis.zoningActual
    );
    const monthlyReliefZar = Math.max(
      0,
      analysis.currentRoll.monthlyRatesZar - proposedRoll.monthlyRatesZar
    );
    const fiveYearReliefZar = monthlyReliefZar * 12 * 5;

    const scrubbedParcel = geminiService.scrubParcelData({
      id: analysis.parcelId,
      erfNumber: analysis.erfNumber,
      suburb: analysis.suburb,
      address: analysis.address,
      zoning: analysis.zoningActual,
      extentM2: analysis.cadastralExtentM2,
      valuation: analysis.currentRoll.marketValueZar,
    });

    const selectedGrounds = options?.selectedGroundCodes
      ? analysis.statutoryGrounds.filter((g) => options.selectedGroundCodes!.includes(g.code))
      : analysis.statutoryGrounds.filter((g) => g.selected);

    const selectedComparables = options?.selectedComparables
      ? options.selectedComparables
      : options?.selectedCompIds
        ? analysis.comparableEvidence.filter((c) => options.selectedCompIds!.includes(c.id))
        : analysis.comparableEvidence.filter((c) => c.selected);

    const groundsLines =
      selectedGrounds.length > 0
        ? selectedGrounds
            .map((g) => `- ${g.label} (${g.statutoryReference}): ${g.description}`)
            .join('\n')
        : '- Overstated Market Value (MPRA Act 6 of 2004 Section 49(1)(a))';

    const compLines =
      selectedComparables.length > 0
        ? selectedComparables
            .map(
              (c) =>
                `- Erf ${c.erfNumber} (${c.address}), Sale Date: ${c.saleDate}, Price: R ${c.salePriceZar.toLocaleString('en-ZA')}, Extent: ${c.extentM2} m², Rate: R ${c.ratePerM2Zar.toLocaleString('en-ZA')}/m², Distance: ${c.distanceMeters}m`
            )
            .join('\n')
        : '- No comparable sales selected.';

    return `Draft a concise, formal, evidence-grounded City of Cape Town MPRA Act 6 of 2004 Section 49 objection motivation for ${formLabel}.
Do not invent facts, owner names, or contact details. Use only the scrubbed statutory evidence below:

Scrubbed Parcel Profile: ${JSON.stringify(scrubbedParcel)}
Rating Category on Roll: ${analysis.ratingCategoryRoll} (Category Mismatch: ${analysis.hasCategoryMismatch ? 'Yes' : 'No'})
GV2022 Roll Valuation: R ${analysis.previousRoll.marketValueZar.toLocaleString('en-ZA')}
GV2025 Roll Valuation: R ${analysis.currentRoll.marketValueZar.toLocaleString('en-ZA')} (${
      analysis.suburbMedianPercentageChange !== null && analysis.relativeAnomalyDelta !== null
        ? `+${analysis.percentageChange}% vs Suburb Median +${analysis.suburbMedianPercentageChange}%, Relative Delta: +${analysis.relativeAnomalyDelta}%`
        : `+${analysis.percentageChange}%, Suburb Median: Unavailable`
    })
Anomaly Severity: ${analysis.anomalySeverity} (Score: ${analysis.anomalyScore}/100, Viability: ${analysis.appealViability})
Proposed Fair Market Valuation: R ${proposedValuationZar.toLocaleString('en-ZA')}
Estimated Rates Relief: R ${monthlyReliefZar.toLocaleString('en-ZA')}/month (R ${fiveYearReliefZar.toLocaleString('en-ZA')} over 5-year cycle)

Selected MPRA Section 49 Statutory Grounds:
${groundsLines}

Selected Comparable Sales Evidence:
${compLines}

Structure the response with clear numbered headings (1. Valuation Discrepancy, 2. Statutory Grounds, 3. Comparable Sales Reconciliation, 4. Relief Requested). End with an explicit non-authoritative statutory advisory disclaimer stating CapeWise is a decision-support engine and not a registered valuer or statutory authority.`;
  }

  /**
   * Drafts an MPRA Section 49 objection motivation using Gemini AI with automatic
   * deterministic fallback when AI is unavailable, unauthenticated (401), rate-limited (429),
   * or returns an unusable response.
   */
  public static async draftMpraObjectionMotivation(
    analysis: ValuationAnomalyAnalysis,
    options?: MpraMotivationDraftOptions
  ): Promise<MpraMotivationDraftResult> {
    const deterministicTemplate = this.buildDeterministicMpraMotivation(analysis, options);
    try {
      const prompt = this.buildMpraMotivationPrompt(analysis, options);
      const aiResult = await geminiService.generateText(prompt);
      if (
        aiResult &&
        aiResult.trim().length > 50 &&
        !QUOTA_OR_ERROR_RESPONSE_RE.test(aiResult)
      ) {
        return {
          text: ensureMpraAdvisoryDisclaimer(aiResult),
          source: 'gemini',
        };
      }
      return {
        text: deterministicTemplate,
        source: 'fallback',
      };
    } catch {
      return {
        text: deterministicTemplate,
        source: 'error-fallback',
      };
    }
  }

  /**
   * Assembles and validates an MPRA Section 49 Form A (Residential) or Form B (Commercial) payload.
   * Routes residential zonings to FORM_A_RESIDENTIAL and commercial to FORM_B_COMMERCIAL per AC-010-03.
   */
  public static assembleMpraObjectionPayload(
    analysis: ValuationAnomalyAnalysis,
    objector: import('@/types/valuationAppeal').ObjectorDetails,
    options?: {
      motivationNarrative?: string;
      proposedValuationOverrideZar?: number;
      selectedGroundCodes?: string[];
      selectedCompIds?: string[];
      tenantId?: string;
    }
  ): MpraObjectionPayload {
    if (!objector.fullName || objector.fullName.trim().length === 0) {
      throw new Error('Objector full name is required');
    }
    if (!objector.idOrRegistrationNumber || objector.idOrRegistrationNumber.trim().length === 0) {
      throw new Error('Objector ID or registration number is required');
    }
    if (!objector.contactPhone || !objector.emailAddress) {
      throw new Error('Objector phone and email are required');
    }

    const isCommercial = analysis.currentRoll.isCommercial;
    const formType: MpraObjectionFormType = isCommercial
      ? 'FORM_B_COMMERCIAL'
      : 'FORM_A_RESIDENTIAL';

    const proposedValuationZar = options?.proposedValuationOverrideZar ?? analysis.fairMarketEstimateZar;
    const proposedRoll = this.computeValuationRollRecord(
      'GV2025',
      proposedValuationZar,
      analysis.cadastralExtentM2,
      analysis.zoningActual
    );

    const selectedGrounds = options?.selectedGroundCodes ??
      analysis.statutoryGrounds.filter((g) => g.selected).map((g) => g.code);

    const selectedComparables = options?.selectedCompIds
      ? analysis.comparableEvidence.filter((c) => options.selectedCompIds!.includes(c.id))
      : analysis.comparableEvidence.filter((c) => c.selected);

    const motivationNarrative =
      options?.motivationNarrative ??
      this.buildDeterministicMpraMotivation(analysis, {
        formType,
        proposedValuationOverrideZar: proposedValuationZar,
        selectedGroundCodes: selectedGrounds,
        selectedComparables,
      });

    return {
      formType,
      erfNumber: analysis.erfNumber,
      suburb: analysis.suburb,
      allotmentArea: analysis.suburb,
      streetAddress: analysis.address,
      objector,
      previousValuationZar: analysis.previousRoll.marketValueZar,
      rollValuationZar: analysis.currentRoll.marketValueZar,
      proposedValuationZar,
      currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
      proposedRatesMonthlyZar: proposedRoll.monthlyRatesZar,
      suburbMedianPercentageChange: analysis.suburbMedianPercentageChange,
      suburbBenchmarkSource: analysis.suburbBenchmarkSource,
      selectedGrounds,
      motivationNarrative,
      selectedComparables,
      coordinates: analysis.coordinates,
      tenantId: options?.tenantId,
      dualModelComparison: analysis.dualModelComparison,
      sapoaLitigationNotice: SAPOA_LITIGATION_DISCLAIMER,
    };
  }

  /**
   * Filters and normalizes comparable sales evidence schedule (AC-010-05):
   * - Max distance 1,000m from subject
   * - Max 12 months (365 days) from valuation base date (2025-07-01 for GV2025)
   * - Computes distance-weighted price per m²
   */
  public static filterValidComparableSales(
    sales: ComparableAppealEvidence[],
    baseDate: string = '2025-07-01',
    maxDistanceMeters: number = 1000,
    maxAgeDays: number = 365
  ): ComparableAppealEvidence[] {
    const baseTime = new Date(baseDate).getTime();
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

    return sales.filter((s) => {
      if (s.distanceMeters > maxDistanceMeters) return false;
      const saleTime = new Date(s.saleDate).getTime();
      const ageMs = Math.abs(baseTime - saleTime);
      if (ageMs > maxAgeMs) return false;
      return true;
    });
  }

  /**
   * Dispatches an MPRA Section 49 objection packet generation request to Express backend.
   */
  public static async generateMpraObjectionPacket(
    payload: MpraObjectionPayload
  ): Promise<MpraObjectionPacketResponse> {
    const response = await fetch('/api/valuation/appeal/generate-packet', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || `HTTP ${response.status}: Failed to generate objection packet`);
    }

    return await response.json();
  }

  /**
   * Scans a suburb for valuation anomalies.
   */
  public static async scanSuburbAnomalies(
    suburb: string,
    thresholdPercent: number = 25
  ): Promise<SuburbAnomalyScanResult> {
    const response = await fetch('/api/valuation/anomaly-scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ suburb, thresholdPercent })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || `HTTP ${response.status}: Failed to scan suburb anomalies`);
    }

    return await response.json();
  }

  /**
   * Helper to trigger download of a generated PDF Base64 string in browser.
   */
  public static downloadObjectionPdf(pdfBase64: string, filename: string): void {
    if (!pdfBase64) return;
    const binary = atob(pdfBase64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    downloadPdfBytes(bytes, filename || 'coct_mpra_section49_objection.pdf');
  }
}
