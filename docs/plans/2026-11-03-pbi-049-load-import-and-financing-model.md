<!--
FILE: docs/plans/2026-11-03-pbi-049-load-import-and-financing-model.md
PURPOSE: Authoritative Level A TDD Implementation Plan for PBI-049: Load Import (Derived Intervals Only), Financial Modeling (NPV/IRR/Payback), and Sensitivity Analysis under FEAT-SOL-001.
LAST-VERIFIED: 2026-11-03
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-11-03: Created following completion of PBI-048 prerequisite. Specifies privacy-preserving load parser (D-12), financial engine with replacement schedules, sensitivity matrix, Express API routes, and 4-phase TDD test strategy.
- 2026-11-04: Implementation complete and verified. All domain contracts (`src/types/solarFinancing.ts`), `LoadImportService` (`src/services/solar/loadImportService.ts`), `SolarFinancingEngine` (`src/services/solar/solarFinancingEngine.ts`), Express routes (`POST /api/solar/load/parse`, `POST /api/solar/financing/calculate` in `server.ts`), and 12 TDD tests (`scripts/pbi049.solarFinancing.test.ts`) implemented. Tests wired into `package.json` `test:quality`. Verified: 12/12 test pass, `tsc` clean on solar files, `eslint` clean, `test:quality` 166/166 PASS, `governance:gate` PASS, `security:gate` PASS, `docs:mermaid` PASS. `docs:links` has 9 pre-existing broken links in `docs/research/RES-004-*.md`, unrelated to this change.
-->

# Implementation Plan — `PBI-049`: Load Import (Derived Intervals Only) & Financing Model (`FEAT-SOL-001` S4)

> **Mode:** IMPLEMENTED (§21.3). PBI-049 is fully implemented and verified under parent feature `FEAT-SOL-001` (Solar & Storage Intelligence).
> **For Autonomous Coding Agents:** Implementation is complete; all 12 TDD tests pass and are wired into `package.json` `test:quality`. No further implementation work remains.

---

## 1. Goal & Business Problem

To accurately evaluate the commercial feasibility and return on investment (ROI) for rooftop solar PV and battery storage systems, property owners and energy advisors need:
1. **Accurate Consumption Profiles:** Real customer interval data (smart meter or utility CSV export) rather than generic synthetic curves. However, raw energy consumption is highly sensitive data (POPIA / privacy risk).
2. **Robust Financial Feasibility:** Calculations including simple payback, Net Present Value (NPV), Internal Rate of Return (IRR), and Levelized Cost of Energy (LCOE) that account for realistic capital replacement schedules (e.g. battery inverter or cell replacements at Year 10) and annual PV degradation.
3. **Escalation & Sensitivity Analysis:** Stress-testing returns across varying municipal tariff escalation rates (e.g. 8%–14%), discount rates, and capital expenditure variations.

`PBI-049` delivers the **Load Import Engine** and **Solar Financing Engine**:
- **Privacy-Preserving Load Parser (Decision D-12):** Stream/parse uploaded customer interval CSVs into derived hourly consumption summaries and discard raw bytes immediately. Zero persistence of raw CSVs.
- **Fail-Closed Validation:** Reject malformed, duplicate, overlapping, out-of-order, or wrong-timezone interval series with actionable error messages referencing exact line numbers.
- **20–25 Year Lifecycle Cash Flow & Financing Model (Decision D-26):** Compute Capex, Opex, PV degradation, battery replacement schedules, tariff escalation, Simple Payback, Discounted Payback, NPV, and IRR via deterministic Newton-Raphson approximation.
- **Multi-Scenario Sensitivity Matrix:** 3x3 scenario evaluation across tariff escalation and Capex variations.
- **Provenance & Transparency:** Output labeled `MODELLED`, carrying explicit financial assumptions and zero unverified statutory claims.

---

## 2. Document Control & Backlog Traceability

| Field | Value |
|---|---|
| **PBI ID** | `PBI-049` |
| **Title** | **Load Import (Derived Intervals Only) and Financing Model** |
| **Parent Feature** | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) (Solar & Storage Intelligence) |
| **Delivery Phase** | Phase S4 (per `docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md` §6) |
| **Priority / Complexity** | `P1` / `M` |
| **Prerequisites** | `PBI-048` (Solar & Battery Dispatch Engine, Tariff Plan Store, Two-Branch Comparison — **VERIFIED / CURRENT**) |
| **Governing ADRs** | `ADR-0027` (Solar & Storage Intelligence Architecture), `ADR-0025` (Explainable Scoring) |
| **Authoritative Decisions** | `D-11` (Provenance labels), `D-12` (Derived intervals only / discard raw CSV), `D-26` (NPV, replacement schedule, IRR, sensitivity) |

---

## 3. Architecture & Domain Contracts

### 3.1 Domain Types (`src/types/solarFinancing.ts`)

```typescript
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

export interface SolarFinancingInput {
  systemCapexZar: number; // Initial total installation capex
  year1SavingsZar: number; // From SolarDispatchEngine simulation
  annualOpexZar?: number; // Annual maintenance (default: 1% of capex)
  systemLifespanYears?: number; // Default: 20
  discountRatePercent?: number; // WACC / hurdle rate (default: 8.5%)
  annualTariffEscalationPercent?: number; // Default: 10.0%
  annualPvDegradationPercent?: number; // Default: 0.5%
  batteryReplacement?: BatteryReplacementSpec;
}

export interface YearlyCashFlowItem {
  year: number;
  pvYieldFactor: number;
  grossSavingsZar: number;
  opexZar: number;
  replacementCostZar: number;
  netCashFlowZar: number;
  cumulativeCashFlowZar: number;
  discountedCashFlowZar: number;
}

export interface SolarFinancingMetrics {
  simplePaybackYears: number;
  discountedPaybackYears: number;
  netPresentValueZar: number;
  internalRateOfReturnPercent: number | null; // null if cash flows never turn positive
  totalLifetimeSavingsZar: number;
  totalLifetimeNetBenefitZar: number;
  levelizedCostOfEnergyZarPerKwh?: number;
  cashFlows: YearlyCashFlowItem[];
  provenance: 'MODELLED';
  assumptions: {
    lifespanYears: number;
    discountRatePercent: number;
    tariffEscalationPercent: number;
    pvDegradationPercent: number;
    opexPercent: number;
  };
}

export interface SensitivityMatrixCell {
  tariffEscalationPercent: number;
  capexMultiplier: number; // e.g. 0.9, 1.0, 1.1
  npvZar: number;
  simplePaybackYears: number;
  irrPercent: number | null;
}

export interface FinancingSensitivityAnalysis {
  baseMetrics: SolarFinancingMetrics;
  scenarios: SensitivityMatrixCell[];
}
```

---

## 4. Detailed Component Specifications

### 4.1 Load Import Service (`src/services/solar/loadImportService.ts`)
- **CSV Parsing:** Accept raw CSV string (supporting standard columns: `Timestamp/Date/Time`, `Consumption/kWh/kW/Energy/Value`).
- **Interval Detection:** Automatically identify interval resolution (15-min, 30-min, 60-min). Normalizes sub-hourly data into standard hourly intervals.
- **Fail-Closed Validation:**
  - Duplicate timestamps $\implies$ reject with `Row N: Duplicate timestamp`.
  - Overlapping or reversed chronology $\implies$ reject with `Row N: Timestamp out of chronological order`.
  - Non-numeric or negative consumption $\implies$ reject with `Row N: Invalid negative or non-numeric consumption`.
  - Missing timestamp/value column headers $\implies$ reject with `Missing required header column`.
- **Data Minimization (D-12):** Stream/parse in-memory. Zero file caching or database persistence of raw CSV strings.

### 4.2 Solar Financing Engine (`src/services/solar/solarFinancingEngine.ts`)
- **Cash Flow Simulation:** For each year $t \in [1..N]$:
  $$\text{grossSavings}_t = \text{year1Savings} \times (1 - \text{degradation})^{t-1} \times (1 + \text{escalation})^{t-1}$$
  $$\text{netCashFlow}_t = \text{grossSavings}_t - \text{opex}_t - \text{replacementCost}_t$$
  $$\text{discountedCashFlow}_t = \frac{\text{netCashFlow}_t}{(1 + r)^t}$$
- **Net Present Value (NPV):**
  $$NPV = -\text{Capex} + \sum_{t=1}^{N} \frac{\text{netCashFlow}_t}{(1 + r)^t}$$
- **Internal Rate of Return (IRR):** Solve for $r$ such that $NPV(r) = 0$ using iterative Newton-Raphson approximation with bounds checks.
- **Simple & Discounted Payback:** Interpolate exact break-even year when cumulative cash flow crosses zero.
- **Sensitivity Matrix:** Evaluate a $3 \times 3$ grid varying Tariff Escalation ($-2\%$, Base, $+2\%$) and Capex ($-10\%$, Base, $+10\%$).

### 4.3 Express Routes (`server.ts`)
- `POST /api/solar/load/parse`: Authenticated, body: `{ csvContent: string, intervalUnit?: 'KWH' | 'KW' }` returning `ParseLoadCsvResult`. Rate-limited via `planningLimiter`.
- `POST /api/solar/financing/calculate`: Authenticated, body: `SolarFinancingInput` returning `FinancingSensitivityAnalysis`.

---

## 5. Test Strategy & TDD Matrix (`scripts/pbi049.solarFinancing.test.ts`)

### Test Cases:
1. **Load Import — Clean 8760 Hourly Series:** Parse standard 8760-hour CSV; assert 8760 intervals generated, summary metrics computed accurately, and zero validation errors.
2. **Load Import — 15-Minute Sub-Hourly Normalization:** Parse 15-minute smart meter series; assert correctly aggregated to 60-minute intervals with energy conservation ($kWh_{hourly} = \sum kWh_{15min}$).
3. **Load Import — Duplicate & Out-of-Order Error Handling:** Input CSV with duplicate timestamp at row 15; assert validation failure with exact row number and field identified.
4. **Load Import — Negative & Malformed Value Handling:** Input CSV with negative consumption value at row 8; assert validation failure with exact row number and explanation.
5. **Financing Engine — Base Cash Flow & Simple Payback:** R150,000 capex, R35,000 year 1 savings, 10% tariff escalation, 0.5% degradation; verify year-by-year cash flows and simple payback of ~4.1 years.
6. **Financing Engine — NPV & Discounted Payback with Battery Replacement:** Include R40,000 battery replacement at Year 10; verify replacement cost subtracted in Year 10 cash flow and correct NPV discounting.
7. **Financing Engine — IRR Convergence:** Verify Newton-Raphson converges to accurate IRR within 0.01% tolerance against reference financial formula.
8. **Financing Engine — Negative Cash Flow Edge Case:** Zero savings case; assert NPV is negative, payback is null/infinity, and IRR returns null without crashing.
9. **Sensitivity Matrix:** Verify 9-cell matrix correctly calculates sensitivity variations for Capex and Tariff escalation.
10. **Express Route Contract Tests:** Verify `POST /api/solar/load/parse` and `POST /api/solar/financing/calculate` with authentication, input validation, and proper JSON payload structures.

---

## 6. Execution Plan & Quality Gates

### Phase Sequence:
- **Phase 1:** Author domain contracts in `src/types/solarFinancing.ts`.
- **Phase 2:** Implement `LoadImportService` in `src/services/solar/loadImportService.ts`.
- **Phase 3:** Implement `SolarFinancingEngine` in `src/services/solar/solarFinancingEngine.ts`.
- **Phase 4:** Mount Express endpoints in `server.ts` and write end-to-end contract tests in `scripts/pbi049.solarFinancing.test.ts`.
- **Phase 5:** Wire test suite into `package.json` `test:quality` and run all repository quality gates (`tsc`, `eslint`, `test:quality`, `governance:gate`, `security:gate`, `compliance:check`, `docs:links`).

---

## 7. Risk Mitigation & Compliance

- **POPIA / Data Privacy:** Raw customer CSV bytes are never written to disk, database, or cache. Only in-memory derived intervals and aggregate statistics are returned (Decision D-12).
- **False Precision Guard:** Every financial output carries explicit assumption disclaimers and the `MODELLED` provenance tag (Decision D-11).
- **Newton-Raphson Stability:** Bound max iterations (100) and clamp derivative near zero to avoid division by zero on degenerate cash flow profiles.
