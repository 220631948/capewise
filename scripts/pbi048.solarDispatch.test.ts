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
    assert.equal(COCT_RESIDENTIAL_HOME_USER.exportApproved, true);
    assert.equal(COCT_RESIDENTIAL_HOME_USER.exportTariffZarPerKwh, 1.25);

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

describe('PBI-048 — 24h Rolling DP Foresight, SOC, Reserve & Interval Scaling', () => {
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

  it('11. S4: PERFECT_FORESIGHT achieves strictly lower net cost and higher savings than CAUSAL on CoCT & Eskom TOU', () => {
    const annualIntervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();

    for (const plan of [COCT_COMMERCIAL_SMALL_TOU, ESKOM_DIRECT_COMMERCIAL_MINIFLEX]) {
      const causal = SolarDispatchEngine.runSimulation({
        intervals: annualIntervals,
        pv: defaultPv,
        battery: defaultBattery,
        tariffPlan: plan,
        mode: 'CAUSAL',
      });
      const foresight = SolarDispatchEngine.runSimulation({
        intervals: annualIntervals,
        pv: defaultPv,
        battery: defaultBattery,
        tariffPlan: plan,
        mode: 'PERFECT_FORESIGHT',
      });

      assert.ok(
        foresight.summary.netEnergyCostZar < causal.summary.netEnergyCostZar,
        `${plan.id}: foresight net cost (${foresight.summary.netEnergyCostZar}) must be strictly lower than causal (${causal.summary.netEnergyCostZar})`
      );
      assert.ok(
        foresight.summary.totalSavingsZar > causal.summary.totalSavingsZar,
        `${plan.id}: foresight savings (${foresight.summary.totalSavingsZar}) must be strictly higher than causal (${causal.summary.totalSavingsZar})`
      );
      assert.ok(
        foresight.summary.maxEnergyConservationDeltaKwh < 1e-6,
        `${plan.id}: foresight conservation delta must be < 1e-6`
      );
      assert.ok(
        foresight.summary.selfConsumptionPercent >= 0 && foresight.summary.selfConsumptionPercent <= 100,
        `${plan.id}: selfConsumptionPercent (${foresight.summary.selfConsumptionPercent}) must stay in [0, 100]`
      );

      // Verify exportApproved === false rule holds in PERFECT_FORESIGHT
      if (!plan.exportApproved) {
        assert.equal(foresight.summary.totalPvExportKwh, 0);
        assert.equal(foresight.summary.totalExportRevenueZar, 0);
        assert.ok(foresight.records.every((r) => r.pvExportKwh === 0 && r.gridExportRevenueZar === 0));
      }
    }
  });

  it('12. enables OFF_PEAK gridToBatteryKwh arbitrage and accounts for it in grid import/cost without inflating self-consumption', () => {
    // Winter weekday (July Tuesday): no PV, constant load across off-peak and peak hours
    const intervals: IntervalDispatchInput[] = [];
    for (let h = 0; h < 24; h++) {
      intervals.push({
        timestamp: `2025-07-01T${String(h).padStart(2, '0')}:00:00+02:00`,
        hourOfDay: h,
        dayOfWeek: 2,
        month: 7,
        pvYieldKwh: 0,
        loadKwh: 2.0,
      });
    }

    const foresight = SolarDispatchEngine.runSimulation({
      intervals,
      pv: defaultPv,
      battery: { ...defaultBattery, initialSocPercent: 10 },
      tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
      mode: 'PERFECT_FORESIGHT',
    });

    const offPeakGridCharges = foresight.records.filter(
      (r) => r.touPeriod === 'OFF_PEAK' && r.gridToBatteryKwh > 0
    );
    assert.ok(
      offPeakGridCharges.length > 0,
      'Foresight DP must charge from grid during OFF_PEAK when TOU spread exceeds round-trip loss'
    );

    // Verify grid import and cost include gridToBatteryKwh
    const expectedImport = foresight.records.reduce(
      (sum, r) => sum + r.gridToLoadKwh + r.gridToBatteryKwh,
      0
    );
    assert.ok(
      Math.abs(foresight.summary.totalGridImportKwh - expectedImport) < 0.05,
      'totalGridImportKwh must include both gridToLoad and gridToBattery'
    );

    const expectedCost = foresight.records.reduce(
      (sum, r) => sum + (r.gridToLoadKwh + r.gridToBatteryKwh) * r.gridImportRateZarPerKwh,
      0
    );
    assert.ok(
      Math.abs(foresight.summary.actualGridCostZar - expectedCost) < 0.05,
      'actualGridCostZar must include gridToBattery charging cost'
    );

    // Zero PV -> self-consumption must remain 0% despite grid-to-battery arbitrage discharge
    assert.equal(foresight.summary.selfConsumptionKwh, 0);
    assert.equal(foresight.summary.selfConsumptionPercent, 0);
    assert.ok(foresight.summary.maxEnergyConservationDeltaKwh < 1e-6);
  });

  it('13. S6: honors explicit initialSocPercent: 0 and keeps selfConsumptionPercent within [0, 100]', () => {
    const zeroPvIntervals: IntervalDispatchInput[] = [
      { timestamp: '2025-07-01T18:00:00+02:00', hourOfDay: 18, dayOfWeek: 2, month: 7, pvYieldKwh: 0, loadKwh: 3.0 },
    ];

    for (const mode of ['CAUSAL', 'PERFECT_FORESIGHT'] as const) {
      const res = SolarDispatchEngine.runSimulation({
        intervals: zeroPvIntervals,
        pv: defaultPv,
        battery: { ...defaultBattery, initialSocPercent: 0 },
        tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
        mode,
      });

      assert.equal(res.records[0].batterySocKwh, 0, `${mode}: initialSocPercent 0 must start at 0 kWh`);
      assert.equal(res.records[0].batteryToLoadKwh, 0, `${mode}: must discharge 0 kWh when starting at 0% SOC with 0 PV`);
      assert.equal(res.records[0].gridToLoadKwh, 3.0);
      assert.equal(res.summary.selfConsumptionPercent, 0);
    }

    // Even with a pre-charged 90% battery and tiny PV yield, self-consumption must never exceed 100%
    const smallPvIntervals: IntervalDispatchInput[] = [
      { timestamp: '2025-07-01T18:00:00+02:00', hourOfDay: 18, dayOfWeek: 2, month: 7, pvYieldKwh: 1.0, loadKwh: 5.0 },
    ];
    const precharged = SolarDispatchEngine.runSimulation({
      intervals: smallPvIntervals,
      pv: { systemCapacityKwp: 5.0, derateFactor: 1.0 },
      battery: { ...defaultBattery, initialSocPercent: 90 },
      tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
      mode: 'CAUSAL',
    });

    assert.ok(
      precharged.summary.selfConsumptionPercent <= 100,
      `selfConsumptionPercent (${precharged.summary.selfConsumptionPercent}%) must never exceed 100%`
    );
    assert.equal(precharged.summary.selfConsumptionPercent, 100);
  });

  it('14. scales battery power limits and fixed daily charges by intervalDurationHours: 0.5', () => {
    const halfHourIntervals: IntervalDispatchInput[] = Array.from({ length: 48 }, (_, idx) => {
      const hourOfDay = Math.floor(idx / 2);
      const min = idx % 2 === 0 ? '00' : '30';
      return {
        timestamp: `2025-07-01T${String(hourOfDay).padStart(2, '0')}:${min}:00+02:00`,
        hourOfDay,
        dayOfWeek: 2,
        month: 7,
        pvYieldKwh: hourOfDay >= 10 && hourOfDay <= 14 ? 4.0 : 0.0,
        loadKwh: hourOfDay >= 17 && hourOfDay <= 20 ? 4.0 : 0.5,
      };
    });

    const battery5kw: BatterySpec = {
      capacityKwh: 20.0,
      maxContinuousPowerKw: 5.0,
      roundTripEfficiency: 0.9,
      minSocPercent: 10,
      maxSocPercent: 95,
      initialSocPercent: 50,
    };

    for (const mode of ['CAUSAL', 'PERFECT_FORESIGHT'] as const) {
      const resHalf = SolarDispatchEngine.runSimulation({
        intervals: halfHourIntervals,
        pv: { systemCapacityKwp: 10.0, derateFactor: 1.0 },
        battery: battery5kw,
        tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
        mode,
        intervalDurationHours: 0.5,
      });

      // Max charge or discharge per 30-min interval must not exceed 5.0 kW * 0.5 h = 2.5 kWh
      for (const rec of resHalf.records) {
        assert.ok(
          rec.pvToBatteryKwh + rec.gridToBatteryKwh <= 2.5 + 1e-3,
          `${mode}: 30-min charge (${rec.pvToBatteryKwh + rec.gridToBatteryKwh}) must not exceed 2.5 kWh`
        );
        assert.ok(
          rec.batteryToLoadKwh <= 2.5 + 1e-3,
          `${mode}: 30-min discharge (${rec.batteryToLoadKwh}) must not exceed 2.5 kWh`
        );
      }

      // 48 intervals * 0.5 hours = 24 hours = 1 day of fixed daily charges
      assert.equal(
        resHalf.summary.fixedDailyChargesTotalZar,
        COCT_COMMERCIAL_SMALL_TOU.fixedDailyChargeZar,
        `${mode}: 48 half-hour intervals must bill exactly 1 day of fixed daily charges`
      );
    }
  });

  it('15. enforces backupReserveSocPercent floor in both CAUSAL and PERFECT_FORESIGHT modes', () => {
    const heavyLoadDay: IntervalDispatchInput[] = Array.from({ length: 24 }, (_, h) => ({
      timestamp: `2025-07-01T${String(h).padStart(2, '0')}:00:00+02:00`,
      hourOfDay: h,
      dayOfWeek: 2,
      month: 7,
      pvYieldKwh: 0,
      loadKwh: 4.0,
    }));

    const batteryWithReserve: BatterySpec = {
      capacityKwh: 10.0,
      maxContinuousPowerKw: 5.0,
      roundTripEfficiency: 0.9,
      minSocPercent: 10,
      backupReserveSocPercent: 20,
      maxSocPercent: 95,
      initialSocPercent: 50,
    };

    for (const mode of ['CAUSAL', 'PERFECT_FORESIGHT'] as const) {
      const res = SolarDispatchEngine.runSimulation({
        intervals: heavyLoadDay,
        pv: defaultPv,
        battery: batteryWithReserve,
        tariffPlan: COCT_COMMERCIAL_SMALL_TOU,
        mode,
      });

      for (const rec of res.records) {
        assert.ok(
          rec.batterySocPercent >= 20 - 0.01,
          `${mode}: SOC (${rec.batterySocPercent}%) must never discharge below backupReserveSocPercent (20%)`
        );
      }
      assert.ok(res.summary.maxEnergyConservationDeltaKwh < 1e-6);
    }
  });
});
