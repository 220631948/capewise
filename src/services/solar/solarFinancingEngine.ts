/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/solarFinancingEngine.ts
 * PURPOSE:
 *   Comprehensive financial modeling engine for Solar PV & Battery storage feasibility
 *   evaluations, calculating multi-year lifecycle cash flows, replacement schedules,
 *   NPV, Newton-Raphson IRR, and 3x3 sensitivity matrices (PBI-049 / FEAT-SOL-001 S4).
 *
 * RESPONSIBILITIES:
 *   - Simulate 20-25 year cash flows factoring in annual PV degradation and tariff escalation
 *   - Account for mid-life battery / inverter capital replacement schedules (Decision D-26)
 *   - Compute exact Simple Payback and Discounted Payback with sub-year linear interpolation
 *   - Compute Net Present Value (NPV) using configurable hurdle discount rates
 *   - Calculate Internal Rate of Return (IRR) via iterative Newton-Raphson approximation
 *   - Perform 3x3 sensitivity analysis varying tariff escalation and Capex multipliers
 *
 * ARCHITECTURE ROLE:
 *   Core financial domain service consumed by Express route POST /api/solar/financing/calculate
 *   and downstream sealed report generators under FEAT-SOL-001.
 *
 * KEY ELEMENTS:
 *   - calculateFinancingMetrics(input): SolarFinancingMetrics
 *   - calculateInternalRateOfReturn(capex, cashFlows): number | null
 *   - runSensitivityAnalysis(input): FinancingSensitivityAnalysis
 *
 * DEPENDENCIES:
 *   - src/types/solarFinancing.ts
 *
 * DATA FLOW:
 *   Input:  SolarFinancingInput parameters (Capex, Year 1 savings, lifespan, escalation, degradation)
 *   Output: SolarFinancingMetrics (NPV, IRR, Payback, YearlyCashFlowItem[]) and Sensitivity scenarios
 *
 * CHANGE NOTES:
 *   - Authored for PBI-049 (FEAT-SOL-001 S4).
 *   - Uses robust Newton-Raphson with bounds clamping for financial IRR convergence.
 *   - All outputs tagged with 'MODELLED' provenance.
 *
 * AI AGENT NOTES:
 *   - Never hardcode tariff escalation or discount rates in caller UI — default parameters are configurable.
 *   - Return null for IRR / Payback when cumulative cash flows do not turn positive over lifespan.
 * ============================================================
 */

import {
  FinancingSensitivityAnalysis,
  SensitivityMatrixCell,
  SolarFinancingInput,
  SolarFinancingMetrics,
  YearlyCashFlowItem,
} from '../../types/solarFinancing.js';

export class SolarFinancingEngine {
  public static readonly DEFAULT_LIFESPAN_YEARS = 20;
  public static readonly DEFAULT_DISCOUNT_RATE_PERCENT = 8.5;
  public static readonly DEFAULT_TARIFF_ESCALATION_PERCENT = 10.0;
  public static readonly DEFAULT_PV_DEGRADATION_PERCENT = 0.5;
  public static readonly DEFAULT_OPEX_PERCENT_OF_CAPEX = 1.0;

  /**
   * Calculate full multi-year financial feasibility metrics for a solar installation.
   */
  public static calculateFinancingMetrics(input: SolarFinancingInput): SolarFinancingMetrics {
    const capex = Math.max(0, input.systemCapexZar);
    const year1Savings = Math.max(0, input.year1SavingsZar);
    const lifespanYears = Math.min(
      30,
      Math.max(1, input.systemLifespanYears ?? SolarFinancingEngine.DEFAULT_LIFESPAN_YEARS)
    );
    const discountRate =
      (input.discountRatePercent ?? SolarFinancingEngine.DEFAULT_DISCOUNT_RATE_PERCENT) / 100;
    const escalationRate =
      (input.annualTariffEscalationPercent ??
        SolarFinancingEngine.DEFAULT_TARIFF_ESCALATION_PERCENT) / 100;
    const degradationRate =
      (input.annualPvDegradationPercent ?? SolarFinancingEngine.DEFAULT_PV_DEGRADATION_PERCENT) /
      100;
    const annualOpex =
      input.annualOpexZar !== undefined
        ? Math.max(0, input.annualOpexZar)
        : (capex * SolarFinancingEngine.DEFAULT_OPEX_PERCENT_OF_CAPEX) / 100;

    const cashFlows: YearlyCashFlowItem[] = [];
    let cumulativeCashFlow = -capex;
    let cumulativeDiscountedCashFlow = -capex;
    let totalLifetimeSavings = 0;

    for (let year = 1; year <= lifespanYears; year++) {
      const pvYieldFactor = Math.pow(1 - degradationRate, year - 1);
      const tariffEscalationFactor = Math.pow(1 + escalationRate, year - 1);

      const grossSavingsZar = year1Savings * pvYieldFactor * tariffEscalationFactor;
      totalLifetimeSavings += grossSavingsZar;

      const opexZar = annualOpex;

      let replacementCostZar = 0;
      if (input.batteryReplacement && input.batteryReplacement.replacementYear === year) {
        replacementCostZar = Math.max(0, input.batteryReplacement.replacementCostZar);
      }

      const netCashFlowZar = grossSavingsZar - opexZar - replacementCostZar;
      cumulativeCashFlow += netCashFlowZar;

      const discountFactor = Math.pow(1 + discountRate, year);
      const discountedCashFlowZar = netCashFlowZar / discountFactor;
      cumulativeDiscountedCashFlow += discountedCashFlowZar;

      cashFlows.push({
        year,
        pvYieldFactor: Number(pvYieldFactor.toFixed(4)),
        grossSavingsZar: Number(grossSavingsZar.toFixed(2)),
        opexZar: Number(opexZar.toFixed(2)),
        replacementCostZar: Number(replacementCostZar.toFixed(2)),
        netCashFlowZar: Number(netCashFlowZar.toFixed(2)),
        cumulativeCashFlowZar: Number(cumulativeCashFlow.toFixed(2)),
        discountedCashFlowZar: Number(discountedCashFlowZar.toFixed(2)),
      });
    }

    const netPresentValueZar = Number(cumulativeDiscountedCashFlow.toFixed(2));
    const simplePaybackYears = SolarFinancingEngine.calculatePaybackPeriod(capex, cashFlows, false);
    const discountedPaybackYears = SolarFinancingEngine.calculatePaybackPeriod(
      capex,
      cashFlows,
      true
    );
    const internalRateOfReturnPercent = SolarFinancingEngine.calculateInternalRateOfReturn(
      capex,
      cashFlows
    );

    const totalLifetimeNetBenefitZar = Number(
      (cashFlows.reduce((acc, c) => acc + c.netCashFlowZar, 0) - capex).toFixed(2)
    );

    return {
      simplePaybackYears,
      discountedPaybackYears,
      netPresentValueZar,
      internalRateOfReturnPercent,
      totalLifetimeSavingsZar: Number(totalLifetimeSavings.toFixed(2)),
      totalLifetimeNetBenefitZar,
      cashFlows,
      provenance: 'MODELLED',
      assumptions: {
        lifespanYears,
        discountRatePercent: Number((discountRate * 100).toFixed(2)),
        tariffEscalationPercent: Number((escalationRate * 100).toFixed(2)),
        pvDegradationPercent: Number((degradationRate * 100).toFixed(2)),
        opexPercent: Number(((annualOpex / (capex || 1)) * 100).toFixed(2)),
        batteryReplacementIncluded: !!input.batteryReplacement,
      },
    };
  }

  /**
   * Determine exact payback period (simple or discounted) using linear interpolation.
   */
  private static calculatePaybackPeriod(
    capex: number,
    cashFlows: YearlyCashFlowItem[],
    useDiscounted: boolean
  ): number | null {
    if (capex <= 0) {
      return 0;
    }

    let runningCumulative = -capex;

    for (let i = 0; i < cashFlows.length; i++) {
      const item = cashFlows[i];
      const flow = useDiscounted ? item.discountedCashFlowZar : item.netCashFlowZar;
      const priorCumulative = runningCumulative;
      runningCumulative += flow;

      if (runningCumulative >= 0) {
        if (flow <= 0) {
          return item.year;
        }
        // Fraction of current year required to reach break-even
        const fraction = -priorCumulative / flow;
        const payback = item.year - 1 + Math.min(1, Math.max(0, fraction));
        return Number(payback.toFixed(2));
      }
    }

    return null; // Cumulative cash flows never reach break-even
  }

  /**
   * Solve for IRR using Newton-Raphson method with convergence guards.
   */
  public static calculateInternalRateOfReturn(
    capex: number,
    cashFlows: YearlyCashFlowItem[]
  ): number | null {
    if (capex <= 0) {
      return null;
    }

    const netFlows = cashFlows.map((c) => c.netCashFlowZar);
    const sumNetFlows = netFlows.reduce((acc, f) => acc + f, 0);

    // If total undiscounted flows do not exceed capex, IRR is negative or non-existent
    if (sumNetFlows <= capex) {
      return null;
    }

    let rate = 0.1; // Initial guess 10%
    const maxIterations = 100;
    const tolerance = 1e-5;

    for (let iter = 0; iter < maxIterations; iter++) {
      let npv = -capex;
      let derivative = 0;

      for (let t = 1; t <= netFlows.length; t++) {
        const flow = netFlows[t - 1];
        const denom = Math.pow(1 + rate, t);
        npv += flow / denom;
        derivative -= (t * flow) / (denom * (1 + rate));
      }

      if (Math.abs(npv) < tolerance) {
        return Number((rate * 100).toFixed(2));
      }

      if (Math.abs(derivative) < 1e-9) {
        break; // Avoid division by near-zero derivative
      }

      const newRate = rate - npv / derivative;

      // Clamp rate to realistic bounds [-0.5, 5.0] (-50% to 500%)
      if (newRate < -0.5 || newRate > 5.0 || isNaN(newRate)) {
        break;
      }

      if (Math.abs(newRate - rate) < tolerance) {
        return Number((newRate * 100).toFixed(2));
      }

      rate = newRate;
    }

    return null;
  }

  /**
   * Execute 3x3 sensitivity analysis varying tariff escalation and Capex multipliers.
   */
  public static runSensitivityAnalysis(input: SolarFinancingInput): FinancingSensitivityAnalysis {
    const baseMetrics = SolarFinancingEngine.calculateFinancingMetrics(input);

    const baseEscalation =
      input.annualTariffEscalationPercent ?? SolarFinancingEngine.DEFAULT_TARIFF_ESCALATION_PERCENT;
    const escalationVariations = [
      Math.max(0, baseEscalation - 2.0),
      baseEscalation,
      baseEscalation + 2.0,
    ];

    const capexMultipliers = [0.9, 1.0, 1.1]; // -10%, Base, +10%

    const scenarios: SensitivityMatrixCell[] = [];

    for (const esc of escalationVariations) {
      for (const mult of capexMultipliers) {
        const adjustedCapex = Math.round(input.systemCapexZar * mult);
        const scenarioInput: SolarFinancingInput = {
          ...input,
          systemCapexZar: adjustedCapex,
          annualTariffEscalationPercent: esc,
        };

        const scenarioMetrics = SolarFinancingEngine.calculateFinancingMetrics(scenarioInput);

        scenarios.push({
          tariffEscalationPercent: Number(esc.toFixed(2)),
          capexMultiplier: Number(mult.toFixed(2)),
          adjustedCapexZar: adjustedCapex,
          npvZar: scenarioMetrics.netPresentValueZar,
          simplePaybackYears: scenarioMetrics.simplePaybackYears,
          irrPercent: scenarioMetrics.internalRateOfReturnPercent,
        });
      }
    }

    return {
      baseMetrics,
      scenarios,
    };
  }
}
