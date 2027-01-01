/**
 * ============================================================
 * FILE: src/types/energyWheeling.ts
 * PURPOSE:
 *   Pure-TypeScript domain contracts for the City of Cape Town Municipal
 *   Energy Wheeling & IPP Offtaker Workbench.
 *
 * RESPONSIBILITIES:
 *   - Define supply-authority resolution contracts (CCT vs Eskom vs unmapped/unavailable)
 *   - Define municipal wheeling eligibility screening, AMI meter readiness, and
 *     substation headroom summaries
 *   - Define Large User LV/MV/HV TOU wheeling tariff net-savings calculator I/O
 *   - Define suburb load-cluster screening and wheeling qualification dossier payloads
 *
 * ARCHITECTURE ROLE:
 *   Shared framework-free contract across energyWheelingService,
 *   energyWheelingRoutes, energyWheelingClient, dossierPdfService, and UI panels.
 *
 * KEY ELEMENTS:
 *   - SupplyAuthorityCode, SupplyAuthorityResult
 *   - WheelingEligibilityStatus, AmiMeterChecklistItem, EnergyWheelingScreeningResult
 *   - WheelingTariffCalculationInput, WheelingTariffCalculationResult
 *   - SuburbLoadClusterInput, SuburbLoadClusterRecord
 *   - WheelingQualificationDossierInput
 *
 * DEPENDENCIES:
 *   - ./gridCapacity (GridCapacityResult)
 *   - ./solarDispatch (DistributorBranch, LargeUserVoltageLevel, TariffPlan)
 *
 * DATA FLOW:
 *   Input: none (type declarations only)
 *   Output: typed contracts across backend, agent-core, and frontend
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - applicableDistributor must remain null whenever supply authority is unconfirmed.
 * ============================================================
 */

import type { GridCapacityResult } from './gridCapacity';
import type {
  DistributorBranch,
  LargeUserVoltageLevel,
  TariffPlan,
} from './solarDispatch';

export type SupplyAuthorityCode = 'CCT' | 'ESKOM' | 'UNKNOWN';

export type SupplyAuthorityEvidenceTier =
  | 'TIER_1_OFFICIAL_SUPPLY_AUTHORITY'
  | 'NO_MAPPED_SUPPLY_POLYGON'
  | 'UPSTREAM_UNAVAILABLE';

export interface SupplyAuthorityProvenance {
  dataset: string;
  datasetId: 'DATA-044';
  attribution: string;
  licence: string;
  retrievedAt: string;
  sourceLayer: string;
  hostUsed: string | null;
}

export interface SupplyAuthorityResult {
  evidenceTier: SupplyAuthorityEvidenceTier;
  coordinates: [number, number];
  parcelSg26: string | null;
  supplyAuthority: SupplyAuthorityCode;
  rawSupplyAuthority: string | null;
  /** Distributor branch resolved from polygon lookup; null when unconfirmed or unreachable. */
  applicableDistributor: DistributorBranch | null;
  objectId: number | null;
  provenance: SupplyAuthorityProvenance;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export type WheelingEligibilityStatus =
  | 'PASS'
  | 'CONDITIONAL'
  | 'INELIGIBLE'
  | 'UNAVAILABLE';

export interface AmiMeterChecklistItem {
  id: string;
  label: string;
  required: boolean;
  status: 'met' | 'action_required' | 'blocked' | 'unverified';
  detail: string;
}

export type SubstationCapacityStatus =
  | 'SPARE_INDICATED'
  | 'CONSTRAINED'
  | 'UNRECORDED';

export interface SubstationHeadroomSummary {
  nearestSubstationName: string | null;
  voltageLabel: string | null;
  voltageKv: number | null;
  installedMva: number | null;
  firmMva: number | null;
  capacityStatus: SubstationCapacityStatus;
  spareBreakers: number | null;
  spareCapacityFlag: number | null;
  assessmentYear: number | null;
  zoneCount: number;
}

export interface EnergyWheelingScreeningResult {
  coordinates: [number, number];
  parcelSg26: string | null;
  eligibilityStatus: WheelingEligibilityStatus;
  eligibilityHeadline: string;
  eligibilityReasons: string[];
  supplyAuthority: SupplyAuthorityResult;
  gridCapacity: GridCapacityResult;
  recommendedVoltageLevel: LargeUserVoltageLevel | null;
  recommendedTariffPlan: TariffPlan | null;
  substationHeadroom: SubstationHeadroomSummary;
  amiChecklist: AmiMeterChecklistItem[];
  statutoryNotice: string;
  evaluatedAt: string;
}

export interface WheelingTariffCalculationInput {
  voltageLevel: LargeUserVoltageLevel;
  annualConsumptionKwh: number;
  notifiedMaxDemandKva: number;
  ppaRateZarPerKwhExVat: number;
  wheeledSharePercent: number;
  /** Optional seasonal & TOU share weights (must sum to ~1; defaults to typical C&I profile). */
  highDemandShare?: number;
  peakShare?: number;
  standardShare?: number;
  offPeakShare?: number;
  /** Optional published incl-VAT reference rate to verify against ex-VAT * 1.15. */
  publishedInclVatReferenceZar?: number;
}

export interface WheelingVatReconciliationSummary {
  exVat: number;
  calculatedInclVat: number;
  publishedInclVat: number | undefined;
  discrepancyFlagged: boolean;
  vatRate: number;
}

export interface WheelingTariffCalculationResult {
  tariffPlanId: string;
  tariffName: string;
  voltageLevel: LargeUserVoltageLevel;
  effectiveFiscalYear: string;
  sourceCitation: string;
  annualConsumptionKwh: number;
  wheeledEnergyKwh: number;
  residualMunicipalKwh: number;
  notifiedMaxDemandKva: number;
  blendedBaselineEnergyRateExVat: number;
  ppaRateZarPerKwhExVat: number;
  useOfSystemRateZarPerKwhExVat: number;
  baselineAnnualEnergyCostExVat: number;
  baselineAnnualDemandAndFixedExVat: number;
  baselineAnnualTotalExVat: number;
  baselineAnnualTotalInclVat: number;
  wheeledPpaAnnualCostExVat: number;
  municipalUseOfSystemAnnualExVat: number;
  residualMunicipalEnergyAnnualExVat: number;
  wheeledScenarioAnnualTotalExVat: number;
  wheeledScenarioAnnualTotalInclVat: number;
  netAnnualSavingsExVat: number;
  netAnnualSavingsInclVat: number;
  savingsPercent: number;
  effectiveWheeledBlendedRateExVat: number;
  vatReconciliation: WheelingVatReconciliationSummary;
  statutoryNotice: string;
}

export interface SuburbLoadClusterInput {
  suburb: string;
  wardCount?: number | null;
  coordinates?: [number, number] | null;
  annualisedKwh: number | null;
  annualisedBilledZar: number | null;
  monthsAvailable: number;
  billingAvailable: boolean;
  supplyAuthority: SupplyAuthorityCode;
  nearestSubstationName: string | null;
  capacityStatus: SubstationCapacityStatus;
  spareBreakers: number | null;
}

export interface SuburbLoadClusterRecord extends SuburbLoadClusterInput {
  rank: number | null;
  wheelingFitTier: 'HIGH_PRIORITY' | 'QUALIFYING' | 'ESKOM_EXCLUDED' | 'UNAVAILABLE';
  fitReason: string;
}

export interface WheelingQualificationDossierInput {
  erfNumber: string;
  suburb: string;
  parcelSg26?: string | null;
  coordinates: [number, number];
  screening: EnergyWheelingScreeningResult;
  economics?: WheelingTariffCalculationResult | null;
  notes?: string;
  generatedBy?: string;
}
