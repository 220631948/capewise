/**
 * ============================================================
 * FILE: src/services/__tests__/waterResilienceScreenerService.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/services/waterResilienceScreenerService.ts covering
 *   FY2024/25 stepped water & sanitation tariff math (6 kl, 10.5 kl, 35 kl,
 *   70% volumetric sanitation ratio), ANNEXURE6_FIXED_UTILITIES_VERIFIED gating
 *   and provisional fixed-charge exclusion from verified totals and payback math,
 *   SellerWaterSupplyType Water By-law Section 14 CoC transitions, provincial
 *   fail-closed groundwater handling, drought_water_stress guidance composition,
 *   and plain-English statutory wording.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COCT_ANNEXURE6_2026_27_METER_CHARGES,
  COCT_TARIFF_CONFIG,
} from '@/components/property/coctUtilityTariffs';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  computeCoctSteppedWaterBill,
  detectProvincialWesternCapeMunicipality,
  screenWaterResilience,
} from '@/services/waterResilienceScreenerService';

describe('waterResilienceScreenerService', () => {
  it('computes 0 kl volumetric water and sanitation as R 0 with null payback', () => {
    const bill = computeCoctSteppedWaterBill({
      monthlyKl: 0,
      boreholeCapexZar: 85_000,
    });

    assert.strictEqual(bill.monthlyWaterZar, 0);
    assert.strictEqual(bill.monthlySanitationZar, 0);
    assert.strictEqual(bill.verifiedMonthlyVolumetricTotalZar, 0);
    assert.strictEqual(bill.verifiedAnnualVolumetricTotalZar, 0);
    assert.strictEqual(bill.payback, null);
  });

  it('computes stepped FY2024/25 volumetric water and 70% sanitation bills strictly from COCT_TARIFF_CONFIG', () => {
    const { water, sanitation } = COCT_TARIFF_CONFIG;

    // 18 kl spans Step 1 (6 kl), Step 2 (4.5 kl), and Step 3 (7.5 kl)
    const bill18 = computeCoctSteppedWaterBill({ monthlyKl: 18, meterSizeMm: 15 });

    const expectedWater =
      Math.round(
        (6 * water.step1RateZarPerKl +
          4.5 * water.step2RateZarPerKl +
          7.5 * water.step3RateZarPerKl) *
          100
      ) / 100;

    // 18 * 0.7 = 12.6 kl sanitation -> 4.2 kl at Step 1 + 8.4 kl at Step 2
    const expectedSanitation =
      Math.round(
        (4.2 * sanitation.step1RateZarPerKl + 8.4 * sanitation.step2RateZarPerKl) * 100
      ) / 100;

    assert.strictEqual(bill18.sanitationVolumetricRatio, 0.7);
    assert.strictEqual(bill18.sanitationKl, 12.6);
    assert.strictEqual(bill18.monthlyWaterZar, expectedWater);
    assert.strictEqual(bill18.monthlySanitationZar, expectedSanitation);
    assert.strictEqual(
      bill18.verifiedMonthlyVolumetricTotalZar,
      Math.round((expectedWater + expectedSanitation) * 100) / 100
    );
    assert.strictEqual(bill18.exceedsStep3Threshold, false);
    assert.strictEqual(bill18.step3OverflowNote, null);

    // Above 35 kl (50 kl) adds step3_plus overflow note without fabricating a Step 4 rate
    const bill50 = computeCoctSteppedWaterBill({ monthlyKl: 50 });
    assert.strictEqual(bill50.exceedsStep3Threshold, true);
    assert.ok(bill50.step3OverflowNote && bill50.step3OverflowNote.includes('35 kl'));
    assert.strictEqual(bill50.waterSteps.length, 4);
    assert.strictEqual(bill50.waterSteps[3]?.klBilled, 15);
    assert.strictEqual(bill50.waterSteps[3]?.rateZarPerKl, water.step3RateZarPerKl);
  });

  it('excludes provisional FY2026/27 Annexure 6 fixed meter charges from verified totals and payback math while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);

    const bill = computeCoctSteppedWaterBill({
      monthlyKl: 18,
      meterSizeMm: 15,
      boreholeCapexZar: 90_000,
    });

    assert.strictEqual(bill.fixedCharges.verifiedByPrimaryPdf, false);
    assert.strictEqual(bill.fixedCharges.provisionalExcluded, true);
    assert.strictEqual(bill.fixedCharges.verifiedMonthlyFixedTotalZar, null);
    assert.strictEqual(
      bill.verifiedMonthlyCombinedTotalZar,
      bill.verifiedMonthlyVolumetricTotalZar
    );
    assert.ok(bill.fixedCharges.notice.toLowerCase().includes('provisional'));
    assert.ok(bill.payback !== null);
    assert.strictEqual(bill.payback.excludesProvisionalFixedCharges, true);
    assert.strictEqual(
      bill.payback.estimatedMonthlyVolumetricSavingsZar,
      bill.verifiedMonthlyVolumetricTotalZar
    );

    // Verify override when ANNEXURE6_FIXED_UTILITIES_VERIFIED is toggled true in test
    const verifiedBill = computeCoctSteppedWaterBill({
      monthlyKl: 18,
      meterSizeMm: 15,
      annexure6FixedVerified: true,
    });
    const expectedFixed =
      Math.round(
        ((COCT_ANNEXURE6_2026_27_METER_CHARGES.water.domestic[15].inclVat ?? 0) +
          (COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.domestic[15].inclVat ?? 0)) *
          100
      ) / 100;
    assert.strictEqual(verifiedBill.fixedCharges.provisionalExcluded, false);
    assert.strictEqual(verifiedBill.fixedCharges.verifiedMonthlyFixedTotalZar, expectedFixed);
    assert.strictEqual(
      verifiedBill.verifiedMonthlyCombinedTotalZar,
      Math.round((verifiedBill.verifiedMonthlyVolumetricTotalZar + expectedFixed) * 100) / 100
    );
  });

  it('switches City of Cape Town Water By-law Section 14 plumbing CoC status and cross-connection guidance across municipal, both, and borehole', () => {
    const municipal = screenWaterResilience({
      suburbOrAddress: 'Claremont',
      monthlyKl: 18,
      waterSource: 'municipal',
    });
    const both = screenWaterResilience({
      suburbOrAddress: 'Claremont',
      monthlyKl: 18,
      waterSource: 'both',
    });
    const borehole = screenWaterResilience({
      suburbOrAddress: 'Claremont',
      monthlyKl: 18,
      waterSource: 'borehole',
    });

    assert.strictEqual(municipal.waterCoc.status, 'REQUIRED');
    assert.strictEqual(both.waterCoc.status, 'REQUIRED');
    assert.ok(both.waterCoc.summary.toLowerCase().includes('cross-connection'));
    assert.strictEqual(borehole.waterCoc.status, 'VERIFY_CONNECTION');
    assert.strictEqual(borehole.waterCoc.statusLabel, 'Verify Municipal Connection');
  });

  it('detects Cape Flats aquifer basins for CoCT suburbs and fails closed without guessing groundwater depth for provincial parcels', () => {
    const philippi = screenWaterResilience({
      suburbOrAddress: 'Philippi',
      monthlyKl: 20,
      waterSource: 'both',
    });
    assert.strictEqual(philippi.isProvincialScreening, false);
    assert.ok(philippi.aquiferRisk.catchmentName.includes('Cape Flats Aquifer'));
    assert.strictEqual(philippi.aquiferRisk.waterTableDepthEstimate, '< 1.5m (Shallow)');

    assert.strictEqual(detectProvincialWesternCapeMunicipality('Stellenbosch'), true);
    assert.strictEqual(detectProvincialWesternCapeMunicipality('Claremont'), false);

    const stellenbosch = screenWaterResilience({
      suburbOrAddress: 'Stellenbosch',
      monthlyKl: 25,
      waterSource: 'borehole',
    });
    assert.strictEqual(stellenbosch.jurisdictionMode, 'provincial');
    assert.strictEqual(stellenbosch.isProvincialScreening, true);
    assert.strictEqual(stellenbosch.aquiferRisk.waterTableDepthEstimate, 'Unverified (Provincial)');
    assert.strictEqual(stellenbosch.aquiferRisk.waterTableDepthM, null);
    assert.ok(
      stellenbosch.aquiferRisk.recommendations.some((r) =>
        r.toLowerCase().includes('hydrogeologist')
      )
    );
    assert.ok(
      stellenbosch.dwsWarmsChecklist.items.some((item) => item.id === 'nwa-section-21a-abstraction')
    );
  });

  it('composes drought_water_stress guidance and avoids raw section symbols in service copy', () => {
    const result = screenWaterResilience({
      suburbOrAddress: 'Sea Point',
      monthlyKl: 15,
      waterSource: 'both',
      boreholeCapexZar: 75_000,
    });

    assert.strictEqual(result.droughtGuidance.hazard, 'drought_water_stress');
    assert.ok(
      result.droughtGuidance.mitigationRequirement.toLowerCase().includes('dual-plumbing')
    );

    const combinedText = [
      result.waterCoc.summary,
      result.waterCoc.actionNote,
      result.tariffEstimate.fixedCharges.notice,
      ...result.disclaimers,
    ].join(' ');

    assert.ok(!combinedText.includes('§'), 'Service copy must not contain raw section symbols');
  });

  it('throws RangeError for negative or non-finite monthly kiloliter inputs', () => {
    assert.throws(() => computeCoctSteppedWaterBill({ monthlyKl: -5 }), RangeError);
    assert.throws(() => computeCoctSteppedWaterBill({ monthlyKl: Number.NaN }), RangeError);
  });
});
