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
 *   - 2026-12-29: Enforced fail-closed GV2022 baseline provenance, live CoCT suburb
 *     benchmark contracts, date-adjusted comparable sales fields, GIS encumbrance
 *     evidence contracts, and Section 54 VAB appeal stage support.
 *   - Strictly enforces WGS84 [longitude, latitude] coordinate pairs.
 *
 * AI AGENT NOTES:
 *   - All municipal property rates must be delegated to municipalRatesService.ts.
 *   - Never synthesize GV2022 baselines, suburb medians, or comparable sales.
 * ============================================================
 */

export type ValuationRollCycle = 'GV2018' | 'GV2022' | 'GV2025' | 'SV01' | 'SV02';

export type ValuationBaselineProvenance =
  | 'municipal-roll-verified'
  | 'user-entered-gv2022'
  | 'missing';

export type MpraAppealPacketStage = 'SECTION_49' | 'SECTION_54_VAB' | 'SECTION_78';

export type AnomalySeverity = 'NORMAL' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type AnomalyType =
  | 'critical_overvaluation'
  | 'moderate_overvaluation'
  | 'undervaluation'
  | 'zoning_category_mismatch'
  | 'extent_discrepancy'
  | 'adverse_encumbrance_unaccounted'
  | 'baseline_missing'
  | 'normal';

export interface SuburbValuationBenchmark {
  suburb: string;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  medianLandExtentM2: number | null;
  zarPerSqm: number | null;
  propertyCount: number;
  valueChangePct: number | null;
  provenanceBadge: string;
  datasetId: 'cct-valuations-2022-2025';
}

export interface GisEncumbranceHit {
  id: string;
  category: 'HPOZ' | 'WETLAND' | 'FLOODLINE' | 'SERVITUDE';
  layerTitle: string;
  datasetId: string;
  sourcePortal: string;
  summary: string;
  attributes: Record<string, string | number | boolean | null>;
  retrievedAt: string;
}

export interface GisEncumbranceLayerStatus {
  category: 'HPOZ' | 'WETLAND' | 'FLOODLINE' | 'SERVITUDE';
  layerTitle: string;
  datasetId: string;
  status: 'HIT' | 'NO_INTERSECTION' | 'UNAVAILABLE';
  hitCount: number;
  detail: string;
}

export interface GisEncumbranceScanResult {
  coordinates: [number, number];
  scannedAt: string;
  layersChecked: GisEncumbranceLayerStatus[];
  hits: GisEncumbranceHit[];
  notices: string[];
}

export interface ValuationRollRecord {
  rollCycle: ValuationRollCycle;
  valuationDate: string; // e.g., '2022-07-01' or '2025-07-01'
  effectiveDate: string; // e.g., '2023-07-01' or '2026-07-01'
  marketValueZar: number;
  extentM2: number;
  ratingCategory: string; // 'Residential', 'Business and Commercial', 'Industrial'
  zoningCode: string;
  isCommercial: boolean;
  rateFactor: number;
  exemptValueZar: number;
  taxableValueZar: number;
  monthlyRatesZar: number;
  annualRatesZar: number;
  valuationSource?: string;
  // Dual-Model fields (SAPOA v City of Cape Town, 30 April 2026)
  uniformRateFactor?: number;
  uniformExemptValueZar?: number;
  uniformTaxableValueZar?: number;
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
  sourceReference?: string;
  importSource?: 'csv-import' | 'manual-entry';
  daysFromValuationDate?: number;
  timeAdjustmentFactor?: number;
  adjustmentRateAnnualPct?: number;
  adjustedSalePriceZar?: number;
  adjustedRatePerM2Zar?: number;
  coordinates?: [number, number] | null;
}

export interface ComparablePeerMetrics {
  totalCount: number;
  selectedCount: number;
  medianRawRatePerM2Zar: number | null;
  medianAdjustedRatePerM2Zar: number | null;
  subjectRatePerM2Zar: number | null;
  impliedSubjectValueZar: number | null;
  adjustmentRateAnnualPct: number;
  valuationBaseDate: string;
}

export interface DualModelRatesComparison {
  bandedModelMonthlyZar: number;
  bandedModelAnnualZar: number;
  uniformModelMonthlyZar: number;
  uniformModelAnnualZar: number;
  monthlyDifferentialZar: number;
  annualDifferentialZar: number;
  statutoryDisclaimer: string;
}

export interface ValuationAnomalyAnalysis {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  baselineStatus: 'READY' | 'MISSING_GV2022_BASELINE';
  previousRollProvenance: ValuationBaselineProvenance;
  previousRoll: ValuationRollRecord | null; // GV2022 (null when absent — never synthesized)
  currentRoll: ValuationRollRecord;         // GV2025
  varianceZar: number | null;
  percentageChange: number | null;
  suburbMedianPercentageChange: number | null;
  suburbBenchmark: SuburbValuationBenchmark | null;
  relativeAnomalyDelta: number | null; // Percentage points above live suburb median
  anomalyType: AnomalyType;
  anomalySeverity: AnomalySeverity;
  anomalyScore: number | null; // 0-100 severity index when GV2022 baseline exists, else null
  appealViability: 'HIGH' | 'MODERATE' | 'LOW' | 'UNLIKELY' | 'PENDING_BASELINE';
  fairMarketEstimateZar: number;
  potentialMonthlySavingsZar: number;
  potentialAnnualSavingsZar: number;
  potentialFiveYearCycleSavingsZar: number;
  potentialUniformMonthlySavingsZar: number;
  potentialUniformAnnualSavingsZar: number;
  potentialUniformFiveYearSavingsZar: number;
  statutoryGrounds: StatutoryGroundItem[];
  comparableEvidence: ComparableAppealEvidence[];
  peerMetrics: ComparablePeerMetrics;
  encumbranceHits: GisEncumbranceHit[];
  cadastralExtentM2: number;
  rollExtentM2: number;
  hasExtentDiscrepancy: boolean;
  zoningActual: string;
  ratingCategoryRoll: string;
  hasCategoryMismatch: boolean;
  dualModelComparison: DualModelRatesComparison;
  sapoaLitigationNotice: string;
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
  appealStage?: MpraAppealPacketStage;
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  streetAddress: string;
  sg21Code?: string;
  objector: ObjectorDetails;
  rollValuationZar: number;
  previousRollValuationZar?: number | null;
  previousRollProvenance?: ValuationBaselineProvenance;
  suburbMedianPercentageChange?: number | null;
  suburbBenchmarkSource?: string | null;
  proposedValuationZar: number;
  currentRatesMonthlyZar: number;
  proposedRatesMonthlyZar: number;
  selectedGrounds: string[];
  motivationNarrative: string;
  selectedComparables: ComparableAppealEvidence[];
  encumbranceEvidence?: GisEncumbranceHit[];
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  tenantId?: string;
  dualModelComparison?: DualModelRatesComparison;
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
  appealStage?: MpraAppealPacketStage;
  summary: {
    erfNumber: string;
    suburb: string;
    currentRollValuationZar: number;
    previousRollValuationZar?: number | null;
    proposedValuationZar: number;
    valuationReductionZar: number;
    projectedMonthlySavingsZar: number;
    projectedAnnualSavingsZar: number;
    projectedFiveYearSavingsZar: number;
    projectedUniformMonthlySavingsZar?: number;
    projectedUniformAnnualSavingsZar?: number;
    projectedUniformFiveYearSavingsZar?: number;
    groundsCount: number;
    comparablesCount: number;
    encumbrancesCount?: number;
  };
}

export interface SuburbAnomalyScanItem {
  suburb: string;
  propertyCount: number;
  medianLandExtentM2: number | null;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  zarPerSqm: number | null;
  percentageChange: number;
  excessOverMetroMedian: number;
  anomalySeverity: AnomalySeverity;
  potentialFiveYearSavingsZar: number;
  provenanceBadge: string;
}

export interface SuburbAnomalyScanResult {
  success?: boolean;
  suburb: string;
  datasetId: 'cct-valuations-2022-2025';
  provenanceBadge: string;
  scannedSuburbsCount: number;
  metroMedianGrowthPercent: number | null;
  matchedSuburbBenchmark: SuburbValuationBenchmark | null;
  anomalousCount: number;
  totalPotentialFiveYearSavingsZar: number;
  anomalies: SuburbAnomalyScanItem[];
}
