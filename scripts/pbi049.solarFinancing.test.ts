/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: scripts/pbi049.solarFinancing.test.ts
 * PURPOSE:
 *   Comprehensive unit and contract test suite for PBI-049: Load Import (Derived Intervals Only),
 *   Solar & Battery Financing Model (NPV, IRR, Payback), and 3x3 Sensitivity Analysis (FEAT-SOL-001 S4).
 *
 * RESPONSIBILITIES:
 *   - Verify clean parsing of full annual 8760-hour series and summary calculations
 *   - Verify sub-hourly 15-minute and 30-minute interval aggregation with energy conservation
 *   - Validate fail-closed rejection of duplicate, out-of-order, negative, or malformed data
 *   - Verify 20-25 year cash flow generation, PV degradation, and tariff escalation
 *   - Verify battery capital replacement schedule incorporation in Year 10
 *   - Validate Newton-Raphson IRR convergence and payback linear interpolation
 *   - Verify 3x3 sensitivity matrix calculations and edge case handling
 *   - Verify Decision D-12 data minimization (zero raw CSV persistence)
 *
 * ARCHITECTURE ROLE:
 *   Quality regression test suite executed via `npx tsx scripts/pbi049.solarFinancing.test.ts`
 *   and registered into package.json test:quality.
 *
 * KEY ELEMENTS:
 *   - 12 comprehensive unit and scenario test assertions
 *   - LoadImportService and SolarFinancingEngine verification
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/solar/loadImportService.ts
 *   - src/services/solar/solarFinancingEngine.ts
 *   - src/types/solarFinancing.ts
 *
 * DATA FLOW:
 *   Input:  Test CSV fixtures and SolarFinancingInput configurations
 *   Output: Assertions verifying mathematical correctness, error indexing, and provenance
 *
 * CHANGE NOTES:
 *   - Authored for PBI-049 (FEAT-SOL-001 S4).
 *   - All tests run deterministically with zero network calls.
 *
 * AI AGENT NOTES:
 *   - Must pass with 100% success rate under node:test runner.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { LoadImportService } from '../src/services/solar/loadImportService.ts';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine.ts';
import { SolarFinancingInput } from '../src/types/solarFinancing.ts';

test('PBI-049: Load Import — Clean 8760 Hourly Series', () => {
  // Generate 8760 hourly CSV rows
  const header = 'timestamp,consumption_kwh';
  const rows: string[] = [header];

  const baseDate = new Date('2024-01-01T00:00:00.000Z');
  for (let i = 0; i < 8760; i++) {
    const d = new Date(baseDate.getTime() + i * 3600 * 1000);
    const hour = d.getUTCHours();
    // Diurnal variation: higher consumption during morning and evening
    const kwh = hour >= 6 && hour <= 22 ? 2.5 : 0.8;
    rows.push(`${d.toISOString()},${kwh}`);
  }

  const csvContent = rows.join('\n');
  const result = LoadImportService.parseLoadCsv(csvContent);

  assert.equal(result.valid, true, 'Parsing should succeed');
  assert.equal(result.errors.length, 0, 'There should be zero errors');
  assert.equal(result.intervals.length, 8760, 'Should produce 8760 hourly intervals');
  assert.equal(result.provenance, 'DERIVED_CUSTOMER_LOAD');

  assert.ok(result.summary, 'Summary should be generated');
  assert.equal(result.summary.isCompleteAnnualSeries, true);
  assert.equal(result.summary.intervalResolutionMinutes, 60);
  assert.equal(result.summary.peakDemandKw, 2.5);
  assert.equal(result.summary.baseDemandKw, 0.8);
  assert.ok(result.summary.totalAnnualConsumptionKwh > 10000, 'Total consumption should be calculated');
});

test('PBI-049: Load Import — 15-Minute Sub-Hourly Normalization with Energy Conservation', () => {
  // 4 intervals of 15 min for 1 hour: 0.5 kWh each -> 2.0 kWh total
  const csvContent = `timestamp,consumption
2024-01-01T00:00:00.000Z,0.5
2024-01-01T00:15:00.000Z,0.5
2024-01-01T00:30:00.000Z,0.5
2024-01-01T00:45:00.000Z,0.5
2024-01-01T01:00:00.000Z,1.0
2024-01-01T01:15:00.000Z,1.0
2024-01-01T01:30:00.000Z,1.0
2024-01-01T01:45:00.000Z,1.0`;

  const result = LoadImportService.parseLoadCsv(csvContent, { intervalUnit: 'KWH' });

  assert.equal(result.valid, true);
  assert.equal(result.intervals.length, 2, 'Should aggregate 8 15-min points into 2 hourly intervals');
  assert.equal(result.intervals[0].consumptionKwh, 2.0, 'Hour 0 should equal sum of 4 15-min readings (0.5 * 4 = 2.0)');
  assert.equal(result.intervals[1].consumptionKwh, 4.0, 'Hour 1 should equal sum of 4 15-min readings (1.0 * 4 = 4.0)');
  assert.equal(result.summary?.intervalResolutionMinutes, 15);
});

test('PBI-049: Load Import — 30-Minute Sub-Hourly Normalization with Power (kW) Conversion', () => {
  // 2 intervals of 30 min in kW: 10 kW each for 30 min -> 5 kWh each -> 10 kWh total
  const csvContent = `datetime;demand_kw
2024-01-01T00:00:00.000Z;10.0
2024-01-01T00:30:00.000Z;10.0
2024-01-01T01:00:00.000Z;20.0
2024-01-01T01:30:00.000Z;20.0`;

  const result = LoadImportService.parseLoadCsv(csvContent, { intervalUnit: 'KW' });

  assert.equal(result.valid, true);
  assert.equal(result.intervals.length, 2);
  assert.equal(result.intervals[0].consumptionKwh, 10.0, '10 kW * 1 hr = 10 kWh');
  assert.equal(result.intervals[1].consumptionKwh, 20.0, '20 kW * 1 hr = 20 kWh');
  assert.equal(result.summary?.intervalResolutionMinutes, 30);
});

test('PBI-049: Load Import — Fail-Closed Duplicate Timestamp Validation', () => {
  const csvContent = `timestamp,kwh
2024-01-01T00:00:00.000Z,1.2
2024-01-01T01:00:00.000Z,1.4
2024-01-01T01:00:00.000Z,1.5
2024-01-01T02:00:00.000Z,1.6`;

  const result = LoadImportService.parseLoadCsv(csvContent);

  assert.equal(result.valid, false, 'Should fail validation on duplicate timestamp');
  assert.equal(result.intervals.length, 0);
  assert.ok(result.errors.length > 0);
  assert.equal(result.errors[0].row, 4, 'Duplicate is on row 4');
  assert.ok(result.errors[0].reason.includes('Duplicate timestamp'));
});

test('PBI-049: Load Import — Fail-Closed Out-of-Order Timestamp Validation', () => {
  const csvContent = `timestamp,kwh
2024-01-01T00:00:00.000Z,1.2
2024-01-01T03:00:00.000Z,1.4
2024-01-01T02:00:00.000Z,1.5`;

  const result = LoadImportService.parseLoadCsv(csvContent);

  assert.equal(result.valid, false, 'Should fail validation on chronological disorder');
  assert.equal(result.intervals.length, 0);
  assert.equal(result.errors[0].row, 4, 'Out of order timestamp is on row 4');
  assert.ok(result.errors[0].reason.includes('chronological order'));
});

test('PBI-049: Load Import — Fail-Closed Negative and Non-Numeric Value Validation', () => {
  const csvContent = `timestamp,kwh
2024-01-01T00:00:00.000Z,1.2
2024-01-01T01:00:00.000Z,-3.5
2024-01-01T02:00:00.000Z,INVALID_NUMBER`;

  const result = LoadImportService.parseLoadCsv(csvContent);

  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 2, 'Should identify both malformed rows');
  assert.equal(result.errors[0].row, 3);
  assert.ok(result.errors[0].reason.includes('negative'));
  assert.equal(result.errors[1].row, 4);
  assert.ok(result.errors[1].reason.includes('non-numeric'));
});

test('PBI-049: Financing Engine — Base 20-Year Lifecycle Cash Flows & Simple Payback', () => {
  const input: SolarFinancingInput = {
    systemCapexZar: 150000,
    year1SavingsZar: 35000,
    annualOpexZar: 1500, // 1%
    systemLifespanYears: 20,
    discountRatePercent: 8.5,
    annualTariffEscalationPercent: 10.0,
    annualPvDegradationPercent: 0.5,
  };

  const metrics = SolarFinancingEngine.calculateFinancingMetrics(input);

  assert.equal(metrics.provenance, 'MODELLED');
  assert.equal(metrics.cashFlows.length, 20);

  // Year 1 cash flow checks
  const y1 = metrics.cashFlows[0];
  assert.equal(y1.year, 1);
  assert.equal(y1.pvYieldFactor, 1.0);
  assert.equal(y1.grossSavingsZar, 35000);
  assert.equal(y1.opexZar, 1500);
  assert.equal(y1.replacementCostZar, 0);
  assert.equal(y1.netCashFlowZar, 33500);

  // Simple payback check: R150,000 / ~R35,000-40,000 -> between 3.5 and 4.5 years
  assert.ok(metrics.simplePaybackYears !== null);
  assert.ok(metrics.simplePaybackYears >= 3.5 && metrics.simplePaybackYears <= 4.5, `Simple payback should be ~4.1 years, got ${metrics.simplePaybackYears}`);

  // Net Present Value check
  assert.ok(metrics.netPresentValueZar > 150000, 'NPV should be positive and substantial for standard commercial return');
  assert.ok(metrics.totalLifetimeNetBenefitZar > metrics.netPresentValueZar, 'Undiscounted lifetime net benefit > NPV');
});

test('PBI-049: Financing Engine — Battery Capital Replacement Schedule at Year 10 & Discounted Payback', () => {
  const input: SolarFinancingInput = {
    systemCapexZar: 180000,
    year1SavingsZar: 40000,
    systemLifespanYears: 20,
    discountRatePercent: 8.5,
    batteryReplacement: {
      replacementYear: 10,
      replacementCostZar: 45000,
    },
  };

  const metrics = SolarFinancingEngine.calculateFinancingMetrics(input);

  assert.equal(metrics.assumptions.batteryReplacementIncluded, true);

  // Year 9 vs Year 10 replacement cost
  const y9 = metrics.cashFlows[8];
  const y10 = metrics.cashFlows[9];

  assert.equal(y9.replacementCostZar, 0);
  assert.equal(y10.replacementCostZar, 45000);
  assert.ok(y10.netCashFlowZar < y9.netCashFlowZar, 'Year 10 net cash flow should reflect replacement cost reduction');

  assert.ok(metrics.discountedPaybackYears !== null);
  assert.ok(metrics.discountedPaybackYears >= 4.5 && metrics.discountedPaybackYears <= 6.5, `Discounted payback should be ~5.2 years, got ${metrics.discountedPaybackYears}`);
});

test('PBI-049: Financing Engine — Internal Rate of Return (IRR) Newton-Raphson Convergence', () => {
  const input: SolarFinancingInput = {
    systemCapexZar: 100000,
    year1SavingsZar: 25000,
    annualOpexZar: 0,
    systemLifespanYears: 20,
    annualTariffEscalationPercent: 0, // Flat for simple benchmark
    annualPvDegradationPercent: 0,
  };

  const metrics = SolarFinancingEngine.calculateFinancingMetrics(input);

  // Annual annuity of 25,000 for 20 years on 100,000 capex -> IRR is ~24.70%
  assert.ok(metrics.internalRateOfReturnPercent !== null);
  assert.ok(
    metrics.internalRateOfReturnPercent >= 24.6 && metrics.internalRateOfReturnPercent <= 24.8,
    `Expected IRR ~24.70%, got ${metrics.internalRateOfReturnPercent}%`
  );
});

test('PBI-049: Financing Engine — Zero Savings / Non-Viable Project Edge Cases', () => {
  const input: SolarFinancingInput = {
    systemCapexZar: 100000,
    year1SavingsZar: 0, // Zero savings
    systemLifespanYears: 20,
  };

  const metrics = SolarFinancingEngine.calculateFinancingMetrics(input);

  assert.equal(metrics.simplePaybackYears, null, 'Payback should be null when break-even is never reached');
  assert.equal(metrics.discountedPaybackYears, null);
  assert.equal(metrics.internalRateOfReturnPercent, null, 'IRR should be null when returns are zero/negative');
  assert.ok(metrics.netPresentValueZar < 0, 'NPV must be negative');
});

test('PBI-049: Financing Engine — 3x3 Sensitivity Analysis Matrix', () => {
  const input: SolarFinancingInput = {
    systemCapexZar: 120000,
    year1SavingsZar: 30000,
    annualTariffEscalationPercent: 10.0,
    discountRatePercent: 8.5,
  };

  const sensitivity = SolarFinancingEngine.runSensitivityAnalysis(input);

  assert.equal(sensitivity.scenarios.length, 9, 'Should produce a 3x3 grid of 9 scenarios');

  // Verify Capex multipliers: 0.9, 1.0, 1.1 (108000, 120000, 132000)
  const capexValues = [...new Set(sensitivity.scenarios.map((s) => s.adjustedCapexZar))];
  assert.deepEqual(capexValues, [108000, 120000, 132000]);

  // Verify Tariff Escalations: 8%, 10%, 12%
  const escValues = [...new Set(sensitivity.scenarios.map((s) => s.tariffEscalationPercent))];
  assert.deepEqual(escValues, [8.0, 10.0, 12.0]);

  // Higher escalation + lower capex should yield highest NPV
  const bestCase = sensitivity.scenarios.find(
    (s) => s.tariffEscalationPercent === 12.0 && s.capexMultiplier === 0.9
  );
  const worstCase = sensitivity.scenarios.find(
    (s) => s.tariffEscalationPercent === 8.0 && s.capexMultiplier === 1.1
  );

  assert.ok(bestCase && worstCase);
  assert.ok(bestCase.npvZar > worstCase.npvZar, 'Best case NPV must exceed worst case NPV');
  assert.ok((bestCase.simplePaybackYears ?? 99) < (worstCase.simplePaybackYears ?? 0), 'Best case payback must be faster');
});

test('PBI-049: Decision D-12 Data Minimization & Privacy Verification', () => {
  // Confirm that parsing does not write files or persist raw CSV content
  const secretCustomerName = 'CONFIDENTIAL_CUSTOMER_12345';
  const csvWithCustomerMarker = `timestamp,kwh,#_notes_${secretCustomerName}
2024-01-01T00:00:00.000Z,2.0,private_notes
2024-01-01T01:00:00.000Z,2.5,private_notes`;

  const result = LoadImportService.parseLoadCsv(csvWithCustomerMarker);
  assert.equal(result.valid, true);

  // Stringify the output and assert secret header note is nowhere in the returned object
  const serialized = JSON.stringify(result);
  assert.equal(
    serialized.includes(secretCustomerName),
    false,
    'Returned derived intervals must strip all customer metadata and private notes'
  );
});

test('PBI-049: Financing Engine — Annual OPEX Inflation Escalation, Inverter Replacement, LCOE & Section 12B', () => {
  const baseInput: SolarFinancingInput = {
    systemCapexZar: 200000,
    year1SavingsZar: 45000,
    annualOpexZar: 2000,
    annualOpexInflationPercent: 6.0,
    systemLifespanYears: 20,
    discountRatePercent: 8.5,
    year1PvYieldKwh: 14000,
    batteryReplacement: { replacementYear: 10, replacementCostZar: 40000 },
    inverterReplacement: { replacementYear: 12, replacementCostZar: 22000 },
  };

  const metrics = SolarFinancingEngine.calculateFinancingMetrics(baseInput);

  // OPEX must escalate every year
  for (let i = 1; i < metrics.cashFlows.length; i++) {
    assert.ok(
      metrics.cashFlows[i].opexZar > metrics.cashFlows[i - 1].opexZar,
      `Year ${i + 1} OPEX (${metrics.cashFlows[i].opexZar}) must exceed Year ${i} OPEX (${metrics.cashFlows[i - 1].opexZar})`
    );
  }

  // Both battery (Year 10) and inverter (Year 12) replacements scheduled
  assert.equal(metrics.cashFlows[9].replacementCostZar, 40000);
  assert.equal(metrics.cashFlows[11].replacementCostZar, 22000);
  assert.equal(metrics.assumptions.inverterReplacementIncluded, true);
  assert.equal(metrics.assumptions.batteryReplacementIncluded, true);

  // LCOE computed and positive
  assert.ok(metrics.lcoeZarPerKwh !== null && metrics.lcoeZarPerKwh > 0, 'LCOE must be positive ZAR/kWh');

  // Section 12B accelerated depreciation (100% Year 1 at 27% CIT)
  const commercialWith12B = SolarFinancingEngine.calculateFinancingMetrics({
    ...baseInput,
    section12bTax: { enabled: true, corporateTaxRatePercent: 27, schedule: '100_YEAR_1' },
  });
  assert.equal(commercialWith12B.assumptions.section12bTaxIncluded, true);
  assert.equal(commercialWith12B.totalTaxBenefitZar, 54000);
  assert.equal(commercialWith12B.cashFlows[0].taxBenefitZar, 54000);
  assert.ok(
    commercialWith12B.netPresentValueZar > metrics.netPresentValueZar,
    'Section 12B tax deduction must improve NPV'
  );
});

test('PBI-049: Financing Engine — Bisection Fallback IRR on Multi-Sign Cash Flows', () => {
  // Construct a multi-sign cash flow series with a heavy mid-life replacement
  // that causes Newton-Raphson from 10% to diverge or fail, verifying bisection converges cleanly.
  const cashFlows = Array.from({ length: 20 }, (_, idx) => {
    const year = idx + 1;
    const net = year === 2 ? -180000 : 35000;
    return {
      year,
      pvYieldFactor: 1,
      grossSavingsZar: Math.max(0, net),
      opexZar: 0,
      replacementCostZar: net < 0 ? -net : 0,
      netCashFlowZar: net,
      cumulativeCashFlowZar: 0,
      discountedCashFlowZar: 0,
    };
  });

  const irr = SolarFinancingEngine.calculateInternalRateOfReturn(100000, cashFlows);
  assert.ok(irr !== null && Number.isFinite(irr) && irr > 0, `Expected valid positive bisection IRR, got ${irr}`);

  // Verify NPV at returned IRR is close to 0
  const r = irr / 100;
  let npv = -100000;
  for (let t = 1; t <= cashFlows.length; t++) {
    npv += cashFlows[t - 1].netCashFlowZar / Math.pow(1 + r, t);
  }
  assert.ok(Math.abs(npv) < 500, `NPV at returned IRR (${irr}%) should be near zero, got ${npv}`);
});
