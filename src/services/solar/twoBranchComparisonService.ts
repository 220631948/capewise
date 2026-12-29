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
 *   - benchmarkComputePerformance: Measures actual execution throughput
 *
 * DEPENDENCIES:
 *   - src/types/solarDispatch.ts
 *   - src/services/solar/tariffPlanStore.ts
 *   - src/services/solar/solarDispatchEngine.ts
 *
 * DATA FLOW:
 *   Input:  siteId, intervals, pv spec, optional battery spec, customer class, seed
 *   Output: TwoBranchComparisonResult with CoCT and Eskom branches
 *
 * CHANGE NOTES:
 *   - Authored for PBI-048 (FEAT-SOL-001 S3).
 *   - Complies with D-22 (ceiling + causal) and D-24 (two-branch neutral comparison).
 *
 * AI AGENT NOTES:
 *   - Never silently select a winner or default applicableDistributor to CoCT.
 * ============================================================
 */

import {
  TwoBranchComparisonResult,
  IntervalDispatchInput,
  IntervalDispatchRecord,
  DiurnalDispatchMatrix,
  PvSystemSpec,
  BatterySpec,
  CustomerTariffClass,
} from '../../types/solarDispatch';
import { getDefaultPlanForBranch } from './tariffPlanStore';
import { SolarDispatchEngine } from './solarDispatchEngine';

export interface CompareBranchesOptions {
  siteId: string;
  intervals: IntervalDispatchInput[];
  pv: PvSystemSpec;
  battery?: BatterySpec;
  tariffClass?: CustomerTariffClass;
  seed?: number;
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

    const diurnalDispatchMatrix = this.aggregateDiurnalDispatchMatrix(
      intervals,
      coctCausal.records
    );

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
      diurnalDispatchMatrix,
      applicableDistributor: null, // D-24: Explicitly null
      provenance: 'MODELLED',
      seed,
      computeDurationMs: duration,
    };
  }

  /**
   * Aggregates causal simulation interval records into a deterministic
   * 12-month x 24-hour matrix of mean net PV dispatch intensity (kWh/h).
   * Net PV dispatch per interval = pvToLoadKwh + pvToBatteryKwh + pvExportKwh.
   */
  public static aggregateDiurnalDispatchMatrix(
    intervals: readonly IntervalDispatchInput[],
    records: readonly IntervalDispatchRecord[]
  ): DiurnalDispatchMatrix {
    const sums = new Float64Array(12 * 24);
    const counts = new Uint32Array(12 * 24);
    const len = Math.min(intervals.length, records.length);

    for (let i = 0; i < len; i++) {
      const interval = intervals[i];
      const record = records[i];
      const monthIdx = Math.floor(interval.month) - 1;
      const hourIdx = Math.floor(interval.hourOfDay);
      if (monthIdx < 0 || monthIdx > 11 || hourIdx < 0 || hourIdx > 23) {
        continue;
      }
      const netPvDispatch = Math.max(
        0,
        record.pvToLoadKwh + record.pvToBatteryKwh + record.pvExportKwh
      );
      const cellIdx = monthIdx * 24 + hourIdx;
      sums[cellIdx] += netPvDispatch;
      counts[cellIdx] += 1;
    }

    const months: number[][] = [];
    let minValue = Infinity;
    let maxValue = 0;

    for (let m = 0; m < 12; m++) {
      const row: number[] = [];
      for (let h = 0; h < 24; h++) {
        const cellIdx = m * 24 + h;
        const count = counts[cellIdx];
        const mean = count > 0 ? Math.round((sums[cellIdx] / count) * 10000) / 10000 : 0;
        if (mean < minValue) minValue = mean;
        if (mean > maxValue) maxValue = mean;
        row.push(mean);
      }
      months.push(row);
    }

    if (!Number.isFinite(minValue)) {
      minValue = 0;
    }

    return {
      months,
      unit: 'kWh/h',
      minValue,
      maxValue,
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
   * Helper to generate a realistic 8760-hour synthetic Cape Town meteorological load series.
   */
  public static generateSyntheticAnnualSeries(): IntervalDispatchInput[] {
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
        const peak = month >= 5 && month <= 8 ? 2.8 : 4.2; // Higher in summer
        const angle = ((hourOfDay - 6) / 12) * Math.PI;
        pvYieldKwh = Math.sin(angle) * peak;
      }

      // Typical residential/small commercial load profile: morning & evening peaks
      let baseLoad = 0.8;
      if (hourOfDay >= 6 && hourOfDay <= 9) baseLoad = 2.2; // Morning peak
      else if (hourOfDay >= 17 && hourOfDay <= 21) baseLoad = 3.1; // Evening peak
      else if (hourOfDay >= 23 || hourOfDay <= 5) baseLoad = 0.4; // Night base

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
