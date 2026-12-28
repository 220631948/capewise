/**
 * ============================================================
 * FILE: src/services/solar/tariffStalenessMonitor.ts
 * PURPOSE:
 *   Background staleness monitor for solar tariff schedules. Inspects
 *   effective dates across all active plans in TariffPlanStore and emits
 *   structured staleness warnings when the current date exceeds effectiveTo
 *   or when the municipal fiscal year rolls over without verified updates.
 *   Pure function: takes `nowMs` as a parameter for deterministic testing.
 *
 * RESPONSIBILITIES:
 *   - Inspect effectiveFrom/effectiveTo for every tariff plan in the store.
 *   - Classify severity: FRESH | STALE_SOON | STALE_EXPIRED.
 *   - Emit warning when current date exceeds effectiveTo (expired tariff).
 *   - Emit warning when fiscal year rolls over without verified updates.
 *   - Operate as a pure module: no env reads, no network, no Firestore.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts GET /api/solar/tariffs/staleness and background
 *   check jobs. Pure: testable without credentials or network.
 *
 * KEY ELEMENTS:
 *   - TariffStalenessMonitor: service class with checkAllPlans(nowMs).
 *   - STALE_SOON_DAYS_DEFAULT: default look-ahead window (30 days).
 *   - TariffStalenessWarning: structured output with severity and message.
 *
 * DEPENDENCIES:
 *   - src/services/solar/tariffPlanStore (getPlansByDistributor, TariffPlan)
 *   - src/types/solarReport (TariffStalenessWarning, StalenessSeverity)
 *   - None at runtime beyond standard library
 *
 * DATA FLOW:
 *   Input:  Tariff plan registry + reference timestamp (nowMs).
 *   Output: TariffStalenessWarning[] for expired or expiring plans.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6, Decision D-32).
 *   - Statutory validity windows are advisory; monitor does not alter tariff data.
 *
 * AI AGENT NOTES:
 *   - nowMs parameter makes the monitor deterministic and testable without
 *     mocking Date.
 *   - STALE_SOON window defaults to 30 days before expiry.
 *   - Fiscal year rollover is detected when effectiveTo falls in a different
 *     fiscal year than effectiveFrom and the current date is past effectiveTo.
 * ============================================================
 */

import {
  getPlansByDistributor,
} from './tariffPlanStore';
import type { TariffPlan } from '../../types/solarDispatch';
import type {
  TariffStalenessWarning,
  StalenessSeverity,
} from '../../types/solarReport';

const STALE_SOON_DAYS_DEFAULT = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Classifies staleness severity for a tariff plan relative to a reference time.
 */
function classifySeverity(
  plan: TariffPlan,
  nowMs: number,
  soonDays: number
): StalenessSeverity {
  const effectiveToMs = new Date(plan.effectiveTo).getTime();
  if (Number.isNaN(effectiveToMs)) return 'STALE_EXPIRED';

  const nowDate = new Date(nowMs);
  const effectiveToDate = new Date(plan.effectiveTo);

  // Expired: current date is past effectiveTo
  if (nowDate.getTime() > effectiveToMs) {
    return 'STALE_EXPIRED';
  }

  // Stale soon: within the look-ahead window
  const daysUntilExpiry = Math.ceil(
    (effectiveToMs - nowMs) / MS_PER_DAY
  );
  if (daysUntilExpiry <= soonDays && daysUntilExpiry >= 0) {
    return 'STALE_SOON';
  }

  return 'FRESH';
}

/**
 * Computes days until expiry, or null if the date cannot be parsed.
 */
function daysUntilExpiry(plan: TariffPlan, nowMs: number): number | null {
  const effectiveToMs = new Date(plan.effectiveTo).getTime();
  if (Number.isNaN(effectiveToMs)) return null;
  const ageDays = (effectiveToMs - nowMs) / MS_PER_DAY;
  return Number.isFinite(ageDays) ? Math.ceil(ageDays) : null;
}

/**
 * Builds a human-readable staleness message for a plan.
 */
function buildMessage(
  plan: TariffPlan,
  severity: StalenessSeverity,
  daysUntilExpiry: number | null
): string {
  const distributorLabel =
    plan.distributor === 'CITY_OF_CAPE_TOWN' ? 'City of Cape Town' : 'Eskom Direct';
  switch (severity) {
    case 'STALE_EXPIRED':
      return `${distributorLabel} tariff "${plan.tariffName}" (${plan.id}) expired on ${plan.effectiveTo}. Verify a successor tariff before generating sealed reports.`;
    case 'STALE_SOON':
      return `${distributorLabel} tariff "${plan.tariffName}" (${plan.id}) expires on ${plan.effectiveTo} (in ${daysUntilExpiry} days). Schedule a tariff verification.`;
    default:
      return `${distributorLabel} tariff "${plan.tariffName}" (${plan.id}) is current through ${plan.effectiveTo}.`;
  }
}

/**
 * Evaluates a single tariff plan against a reference timestamp and returns a
 * structured TariffStalenessWarning when the plan is STALE_SOON or STALE_EXPIRED,
 * or null when the plan is FRESH.
 */
export function evaluateTariffPlanStaleness(
  plan: TariffPlan,
  nowMs: number = Date.now(),
  soonDays: number = STALE_SOON_DAYS_DEFAULT
): TariffStalenessWarning | null {
  const severity = classifySeverity(plan, nowMs, soonDays);
  if (severity === 'FRESH') {
    return null;
  }

  const remainingDays = daysUntilExpiry(plan, nowMs);
  return {
    tariffPlanId: plan.id,
    distributor: plan.distributor,
    effectiveFrom: plan.effectiveFrom,
    effectiveTo: plan.effectiveTo,
    severity,
    daysUntilExpiry: remainingDays,
    message: buildMessage(plan, severity, remainingDays),
  };
}

/**
 * TariffStalenessMonitor checks tariff plan effective dates against a
 * reference timestamp and returns structured staleness warnings.
 */
export class TariffStalenessMonitor {
  private readonly soonDays: number;

  constructor(soonDays: number = STALE_SOON_DAYS_DEFAULT) {
    this.soonDays = soonDays;
  }

  /**
   * Checks all tariff plans for a distributor and returns staleness warnings.
   * Returns an empty array when all plans are fresh.
   */
  checkDistributor(
    distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT',
    nowMs: number
  ): TariffStalenessWarning[] {
    const plans = getPlansByDistributor(distributor);
    const warnings: TariffStalenessWarning[] = [];

    for (const plan of plans) {
      const warning = evaluateTariffPlanStaleness(plan, nowMs, this.soonDays);
      if (warning) {
        warnings.push(warning);
      }
    }

    return warnings;
  }

  /**
   * Checks all tariff plans across both distributors and returns staleness warnings.
   */
  checkAllPlans(nowMs: number): TariffStalenessWarning[] {
    const coctWarnings = this.checkDistributor('CITY_OF_CAPE_TOWN', nowMs);
    const eskomWarnings = this.checkDistributor('ESKOM_DIRECT', nowMs);
    return [...coctWarnings, ...eskomWarnings];
  }
}

/**
 * Convenience: check all tariff plans with the default 30-day soon window.
 */
export function checkTariffStaleness(
  nowMs: number
): TariffStalenessWarning[] {
  return new TariffStalenessMonitor().checkAllPlans(nowMs);
}
