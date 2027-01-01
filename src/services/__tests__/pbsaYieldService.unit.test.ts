/**
 * ============================================================
 * FILE: src/services/__tests__/pbsaYieldService.unit.test.ts
 * PURPOSE:
 *   Unit tests for pbsaYieldService.ts.
 *   Verifies fail-closed INPUTS_REQUIRED behavior, zero fabricated NSFAS caps
 *   or yields, municipal rates delegation, NOI, per-bed net yield, cap-rate
 *   sensitivity, and user-configured NSFAS cap variance.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePbsaBedYield,
  PBSA_NSFAS_DISCLAIMER,
} from '../pbsaYieldService';
import { computeStrRatesReclassificationDelta } from '../municipalRatesService';

describe('pbsaYieldService — fail-closed academic-year per-bed underwriting', () => {
  it('returns INPUTS_REQUIRED when bedCount, monthlyRentPerBedZar, academicMonths, or operatingExpenseRatioPct are missing', () => {
    const result = calculatePbsaBedYield({
      marketValueZar: 10_000_000,
      bedCount: null,
      monthlyRentPerBedZar: null,
      academicMonths: null,
      operatingExpenseRatioPct: null,
    });
    assert.equal(result.status, 'INPUTS_REQUIRED');
    assert.ok(result.missingFields.includes('bedCount'));
    assert.ok(result.missingFields.includes('monthlyRentPerBedZar'));
    assert.ok(result.missingFields.includes('academicMonths'));
    assert.ok(result.missingFields.includes('operatingExpenseRatioPct'));
    assert.equal(result.residentialRatesCase, null);
    assert.equal(result.commercialRatesCase, null);
    assert.equal(result.nsfasComparison, null);
    assert.deepEqual(result.capRateSensitivity, []);
    assert.equal(result.disclaimer, PBSA_NSFAS_DISCLAIMER);
  });

  it('rejects invalid academicMonths (>12 or <=0), non-integer bedCount, and negative NSFAS cap', () => {
    const badMonths = calculatePbsaBedYield({
      marketValueZar: 10_000_000,
      bedCount: 20,
      monthlyRentPerBedZar: 4500,
      academicMonths: 14,
      operatingExpenseRatioPct: 25,
    });
    assert.equal(badMonths.status, 'INPUTS_REQUIRED');
    assert.ok(badMonths.missingFields.includes('academicMonths'));

    const badBeds = calculatePbsaBedYield({
      marketValueZar: 10_000_000,
      bedCount: 12.5,
      monthlyRentPerBedZar: 4500,
      academicMonths: 10,
      operatingExpenseRatioPct: 25,
    });
    assert.equal(badBeds.status, 'INPUTS_REQUIRED');
    assert.ok(badBeds.missingFields.includes('bedCount'));

    const badCap = calculatePbsaBedYield({
      marketValueZar: 10_000_000,
      bedCount: 20,
      monthlyRentPerBedZar: 4500,
      academicMonths: 10,
      operatingExpenseRatioPct: 25,
      nsfasAnnualCapZar: -100,
    });
    assert.equal(badCap.status, 'INPUTS_REQUIRED');
    assert.ok(badCap.missingFields.includes('nsfasAnnualCapZar'));
  });

  it('never fabricates a default NSFAS annual cap when nsfasAnnualCapZar is omitted', () => {
    const result = calculatePbsaBedYield({
      marketValueZar: 12_000_000,
      bedCount: 40,
      monthlyRentPerBedZar: 5000,
      academicMonths: 10,
      operatingExpenseRatioPct: 30,
      nsfasAnnualCapZar: null,
    });
    assert.equal(result.status, 'COMPUTED');
    assert.equal(result.nsfasComparison.status, 'UNCONFIGURED');
    assert.equal(result.nsfasComparison.configuredCapZar, null);
    assert.equal(result.nsfasComparison.variancePerBedZar, null);
    assert.equal(result.nsfasComparison.withinCap, null);
  });

  it('computes gross academic revenue, opex, municipal rates delta, NOI, cap-rate sensitivity, and NSFAS variance accurately', () => {
    const marketValueZar = 10_000_000;
    const expectedRates = computeStrRatesReclassificationDelta(marketValueZar);

    const result = calculatePbsaBedYield({
      marketValueZar,
      bedCount: 40,
      monthlyRentPerBedZar: 5200,
      academicMonths: 10,
      operatingExpenseRatioPct: 30,
      nsfasAnnualCapZar: 50_000,
    });

    assert.equal(result.status, 'COMPUTED');
    // 40 beds * R5,200 * 10 months = R2,080,000
    assert.equal(result.annualRentPerBedZar, 52_000);
    assert.equal(result.grossAcademicRevenueZar, 2_080_000);
    // 30% opex = R624,000
    assert.equal(result.variableOperatingExpensesZar, 624_000);
    assert.equal(result.totalOperatingExpensesExRatesZar, 624_000);

    // Rates delegated strictly to municipalRatesService
    assert.equal(
      result.residentialRatesCase.annualMunicipalRatesZar,
      expectedRates.fy2026_27.residential.annualRatesZar
    );
    assert.equal(
      result.commercialRatesCase.annualMunicipalRatesZar,
      expectedRates.fy2026_27.commercial.annualRatesZar
    );

    const expectedResNoi =
      2_080_000 - 624_000 - expectedRates.fy2026_27.residential.annualRatesZar;
    const expectedComNoi =
      2_080_000 - 624_000 - expectedRates.fy2026_27.commercial.annualRatesZar;
    assert.equal(result.residentialRatesCase.netOperatingIncomeZar, expectedResNoi);
    assert.equal(result.commercialRatesCase.netOperatingIncomeZar, expectedComNoi);
    assert.equal(
      result.commercialRatesCase.perBedNetAnnualIncomeZar,
      Math.round(expectedComNoi / 40)
    );
    assert.equal(
      result.commercialRatesCase.impliedCapRatePct,
      Number(((expectedComNoi / marketValueZar) * 100).toFixed(2))
    );

    // NSFAS comparison: R52,000/bed vs R50,000 cap -> +R2,000 (+4.0%), exceeds cap
    assert.equal(result.nsfasComparison.status, 'CONFIGURED');
    assert.equal(result.nsfasComparison.configuredCapZar, 50_000);
    assert.equal(result.nsfasComparison.variancePerBedZar, 2_000);
    assert.equal(result.nsfasComparison.variancePct, 4);
    assert.equal(result.nsfasComparison.withinCap, false);
    assert.equal(result.nsfasComparison.cappedGrossAcademicRevenueZar, 2_000_000);

    // Cap-rate sensitivity rows
    assert.equal(result.capRateSensitivity.length, 5);
    const tenPctRow = result.capRateSensitivity.find((r) => r.capRatePct === 10);
    assert.ok(tenPctRow);
    assert.equal(tenPctRow.impliedAssetValueCommercialZar, Math.round(expectedComNoi / 0.1));
  });
});
