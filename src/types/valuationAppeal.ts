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
 *   - Specify MPRA Section 49 / Section 50 Form A (Residential) and Form B
 *     (Commercial) objection request payloads and PDF packet responses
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
 *   - AnomalySeverity and AnomalyType unions
 *   - ValuationAnomalyAnalysis interface
 *   - StatutoryGroundItem interface
 *   - ComparableAppealEvidence interface
 *   - MpraObjectionFormType union ('FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL')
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
 *   - Incorporates City of Cape Town sliding statutory tariff equations per AGENTS.md §5.
 *   - Strictly enforces WGS84 [longitude, latitude] coordinate pairs.
 *
 * AI AGENT NOTES:
 *   - Rate factors adhere to AGENTS.md §5 (residential: 0.0063 with R300k rebate; commercial: 0.0126).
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

export interface ValuationRollRecord {
  rollCycle: ValuationRollCycle;
  valuationDate: string; // e.g., '2022-07-01' or '2025-07-01'
  effectiveDate: string; // e.g., '2023-07-01' or '2026-07-01'
  marketValueZar: number;
  extentM2: number;
  ratingCategory: string; // 'Residential', 'Business & Commercial', 'Industrial'
  zoningCode: string;
  isCommercial: boolean;
  rateFactor: number; // 0.0063 (residential) or 0.0126 (commercial)
  exemptValueZar: number; // R300,000 for residential, 0 for commercial
  taxableValueZar: number;
  monthlyRatesZar: number;
  annualRatesZar: number;
  valuationSource?: string;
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
  sourceReference: string;
  selected: boolean;
}

export interface SuburbRollBenchmark {
  suburb: string;
  medianValueZar: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  valueChangePct: number | null;
  provenanceBadge: string;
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
  suburbMedianPercentageChange: number | null;
  relativeAnomalyDelta: number | null; // Percentage points above suburb median when live benchmark available
  suburbBenchmarkAvailable: boolean;
  suburbBenchmarkSource: string | null;
  gv2022BaselineSource: string;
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
  sapoaLitigationNotice?: string;
}

export type MpraObjectionFormType = 'FORM_A_RESIDENTIAL' | 'FORM_B_COMMERCIAL';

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
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  streetAddress: string;
  sg21Code?: string;
  objector: ObjectorDetails;
  previousValuationZar?: number | null;
  rollValuationZar: number;
  proposedValuationZar: number;
  currentRatesMonthlyZar: number;
  proposedRatesMonthlyZar: number;
  suburbMedianPercentageChange?: number | null;
  suburbBenchmarkSource?: string | null;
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
  sapoaLitigationNotice?: string;
}

export interface MpraObjectionPacketProvenance {
  rollValuationSource: string;
  previousValuationSource: string;
  comparablesProvenance: 'user_supplied_verified' | 'not_applicable_non_market_grounds';
  comparableSourceReferences: string[];
  suburbMedianPercentageChange: number | null;
  suburbBenchmarkSource: string | null;
  ratesCalculationSource: string;
}

export interface MpraObjectionPacketResponse {
  success: boolean;
  packetId: string;
  objectionNumber: string;
  generatedAt: string;
  filename: string;
  pdfBase64: string;
  formType: MpraObjectionFormType;
  provenance?: MpraObjectionPacketProvenance;
  summary: {
    erfNumber: string;
    suburb: string;
    previousRollValuationZar?: number | null;
    currentRollValuationZar: number;
    proposedValuationZar: number;
    valuationReductionZar: number;
    projectedMonthlySavingsZar: number;
    projectedAnnualSavingsZar: number;
    projectedFiveYearSavingsZar: number;
    groundsCount: number;
    comparablesCount: number;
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

export interface SuburbAnomalyScanProvenance {
  source: string;
  datasetId: string;
  granularity: 'suburb_aggregate';
  parcelLevelDataAvailable: false;
  retrievedAt: string;
}

export interface SuburbAnomalyScanResult {
  success?: boolean;
  suburb: string;
  thresholdPercent?: number;
  matchedSuburb?: SuburbRollBenchmark | null;
  suburbBenchmarks?: SuburbRollBenchmark[];
  scannedSuburbsCount?: number;
  anomalousSuburbsCount?: number;
  scannedParcelsCount: number;
  medianSuburbGrowthPercent: number | null;
  anomalousCount: number;
  totalPotentialFiveYearSavingsZar: number;
  anomalies: SuburbAnomalyScanItem[];
  provenance?: SuburbAnomalyScanProvenance;
}
