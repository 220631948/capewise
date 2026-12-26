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

import { DataConfidenceTier } from './confidence';

export type ValuationRollCycle = 'GV2018' | 'GV2022' | 'GV2025' | 'SV01' | 'SV02';

export type AnomalySeverity = 'NORMAL' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type EvidenceSourceType = 'provider' | 'manual_user_entry' | 'municipal_roll';

export interface ValuationEvidenceProvenance {
  tier: DataConfidenceTier;
  sourceType: EvidenceSourceType;
  providerName: string;
  transferReference?: string;
  deedNumber?: string;
  retrievedAt: string;
  cacheHit?: boolean;
  licenseAttribution?: string;
}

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
  providerName?: string;
  retrievedAt?: string;
  provenance?: ValuationEvidenceProvenance;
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
  transferReference?: string;
  deedNumber?: string;
  providerName?: string;
  retrievedAt?: string;
  sourceType?: EvidenceSourceType;
  provenanceTier?: DataConfidenceTier;
  provenance?: ValuationEvidenceProvenance;
}

export interface ValuationAnomalyAnalysis {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  address: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  previousRoll: ValuationRollRecord | null; // GV2022 (null when unavailable)
  currentRoll: ValuationRollRecord;  // GV2025
  varianceZar: number | null;
  percentageChange: number | null;
  suburbMedianPercentageChange: number;
  relativeAnomalyDelta: number | null; // Percentage points above suburb median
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
  rollValuationZar: number;
  previousRollValuationZar?: number | null;
  previousRollProvenance?: ValuationEvidenceProvenance | null;
  currentRollProvenance?: ValuationEvidenceProvenance | null;
  evidenceLookupDigest?: string | null;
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
  seal?: {
    hash: string;
    shortCode: string;
    verifiedAt: string;
    evidenceProvenanceHash?: string;
  };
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
    groundsCount: number;
    comparablesCount: number;
  };
}

export interface ValuationEvidenceLookupRequest {
  erfNumber: string;
  suburb?: string;
  sg21Code?: string;
  zoningCode?: string;
  extentM2?: number;
  coordinates?: [number, number];
  radiusMeters?: number;
  maxAgeDays?: number;
}

export interface ValuationEvidenceLookupResponse {
  success: boolean;
  status: 'ok' | 'partial' | 'unavailable' | 'provider_unconfigured' | 'quota_exceeded';
  code?: string;
  message?: string;
  allowManualEntry: boolean;
  retrievedAt: string;
  provider: {
    id: string;
    name: string;
    configured: boolean;
    licenseNotice?: string;
  };
  cache: {
    hit: boolean;
    key: string;
    cachedAt?: string;
    expiresAt?: string;
    ttlSeconds: number;
  };
  quota?: {
    used: number;
    limit: number;
    remaining: number;
  };
  gv2022Roll: ValuationRollRecord | null;
  gv2025Roll: ValuationRollRecord | null;
  comparables: ComparableAppealEvidence[];
  unavailableFields: Array<'gv2022Roll' | 'gv2025Roll' | 'comparables'>;
  evidenceDigest: string;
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
