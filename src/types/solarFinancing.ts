/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/types/solarFinancing.ts
 * PURPOSE:
 *   Domain models, data contracts, and calculation interfaces for privacy-preserving
 *   Load Import (derived intervals) and Solar & Storage Financial Feasibility Modeling
 *   (PBI-049 / FEAT-SOL-001 S4).
 *
 * RESPONSIBILITIES:
 *   - Define normalized LoadIntervalRecord and LoadProfileSummary data structures
 *   - Specify fail-closed CSV parsing result and error report contracts (Decision D-12)
 *   - Define 20-25 year lifecycle cash flow, degradation, and replacement models (Decision D-26)
 *   - Define NPV, IRR, simple payback, discounted payback, and 3x3 sensitivity contracts
 *   - Enforce provenance labeling ('DERIVED_CUSTOMER_LOAD', 'MODELLED')
 *
 * ARCHITECTURE ROLE:
 *   Domain contract shared by LoadImportService, SolarFinancingEngine, and
 *   Express endpoints (/api/solar/load/parse and /api/solar/financing/calculate).
 *
 * KEY ELEMENTS:
 *   - LoadIntervalRecord, LoadParseError, LoadProfileSummary, ParseLoadCsvResult
 *   - BatteryReplacementSpec, SolarFinancingInput, YearlyCashFlowItem
 *   - SolarFinancingMetrics, SensitivityMatrixCell, FinancingSensitivityAnalysis
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 *
 * DATA FLOW:
 *   Input:  Raw customer load CSV string or SolarFinancingInput parameters
 *   Output: Derived LoadIntervalRecord[], LoadProfileSummary, SolarFinancingMetrics, and SensitivityMatrix
 *
 * CHANGE NOTES:
 *   - Authored for PBI-049 (FEAT-SOL-001 S4).
 *   - Enforces D-12: in-memory derived interval extraction with zero raw CSV storage.
 *   - Enforces D-26: capital replacement schedules, Newton-Raphson IRR, and 3x3 sensitivity.
 *
 * AI AGENT NOTES:
 *   - Raw customer CSV bytes must never be persisted to database or disk.
 *   - Every financial output carries explicit assumption disclaimers and the 'MODELLED' tag.
 * ============================================================
 */

export interface LoadIntervalRecord {
  timestamp: string; // ISO-8601 SAST (+02:00)
  hourOfDay: number; // 0..23
  dayOfWeek: number; // 0..6 (0 = Sunday)
  month: number; // 1..12
  consumptionKwh: number;
}

export interface LoadParseError {
  row: number;
  field: string;
  value: string;
  reason: string;
}

export interface LoadProfileSummary {
  totalAnnualConsumptionKwh: number;
  averageDailyConsumptionKwh: number;
  peakDemandKw: number;
  baseDemandKw: number;
  intervalCount: number;
  intervalResolutionMinutes: number; // 15, 30, or 60
  startDate: string;
  endDate: string;
  isCompleteAnnualSeries: boolean;
}

export interface ParseLoadCsvResult {
  valid: boolean;
  intervals: LoadIntervalRecord[];
  summary?: LoadProfileSummary;
  errors: LoadParseError[];
  provenance: 'DERIVED_CUSTOMER_LOAD';
}

export interface BatteryReplacementSpec {
  replacementYear: number; // e.g. 10
  replacementCostZar: number; // e.g. R45,000
}

export interface InverterReplacementSpec {
  replacementYear: number; // e.g. 12
  replacementCostZar: number; // e.g. R18,000
}

export interface Section12BTaxSpec {
  enabled: boolean;
  /** South African corporate income tax rate (default: 27%). */
  corporateTaxRatePercent?: number;
  /**
   * Depreciation schedule:
   * - '100_YEAR_1': 100% Year 1 allowance (PV <= 1 MW under Section 12B)
   * - '50_30_20': 50% Year 1, 30% Year 2, 20% Year 3
   * Defaults to '100_YEAR_1'.
   */
  schedule?: '100_YEAR_1' | '50_30_20';
}

export interface SolarFinancingInput {
  systemCapexZar: number; // Initial total installation capex
  year1SavingsZar: number; // From SolarDispatchEngine simulation
  annualOpexZar?: number; // Year 1 annual maintenance (default: 1% of capex)
  annualOpexInflationPercent?: number; // Annual OPEX inflation escalation (default: 5.5%)
  systemLifespanYears?: number; // Default: 20
  discountRatePercent?: number; // WACC / hurdle rate (default: 8.5%)
  annualTariffEscalationPercent?: number; // Default: 10.0%
  annualPvDegradationPercent?: number; // Default: 0.5%
  batteryReplacement?: BatteryReplacementSpec;
  inverterReplacement?: InverterReplacementSpec;
  /** Year-1 PV energy yield (kWh) used to compute discounted LCOE (ZAR/kWh). */
  year1PvYieldKwh?: number;
  /** Optional South African Section 12B accelerated depreciation for commercial systems. */
  section12bTax?: Section12BTaxSpec;
}

export interface YearlyCashFlowItem {
  year: number;
  pvYieldFactor: number;
  grossSavingsZar: number;
  opexZar: number;
  replacementCostZar: number;
  taxBenefitZar?: number;
  netCashFlowZar: number;
  cumulativeCashFlowZar: number;
  discountedCashFlowZar: number;
}

export interface SolarFinancingMetrics {
  simplePaybackYears: number | null; // null if cash flows never turn positive
  discountedPaybackYears: number | null; // null if discounted cash flows never turn positive
  netPresentValueZar: number;
  internalRateOfReturnPercent: number | null; // null if cash flows never turn positive or cannot converge
  lcoeZarPerKwh: number | null; // Levelised Cost of Energy (ZAR/kWh), null if year1PvYieldKwh not provided
  totalTaxBenefitZar: number;
  totalLifetimeSavingsZar: number;
  totalLifetimeNetBenefitZar: number;
  cashFlows: YearlyCashFlowItem[];
  sensitivityScenarios?: SensitivityMatrixCell[];
  provenance: 'MODELLED';
  assumptions: {
    lifespanYears: number;
    discountRatePercent: number;
    tariffEscalationPercent: number;
    pvDegradationPercent: number;
    opexPercent: number;
    opexInflationPercent: number;
    batteryReplacementIncluded: boolean;
    inverterReplacementIncluded: boolean;
    section12bTaxIncluded: boolean;
  };
}

export interface SensitivityMatrixCell {
  tariffEscalationPercent: number;
  capexMultiplier: number; // e.g. 0.9, 1.0, 1.1
  adjustedCapexZar: number;
  npvZar: number;
  simplePaybackYears: number | null;
  irrPercent: number | null;
}

export interface FinancingSensitivityAnalysis {
  baseMetrics: SolarFinancingMetrics;
  scenarios: SensitivityMatrixCell[];
}
