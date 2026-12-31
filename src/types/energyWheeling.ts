/**
 * ============================================================
 * FILE: src/types/energyWheeling.ts
 * PURPOSE:
 *   Pure TypeScript domain contracts for City of Cape Town municipal
 *   electricity wheeling eligibility screening, supply-authority resolution
 *   (ODP_SPLIT_1/FeatureServer/3), Large User TOU savings calculation,
 *   DATA-035 suburb load-cluster screening, and qualification dossiers.
 *
 * RESPONSIBILITIES:
 *   - Define SupplyAuthorityCode, SupplyAuthorityLookupResult, and D-24 neutral distributor mapping
 *   - Define EnergyWheelingScreeningResult joining supply authority, grid capacity, and AMI readiness
 *   - Define WheelingSavingsInput and WheelingSavingsResult with D-25 VAT reconciliation
 *   - Define SuburbLoadClusterEntry and SuburbLoadClusterScreeningResult
 *   - Define WheelingQualificationDossierInput for sealed PDF dossier generation
 *
 * ARCHITECTURE ROLE:
 *   Shared framework-free contract consumed by energyWheelingService,
 *   energyWheelingRoutes, energyWheelingClient, dossierPdfService,
 *   EnergyWheelingWorkbenchPage, and EnergyWheelingSummaryPanel.
 *
 * KEY ELEMENTS:
 *   - SupplyAuthorityCode, SupplyAuthorityLookupResult
 *   - WheelingEligibilityStatus, AmiMeterReadinessChecklist
 *   - EnergyWheelingScreeningResult
 *   - WheelingSavingsInput, WheelingSavingsResult
 *   - SuburbLoadClusterEntry, SuburbLoadClusterScreeningResult
 *   - WheelingQualificationDossierInput
 *
 * DEPENDENCIES:
 *   - ./gridCapacity
 *   - ./solarDispatch
 *
 * DATA FLOW:
 *   Input: none (types only)
 *   Output: typed contracts across domain services, Express routes, PDF engine, and UI
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Preserve D-24 neutrality: applicableDistributor is null when supply authority is unresolved/unavailable.
 * ============================================================
 */

import type { GridCapacityResult } from './gridCapacity';
import type {
  DistributorBranch,
  LargeUserVoltageTier,
  TariffPlan,
} from './solarDispatch';

export type SupplyAuthorityCode = 'CCT' | 'Eskom' | 'UNKNOWN';

export type SupplyAuthorityEvidenceTier =
  | 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY'
  | 'NO_INTERSECTING_POLYGON'
  | 'UPSTREAM_UNAVAILABLE';

export interface SupplyAuthorityProvenance {
  dataset: string;
  datasetId: 'DATA-037';
  attribution: string;
  licence: string;
  retrievedAt: string;
  sourceQueried: 'ODP_SPLIT_1/FeatureServer/3';
}

export interface SupplyAuthorityLookupResult {
  evidenceTier: SupplyAuthorityEvidenceTier;
  coordinates: [number, number];
  parcelSg26: string | null;
  supplyAuthority: SupplyAuthorityCode;
  rawSupplyAuthority: string | null;
  /** D-24 distributor neutrality: null when unreachable or no intersecting polygon. */
  applicableDistributor: DistributorBranch | null;
  objectId: number | null;
  statusNote: string;
  provenance: SupplyAuthorityProvenance;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export type WheelingEligibilityStatus =
  | 'ELIGIBLE'
  | 'CONDITIONAL'
  | 'INELIGIBLE'
  | 'UNAVAILABLE';

export interface AmiMeterReadinessChecklist {
  amiMeterRequired: boolean;
  amiMeterInstalled: boolean;
  touTariffMigrationRequired: boolean;
  municipalAccountGoodStandingRequired: boolean;
  items: Array<{
    id: string;
    label: string;
    status: 'pass' | 'action_required' | 'blocked';
    detail: string;
  }>;
}

export interface SubstationHeadroomSummary {
  nearestSubstationName: string | null;
  voltageLabel: string | null;
  installedMva: number | null;
  firmMva: number | null;
  spareCapacityFlag: number | null;
  spareBreakers: number | null;
  hasPublishedHeadroom: boolean;
}

export interface EnergyWheelingScreeningResult {
  coordinates: [number, number];
  parcelSg26: string | null;
  eligibilityStatus: WheelingEligibilityStatus;
  eligibilityHeadline: string;
  eligibilityReasons: string[];
  recommendedVoltageTier: LargeUserVoltageTier;
  recommendedTariffPlan: TariffPlan | null;
  supplyAuthority: SupplyAuthorityLookupResult;
  gridCapacity: GridCapacityResult;
  substationHeadroom: SubstationHeadroomSummary;
  amiChecklist: AmiMeterReadinessChecklist;
  statutoryNotice: string;
  screenedAt: string;
}

export interface WheelingTouSplit {
  /** Fraction of annual energy consumed in High-Demand Peak (default 0.08). */
  highPeakShare: number;
  /** Fraction of annual energy consumed in High-Demand Standard (default 0.11). */
  highStandardShare: number;
  /** Fraction of annual energy consumed in High-Demand Off-Peak (default 0.08). */
  highOffPeakShare: number;
  /** Fraction of annual energy consumed in Low-Demand Peak (default 0.14). */
  lowPeakShare: number;
  /** Fraction of annual energy consumed in Low-Demand Standard (default 0.34). */
  lowStandardShare: number;
  /** Fraction of annual energy consumed in Low-Demand Off-Peak (default 0.25). */
  lowOffPeakShare: number;
}

export interface WheelingSavingsInput {
  voltageTier: LargeUserVoltageTier;
  /** Annual electricity consumption in kWh (must be > 0). */
  annualConsumptionKwh: number;
  /** Monthly peak maximum demand in kVA (>= 0). */
  monthlyMaxDemandKva: number;
  /** Percentage of annual consumption supplied via wheeled IPP PPA (0..100). */
  wheeledEnergySharePercent: number;
  /** Bilateral or trader IPP PPA tariff (ZAR / kWh, excl. VAT). */
  ippPpaRateZarPerKwh: number;
  /** Optional override for municipal use-of-system charge (ZAR / kWh, excl. VAT). */
  useOfSystemOverrideZarPerKwh?: number;
  /** Optional custom TOU energy distribution (defaults to C&I commercial profile). */
  touSplit?: WheelingTouSplit;
  /** Optional published incl-VAT reference rate to run D-25 VAT reconciliation check. */
  publishedInclVatReferenceZar?: number;
}

export interface WheelingVatReconciliation {
  vatRatePercent: 15;
  referenceExVatZar: number;
  calculatedInclVatZar: number;
  publishedInclVatZar: number | undefined;
  discrepancyFlagged: boolean;
  note: string;
}

export interface WheelingSavingsResult {
  tariffPlan: TariffPlan;
  voltageTier: LargeUserVoltageTier;
  annualConsumptionKwh: number;
  wheeledEnergyKwh: number;
  residualMunicipalEnergyKwh: number;
  monthlyMaxDemandKva: number;
  ippPpaRateZarPerKwh: number;
  useOfSystemRateZarPerKwh: number;
  baselineAnnualEnergyCostExVatZar: number;
  baselineAnnualDemandAndNetworkExVatZar: number;
  baselineAnnualFixedChargeExVatZar: number;
  baselineAnnualTotalExVatZar: number;
  baselineAnnualTotalInclVatZar: number;
  wheeledIppEnergyCostExVatZar: number;
  wheeledUseOfSystemCostExVatZar: number;
  residualMunicipalEnergyCostExVatZar: number;
  wheeledAnnualTotalExVatZar: number;
  wheeledAnnualTotalInclVatZar: number;
  netAnnualSavingsExVatZar: number;
  netAnnualSavingsInclVatZar: number;
  savingsPercent: number;
  baselineBlendedRateExVatZarPerKwh: number;
  wheeledBlendedRateExVatZarPerKwh: number;
  vatReconciliation: WheelingVatReconciliation;
  statutoryNotice: string;
}

export interface SuburbLoadClusterCandidate {
  suburb: string;
  coordinates: [number, number] | null;
  latestAnnualizedKwh: number | null;
  latestPeriod: string | null;
  billingAvailable: boolean;
  supplyAuthority: SupplyAuthorityCode;
  nearestSubstation: string | null;
  installedMva: number | null;
  firmMva: number | null;
  spareCapacityFlag: number | null;
}

export interface SuburbLoadClusterEntry {
  rank: number;
  suburb: string;
  coordinates: [number, number] | null;
  annualizedDemandKwh: number | null;
  latestPeriod: string | null;
  supplyAuthority: SupplyAuthorityCode;
  municipalWheelingEligible: boolean;
  nearestSubstation: string | null;
  installedMva: number | null;
  firmMva: number | null;
  headroomStatus: 'AVAILABLE' | 'CONSTRAINED' | 'UNMAPPED';
  offtakerClusterScore: number | null;
}

export interface SuburbLoadClusterScreeningResult {
  rightsApproved: boolean;
  available: boolean;
  degradedReason: string | null;
  entries: SuburbLoadClusterEntry[];
  provenance: {
    billingDatasetId: 'DATA-035';
    supplyAuthorityLayer: 'ODP_SPLIT_1/FeatureServer/3';
    gridCapacityLayers: readonly ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'];
    prepaidElectricityEnabled: false;
  };
}

export interface WheelingQualificationDossierInput {
  parcelLabel: string;
  suburb: string;
  erfNumber?: string | null;
  parcelSg26?: string | null;
  screening: EnergyWheelingScreeningResult;
  savings?: WheelingSavingsResult | null;
  generatedBy?: string | null;
  notes?: string | null;
}
