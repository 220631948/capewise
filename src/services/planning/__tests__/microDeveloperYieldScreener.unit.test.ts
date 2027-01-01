/**
 * ============================================================
 * FILE: src/services/planning/__tests__/microDeveloperYieldScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for the pure micro-developer SSRU & PT1/PT2 yield
 *   screening engine (src/services/planning/microDeveloperYieldScreener.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify multi-unit SSRU capacity math across SR1, SR2, and GR1-GR6
 *   - Verify DMS Table 13 (Item 137) parking quotas and PT1/PT2 bay relief
 *     parity with OpportunityScoringService.calculateDmsParkingRequirement
 *   - Verify six-service FY 2025/26 MPBL Item 139 Development Charges and
 *     ssruOrAffordableExemption rebate math via DevelopmentChargesService
 *   - Verify real-time rental yield pro-forma (gross yield, net yield,
 *     payback years) and ANNEXURE6_FIXED_UTILITIES_VERIFIED === false guardrail
 *   - Verify safe zero/edge-case handling without NaN or Infinity
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  ESTIMATED_PARKING_BAY_CAPEX_ZAR,
  SSRU_NET_TO_GROSS_EFFICIENCY,
  evaluateMicroDeveloperYield,
} from '@/services/planning/microDeveloperYieldScreener';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { DevelopmentChargesService } from '@/services/planning/DevelopmentChargesService';
import { OpportunityScoringService } from '@/services/permitwise/OpportunityScoringService';

describe('microDeveloperYieldScreener pure domain engine', () => {
  it('computes indicative multi-unit SSRU capacity across SR1, SR2, and GR2 using DevelopmentRightsService envelopes', () => {
    const gr2 = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      existingGfaSqm: 0,
      existingUnits: 0,
      parkingZone: 'PT2',
      averageUnitSizeSqm: 35,
    });

    const gr2Rights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      parkingZone: 'PT2',
    });

    assert.strictEqual(gr2.capacity.maxPermissibleGfaSqm, gr2Rights.maxGfaSqm);
    assert.strictEqual(gr2.capacity.coveragePct, gr2Rights.coveragePct);
    assert.deepStrictEqual(gr2.capacity.setbacks, gr2Rights.setbacks);
    const expectedNetUsable = Math.round(gr2Rights.maxGfaSqm * SSRU_NET_TO_GROSS_EFFICIENCY);
    assert.strictEqual(gr2.capacity.netUsableAdditionalGfaSqm, expectedNetUsable);
    assert.strictEqual(gr2.capacity.indicativeNewUnits, Math.floor(expectedNetUsable / 35));
    assert.ok(gr2.capacity.indicativeNewUnits > 1, 'GR2 500m² parcel should yield multiple SSRUs');

    const sr1 = evaluateMicroDeveloperYield({
      zoningCode: 'SR1',
      erfAreaSqm: 600,
      existingGfaSqm: 150,
      existingUnits: 1,
      parkingZone: 'PT1',
      averageUnitSizeSqm: 35,
    });

    const sr1Rights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 600,
      existingGfaSqm: 150,
      parkingZone: 'PT1',
    });
    assert.strictEqual(sr1.capacity.availableAdditionalGfaSqm, Math.max(0, sr1Rights.maxGfaSqm - 150));
    assert.strictEqual(sr1.capacity.totalProposedUnits, 1 + sr1.capacity.indicativeNewUnits);
    assert.ok(sr1.capacity.pathwayAdvisory.includes('MPBL §35'));
  });

  it('delegates DMS Table 13 parking quotas and PT1/PT2 relief to OpportunityScoringService', () => {
    const baseInput = {
      zoningCode: 'GR2' as const,
      erfAreaSqm: 500,
      existingGfaSqm: 0,
      existingUnits: 0,
      averageUnitSizeSqm: 35,
    };

    const standard = evaluateMicroDeveloperYield({ ...baseInput, parkingZone: 'STANDARD' });
    const pt1 = evaluateMicroDeveloperYield({ ...baseInput, parkingZone: 'PT1' });
    const pt2 = evaluateMicroDeveloperYield({ ...baseInput, parkingZone: 'PT2' });

    const units = standard.capacity.totalProposedUnits;
    const expectedStandard = OpportunityScoringService.calculateDmsParkingRequirement(
      'flats',
      500,
      units * 80,
      'STANDARD'
    );
    const expectedPt1 = OpportunityScoringService.calculateDmsParkingRequirement(
      'flats',
      500,
      units * 80,
      'PT1'
    );
    const expectedPt2 = OpportunityScoringService.calculateDmsParkingRequirement(
      'flats',
      500,
      units * 80,
      'PT2'
    );

    assert.strictEqual(standard.parking.effectiveBayRequirement, expectedStandard.effectiveBayRequirement);
    assert.strictEqual(standard.parking.baysSaved, 0);

    assert.strictEqual(pt1.parking.effectiveBayRequirement, expectedPt1.effectiveBayRequirement);
    assert.strictEqual(
      pt1.parking.baysSaved,
      expectedPt1.standardBayRequirement - expectedPt1.effectiveBayRequirement
    );
    assert.ok(pt1.parking.baysSaved > 0, 'PT1 should reduce bays vs standard for multi-unit flats');

    assert.strictEqual(pt2.parking.effectiveBayRequirement, 0);
    assert.strictEqual(pt2.parking.baysSaved, expectedPt2.standardBayRequirement);
    assert.strictEqual(
      pt2.parking.estimatedParkingCapexSavedZar,
      pt2.parking.baysSaved * ESTIMATED_PARKING_BAY_CAPEX_ZAR
    );
  });

  it('computes six-service FY 2025/26 MPBL Item 139 Development Charges and SSRU exemption rebates', () => {
    const withExemption = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      parkingZone: 'PT2',
      averageUnitSizeSqm: 35,
      ssruOrAffordableExemption: true,
    });

    const withoutExemption = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      parkingZone: 'PT2',
      averageUnitSizeSqm: 35,
      ssruOrAffordableExemption: false,
    });

    const canonicalUnexempted = DevelopmentChargesService.estimate({
      landUseCategory: 'general_residential',
      baselineUnits: 0,
      proposedUnits: withExemption.capacity.totalProposedUnits,
      ssruOrAffordableExemption: false,
    });

    assert.strictEqual(withExemption.dcEstimate.items.length, 6);
    assert.strictEqual(withExemption.dcEstimate.financialYear, 'FY 2025/26');
    assert.strictEqual(withExemption.dcEstimate.netPayableZar, 0);
    assert.strictEqual(withExemption.dcEstimate.netPayableInclVatZar, 0);
    assert.strictEqual(
      withExemption.dcEstimate.exemptionDiscountZar,
      canonicalUnexempted.grossTotalZar
    );

    assert.strictEqual(withoutExemption.dcEstimate.exemptionDiscountZar, 0);
    assert.strictEqual(
      withoutExemption.dcEstimate.netPayableInclVatZar,
      canonicalUnexempted.netPayableInclVatZar
    );
    assert.ok(
      withoutExemption.proForma.totalProjectCapexZar > withExemption.proForma.totalProjectCapexZar,
      'Disabling SSRU DC exemption must increase total project capex'
    );
    assert.ok(
      (withExemption.proForma.paybackYears ?? Infinity) <
        (withoutExemption.proForma.paybackYears ?? 0),
      'Enabling SSRU DC exemption must shorten indicative payback period'
    );
  });

  it('enforces complianceFlags.ts guardrails and excludes Annexure 6 fixed utilities', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const res = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      parkingZone: 'PT2',
      averageUnitSizeSqm: 35,
      buildCostPerSqmZar: 12_000,
      monthlyRentPerUnitZar: 6_000,
      operatingExpenseRatioPct: 20,
      ssruOrAffordableExemption: true,
    });

    assert.strictEqual(res.proForma.includesAnnexure6FixedUtilities, false);
    assert.strictEqual(res.compliance.annexure6FixedUtilitiesVerified, false);
    assert.strictEqual(res.compliance.wdStat01NoPiCleared, false);

    // Operating expenses must be strictly grossAnnualRent * opexRatioPct with zero Annexure 6 add-ons
    const expectedGrossAnnual = res.capacity.indicativeNewUnits * 6_000 * 12;
    const expectedOpex = Math.round(expectedGrossAnnual * 0.2);
    assert.strictEqual(res.proForma.grossAnnualRentZar, expectedGrossAnnual);
    assert.strictEqual(res.proForma.annualOperatingExpensesZar, expectedOpex);
    assert.strictEqual(
      res.proForma.netAnnualOperatingIncomeZar,
      expectedGrossAnnual - expectedOpex
    );
  });

  it('degrades safely on zero erf area or zero rent without NaN or Infinity', () => {
    const zeroArea = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 0,
      parkingZone: 'STANDARD',
    });

    assert.strictEqual(zeroArea.capacity.indicativeNewUnits, 0);
    assert.strictEqual(zeroArea.proForma.totalProjectCapexZar, 0);
    assert.strictEqual(zeroArea.proForma.grossYieldPct, 0);
    assert.strictEqual(zeroArea.proForma.netYieldPct, 0);
    assert.strictEqual(zeroArea.proForma.paybackYears, null);

    const zeroRent = evaluateMicroDeveloperYield({
      zoningCode: 'GR2',
      erfAreaSqm: 500,
      parkingZone: 'PT2',
      monthlyRentPerUnitZar: 0,
    });

    assert.strictEqual(zeroRent.proForma.grossAnnualRentZar, 0);
    assert.strictEqual(zeroRent.proForma.paybackYears, null);
  });
});
