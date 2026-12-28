/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/types/solarDispatch.ts
 * PURPOSE:
 *   Domain models, simulation configurations, tariff structures, and
 *   dispatch result contracts for Solar & Battery Dispatch Intelligence (PBI-048 / FEAT-SOL-001).
 *
 * RESPONSIBILITIES:
 *   - Define distributor branch types ('CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT')
 *   - Define tariff models (flat rate, time-of-use, daily service charges, feed-in tariffs)
 *   - Provide battery technical specifications and state of charge boundaries
 *   - Define simulation interval data, dispatch modes (CAUSAL | PERFECT_FORESIGHT)
 *   - Enforce mathematical energy conservation contracts and summary metrics
 *   - Structure the Two-Branch Comparison output with explicit neutrality (neither assumed)
 *
 * ARCHITECTURE ROLE:
 *   Core domain contract for TariffPlanStore, SolarDispatchEngine, and
 *   TwoBranchComparisonService under FEAT-SOL-001.
 *
 * KEY ELEMENTS:
 *   - DistributorBranch, CustomerTariffClass, DispatchMode, TouPeriod
 *   - TariffPlan, BatterySpec, PvSystemSpec
 *   - IntervalDispatchInput, IntervalDispatchRecord, DispatchSummary
 *   - TwoBranchComparisonResult, RunDispatchSimulationInput
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 *
 * DATA FLOW:
 *   Input:  Interval load and PV generation, Battery specs, and TariffPlan
 *   Output: IntervalDispatchRecord[] and DispatchSummary with verified conservation
 *
 * CHANGE NOTES:
 *   - Authored for PBI-048 (FEAT-SOL-001 S3).
 *   - Supports both causal dispatch and perfect-foresight ceiling calculations.
 *   - Enforces D-24: applicableDistributor remains null when distributor is unconfirmed.
 *
 * AI AGENT NOTES:
 *   - Per-interval energy conservation must hold: total inflow == total outflow.
 *   - Export revenue is zero unless export is explicitly approved (exportApproved === true).
 * ============================================================
 */

export type DistributorBranch = 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';

export type CustomerTariffClass = 'RESIDENTIAL' | 'COMMERCIAL_SMALL' | 'COMMERCIAL_LARGE';

export type DispatchMode = 'CAUSAL' | 'PERFECT_FORESIGHT';

export type TouPeriod = 'PEAK' | 'STANDARD' | 'OFF_PEAK';

export type ElectricitySeason = 'HIGH_DEMAND' | 'LOW_DEMAND';

export interface TouRateSchedule {
  peakRateZarPerKwh: number;
  standardRateZarPerKwh: number;
  offPeakRateZarPerKwh: number;
}

export interface TariffPlan {
  id: string;
  distributor: DistributorBranch;
  tariffName: string;
  tariffClass: CustomerTariffClass;
  effectiveFiscalYear: string;
  effectiveFrom: string;
  effectiveTo: string;
  fixedDailyChargeZar: number;
  isTimeOfUse: boolean;
  flatEnergyRateZarPerKwh?: number;
  highDemandTouRates?: TouRateSchedule;
  lowDemandTouRates?: TouRateSchedule;
  exportTariffZarPerKwh: number;
  exportApproved: boolean;
  publishedExVatZar?: number;
  publishedInclVatZar?: number;
  vatDiscrepancyFlagged?: boolean;
  sourceCitation: string;
}

export interface BatterySpec {
  capacityKwh: number;
  maxContinuousPowerKw: number;
  roundTripEfficiency: number; // e.g. 0.90 for 90%
  minSocPercent: number; // e.g. 10 (10%)
  maxSocPercent: number; // e.g. 95 (95%)
  initialSocPercent: number; // e.g. 50 (50%)
}

export interface PvSystemSpec {
  systemCapacityKwp: number;
  derateFactor: number; // e.g. 0.85
  annualDegradationPercent?: number; // e.g. 0.5%
}

export interface IntervalDispatchInput {
  timestamp: string; // ISO 8601 string
  hourOfDay: number; // 0..23
  dayOfWeek: number; // 0..6 (0 = Sunday)
  month: number; // 1..12
  pvYieldKwh: number;
  loadKwh: number;
}

export interface IntervalDispatchRecord {
  timestamp: string;
  pvYieldKwh: number;
  loadKwh: number;
  pvToLoadKwh: number;
  pvToBatteryKwh: number;
  pvExportKwh: number;
  pvCurtailKwh: number;
  batteryToLoadKwh: number;
  gridToLoadKwh: number;
  gridToBatteryKwh: number;
  batterySocKwh: number;
  batterySocPercent: number;
  touPeriod: TouPeriod;
  gridImportRateZarPerKwh: number;
  gridImportCostZar: number;
  gridExportRevenueZar: number;
  netCostZar: number;
}

export interface DispatchSummary {
  mode: DispatchMode;
  distributor: DistributorBranch;
  tariffPlanId: string;
  totalIntervals: number;
  totalPvYieldKwh: number;
  totalLoadKwh: number;
  totalPvToLoadKwh: number;
  totalPvToBatteryKwh: number;
  totalPvExportKwh: number;
  totalPvCurtailKwh: number;
  totalBatteryDischargeKwh: number;
  totalGridImportKwh: number;
  totalGridExportKwh: number;
  selfConsumptionKwh: number;
  selfConsumptionPercent: number;
  solarFractionPercent: number;
  baselineGridCostZar: number;
  actualGridCostZar: number;
  totalExportRevenueZar: number;
  fixedDailyChargesTotalZar: number;
  netEnergyCostZar: number;
  totalSavingsZar: number;
  savingsPercentage: number;
  maxEnergyConservationDeltaKwh: number;
}

export interface RunDispatchSimulationInput {
  intervals: IntervalDispatchInput[];
  battery?: BatterySpec;
  pv: PvSystemSpec;
  tariffPlan: TariffPlan;
  mode: DispatchMode;
  seed?: number;
}

export interface TwoBranchStaleTariffWarningRef {
  tariffPlanId: string;
  distributor: DistributorBranch;
  effectiveFrom: string;
  effectiveTo: string;
  severity: 'FRESH' | 'STALE_SOON' | 'STALE_EXPIRED';
  daysUntilExpiry: number | null;
  message: string;
}

export interface TwoBranchActiveComparisonResult {
  status?: 'OK';
  blocked?: false;
  siteId: string;
  assessmentTimestamp: string;
  simulationIntervalCount: number;
  coctBranch: {
    tariffPlan: TariffPlan;
    causalSummary: DispatchSummary;
    perfectForesightSummary: DispatchSummary;
  };
  eskomBranch: {
    tariffPlan: TariffPlan;
    causalSummary: DispatchSummary;
    perfectForesightSummary: DispatchSummary;
  };
  applicableDistributor: null;
  provenance: 'MODELLED';
  seed: number;
  computeDurationMs: number;
  staleTariffWarnings?: TwoBranchStaleTariffWarningRef[];
}

export interface TwoBranchStaleTariffResult {
  status: 'STALE_TARIFF_BLOCKED';
  blocked: true;
  siteId: string;
  assessmentTimestamp: string;
  simulationIntervalCount: number;
  coctBranch: null;
  eskomBranch: null;
  applicableDistributor: null;
  provenance: 'UNAVAILABLE';
  seed: number;
  computeDurationMs: number;
  staleTariffWarnings: TwoBranchStaleTariffWarningRef[];
  stalenessNotice: string;
}

export type TwoBranchComparisonResult =
  | TwoBranchActiveComparisonResult
  | TwoBranchStaleTariffResult;

export function isStaleTariffComparisonResult(
  result: TwoBranchComparisonResult
): result is TwoBranchStaleTariffResult {
  return result.blocked === true;
}
