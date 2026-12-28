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

  it('11. scales annual PV yield linearly between 5 kWp and 50 kWp using PVGIS v5.3 POA intervals', async () => {
    const pv5: PvSystemSpec = {
      systemCapacityKwp: 5.0,
      derateFactor: 0.85,
      tiltDegrees: 30,
      azimuthDegrees: 0,
    };
    const pv50: PvSystemSpec = {
      systemCapacityKwp: 50.0,
      derateFactor: 0.85,
      tiltDegrees: 30,
      azimuthDegrees: 0,
    };

    const [series5, series50] = await Promise.all([
      TwoBranchComparisonService.buildPvgisAnnualIntervals({
        lat: -33.9249,
        lon: 18.4241,
        pv: pv5,
        offlineOnly: true,
      }),
      TwoBranchComparisonService.buildPvgisAnnualIntervals({
        lat: -33.9249,
        lon: 18.4241,
        pv: pv50,
        offlineOnly: true,
      }),
    ]);

    assert.equal(series5.intervals.length, 8760);
    assert.equal(series50.intervals.length, 8760);

    const comp5 = TwoBranchComparisonService.compareBranches({
      siteId: 'ct-5kwp',
      intervals: series5.intervals,
      pv: pv5,
    });
    const comp50 = TwoBranchComparisonService.compareBranches({
      siteId: 'ct-50kwp',
      intervals: series50.intervals,
      pv: pv50,
    });

    const yield5 = comp5.coctBranch.causalSummary.totalPvYieldKwh;
    const yield50 = comp50.coctBranch.causalSummary.totalPvYieldKwh;
    const ratio = yield50 / yield5;

    assert.ok(yield5 > 5000, `5 kWp Cape Town yield (${yield5}) should be physically realistic`);
    assert.ok(
      Math.abs(ratio - 10) < 0.01,
      `50 kWp yield (${yield50}) must be ~10x 5 kWp yield (${yield5}), got ratio ${ratio}`
    );
    assert.ok(
      comp50.coctBranch.causalSummary.totalSavingsZar > comp5.coctBranch.causalSummary.totalSavingsZar,
      '50 kWp savings must exceed 5 kWp savings'
    );
    assert.ok(comp5.coctBranch.causalSummary.maxEnergyConservationDeltaKwh < 1e-6);
    assert.ok(comp50.coctBranch.causalSummary.maxEnergyConservationDeltaKwh < 1e-6);
    assert.ok(comp5.computeDurationMs < 250, `4-pass latency ${comp5.computeDurationMs}ms exceeded 250ms`);
  });

  it('12. decreases annual PV yield when azimuth changes from North (0°) to South (180°) in Cape Town', async () => {
    const pvNorth: PvSystemSpec = {
      systemCapacityKwp: 10.0,
      derateFactor: 0.85,
      tiltDegrees: 30,
      azimuthDegrees: 0,
    };
    const pvSouth: PvSystemSpec = {
      systemCapacityKwp: 10.0,
      derateFactor: 0.85,
      tiltDegrees: 30,
      azimuthDegrees: 180,
    };

    const [northSeries, southSeries] = await Promise.all([
      TwoBranchComparisonService.buildPvgisAnnualIntervals({
        lat: -33.9249,
        lon: 18.4241,
        pv: pvNorth,
        offlineOnly: true,
      }),
      TwoBranchComparisonService.buildPvgisAnnualIntervals({
        lat: -33.9249,
        lon: 18.4241,
        pv: pvSouth,
        offlineOnly: true,
      }),
    ]);

    const northComp = TwoBranchComparisonService.compareBranches({
      siteId: 'ct-north',
      intervals: northSeries.intervals,
      pv: pvNorth,
    });
    const southComp = TwoBranchComparisonService.compareBranches({
      siteId: 'ct-south',
      intervals: southSeries.intervals,
      pv: pvSouth,
    });

    assert.ok(
      northComp.coctBranch.causalSummary.totalPvYieldKwh >
        southComp.coctBranch.causalSummary.totalPvYieldKwh * 1.25,
      `North yield (${northComp.coctBranch.causalSummary.totalPvYieldKwh}) must exceed South yield (${southComp.coctBranch.causalSummary.totalPvYieldKwh})`
    );
  });
});
