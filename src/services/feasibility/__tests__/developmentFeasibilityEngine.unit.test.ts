/**
 * ============================================================
 * FILE: src/services/feasibility/__tests__/developmentFeasibilityEngine.unit.test.ts
 * PURPOSE:
 *   Unit test suite for DevelopmentFeasibilityEngine covering:
 *   - Editable use-mix GDV (sales vs capitalized rental income)
 *   - Residual Land Value (margin_on_gdv and profit_on_cost modes)
 *   - Development Margin, Return on Cost, Yield-on-Cost, Equity Multiple
 *   - PT1 and PT2 parking capex savings deltas via OpportunityScoringService
 *   - CoCT Development Charges breakdown & editable tariff schedule
 *   - Holding-period municipal rates exclusively via SpatialComputationService.coctFY2025()
 *   - Newton-Raphson IRR convergence and non-convergence guards
 *   - 3x3 sensitivity matrix (-10%, Base, +10% cost vs GDV shocks)
 *   - Static source guardrails (no hardcoded rate factors or raw Intl.NumberFormat)
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COCT_DC_TARIFF_SCHEDULE_ADVISORY,
  createDefaultFeasibilityInput,
  DevelopmentFeasibilityEngine,
} from '@/services/feasibility/developmentFeasibilityEngine';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { OpportunityScoringService } from '@/services/permitwise/OpportunityScoringService';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('DevelopmentFeasibilityEngine unit suite', () => {
  it('computes RLV, Development Margin, Return on Cost, Yield-on-Cost, Equity Multiple, and IRR deterministically', () => {
    const input = createDefaultFeasibilityInput({
      siteAreaSqm: 1_200,
      permissibleGlaSqm: 4_800,
      existingGlaSqm: 600,
      zoningCode: 'MU2',
      estimatedUnits: 73,
      existingMunicipalValuationZar: 6_000_000,
      parkingZone: 'PT1',
    });

    const result = DevelopmentFeasibilityEngine.evaluate(input);

    assert.equal(result.provenance, 'MODELLED_ADVISORY');
    assert.equal(result.statutoryDisclaimer, DOSSIER_STATUTORY_DISCLAIMER);
    assert.ok(result.metrics.grossDevelopmentValueZar > 0, 'GDV must be positive');
    assert.ok(result.metrics.residualLandValueZar > 0, 'RLV must be positive for viable MU2 scheme');
    assert.equal(
      result.metrics.residualLandValuePerSqmZar,
      Math.round(result.metrics.residualLandValueZar / input.siteAreaSqm)
    );
    // In margin_on_gdv mode with no asking land price, evaluated margin should match target ~20%
    assert.ok(
      Math.abs(result.metrics.developmentMarginPercent - input.targetProfitPercent) < 0.05,
      `Expected margin ~${input.targetProfitPercent}%, got ${result.metrics.developmentMarginPercent}%`
    );
    assert.ok(result.metrics.returnOnCostPercent > 0, 'Return on Cost must be positive');
    assert.ok(result.metrics.yieldOnCostPercent > 0, 'Yield-on-Cost must be positive');
    assert.ok(
      result.metrics.equityMultiple !== null && result.metrics.equityMultiple > 1,
      'Equity Multiple must exceed 1.0x for profitable scheme'
    );
    assert.ok(
      result.metrics.annualizedIrrPercent !== null && result.metrics.annualizedIrrPercent > 0,
      'Annualized IRR must converge to a positive rate'
    );
  });

  it('derives RLV correctly under both margin_on_gdv and profit_on_cost target profit modes', () => {
    const base = createDefaultFeasibilityInput({
      siteAreaSqm: 1_000,
      permissibleGlaSqm: 3_500,
      zoningCode: 'MU2',
      existingMunicipalValuationZar: 4_500_000,
    });

    const marginResult = DevelopmentFeasibilityEngine.evaluate({
      ...base,
      targetProfitMode: 'margin_on_gdv',
      targetProfitPercent: 20,
    });

    const rocResult = DevelopmentFeasibilityEngine.evaluate({
      ...base,
      targetProfitMode: 'profit_on_cost',
      targetProfitPercent: 25, // 25% RoC === 20% margin on GDV (0.25 / 1.25 = 0.20)
    });

    assert.ok(
      Math.abs(marginResult.metrics.residualLandValueZar - rocResult.metrics.residualLandValueZar) <= 2,
      '20% margin on GDV and 25% profit on cost must yield equivalent RLV'
    );
    assert.ok(
      Math.abs(rocResult.metrics.returnOnCostPercent - 25) < 0.05,
      `Expected RoC ~25%, got ${rocResult.metrics.returnOnCostPercent}%`
    );
  });

  it('computes GDV from editable use-mix sales rates or capitalized rental income', () => {
    const base = createDefaultFeasibilityInput({
      siteAreaSqm: 1_000,
      permissibleGlaSqm: 2_000,
      zoningCode: 'GR4',
      existingMunicipalValuationZar: 3_000_000,
    });

    const customSales = DevelopmentFeasibilityEngine.evaluate({
      ...base,
      valuationMode: 'sales',
      useMix: [
        {
          category: 'Luxury Apartments',
          allocationPercent: 100,
          salesRatePerSqmZar: 45_000,
          monthlyRentalPerSqmZar: 300,
          opexRatioPercent: 20,
          exitCapRatePercent: 8.0,
        },
      ],
    });
    assert.equal(customSales.metrics.grossDevelopmentValueZar, 2_000 * 45_000);

    const rentalMode = DevelopmentFeasibilityEngine.evaluate({
      ...base,
      valuationMode: 'rental_income',
      useMix: [
        {
          category: 'Build-to-Rent Apartments',
          allocationPercent: 100,
          salesRatePerSqmZar: 45_000,
          monthlyRentalPerSqmZar: 300,
          opexRatioPercent: 20,
          exitCapRatePercent: 8.0,
        },
      ],
    });
    // Annual gross rent = 2000 * 300 * 12 = 7,200,000; NOI (80%) = 5,760,000; Cap @ 8% = 72,000,000
    assert.equal(rentalMode.metrics.annualStabilizedNoiZar, 5_760_000);
    assert.equal(rentalMode.metrics.grossDevelopmentValueZar, 72_000_000);
  });

  it('quantifies PT1 and PT2 parking capex savings deltas via OpportunityScoringService', () => {
    const common = createDefaultFeasibilityInput({
      siteAreaSqm: 1_500,
      permissibleGlaSqm: 4_000,
      zoningCode: 'MU2',
      existingMunicipalValuationZar: 5_000_000,
      parkingZone: 'STANDARD',
    });
    common.proposedLandUseClass = 'flats';
    common.parkingBayCostZar = 250_000;

    const stdRes = DevelopmentFeasibilityEngine.evaluate({ ...common, parkingZone: 'STANDARD' });
    const pt1Res = DevelopmentFeasibilityEngine.evaluate({ ...common, parkingZone: 'PT1' });
    const pt2Res = DevelopmentFeasibilityEngine.evaluate({ ...common, parkingZone: 'PT2' });

    const expectedPt1 = OpportunityScoringService.calculateParkingRelief(
      4_000,
      'PT1',
      undefined,
      'flats',
      1_500
    );
    const expectedPt2 = OpportunityScoringService.calculateParkingRelief(
      4_000,
      'PT2',
      undefined,
      'flats',
      1_500
    );

    assert.equal(stdRes.parkingRelief.parkingReliefSavingsZar, 0);
    assert.equal(pt1Res.parkingRelief.effectiveBayRequirement, expectedPt1.effectiveBayRequirement);
    assert.equal(pt2Res.parkingRelief.effectiveBayRequirement, 0);
    assert.equal(pt2Res.parkingRelief.effectiveBayRequirement, expectedPt2.effectiveBayRequirement);
    assert.ok(
      pt1Res.parkingRelief.parkingReliefSavingsZar > 0,
      'PT1 must produce positive parking capex savings'
    );
    assert.ok(
      pt2Res.parkingRelief.parkingReliefSavingsZar > pt1Res.parkingRelief.parkingReliefSavingsZar,
      'PT2 must save more parking capex than PT1'
    );
    assert.ok(
      pt2Res.metrics.residualLandValueZar > pt1Res.metrics.residualLandValueZar &&
        pt1Res.metrics.residualLandValueZar > stdRes.metrics.residualLandValueZar,
      'Parking capex relief must flow directly into higher Residual Land Value'
    );
  });

  it('quantifies CoCT Development Charges by engineering service class with editable tariffs', () => {
    const input = createDefaultFeasibilityInput({
      siteAreaSqm: 1_000,
      permissibleGlaSqm: 3_000,
      existingGlaSqm: 500,
      zoningCode: 'MU2',
      existingMunicipalValuationZar: 4_000_000,
    });

    const baseRes = DevelopmentFeasibilityEngine.evaluate(input);
    assert.equal(baseRes.developmentCharges.provenance, 'ADVISORY_EDITABLE_TABLE');
    assert.equal(baseRes.developmentCharges.commercialClearanceApproved, false);
    assert.equal(baseRes.developmentCharges.chargeableGlaSqm, 2_500);
    assert.equal(
      baseRes.developmentCharges.breakdown.length,
      COCT_DC_TARIFF_SCHEDULE_ADVISORY.classes.length
    );

    const expectedTotal = COCT_DC_TARIFF_SCHEDULE_ADVISORY.classes.reduce(
      (sum, c) => sum + Math.round(2_500 * c.ratePerSqmZar),
      0
    );
    assert.equal(baseRes.developmentCharges.totalDevelopmentChargesZar, expectedTotal);

    // Edit roads_transport rate upward by R100/m2 and verify delta
    const editedInput = {
      ...input,
      dcSchedule: {
        ...COCT_DC_TARIFF_SCHEDULE_ADVISORY,
        classes: COCT_DC_TARIFF_SCHEDULE_ADVISORY.classes.map((c) =>
          c.classId === 'roads_transport' ? { ...c, ratePerSqmZar: c.ratePerSqmZar + 100 } : { ...c }
        ),
      },
    };
    const editedRes = DevelopmentFeasibilityEngine.evaluate(editedInput);
    assert.equal(
      editedRes.developmentCharges.totalDevelopmentChargesZar -
        baseRes.developmentCharges.totalDevelopmentChargesZar,
      250_000
    );
  });

  it('computes holding-period municipal rates exclusively through SpatialComputationService.coctFY2025()', () => {
    const valuation = 7_500_000;
    const zoningCode = 'MU2';
    const input = createDefaultFeasibilityInput({
      siteAreaSqm: 1_200,
      permissibleGlaSqm: 4_000,
      zoningCode,
      existingMunicipalValuationZar: valuation,
    });
    input.preConstructionMonths = 6;
    input.constructionMonths = 18;
    input.salesAbsorptionMonths = 6;

    const result = DevelopmentFeasibilityEngine.evaluate(input);
    const expectedMonthly = Number(
      SpatialComputationService.coctFY2025(valuation, zoningCode).monthlyPropertyRatesZar.toFixed(2)
    );

    assert.equal(result.costStack.totalHoldingMonths, 30);
    assert.equal(result.costStack.monthlyMunicipalRatesZar, expectedMonthly);
    assert.equal(result.costStack.holdingMunicipalRatesZar, Math.round(expectedMonthly * 30));
  });

  it('enforces Newton-Raphson IRR convergence and non-convergence guards', () => {
    // Simple 1-year annual cash flow: -100 at t=0, +120 at t=1 => 20.00% IRR
    const exactAnnual = DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([-100, 120], 1);
    assert.equal(exactAnnual, 20);

    // Non-convergence / guard cases must return null
    assert.equal(DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([-100, 80], 1), null);
    assert.equal(DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([-100, 100], 1), null);
    assert.equal(DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([0, 100], 1), null);
    assert.equal(DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([-100], 1), null);
    assert.equal(DevelopmentFeasibilityEngine.solveNewtonRaphsonIrr([-100, Number.NaN], 1), null);
  });

  it('generates a 3x3 sensitivity matrix with monotonic RLV responses across -10%, Base, +10% shocks', () => {
    const input = createDefaultFeasibilityInput({
      siteAreaSqm: 1_200,
      permissibleGlaSqm: 4_800,
      zoningCode: 'MU2',
      existingMunicipalValuationZar: 6_000_000,
    });

    const result = DevelopmentFeasibilityEngine.evaluate(input);
    assert.equal(result.sensitivity.cells.length, 9);

    const findCell = (costShock: number, gdvShock: number) => {
      const cell = result.sensitivity.cells.find(
        (c) => c.costShockPercent === costShock && c.gdvShockPercent === gdvShock
      );
      assert.ok(cell, `Missing sensitivity cell (${costShock}%, ${gdvShock}%)`);
      return cell;
    };

    const baseCell = findCell(0, 0);
    const bestCell = findCell(-10, 10);
    const worstCell = findCell(10, -10);

    assert.equal(baseCell.residualLandValueZar, result.metrics.residualLandValueZar);
    assert.ok(
      bestCell.residualLandValueZar > baseCell.residualLandValueZar,
      'Lower cost + higher GDV must increase RLV'
    );
    assert.ok(
      worstCell.residualLandValueZar < baseCell.residualLandValueZar,
      'Higher cost + lower GDV must decrease RLV'
    );
  });

  it('contains zero hardcoded CoCT rate factors or raw Intl.NumberFormat calls in new feasibility modules', () => {
    const filesToAudit = [
      path.resolve(__dirname, '../developmentFeasibilityEngine.ts'),
      path.resolve(__dirname, '../proformaXlsxWriter.ts'),
      path.resolve(__dirname, '../../../components/feasibility/DevelopmentProformaPanel.tsx'),
    ];

    for (const filePath of filesToAudit) {
      const source = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !source.includes('0.0063') && !source.includes('0.0126'),
        `Hardcoded CoCT rate factor found in ${path.basename(filePath)}`
      );
      assert.ok(
        !source.includes('Intl.NumberFormat'),
        `Raw Intl.NumberFormat found in ${path.basename(filePath)}`
      );
    }
  });
});
