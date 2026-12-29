/**
 * ============================================================
 * FILE: src/types/valuationAppeal.ts
 * PURPOSE:
 *   Domain interfaces and contracts for statutory municipal valuation
 *   roll comparisons (GV2022 vs GV2025), algorithmic overvaluation anomaly
 *   detection, and automated Local Government: Municipal Property Rates Act
 *   (MPRA Act 6 of 2004) Section 49 objection packets.
 *
 * RESPONSIBILITIES:
 *   - Define valuation roll cycle types (GV2018, GV2022, GV2025, Supplementary)
 *   - Structure valuation roll records with statutory tax calculations
 *   - Formulate anomaly classifications, severity scores, and potential savings
 *   - Specify MPRA Section 49 / Section 50 Form A (Residential), Form B
 *     (Commercial), and Form C (Agricultural / Sectional Title) objection
 *     request payloads and PDF packet responses
 *   - Enforce EPSG:4326 coordinate representation standard
 *
 * ARCHITECTURE ROLE:
 *   Domain layer contracts consumed by src/services/valuationAppealService.ts,
 *   server.ts valuation endpoints, ValuationAppealStudioDrawer.tsx, and
 *   RightDetailDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ValuationRollCycle union type
 *   - ValuationRollRecord interface
 *   - TariffRegimeComparison interface (FY2026/27 Post-SAPOA active vs FY2025 legacy reference)
 *   - MpraFormRecommendation & FormCSubCategory types
 *   - ComparableWindowValidation & Gv2025PreflightSummary interfaces
 *   - AnomalySeverity and AnomalyType unions
 *   - ValuationAnomalyAnalysis interface
 *   - StatutoryGroundItem interface
 *   - ComparableAppealEvidence interface
 *   - MpraObjectionFormType union ('FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL' | 'FORM_C_AGRICULTURAL_SECTIONAL')
 *   - MpraObjectionPayload interface
 *   - MpraObjectionPacketResponse interface
 *   - SuburbAnomalyScanResult interface
 *
 * DEPENDENCIES:
 *   - None (pure domain type declarations)
 *
 * DATA FLOW:
 *   Input:
 *     Cadastral parcel properties, municipal valuation rolls, and user objection inputs.
 *   Output:
 *     Validated analysis reports, tax differential matrices, and certified PDF objection bundles.
 *
 * CHANGE NOTES:
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - 2026-12-28: Extended with FY2026/27 post-SAPOA primary tariff comparison contracts,
 *     Form C (Agricultural / Sectional Title) routing, agricultural fail-closed gating,
 *     and GV2025 pre-flight readiness summaries.
 *   - Strictly enforces WGS84 [longitude, latitude] coordinate pairs.
 *
 * AI AGENT NOTES:
 *   - Primary GV2025/FY2026/27 rates delegate strictly to computeCoctRates().
 *   - Historical FY2025 reference figures delegate strictly to coctFY2025().
 *   - Never anchor calculations at [0,0] (Null-Island guardrail).
 * ============================================================
 */

export type ValuationRollCycle = 'GV2018' | 'GV2022' | 'GV2025' | 'SV01' | 'SV02';

export type AnomalySeverity = 'NORMAL' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type AnomalyType = 
  | 'critical_overvaluation'
  | 'moderate_overvaluation'
  | 'undervaluation'
  | 'zoning_category_mismatch'
  | 'extent_discrepancy'
  | 'adverse_encumbrance_unaccounted'
  | 'normal';

export type FormCSubCategory = 'AGRICULTURAL' | 'SECTIONAL_TITLE';

export interface MpraFormRecommendation {
  recommendedForm: MpraObjectionFormType;
  formCSubCategory: FormCSubCategory | null;
  reason: string;
  isAgricultural: boolean;
  isSectionalTitle: boolean;
}

export interface TariffRegimeComparison {
  activeRegime: 'FY2026_27_POST_SAPOA';
  activeEffectiveDate: '2026-07-01';
  activeLabel: string;
  activeCategory: 'residential' | 'commercial' | 'industrial' | 'agricultural';
  isAgriculturalGated: boolean;
  agriculturalGateNotice: string | null;
  activeRateFactor: number | null;
  activeExemptValueZar: number;
  activeTaxableValueZar: number;
  activeMonthlyRatesZar: number | null;
  activeAnnualRatesZar: number | null;
  rebateCapExceeded: boolean;
  historicalRegime: 'FY2025_LEGACY';
  historicalEffectiveDate: '2024-07-01';
  historicalLabel: string;
  historicalRateFactor: number | null;
  historicalExemptValueZar: number;
  historicalTaxableValueZar: number;
  historicalMonthlyRatesZar: number | null;
  historicalAnnualRatesZar: number | null;
  monthlyDeltaZar: number | null;
  annualDeltaZar: number | null;
  disclaimers: string[];
}

export interface ComparableWindowValidation {
  valuationDate: string;
  windowStartDate: string;
  windowEndDate: string;
  totalSelected: number;
  validSelectedCount: number;
  outOfWindowIds: string[];
  overDistanceIds: string[];
  hasWarnings: boolean;
  warnings: string[];
}

export interface Gv2025PreflightSummary {
  formType: MpraObjectionFormType;
  formCSubCategory: FormCSubCategory | null;
  isAgriculturalGated: boolean;
  objectorComplete: boolean;
  groundsCount: number;
  selectedComparablesCount: number;
  validWindowComparablesCount: number;
  outOfWindowComparablesCount: number;
  checklistCompletedCount: number;
  checklistTotalCount: number;
  filingChannel: string;
  readinessStatus: 'READY' | 'WARNINGS_PRESENT';
}

export interface ValuationRollRecord {
  rollCycle: ValuationRollCycle;
  valuationDate: string; // e.g., '2022-07-01' or '2025-07-01'
  effectiveDate: string; // e.g., '2023-07-01' or '2026-07-01'
  marketValueZar: number;
  extentM2: number;
  ratingCategory: string; // 'Residential', 'Business and Commercial', 'Industrial', 'Agricultural (Pending Verification)'
  zoningCode: string;
  isCommercial: boolean;
  rateFactor: number; // FY2026/27 post-SAPOA factor from computeCoctRates (0 when agricultural gated)
  exemptValueZar: number; // R620,000 residential up to R8M cap; 0 commercial or agricultural gated
  taxableValueZar: number;
  monthlyRatesZar: number;
  annualRatesZar: number;
  valuationSource?: string;
  tariffRegime?: 'FY2026_27_POST_SAPOA' | 'AGRICULTURAL_GATED';
  isAgriculturalGated?: boolean;
  agriculturalGateNotice?: string | null;
  tariffComparison?: TariffRegimeComparison;
  // Dual-Model fields (SAPOA v City of Cape Town, 30 April 2026)
  uniformRateFactor?: number;
  uniformMonthlyRatesZar?: number;
  uniformAnnualRatesZar?: number;
  sapoaLitigationNotice?: string;
}

export interface StatutoryGroundItem {
  code: 'OVERSTATED_MARKET_VALUE' | 'INCORRECT_CATEGORY' | 'EXTENT_MISMATCH' | 'ADVERSE_ENCUMBRANCE';
  label: string;
  statutoryReference: string; // e.g. "MPRA Section 49(1)(a)"
  description: string;
  strength: 'STRONG' | 'MODERATE' | 'EVIDENTIARY';
  recommendedEvidence: string;
  selected: boolean;
}

export interface ComparableAppealEvidence {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  saleDate: string;
  salePriceZar: number;
  extentM2: number;
  ratePerM2Zar: number;
  distanceMeters: number;
  varianceFromSubjectPercent: number;
  selected: boolean;
}

export interface ValuationAnomalyAnalysis {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  previousRoll: ValuationRollRecord; // GV2022
  currentRoll: ValuationRollRecord;  // GV2025
  varianceZar: number;
  percentageChange: number;
  suburbMedianPercentageChange: number;
  relativeAnomalyDelta: number; // Percentage points above suburb median
  anomalyType: AnomalyType;
  anomalySeverity: AnomalySeverity;
  anomalyScore: number; // 0-100 severity index
  appealViability: 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY';
  fairMarketEstimateZar: number;
  potentialMonthlySavingsZar: number;
  potentialAnnualSavingsZar: number;
  potentialFiveYearCycleSavingsZar: number;
  statutoryGrounds: StatutoryGroundItem[];
  comparableEvidence: ComparableAppealEvidence[];
  cadastralExtentM2: number;
  rollExtentM2: number;
  hasExtentDiscrepancy: boolean;
  zoningActual: string;
  ratingCategoryRoll: string;
  hasCategoryMismatch: boolean;
  dualModelComparison?: {
    bandedModelMonthlyZar: number;
    bandedModelAnnualZar: number;
    uniformModelMonthlyZar: number;
    uniformModelAnnualZar: number;
    monthlyDifferentialZar: number;
    annualDifferentialZar: number;
    statutoryDisclaimer: string;
  };
  tariffComparison?: TariffRegimeComparison;
  recommendedForm?: MpraFormRecommendation;
  isAgriculturalGated?: boolean;
  agriculturalGateNotice?: string | null;
  sapoaLitigationNotice?: string;
}

export type MpraObjectionFormType =
  | 'FORM_A_RESIDENTIAL'
  | 'FORM_B_COMMERCIAL'
  | 'FORM_C_AGRICULTURAL_SECTIONAL';

export interface ObjectorDetails {
  fullName: string;
  idOrRegistrationNumber: string;
  role: 'OWNER' | 'AUTHORIZED_REPRESENTATIVE' | 'TENANT' | 'ASSET_MANAGER';
  contactPhone: string;
  emailAddress: string;
  postalAddress: string;
  representativeCapacity?: string;
}

export interface MpraObjectionPayload {
  formType: MpraObjectionFormType;
  formCSubCategory?: FormCSubCategory | null;
  zoningCode?: string;
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  streetAddress: string;
  sg21Code?: string;
  objector: ObjectorDetails;
  rollValuationZar: number;
  proposedValuationZar: number;
  currentRatesMonthlyZar: number;
  proposedRatesMonthlyZar: number;
  selectedGrounds: string[];
  motivationNarrative: string;
  selectedComparables: ComparableAppealEvidence[];
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  tenantId?: string;
  dualModelComparison?: {
    bandedModelMonthlyZar: number;
    bandedModelAnnualZar: number;
    uniformModelMonthlyZar: number;
    uniformModelAnnualZar: number;
    monthlyDifferentialZar: number;
    annualDifferentialZar: number;
    statutoryDisclaimer: string;
  };
  tariffComparison?: TariffRegimeComparison;
  preflightSummary?: Gv2025PreflightSummary;
  sapoaLitigationNotice?: string;
}

export interface MpraObjectionPacketResponse {
  success: boolean;
  packetId: string;
  objectionNumber: string;
  generatedAt: string;
  filename: string;
  pdfBase64: string;
  formType: MpraObjectionFormType;
  summary: {
    erfNumber: string;
    suburb: string;
    currentRollValuationZar: number;
    proposedValuationZar: number;
    valuationReductionZar: number;
    projectedMonthlySavingsZar: number;
    projectedAnnualSavingsZar: number;
    projectedFiveYearSavingsZar: number;
    groundsCount: number;
    comparablesCount: number;
    tariffRegime?: 'FY2026_27_POST_SAPOA' | 'AGRICULTURAL_GATED';
    isAgriculturalGated?: boolean;
    historicalMonthlySavingsZar?: number | null;
  };
}

export interface SuburbAnomalyScanItem {
  erfNumber: string;
  address: string;
  suburb: string;
  zoning: string;
  extentM2: number;
  gv2022ValuationZar: number;
  gv2025ValuationZar: number;
  percentageChange: number;
  excessOverSuburbMedian: number;
  anomalySeverity: AnomalySeverity;
  potentialFiveYearSavingsZar: number;
  coordinates: [number, number];
}

export interface SuburbAnomalyScanResult {
  suburb: string;
  scannedParcelsCount: number;
  medianSuburbGrowthPercent: number;
  anomalousCount: number;
  totalPotentialFiveYearSavingsZar: number;
  anomalies: SuburbAnomalyScanItem[];
}
