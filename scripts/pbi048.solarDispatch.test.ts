/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: scripts/pbi048.solarDispatch.test.ts
 * PURPOSE:
 *   Test suite and benchmark for PBI-048 Solar Dispatch Engine, Tariff Plan
 *   Store, and Two-Branch Comparison Service (FEAT-SOL-001).
 *
 * RESPONSIBILITIES:
 *   - Verify CoCT and Eskom tariff plan schedules and TOU period resolution
 *   - Validate VAT reconciliation and discrepancy flagging
 *   - Verify per-interval energy conservation across PV, battery, load, and grid
 *   - Test strict export revenue rules (zero revenue when export is unapproved)
 *   - Verify state-of-charge bounding within [minSoc, maxSoc]
 *   - Verify causal vs perfect-foresight modes and determinism
 *   - Verify two-branch comparison neutrality (applicableDistributor === null)
 *   - Execute compute performance benchmark over 8760-hour annual series
 *
 * ARCHITECTURE ROLE:
 *   TDD regression test suite wired into quality gates.
 *
 * KEY ELEMENTS:
 *   - Test suites for TariffPlanStore, SolarDispatchEngine, TwoBranchComparisonService
 *   - Energy conservation and state-of-charge invariants
 *   - Compute performance benchmark assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/types/solarDispatch.ts
 *   - src/services/solar/tariffPlanStore.ts
 *   - src/services/solar/solarDispatchEngine.ts
 *   - src/services/solar/twoBranchComparisonService.ts
 *
 * CHANGE NOTES:
 *   - Authored for PBI-048.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COCT_RESIDENTIAL_HOME_USER,
  COCT_COMMERCIAL_SMALL_TOU,
  ESKOM_DIRECT_HOMEPOWER,
  ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
  resolveElectricitySeason,
  resolveTouPeriod,
  resolveActiveEnergyRate,
  reconcileTariffVat,
  getDefaultPlanForBranch,
} from '../src/services/solar/tariffPlanStore';
import { SolarDispatchEngine } from '../src/services/solar/solarDispatchEngine';
import { TwoBranchComparisonService } from '../src/services/solar/twoBranchComparisonService';
import {
  IntervalDispatchInput,
  BatterySpec,
  PvSystemSpec,
  TariffPlan,
} from '../src/types/solarDispatch';

describe('PBI-048 — Tariff Plan Store', () => {
  it('1. provides dated CoCT and Eskom tariff plans with correct metadata', () => {
    assert.equal(COCT_RESIDENTIAL_HOME_USER.distributor, 'CITY_OF_CAPE_TOWN');
    assert.equal(COCT_RESIDENTIAL_HOME_USER.effectiveFiscalYear, '2026/2027');
    assert.equal(COCT_RESIDENTIAL_HOME_USER.exportApproved, false);
    assert.equal(COCT_RESIDENTIAL_HOME_USER.exportTariffZarPerKwh, 1.25);
    assert.equal(COCT_RESIDENTIAL_HOME_USER.netBillingCreditCap, true);
    assert.ok(
      Array.isArray(COCT_RESIDENTIAL_HOME_USER.incliningBlocks) &&
        COCT_RESIDENTIAL_HOME_USER.incliningBlocks.length >= 2,
      'CoCT residential plan must define inclining block tiers'
    );

    assert.equal(ESKOM_DIRECT_HOMEPOWER.distributor, 'ESKOM_DIRECT');
    assert.equal(ESKOM_DIRECT_HOMEPOWER.exportApproved, false);
    assert.equal(ESKOM_DIRECT_HOMEPOWER.exportTariffZarPerKwh, 0.0);

    const coctDefault = getDefaultPlanForBranch('CITY_OF_CAPE_TOWN', 'RESIDENTIAL');
    assert.equal(coctDefault.id, COCT_RESIDENTIAL_HOME_USER.id);

    const eskomCommercial = getDefaultPlanForBranch('ESKOM_DIRECT', 'COMMERCIAL_SMALL');
    assert.equal(eskomCommercial.id, ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id);
  });

  it('2. resolves electricity seasons correctly for Western Cape / South Africa', () => {
    // Winter / High Demand = June (6), July (7), August (8)
    assert.equal(resolveElectricitySeason(6), 'HIGH_DEMAND');
    assert.equal(resolveElectricitySeason(7), 'HIGH_DEMAND');
    assert.equal(resolveElectricitySeason(8), 'HIGH_DEMAND');

    // Summer / Low Demand = January (1), December (12), etc.
    assert.equal(resolveElectricitySeason(1), 'LOW_DEMAND');
    assert.equal(resolveElectricitySeason(3), 'LOW_DEMAND');
    assert.equal(resolveElectricitySeason(11), 'LOW_DEMAND');
  });

  it('3. resolves TOU periods across weekday peak, standard, and off-peak hours', () => {
    // High Demand Weekday (e.g. Month 7, Wednesday=3)
    // Peak: 07:00 (hour 7), 18:00 (hour 18)
    assert.equal(resolveTouPeriod(7, 3, 7), 'PEAK');
    assert.equal(resolveTouPeriod(7, 3, 18), 'PEAK');

    // Standard: 12:00 (hour 12)
    assert.equal(resolveTouPeriod(7, 3, 12), 'STANDARD');

    // Off-Peak: 02:00 (hour 2), 23:00 (hour 23)
    assert.equal(resolveTouPeriod(7, 3, 2), 'OFF_PEAK');
    assert.equal(resolveTouPeriod(7, 3, 23), 'OFF_PEAK');

    // Sunday (dayOfWeek = 0) is always Off-Peak
    assert.equal(resolveTouPeriod(7, 0, 18), 'OFF_PEAK');
  });

  it('4. reconciles VAT figures and flags discrepancies without altering published values', () => {
    // Clean VAT: 100 * 1.15 = 115
    const clean = reconcileTariffVat(100, 115);
    assert.equal(clean.calculatedInclVat, 115);
    assert.equal(clean.discrepancyFlagged, false);

    // Discrepant published rate: exVat 781.07 * 1.15 = 898.23 vs published 893.23 (D-25)
    const discrepant = reconcileTariffVat(781.07, 893.23);
    assert.equal(discrepant.calculatedInclVat, 898.231);
    assert.equal(discrepant.publishedInclVat, 893.23);
    assert.equal(discrepant.discrepancyFlagged, true);
  });
});

describe('PBI-048 — Solar & Battery Dispatch Engine', () => {
  const defaultPv: PvSystemSpec = {
    systemCapacityKwp: 5.0,
    derateFactor: 0.85,
  };

  const defaultBattery: BatterySpec = {
    capacityKwh: 10.0,
    maxContinuousPowerKw: 5.0,
    roundTripEfficiency: 0.9,
    minSocPercent: 10,
    maxSocPercent: 95,
    initialSocPercent: 50,
  };

  it('5. enforces strict per-interval energy conservation', () => {
    const intervals: IntervalDispatchInput[] = [
      { timestamp: '2024-07-01T08:00:00Z', hourOfDay: 8, dayOfWeek: 1, month: 7, pvYieldKwh: 1.0, loadKwh: 2.5 },
      { timestamp: '2024-07-01T12:00:00Z', hourOfDay: 12, dayOfWeek: 1, month: 7, pvYieldKwh: 4.5, loadKwh: 1.0 },
      { timestamp: '2024-07-01T20:00:00Z', hourOfDay: 20, dayOfWeek: 1, month: 7, pvYieldKwh: 0.0, loadKwh: 3.0 },
    ];

    const result = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: defaultBattery,
      tariffPlan: COCT_RESIDENTIAL_HOME_USER,
      mode: 'CAUSAL',
    });

    assert.equal(result.records.length, 3);
    assert.ok(result.summary.maxEnergyConservationDeltaKwh < 1e-4, 'Energy conservation delta must be < 1e-4');

    for (const rec of result.records) {
      // PV balance: yield == toLoad + toBattery + export + curtail
      const pvSum = rec.pvToLoadKwh + rec.pvToBatteryKwh + rec.pvExportKwh + rec.pvCurtailKwh;
      assert.ok(Math.abs(rec.pvYieldKwh - pvSum) < 1e-3, 'PV energy balance must hold');

      // Load balance: load == pvToLoad + batteryToLoad + gridToLoad
      const loadSum = rec.pvToLoadKwh + rec.batteryToLoadKwh + rec.gridToLoadKwh;
      assert.ok(Math.abs(rec.loadKwh - loadSum) < 1e-3, 'Load energy balance must hold');
    }
  });

  it('6. strictly enforces zero export revenue when export is unapproved (Eskom branch)', () => {
    const intervals: IntervalDispatchInput[] = [
      { timestamp: '2024-07-01T12:00:00Z', hourOfDay: 12, dayOfWeek: 1, month: 7, pvYieldKwh: 8.0, loadKwh: 0.5 },
    ];

    const result = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: { ...defaultBattery, initialSocPercent: 95 }, // Full battery
      tariffPlan: ESKOM_DIRECT_HOMEPOWER, // exportApproved: false
      mode: 'CAUSAL',
    });

    const record = result.records[0];
    assert.equal(record.pvExportKwh, 0, 'pvExportKwh must be zero for unapproved export');
    assert.ok(record.pvCurtailKwh > 0, 'Excess PV must be curtailed when export is unapproved');
    assert.equal(record.gridExportRevenueZar, 0, 'gridExportRevenue must be zero');
    assert.equal(result.summary.totalExportRevenueZar, 0, 'totalExportRevenue must be zero');
  });

  it('7. bounds battery state of charge strictly within [minSoc, maxSoc]', () => {
    // Long series with excessive generation followed by heavy night load
    const intervals: IntervalDispatchInput[] = [];
    for (let h = 0; h < 24; h++) {
      intervals.push({
        timestamp: `2024-07-01T${String(h).padStart(2, '0')}:00:00Z`,
        hourOfDay: h,
        dayOfWeek: 1,
        month: 7,
        pvYieldKwh: h >= 8 && h <= 16 ? 6.0 : 0.0,
        loadKwh: h >= 18 && h <= 23 ? 5.0 : 0.5,
      });
    }

    const result = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: defaultBattery,
      tariffPlan: COCT_RESIDENTIAL_HOME_USER,
      mode: 'CAUSAL',
    });

    for (const rec of result.records) {
      assert.ok(
        rec.batterySocPercent >= defaultBattery.minSocPercent - 0.01,
        `SOC ${rec.batterySocPercent}% must not fall below minSoc ${defaultBattery.minSocPercent}%`
      );
      assert.ok(
        rec.batterySocPercent <= defaultBattery.maxSocPercent + 0.01,
        `SOC ${rec.batterySocPercent}% must not exceed maxSoc ${defaultBattery.maxSocPercent}%`
      );
    }
  });

  it('8. produces bit-identical results for deterministic seeded runs', () => {
    const intervals: IntervalDispatchInput[] = [
      { timestamp: '2024-07-01T10:00:00Z', hourOfDay: 10, dayOfWeek: 1, month: 7, pvYieldKwh: 3.5, loadKwh: 1.2 },
      { timestamp: '2024-07-01T11:00:00Z', hourOfDay: 11, dayOfWeek: 1, month: 7, pvYieldKwh: 4.2, loadKwh: 1.5 },
      { timestamp: '2024-07-01T12:00:00Z', hourOfDay: 12, dayOfWeek: 1, month: 7, pvYieldKwh: 4.8, loadKwh: 1.8 },
    ];

    const runA = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: defaultBattery,
      tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
      mode: 'PERFECT_FORESIGHT',
      seed: 12345,
    });

    const runB = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: defaultBattery,
      tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
      mode: 'PERFECT_FORESIGHT',
      seed: 12345,
    });

    assert.deepEqual(runA.summary, runB.summary, 'Summary must be bit-identical across runs');
    assert.deepEqual(runA.records, runB.records, 'Records must be bit-identical across runs');
  });

  it('9. applies CoCT residential inclining block tariff (IBT) tiers across 600 kWh monthly boundary', () => {
    // 700 kWh in a single month (700 hours x 1 kWh, zero PV) -> 600 kWh at Block 1 + 100 kWh at Block 2
    const intervals: IntervalDispatchInput[] = [];
    for (let h = 0; h < 700; h++) {
      const day = Math.floor(h / 24) + 1;
      const hour = h % 24;
      intervals.push({
        timestamp: `2026-07-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`,
        hourOfDay: hour,
        dayOfWeek: day % 7,
        month: 7,
        pvYieldKwh: 0,
        loadKwh: 1.0,
      });
    }

    const result = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      tariffPlan: COCT_RESIDENTIAL_HOME_USER,
      mode: 'CAUSAL',
    });

    const blocks = COCT_RESIDENTIAL_HOME_USER.incliningBlocks!;
    const expectedEnergyCost = 600 * blocks[0].rateZarPerKwh + 100 * blocks[1].rateZarPerKwh;
    assert.ok(
      Math.abs(result.summary.actualGridCostZar - expectedEnergyCost) < 0.05,
      `Expected IBT cost ~${expectedEnergyCost}, got ${result.summary.actualGridCostZar}`
    );
    assert.equal(result.records[0].gridImportRateZarPerKwh, blocks[0].rateZarPerKwh);
    assert.equal(result.records[650].gridImportRateZarPerKwh, blocks[1].rateZarPerKwh);
  });

  it('10. enforces CoCT SSEG net-billing credit cap when caller opts in to exportApproved', () => {
    // High PV export + low load so uncapped export credits exceed electricity charges
    const intervals: IntervalDispatchInput[] = [];
    for (let h = 0; h < 48; h++) {
      const day = Math.floor(h / 24) + 1;
      const hour = h % 24;
      intervals.push({
        timestamp: `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`,
        hourOfDay: hour,
        dayOfWeek: day % 7,
        month: 12,
        pvYieldKwh: hour >= 8 && hour <= 16 ? 12.0 : 0.0,
        loadKwh: 0.2,
      });
    }

    const exportEnabledPlan: TariffPlan = {
      ...COCT_RESIDENTIAL_HOME_USER,
      exportApproved: true,
    };

    const result = SolarDispatchEngine.runSimulation({
      intervals,
      pv: { systemCapacityKwp: 10, derateFactor: 1.0 },
      tariffPlan: exportEnabledPlan,
      mode: 'CAUSAL',
    });

    const maxAnnualCharges =
      result.summary.actualGridCostZar + result.summary.fixedDailyChargesTotalZar;
    assert.equal(result.summary.exportCreditCapped, true, 'Excess SSEG export credits must be capped');
    assert.ok(
      (result.summary.uncappedExportRevenueZar ?? 0) > result.summary.totalExportRevenueZar,
      'Uncapped export revenue must exceed capped export revenue'
    );
    assert.ok(
      result.summary.totalExportRevenueZar <= maxAnnualCharges + 0.01,
      'Capped export credits must not exceed annual electricity charges'
    );
    assert.ok(result.summary.netEnergyCostZar >= -0.01, 'Net electricity cost cannot go negative under net-billing cap');
  });
});

describe('PBI-048 — Two-Branch Comparison & Compute Benchmark', () => {
  it('9. computes CoCT and Eskom branches simultaneously with applicableDistributor = null', () => {
    const intervals: IntervalDispatchInput[] = [
      { timestamp: '2024-07-01T08:00:00Z', hourOfDay: 8, dayOfWeek: 1, month: 7, pvYieldKwh: 2.0, loadKwh: 1.8 },
      { timestamp: '2024-07-01T12:00:00Z', hourOfDay: 12, dayOfWeek: 1, month: 7, pvYieldKwh: 4.5, loadKwh: 1.2 },
      { timestamp: '2024-07-01T18:00:00Z', hourOfDay: 18, dayOfWeek: 1, month: 7, pvYieldKwh: 0.0, loadKwh: 2.5 },
    ];

    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'site-test-123',
      intervals,
      pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
      battery: {
        capacityKwh: 10.0,
        maxContinuousPowerKw: 5.0,
        roundTripEfficiency: 0.9,
        minSocPercent: 10,
        maxSocPercent: 95,
        initialSocPercent: 50,
      },
    });

    // D-24: Neutrality invariant
    assert.equal(comparison.applicableDistributor, null, 'applicableDistributor must be explicitly null');
    assert.equal(comparison.provenance, 'MODELLED');
    assert.ok(comparison.coctBranch.causalSummary.totalSavingsZar > 0);
    assert.ok(comparison.eskomBranch.causalSummary.totalSavingsZar > 0);
    assert.equal(comparison.coctBranch.tariffPlan.distributor, 'CITY_OF_CAPE_TOWN');
    assert.equal(comparison.eskomBranch.tariffPlan.distributor, 'ESKOM_DIRECT');
  });

  it('10. executes compute performance benchmark over 8760 annual hours within SLA', () => {
    const benchmark = TwoBranchComparisonService.benchmarkComputePerformance();

    assert.equal(benchmark.intervalCount, 8760);
    assert.ok(benchmark.passedBenchmark, 'Annual 8760-hour 4-pass simulation must complete under SLA');
    assert.ok(
      benchmark.throughputIntervalsPerSec > 50_000,
      `Throughput (${benchmark.throughputIntervalsPerSec} intervals/sec) must exceed 50,000 intervals/sec`
    );
  });
});
