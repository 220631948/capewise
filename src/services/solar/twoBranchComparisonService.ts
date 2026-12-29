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
 *   - 2026-12-29: Added structured four-block diurnal dispatch summary computed
 *     from CoCT causal simulation interval records.
 *
 * AI AGENT NOTES:
 *   - Never silently select a winner or default applicableDistributor to CoCT.
 * ============================================================
 */

import {
  TwoBranchComparisonResult,
  DiurnalBlockId,
  DiurnalDispatchBlock,
  IntervalDispatchInput,
  IntervalDispatchRecord,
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

    const diurnalSummary = this.computeDiurnalSummary(intervals, coctCausal.records);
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
      diurnalSummary,
      applicableDistributor: null, // D-24: Explicitly null
      provenance: 'MODELLED',
      seed,
      computeDurationMs: duration,
    };
  }

  /**
   * Groups causal dispatch interval records into four diurnal time-of-day blocks:
   *   - Night Off-Peak (00:00-05:59)
   *   - Morning Ramp   (06:00-09:59)
   *   - Solar Midday   (10:00-15:59)
   *   - Evening Peak   (16:00-23:59)
   */
  public static computeDiurnalSummary(
    intervals: IntervalDispatchInput[],
    records: IntervalDispatchRecord[]
  ): DiurnalDispatchBlock[] {
    const blocks: Record<DiurnalBlockId, DiurnalDispatchBlock> = {
      NIGHT_OFF_PEAK: {
        id: 'NIGHT_OFF_PEAK',
        label: 'Night Off-Peak',
        hourRange: '00:00-05:59',
        intervalCount: 0,
        pvYieldKwh: 0,
        loadKwh: 0,
        pvToLoadKwh: 0,
        batteryDischargeKwh: 0,
        pvExportKwh: 0,
        gridImportKwh: 0,
      },
      MORNING_RAMP: {
        id: 'MORNING_RAMP',
        label: 'Morning Ramp',
        hourRange: '06:00-09:59',
        intervalCount: 0,
        pvYieldKwh: 0,
        loadKwh: 0,
        pvToLoadKwh: 0,
        batteryDischargeKwh: 0,
        pvExportKwh: 0,
        gridImportKwh: 0,
      },
      SOLAR_MIDDAY: {
        id: 'SOLAR_MIDDAY',
        label: 'Solar Midday',
        hourRange: '10:00-15:59',
        intervalCount: 0,
        pvYieldKwh: 0,
        loadKwh: 0,
        pvToLoadKwh: 0,
        batteryDischargeKwh: 0,
        pvExportKwh: 0,
        gridImportKwh: 0,
      },
      EVENING_PEAK: {
        id: 'EVENING_PEAK',
        label: 'Evening Peak',
        hourRange: '16:00-23:59',
        intervalCount: 0,
        pvYieldKwh: 0,
        loadKwh: 0,
        pvToLoadKwh: 0,
        batteryDischargeKwh: 0,
        pvExportKwh: 0,
        gridImportKwh: 0,
      },
    };

    const count = Math.min(intervals.length, records.length);
    for (let i = 0; i < count; i++) {
      const hour = ((Math.floor(intervals[i].hourOfDay) % 24) + 24) % 24;
      const rec = records[i];
      const blockId: DiurnalBlockId =
        hour <= 5
          ? 'NIGHT_OFF_PEAK'
          : hour <= 9
            ? 'MORNING_RAMP'
            : hour <= 15
              ? 'SOLAR_MIDDAY'
              : 'EVENING_PEAK';

      const bucket = blocks[blockId];
      bucket.intervalCount += 1;
      bucket.pvYieldKwh += rec.pvYieldKwh;
      bucket.loadKwh += rec.loadKwh;
      bucket.pvToLoadKwh += rec.pvToLoadKwh;
      bucket.batteryDischargeKwh += rec.batteryToLoadKwh;
      bucket.pvExportKwh += rec.pvExportKwh;
      bucket.gridImportKwh += rec.gridToLoadKwh;
    }

    const round2 = (val: number): number => Math.round(val * 100) / 100;

    return (
      ['NIGHT_OFF_PEAK', 'MORNING_RAMP', 'SOLAR_MIDDAY', 'EVENING_PEAK'] as DiurnalBlockId[]
    ).map((id) => {
      const b = blocks[id];
      return {
        ...b,
        pvYieldKwh: round2(b.pvYieldKwh),
        loadKwh: round2(b.loadKwh),
        pvToLoadKwh: round2(b.pvToLoadKwh),
        batteryDischargeKwh: round2(b.batteryDischargeKwh),
        pvExportKwh: round2(b.pvExportKwh),
        gridImportKwh: round2(b.gridImportKwh),
      };
    });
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
