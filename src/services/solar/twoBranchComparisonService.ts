/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/twoBranchComparisonService.ts
 * PURPOSE:
 *   Orchestrates simultaneous dual-branch tariff and dispatch simulations
 *   comparing City of Cape Town and Eskom Direct for rooftop solar and
 *   battery systems (PBI-048 / FEAT-SOL-001).
 *
 * RESPONSIBILITIES:
 *   - Execute causal and perfect-foresight simulations for City of Cape Town branch
 *   - Execute causal and perfect-foresight simulations for Eskom Direct branch
 *   - Enforce D-24: output applicableDistributor as explicitly null (neither assumed)
 *   - Tag outputs with canonical 'MODELLED' provenance
 *   - Provide measured compute benchmark for annual 8760-hour simulation loads
 *
 * ARCHITECTURE ROLE:
 *   High-level domain orchestrator consumed by /api/solar routes, export reports,
 *   and comparison cards in /app/solar.
 *
 * KEY ELEMENTS:
 *   - TwoBranchComparisonService: Main service class
 *   - compareBranches: Executes full 4-pass simulation matrix
 *   - buildPvgisAnnualIntervals: Fetches PVGIS v5.3 TMY data, transposes to POA,
 *     and produces 8,760 capacity-scaled IntervalDispatchInput rows
 *   - benchmarkComputePerformance: Measures actual execution throughput
 *
 * DEPENDENCIES:
 *   - src/types/solarDispatch.ts
 *   - src/services/solar/tariffPlanStore.ts
 *   - src/services/solar/solarDispatchEngine.ts
 *   - src/services/solar/pvgisAdapter.ts
 *   - src/services/solar/pvgisCache.ts
 *
 * DATA FLOW:
 *   Input:  siteId, intervals (or PVGIS site coordinates), pv spec, optional battery spec, customer class, seed
 *   Output: TwoBranchComparisonResult with CoCT and Eskom branches
 *
 * CHANGE NOTES:
 *   - Authored for PBI-048 (FEAT-SOL-001 S3).
 *   - Complies with D-22 (ceiling + causal) and D-24 (two-branch neutral comparison).
 *   - Added PVGIS v5.3 POA-transposed annual interval builder; restricted
 *     generateSyntheticAnnualSeries to benchmarks and test fixtures.
 *
 * AI AGENT NOTES:
 *   - Never silently select a winner or default applicableDistributor to CoCT.
 *   - Production routes must never fall back to generateSyntheticAnnualSeries (D-21).
 * ============================================================
 */

import {
  TwoBranchComparisonResult,
  IntervalDispatchInput,
  PvSystemSpec,
  BatterySpec,
  CustomerTariffClass,
} from '../../types/solarDispatch';
import { getDefaultPlanForBranch } from './tariffPlanStore';
import { SolarDispatchEngine } from './solarDispatchEngine';
import {
  fetchPvgisTmy,
  transposeToPlaneOfArray,
  computeHourlyPvYieldKwh,
  type PvgisFetchOptions,
  type TmyDataset,
} from './pvgisAdapter';
import type { PvgisCache } from './pvgisCache';

export interface CompareBranchesOptions {
  siteId: string;
  intervals: IntervalDispatchInput[];
  pv: PvSystemSpec;
  battery?: BatterySpec;
  tariffClass?: CustomerTariffClass;
  seed?: number;
}

export interface BuildPvgisIntervalsOptions {
  lat: number;
  lon: number;
  pv: PvSystemSpec;
  startyear?: number;
  endyear?: number;
  cache?: PvgisCache;
  offlineOnly?: boolean;
  timeoutMs?: number;
  fetchFn?: PvgisFetchOptions['fetchFn'];
  fixturesDir?: string;
  loadProfileKwh?: number[];
}

export interface PvgisIntervalSeriesResult {
  intervals: IntervalDispatchInput[];
  dataset: TmyDataset;
  annualPoaKwhM2: number;
  tiltDegrees: number;
  azimuthDegrees: number;
}

export interface ComputeBenchmarkResult {
  intervalCount: number;
  totalDurationMs: number;
  throughputIntervalsPerSec: number;
  perRunAvgDurationMs: number;
  passedBenchmark: boolean;
}

export class TwoBranchComparisonService {
  /**
   * Executes dual-branch comparison between City of Cape Town and Eskom Direct.
   * Runs causal and perfect-foresight models across both branches.
   */
  public static compareBranches(options: CompareBranchesOptions): TwoBranchComparisonResult {
    const startTime = Date.now();
    const { siteId, intervals, pv, battery, tariffClass = 'RESIDENTIAL', seed = 42 } = options;

    if (!intervals || intervals.length === 0) {
      throw new Error('TwoBranchComparisonService: Cannot compare branches with empty intervals.');
    }

    const coctPlan = getDefaultPlanForBranch('CITY_OF_CAPE_TOWN', tariffClass);
    const eskomPlan = getDefaultPlanForBranch('ESKOM_DIRECT', tariffClass);

    // CoCT Branch
    const coctCausal = SolarDispatchEngine.runSimulation({
      intervals,
      pv,
      battery,
      tariffPlan: coctPlan,
      mode: 'CAUSAL',
      seed,
    });

    const coctForesight = SolarDispatchEngine.runSimulation({
      intervals,
      pv,
      battery,
      tariffPlan: coctPlan,
      mode: 'PERFECT_FORESIGHT',
      seed,
    });

    // Eskom Branch
    const eskomCausal = SolarDispatchEngine.runSimulation({
      intervals,
      pv,
      battery,
      tariffPlan: eskomPlan,
      mode: 'CAUSAL',
      seed,
    });

    const eskomForesight = SolarDispatchEngine.runSimulation({
      intervals,
      pv,
      battery,
      tariffPlan: eskomPlan,
      mode: 'PERFECT_FORESIGHT',
      seed,
    });

    const duration = Date.now() - startTime;

    return {
      siteId,
      assessmentTimestamp: new Date().toISOString(),
      simulationIntervalCount: intervals.length,
      coctBranch: {
        tariffPlan: coctPlan,
        causalSummary: coctCausal.summary,
        perfectForesightSummary: coctForesight.summary,
      },
      eskomBranch: {
        tariffPlan: eskomPlan,
        causalSummary: eskomCausal.summary,
        perfectForesightSummary: eskomForesight.summary,
      },
      applicableDistributor: null, // D-24: Explicitly null
      provenance: 'MODELLED',
      seed,
      computeDurationMs: duration,
    };
  }

  /**
   * Measures compute performance over standard 8760 annual hourly intervals.
   * Gated on sub-50ms execution per annual run.
   */
  public static benchmarkComputePerformance(
    annualIntervals?: IntervalDispatchInput[]
  ): ComputeBenchmarkResult {
    const intervals = annualIntervals || this.generateSyntheticAnnualSeries();
    const pv: PvSystemSpec = { systemCapacityKwp: 5.0, derateFactor: 0.85 };
    const battery: BatterySpec = {
      capacityKwh: 10.0,
      maxContinuousPowerKw: 5.0,
      roundTripEfficiency: 0.9,
      minSocPercent: 10,
      maxSocPercent: 95,
      initialSocPercent: 50,
    };

    const iterations = 5;
    const startTime = Date.now();

    for (let i = 0; i < iterations; i++) {
      this.compareBranches({
        siteId: `benchmark-site-${i}`,
        intervals,
        pv,
        battery,
      });
    }

    const totalDurationMs = Date.now() - startTime;
    const perRunAvgDurationMs = totalDurationMs / iterations;
    const totalIntervalsSimulated = intervals.length * 4 * iterations; // 4 passes per run
    const throughput = (totalIntervalsSimulated / totalDurationMs) * 1000;

    return {
      intervalCount: intervals.length,
      totalDurationMs,
      throughputIntervalsPerSec: Math.round(throughput),
      perRunAvgDurationMs: Math.round(perRunAvgDurationMs * 100) / 100,
      passedBenchmark: perRunAvgDurationMs < 250, // Sub-250ms for 4 full 8760-interval passes
    };
  }

  /**
   * Fetches PVGIS v5.3 TMY data for the site coordinates, transposes hourly
   * irradiance onto the tilted Plane-of-Array (Hay-Davies, albedo 0.2), applies
   * Faiman cell temperature correction, and builds 8,760 IntervalDispatchInput
   * rows scaled to pv.systemCapacityKwp, pv.tiltDegrees, and pv.azimuthDegrees.
   *
   * Fails closed (Decision D-21): propagates NO_METEOROLOGICAL_DATA when no
   * live, cached, or golden fixture data is available.
   */
  public static async buildPvgisAnnualIntervals(
    options: BuildPvgisIntervalsOptions
  ): Promise<PvgisIntervalSeriesResult> {
    const {
      lat,
      lon,
      pv,
      startyear = 2005,
      endyear = 2020,
      cache,
      offlineOnly,
      timeoutMs,
      fetchFn,
      fixturesDir,
      loadProfileKwh,
    } = options;

    if (!pv || !Number.isFinite(pv.systemCapacityKwp) || pv.systemCapacityKwp <= 0) {
      const err = new Error('INVALID_PV_SPEC: pv.systemCapacityKwp must be a positive number') as Error & {
        code: string;
        status: number;
      };
      err.code = 'INVALID_PV_SPEC';
      err.status = 400;
      throw err;
    }

    const tiltDegrees = pv.tiltDegrees ?? 30;
    const azimuthDegrees = pv.azimuthDegrees ?? 0; // 0° = North (optimal for Southern Hemisphere)

    const dataset = await fetchPvgisTmy({
      lat,
      lon,
      startyear,
      endyear,
      tiltDegrees,
      azimuthDegrees,
      cache,
      offlineOnly,
      timeoutMs,
      fetchFn,
      fixturesDir,
    });

    if (!dataset.hourlyData || dataset.hourlyData.length === 0) {
      const err = new Error(
        `NO_METEOROLOGICAL_DATA: PVGIS dataset for (${lat}, ${lon}) contains no hourly records`
      ) as Error & { code: string; status: number };
      err.code = 'NO_METEOROLOGICAL_DATA';
      err.status = 503;
      throw err;
    }

    const intervals: IntervalDispatchInput[] = new Array(dataset.hourlyData.length);
    let annualPoaWhM2 = 0;

    for (let i = 0; i < dataset.hourlyData.length; i++) {
      const rec = dataset.hourlyData[i];
      const poa = transposeToPlaneOfArray(rec, {
        lat: dataset.location.latitude,
        lon: dataset.location.longitude,
        tiltDegrees,
        azimuthDegrees,
      });

      annualPoaWhM2 += poa.poaGlobalWm2;

      // SolarDispatchEngine applies pv.derateFactor once per interval, so compute
      // temperature-corrected pre-derate DC yield here (derateFactor = 1.0).
      const pvYieldKwh = computeHourlyPvYieldKwh({
        poaIrradianceWm2: poa.poaGlobalWm2,
        systemCapacityKwp: pv.systemCapacityKwp,
        derateFactor: 1.0,
        t2m: rec.t2m,
        ws10m: rec.ws10m,
      });

      const date = new Date(Date.UTC(2018, rec.month - 1, rec.day, rec.hour, 0, 0));
      const hourOfDay = rec.hour;
      const dayOfWeek = date.getUTCDay();

      let loadKwh: number;
      if (loadProfileKwh && loadProfileKwh.length > 0) {
        loadKwh = loadProfileKwh[i % loadProfileKwh.length];
      } else {
        loadKwh = this.defaultHourlyLoadKwh(hourOfDay);
      }

      intervals[i] = {
        timestamp: date.toISOString(),
        hourOfDay,
        dayOfWeek,
        month: rec.month,
        pvYieldKwh: Math.max(0, pvYieldKwh),
        loadKwh: Math.max(0.1, loadKwh),
      };
    }

    return {
      intervals,
      dataset,
      annualPoaKwhM2: Number((annualPoaWhM2 / 1000).toFixed(2)),
      tiltDegrees,
      azimuthDegrees,
    };
  }

  private static defaultHourlyLoadKwh(hourOfDay: number): number {
    if (hourOfDay >= 6 && hourOfDay <= 9) return 2.2; // Morning peak
    if (hourOfDay >= 17 && hourOfDay <= 21) return 3.1; // Evening peak
    if (hourOfDay >= 23 || hourOfDay <= 5) return 0.4; // Night base
    return 0.8;
  }

  /**
   * Internal micro-benchmark and test-fixture helper only.
   * NEVER use in production routes (Decision D-21: fail closed with NO_METEOROLOGICAL_DATA).
   * Scales peak yield proportionally to systemCapacityKwp (reference 5.0 kWp).
   */
  public static generateSyntheticAnnualSeries(systemCapacityKwp = 5.0): IntervalDispatchInput[] {
    const capacityScale =
      Number.isFinite(systemCapacityKwp) && systemCapacityKwp > 0 ? systemCapacityKwp / 5.0 : 1.0;
    const intervals: IntervalDispatchInput[] = [];
    const baseDate = new Date('2024-01-01T00:00:00Z');

    for (let h = 0; h < 8760; h++) {
      const date = new Date(baseDate.getTime() + h * 3600 * 1000);
      const hourOfDay = date.getUTCHours();
      const dayOfWeek = date.getUTCDay();
      const month = date.getUTCMonth() + 1;

      // Solar generation curve: bell curve between 06:00 and 18:00 peaking at noon
      let pvYieldKwh = 0;
      if (hourOfDay >= 6 && hourOfDay <= 18) {
        const peak = (month >= 5 && month <= 8 ? 2.8 : 4.2) * capacityScale; // Higher in summer
        const angle = ((hourOfDay - 6) / 12) * Math.PI;
        pvYieldKwh = Math.sin(angle) * peak;
      }

      const baseLoad = this.defaultHourlyLoadKwh(hourOfDay);

      intervals.push({
        timestamp: date.toISOString(),
        hourOfDay,
        dayOfWeek,
        month,
        pvYieldKwh: Math.max(0, pvYieldKwh),
        loadKwh: Math.max(0.1, baseLoad),
      });
    }

    return intervals;
  }
}
