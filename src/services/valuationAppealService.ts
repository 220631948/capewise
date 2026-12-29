/**
 * ============================================================
 * FILE: src/services/valuationAppealService.ts
 * PURPOSE:
 *   Evidence-backed domain service for City of Cape Town statutory municipal
 *   valuation roll analysis, overvaluation anomaly detection, and MPRA
 *   Section 49 / Section 54 (VAB) objection and appeal dossier preparation.
 *
 * RESPONSIBILITIES:
 *   - Delegate all banded FY2025 and post-SAPOA FY2026/27 municipal property
 *     rates exclusively to coctFY2025() and computeCoctRates() in
 *     src/services/municipalRatesService.ts
 *   - Benchmark parcel valuation changes against live CoCT GV2022 vs GV2025
 *     suburb roll data (cct-valuations-2022-2025) via suburbRegistryService
 *   - Require explicit GV2022 baseline provenance before computing variance or
 *     anomaly scores (fail-closed; never synthesize baselines)
 *   - Compute date-adjusted R/m² peer metrics from verified user-supplied
 *     comparable sales (never fabricate comparables)
 *   - Dispatch MPRA objection / VAB appeal packet requests to Express backend
 *   - Trigger client-side PDF downloads via HTML5 Blob APIs
 *
 * ARCHITECTURE ROLE:
 *   Coordinates between municipalRatesService, valuationComparablesService,
 *   suburbRegistryService (/api/suburbs), ValuationAppealsPage,
 *   ValuationAppealStudioDrawer, and /api/valuation/* backend endpoints.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealService class
 *   - computeValuationRollRecord (coctFY2025 + computeCoctRates dual-model)
 *   - fetchSuburbBenchmark (live CoCT GV2022/GV2025 suburb benchmark lookup)
 *   - analyzeParcelValuationAnomaly (fail-closed anomaly & savings analysis)
 *   - assembleMpraObjectionPayload (Form A / Form B + Section 49 / 54 / 78)
 *   - filterValidComparableSales (distance & age window filter)
 *   - generateMpraObjectionPacket, scanSuburbAnomalies, downloadObjectionPdf
 *
 * DEPENDENCIES:
 *   - @/services/municipalRatesService (coctFY2025, computeCoctRates, COCT_FY2025_STANDARD_FACTORS)
 *   - @/services/valuationComparablesService (date-adjusted R/m² & peer metrics)
 *   - @/services/suburbRegistryService (matchSuburbFromList)
 *   - @/types/valuationAppeal, @/types/suburb
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Removed synthetic GV2022 baseline synthesis (/ 1.41),
 *     hardcoded 21.5% suburb median, and fabricated comparable sales. Wired
 *     live CoCT suburb benchmarks and exclusive municipalRatesService delegation.
 *
 * AI AGENT NOTES:
 *   - Never synthesize GV2022 baselines, suburb medians, or comparable sales.
 *   - Never import @turf/* or SpatialComputationService here; delegate all
 *     rates math to municipalRatesService.ts.
 * ============================================================
 */

import {
  COCT_FY2025_STANDARD_FACTORS,
  coctFY2025,
  computeCoctRates,
} from '@/services/municipalRatesService';
import {
  GV2025_VALUATION_DATE,
  MAX_SELECTED_COMPARABLES,
  computeComparablePeerMetrics,
  computeDateAdjustedComparable,
  deriveAnnualizedSuburbTrendPct,
} from '@/services/valuationComparablesService';
import { matchSuburbFromList } from '@/services/suburbRegistryService';
import { downloadPdfBytes } from '@/utils/blobDownload';
import type { SuburbListItem } from '@/types/suburb';
import type {
  ValuationRollCycle,
  ValuationRollRecord,
  ValuationBaselineProvenance,
  SuburbValuationBenchmark,
  ValuationAnomalyAnalysis,
  AnomalySeverity,
  AnomalyType,
  StatutoryGroundItem,
  ComparableAppealEvidence,
  GisEncumbranceHit,
  MpraAppealPacketStage,
  MpraObjectionFormType,
  MpraObjectionPayload,
  MpraObjectionPacketResponse,
  ObjectorDetails,
  SuburbAnomalyScanResult,
} from '@/types/valuationAppeal';

export const SAPOA_LITIGATION_DISCLAIMER =
  'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

export interface AnalyzeValuationAnomalyOptions {
  previousValuationProvenance?: ValuationBaselineProvenance;
  suburbBenchmark?: SuburbValuationBenchmark | null;
  verifiedComparables?: ComparableAppealEvidence[];
  encumbranceHits?: GisEncumbranceHit[];
  rollExtentM2?: number;
}

export function buildSuburbBenchmarkFromItem(
  item: SuburbListItem
): SuburbValuationBenchmark {
  const gv2025MedianZar = item.medianValueZar;
  let gv2022MedianZar = item.gv2022MedianValueZar ?? null;
  if (
    gv2022MedianZar === null &&
    gv2025MedianZar !== null &&
    item.valueChangePct !== null &&
    item.valueChangePct > -99
  ) {
    gv2022MedianZar = Math.round(gv2025MedianZar / (1 + item.valueChangePct / 100));
  }

  return {
    suburb: item.suburb,
    gv2022MedianZar,
    gv2025MedianZar,
    medianLandExtentM2: item.medianLandExtentM2 ?? null,
    zarPerSqm: item.zarPerSqm,
    propertyCount: item.propertyCount,
    valueChangePct: item.valueChangePct,
    provenanceBadge: item.provenanceBadge,
    datasetId: 'cct-valuations-2022-2025',
  };
}

export class ValuationAppealService {
  /**
   * Computes statutory CoCT property rates by delegating exclusively to:
   * - coctFY2025() for promulgated FY2025 sliding-tier rates (R300k residential exemption + band rebate)
   * - computeCoctRates() for post-SAPOA FY2026/27 uniform rates
   * Never reintroduce local rate factors here.
   */
  public static computeValuationRollRecord(
    rollCycle: ValuationRollCycle,
    marketValueZar: number,
    extentM2: number,
    zoningCode: string = 'SR1',
    valuationDateOverride?: string,
    effectiveDateOverride?: string,
    valuationSourceOverride?: string
  ): ValuationRollRecord {
    const isCommercial = /^(GB|MU|GI|B|C|IN)/i.test(zoningCode.trim());
    const ratesMatrix = coctFY2025(
      marketValueZar,
      isCommercial ? 'General Business GB1' : 'Single Residential 1'
    );
    const rateFactor = isCommercial
      ? ratesMatrix.band.commercialRateFactor
      : ratesMatrix.band.residentialRateFactor;
    const exemptValueZar = isCommercial ? 0 : Math.min(marketValueZar, ratesMatrix.exemptValueZar);
    const taxableValueZar = ratesMatrix.taxableValueZar;
    const monthlyRatesZar = ratesMatrix.monthlyPropertyRatesZar;
    const annualRatesZar = monthlyRatesZar * 12;

    const defaultValuationDate = rollCycle === 'GV2022' ? '2022-07-01' : GV2025_VALUATION_DATE;
    const defaultEffectiveDate = rollCycle === 'GV2022' ? '2023-07-01' : '2026-07-01';

    // Post-SAPOA FY2026/27 uniform-rate model delegated exclusively to computeCoctRates()
    const postSapoa = computeCoctRates({
      marketValueZar,
      category: isCommercial ? 'commercial' : 'residential',
      includeFixedUtilities: false,
    });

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
      valuationSource: valuationSourceOverride || `City of Cape Town ${rollCycle} Certified Roll`,
      uniformRateFactor: postSapoa.rateFactor,
      uniformExemptValueZar: postSapoa.exemptValueZar,
      uniformTaxableValueZar: postSapoa.rateableValueZar,
      uniformMonthlyRatesZar: postSapoa.monthlyRatesZar,
      uniformAnnualRatesZar: postSapoa.annualRatesZar,
      sapoaLitigationNotice: SAPOA_LITIGATION_DISCLAIMER,
    };
  }

  /**
   * Fetches the live CoCT GV2022/GV2025 suburb benchmark from GET /api/suburbs
   * (backed by src/services/suburbRegistryService.ts -> cct-valuations-2022-2025).
   */
  public static async fetchSuburbBenchmark(
    suburb: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<SuburbValuationBenchmark | null> {
    if (!suburb || !suburb.trim()) return null;
    try {
      const response = await fetchImpl('/api/suburbs', {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      const payload = (await response.json()) as {
        suburbs?: SuburbListItem[];
        data?: SuburbListItem[];
      };
      const list = Array.isArray(payload.suburbs)
        ? payload.suburbs
        : Array.isArray(payload.data)
          ? payload.data
          : [];
      const matched = matchSuburbFromList(suburb, list);
      return matched ? buildSuburbBenchmarkFromItem(matched) : null;
    } catch {
      return null;
    }
  }

  /**
   * Analyzes municipal valuation anomaly for a given parcel.
   * Fail-closed statutory truth:
   * - Never synthesizes GV2022 baseline via division (e.g. / 1.41).
   * - Never hardcodes a 21.5% suburb median.
   * - Never fabricates comparable sales.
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
    options?: AnalyzeValuationAnomalyOptions
  ): ValuationAnomalyAnalysis {
    const erfNumber = String(parcel.erfNumber || parcel.id || '').replace(/^erf\s*/i, '').trim();
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';
    const address = parcel.address || (erfNumber ? `Erf ${erfNumber}, ${suburb}` : suburb);
    const extentM2 = Number(parcel.areaSqm || parcel.extentM2 || 0) > 0
      ? Number(parcel.areaSqm || parcel.extentM2)
      : 500;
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

    const rawCurrentValuation = Number(
      parcel.currentValuationZar ?? parcel.valuation ?? parcel.lastValuation ?? 0
    );
    const currentValuationZar = Number.isFinite(rawCurrentValuation) && rawCurrentValuation > 0
      ? Math.round(rawCurrentValuation)
      : 0;

    // Resolve GV2022 baseline with strict provenance (never synthesize currentValuationZar / 1.41)
    let previousValuationZar: number | null = null;
    let previousRollProvenance: ValuationBaselineProvenance = 'missing';

    if (
      previousValuationOverride !== undefined &&
      previousValuationOverride !== null &&
      Number.isFinite(Number(previousValuationOverride)) &&
      Number(previousValuationOverride) > 0
    ) {
      previousValuationZar = Math.round(Number(previousValuationOverride));
      previousRollProvenance = options?.previousValuationProvenance ?? 'user-entered-gv2022';
    } else {
      const historicRaw =
        parcel.historicValuations?.['2022'] ?? parcel.historicValuations?.['GV2022'];
      if (historicRaw !== undefined && Number.isFinite(Number(historicRaw)) && Number(historicRaw) > 0) {
        previousValuationZar = Math.round(Number(historicRaw));
        previousRollProvenance = options?.previousValuationProvenance ?? 'municipal-roll-verified';
      }
    }

    const previousRoll =
      previousValuationZar !== null
        ? this.computeValuationRollRecord(
            'GV2022',
            previousValuationZar,
            extentM2,
            zoning,
            undefined,
            undefined,
            previousRollProvenance === 'user-entered-gv2022'
              ? 'User-Entered GV2022 Roll Notice'
              : 'City of Cape Town GV2022 Certified Roll'
          )
        : null;

    const currentRoll = this.computeValuationRollRecord('GV2025', currentValuationZar, extentM2, zoning);

    const suburbBenchmark = options?.suburbBenchmark ?? null;
    const suburbMedianPercentageChange =
      suburbBenchmark &&
      suburbBenchmark.valueChangePct !== null &&
      Number.isFinite(suburbBenchmark.valueChangePct)
        ? Number(suburbBenchmark.valueChangePct.toFixed(1))
        : null;

    const annualTrendPct = deriveAnnualizedSuburbTrendPct(suburbMedianPercentageChange);

    // Date-adjust ONLY user-supplied verified comparables (zero fabricated comps)
    const rawComparables = Array.isArray(options?.verifiedComparables)
      ? options!.verifiedComparables
      : [];
    const comparableEvidence = rawComparables.map((comp) =>
      computeDateAdjustedComparable(
        comp,
        currentValuationZar,
        extentM2,
        annualTrendPct,
        GV2025_VALUATION_DATE
      )
    );
    const peerMetrics = computeComparablePeerMetrics(
      comparableEvidence,
      currentValuationZar,
      extentM2,
      annualTrendPct,
      GV2025_VALUATION_DATE
    );

    const encumbranceHits = Array.isArray(options?.encumbranceHits)
      ? options!.encumbranceHits
      : [];

    // Variance & anomaly score computed ONLY when verified or user-entered GV2022 baseline exists
    const baselineStatus: 'READY' | 'MISSING_GV2022_BASELINE' =
      previousRoll !== null ? 'READY' : 'MISSING_GV2022_BASELINE';

    const varianceZar =
      previousRoll !== null ? currentRoll.marketValueZar - previousRoll.marketValueZar : null;
    const percentageChange =
      previousRoll !== null && previousRoll.marketValueZar > 0
        ? Number(((varianceZar! / previousRoll.marketValueZar) * 100).toFixed(1))
        : null;
    const relativeAnomalyDelta =
      percentageChange !== null && suburbMedianPercentageChange !== null
        ? Number((percentageChange - suburbMedianPercentageChange).toFixed(1))
        : null;

    let anomalySeverity: AnomalySeverity = 'NORMAL';
    let anomalyType: AnomalyType = baselineStatus === 'READY' ? 'normal' : 'baseline_missing';
    let appealViability: 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY' | 'PENDING_BASELINE' =
      baselineStatus === 'READY' ? 'LOW' : 'PENDING_BASELINE';
    let anomalyScore: number | null = null;

    if (percentageChange !== null) {
      anomalyScore = 25;
      const deltaForScoring = relativeAnomalyDelta ?? 0;

      if (percentageChange >= 40 || (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 18)) {
        anomalySeverity = 'CRITICAL';
        anomalyType = 'critical_overvaluation';
        appealViability = 'HIGH';
        anomalyScore = Math.min(98, Math.max(75, Math.round(75 + Math.max(0, deltaForScoring - 18) * 1.5)));
      } else if (percentageChange >= 28 || (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 8)) {
        anomalySeverity = 'HIGH';
        anomalyType = 'moderate_overvaluation';
        appealViability = 'HIGH';
        anomalyScore = Math.min(85, Math.max(60, Math.round(60 + Math.max(0, deltaForScoring - 8) * 1.5)));
      } else if (percentageChange >= 22 || (relativeAnomalyDelta !== null && relativeAnomalyDelta >= 2)) {
        anomalySeverity = 'MODERATE';
        anomalyType = 'moderate_overvaluation';
        appealViability = 'MODERATE';
        anomalyScore = Math.min(65, Math.max(45, Math.round(45 + Math.max(0, deltaForScoring) * 2)));
      } else if (percentageChange < 5) {
        anomalySeverity = 'NORMAL';
        anomalyType = 'undervaluation';
        appealViability = 'UNLIKELY';
        anomalyScore = 15;
      }
    }

    // Check category mismatch
    const isZoningCommercial = /^(GB|MU|GI|B|C|IN)/i.test(zoning.trim());
    const isRollCommercial = currentRoll.isCommercial;
    const hasCategoryMismatch = isZoningCommercial !== isRollCommercial;
    if (hasCategoryMismatch) {
      anomalyType = 'zoning_category_mismatch';
      anomalySeverity = 'CRITICAL';
      appealViability = 'HIGH';
      anomalyScore = anomalyScore !== null ? Math.max(anomalyScore, 92) : 92;
    }

    // Extent comparison
    const cadastralExtentM2 = extentM2;
    const rollExtentM2 =
      options?.rollExtentM2 !== undefined && options.rollExtentM2 > 0
        ? options.rollExtentM2
        : extentM2;
    const hasExtentDiscrepancy =
      Math.abs(cadastralExtentM2 - rollExtentM2) > cadastralExtentM2 * 0.05;

    // Fair market estimate: explicit override -> peer median adjusted R/m² -> live suburb trend -> current roll (no synthetic discount)
    let fairMarketEstimateZar = currentRoll.marketValueZar;
    if (
      proposedValuationOverride !== undefined &&
      Number.isFinite(proposedValuationOverride) &&
      proposedValuationOverride > 0
    ) {
      fairMarketEstimateZar = Math.round(proposedValuationOverride);
    } else if (peerMetrics.impliedSubjectValueZar !== null && peerMetrics.impliedSubjectValueZar > 0) {
      fairMarketEstimateZar = peerMetrics.impliedSubjectValueZar;
    } else if (previousRoll !== null && suburbMedianPercentageChange !== null) {
      fairMarketEstimateZar = Math.round(
        previousRoll.marketValueZar * (1 + suburbMedianPercentageChange / 100)
      );
    }

    const proposedRoll = this.computeValuationRollRecord('GV2025', fairMarketEstimateZar, extentM2, zoning);

    // Banded FY2025 savings
    const potentialMonthlySavingsZar = Math.max(
      0,
      currentRoll.monthlyRatesZar - proposedRoll.monthlyRatesZar
    );
    const potentialAnnualSavingsZar = potentialMonthlySavingsZar * 12;
    const potentialFiveYearCycleSavingsZar = potentialAnnualSavingsZar * 5;

    // Post-SAPOA FY2026/27 uniform savings
    const currentUniformMonthly = currentRoll.uniformMonthlyRatesZar ?? 0;
    const proposedUniformMonthly = proposedRoll.uniformMonthlyRatesZar ?? 0;
    const potentialUniformMonthlySavingsZar = Math.max(
      0,
      currentUniformMonthly - proposedUniformMonthly
    );
    const potentialUniformAnnualSavingsZar = potentialUniformMonthlySavingsZar * 12;
    const potentialUniformFiveYearSavingsZar = potentialUniformAnnualSavingsZar * 5;

    const marketGroundDescription =
      previousRoll !== null && percentageChange !== null
        ? suburbMedianPercentageChange !== null && relativeAnomalyDelta !== null
          ? `The certified GV2025 market valuation of R ${currentValuationZar.toLocaleString()} represents a ${percentageChange >= 0 ? '+' : ''}${percentageChange}% change over the GV2022 baseline (R ${previousRoll.marketValueZar.toLocaleString()}), compared to the live ${suburbBenchmark?.suburb ?? suburb} suburb median trend of ${suburbMedianPercentageChange >= 0 ? '+' : ''}${suburbMedianPercentageChange}% (${relativeAnomalyDelta >= 0 ? '+' : ''}${relativeAnomalyDelta}% pts variance).`
          : `The certified GV2025 market valuation of R ${currentValuationZar.toLocaleString()} represents a ${percentageChange >= 0 ? '+' : ''}${percentageChange}% change over the GV2022 baseline (R ${previousRoll.marketValueZar.toLocaleString()}). Attach verified comparable transfers to substantiate fair market value as of 1 July 2025.`
        : `Enter the parcel's GV2022 roll valuation and attach verified comparable sales (Deeds Office or Lightstone CSV / manual entry) to substantiate an overstated market value claim under MPRA Section 49(1)(a).`;

    const encumbranceDescription =
      encumbranceHits.length > 0
        ? `Live City of Cape Town GIS screening identified ${encumbranceHits.length} mapped spatial encumbrance(s): ${encumbranceHits.map((h) => h.summary).join('; ')}.`
        : `Run the live City of Cape Town GIS overlay scan to check Heritage Protection Overlay Zones (HPOZ), wetlands, floodlines, and registered municipal servitudes.`;

    const statutoryGrounds: StatutoryGroundItem[] = [
      {
        code: 'OVERSTATED_MARKET_VALUE',
        label: 'Overstated Market Value (Section 49(1)(a))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(a)',
        description: marketGroundDescription,
        strength:
          comparableEvidence.some((c) => c.selected) &&
          (anomalySeverity === 'CRITICAL' || anomalySeverity === 'HIGH')
            ? 'STRONG'
            : 'MODERATE',
        recommendedEvidence:
          'Verified Deeds Office or Lightstone comparable transfer schedule within 12 months of 1 July 2025 (up to 12 comparables).',
        selected: true,
      },
      {
        code: 'INCORRECT_CATEGORY',
        label: 'Rating Category Misclassification (Section 49(1)(b))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(b)',
        description: hasCategoryMismatch
          ? `Property is rated under '${currentRoll.ratingCategory}' with tariff factor ${currentRoll.rateFactor}, whereas approved land use and zoning is '${zoning}', which warrants residential category factor ${COCT_FY2025_STANDARD_FACTORS.residential}.`
          : `Verify that the rating category correctly reflects permitted primary use under the City of Cape Town Municipal Planning By-Law without inappropriate commercial tariff surcharge.`,
        strength: hasCategoryMismatch ? 'STRONG' : 'EVIDENTIARY',
        recommendedEvidence:
          'Approved zoning certificate and primary municipal utility account showing actual use.',
        selected: hasCategoryMismatch,
      },
      {
        code: 'EXTENT_MISMATCH',
        label: 'Extent / Cadastral Boundary Discrepancy (Section 49(1)(c))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(c)',
        description: `Ensure municipal roll extent of ${rollExtentM2.toLocaleString()} m² accurately mirrors the approved Surveyor-General diagram (${cadastralExtentM2.toLocaleString()} m²).`,
        strength: hasExtentDiscrepancy ? 'STRONG' : 'EVIDENTIARY',
        recommendedEvidence: 'Surveyor-General Diagram and registered Title Deed excerpt.',
        selected: hasExtentDiscrepancy,
      },
      {
        code: 'ADVERSE_ENCUMBRANCE',
        label: 'Adverse Physical Encumbrances & Overlays (Section 49(1)(d))',
        statutoryReference: 'MPRA Act 6 of 2004 Section 49(1)(d)',
        description: encumbranceDescription,
        strength: encumbranceHits.length > 0 ? 'STRONG' : 'EVIDENTIARY',
        recommendedEvidence:
          'Live City of Cape Town GIS overlay screening hits (HPOZ, wetlands, floodlines, servitudes) and title deed endorsements.',
        selected: encumbranceHits.length > 0,
      },
    ];

    const uniformModelMonthlyZar = currentRoll.uniformMonthlyRatesZar ?? 0;
    const uniformModelAnnualZar = currentRoll.uniformAnnualRatesZar ?? uniformModelMonthlyZar * 12;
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
      parcelId: parcel.id || (erfNumber ? `erf-${erfNumber}` : 'parcel-unknown'),
      erfNumber,
      suburb,
      address,
      coordinates: [coordLng, coordLat],
      baselineStatus,
      previousRollProvenance,
      previousRoll,
      currentRoll,
      varianceZar,
      percentageChange,
      suburbMedianPercentageChange,
      suburbBenchmark,
      relativeAnomalyDelta,
      anomalyType,
      anomalySeverity,
      anomalyScore,
      appealViability,
      fairMarketEstimateZar,
      potentialMonthlySavingsZar,
      potentialAnnualSavingsZar,
      potentialFiveYearCycleSavingsZar,
      potentialUniformMonthlySavingsZar,
      potentialUniformAnnualSavingsZar,
      potentialUniformFiveYearSavingsZar,
      statutoryGrounds,
      comparableEvidence,
      peerMetrics,
      encumbranceHits,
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
   * Assembles and validates an MPRA Section 49 / Section 54 Form A (Residential)
   * or Form B (Commercial) payload.
   */
  public static assembleMpraObjectionPayload(
    analysis: ValuationAnomalyAnalysis,
    objector: ObjectorDetails,
    options?: {
      motivationNarrative?: string;
      proposedValuationOverrideZar?: number;
      selectedGroundCodes?: string[];
      selectedCompIds?: string[];
      appealStage?: MpraAppealPacketStage;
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

    const proposedValuationZar =
      options?.proposedValuationOverrideZar ?? analysis.fairMarketEstimateZar;
    const proposedRoll = this.computeValuationRollRecord(
      'GV2025',
      proposedValuationZar,
      analysis.cadastralExtentM2,
      analysis.zoningActual
    );

    const selectedGrounds =
      options?.selectedGroundCodes ??
      analysis.statutoryGrounds.filter((g) => g.selected).map((g) => g.code);

    const selectedComparables = (
      options?.selectedCompIds
        ? analysis.comparableEvidence.filter((c) => options.selectedCompIds!.includes(c.id))
        : analysis.comparableEvidence.filter((c) => c.selected)
    ).slice(0, MAX_SELECTED_COMPARABLES);

    const motivationNarrative =
      options?.motivationNarrative ??
      `Objection lodged under MPRA Act 6 of 2004 Section 49 against GV2025 valuation of R ${analysis.currentRoll.marketValueZar.toLocaleString()}. Recommended proposed valuation: R ${proposedValuationZar.toLocaleString()} based on verified supporting evidence.`;

    return {
      formType,
      appealStage: options?.appealStage ?? 'SECTION_49',
      erfNumber: analysis.erfNumber,
      suburb: analysis.suburb,
      allotmentArea: analysis.suburb,
      streetAddress: analysis.address,
      objector,
      rollValuationZar: analysis.currentRoll.marketValueZar,
      previousRollValuationZar: analysis.previousRoll?.marketValueZar ?? null,
      previousRollProvenance: analysis.previousRollProvenance,
      suburbMedianPercentageChange: analysis.suburbMedianPercentageChange,
      suburbBenchmarkSource: analysis.suburbBenchmark?.provenanceBadge ?? null,
      proposedValuationZar,
      currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
      proposedRatesMonthlyZar: proposedRoll.monthlyRatesZar,
      selectedGrounds,
      motivationNarrative,
      selectedComparables,
      encumbranceEvidence: analysis.encumbranceHits,
      coordinates: analysis.coordinates,
      tenantId: options?.tenantId,
      dualModelComparison: analysis.dualModelComparison,
      sapoaLitigationNotice: SAPOA_LITIGATION_DISCLAIMER,
    };
  }

  /**
   * Filters comparable sales by distance (m) and age (days) relative to GV2025 base date (2025-07-01).
   */
  public static filterValidComparableSales(
    sales: ComparableAppealEvidence[],
    baseDate: string = GV2025_VALUATION_DATE,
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
   * Dispatches an MPRA Section 49 / Section 54 objection or VAB appeal packet generation request.
   */
  public static async generateMpraObjectionPacket(
    payload: MpraObjectionPayload
  ): Promise<MpraObjectionPacketResponse> {
    const response = await fetch('/api/valuation/appeal/generate-packet', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.error || `HTTP ${response.status}: Failed to generate objection packet`
      );
    }

    return await response.json();
  }

  /**
   * Scans live CoCT suburb roll benchmarks for valuation anomalies via POST /api/valuation/anomaly-scan.
   */
  public static async scanSuburbAnomalies(
    suburb: string,
    thresholdPercent: number = 25
  ): Promise<SuburbAnomalyScanResult> {
    const response = await fetch('/api/valuation/anomaly-scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ suburb, thresholdPercent }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.error || `HTTP ${response.status}: Failed to scan suburb anomalies`
      );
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
