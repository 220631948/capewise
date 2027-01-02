/**
 * ============================================================
 * FILE: src/services/planning/__tests__/InclusionaryIncentiveService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for InclusionaryIncentiveService and coctShrzBoundaries.
 *   Verifies base vs inclusionary density bonus calculations, PT1/PT2 parking
 *   reductions, six-service MPBL Item 139 Development Charges rebates, SARS
 *   Section 13quat(3A)(a) 7-year low-cost residential tax schedules, separate
 *   SHRZ vs UDZ spatial overlap checks, WGS84 coordinate validation (including
 *   Null Island rejection), and fail-closed Unavailable states.
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic yields for GR2, MU2, and GB1 parcels
 *   - Verify PT1 and PT2 parking bay savings against Standard area
 *   - Verify DevelopmentChargesService.estimate rebate toggling and MPBL Item 139 disclaimer
 *   - Verify 7-year s13quat(3A)(a) amortization (25%, 13% x 5, 10%) inside UDZ
 *     and zero/Unavailable with distance outside UDZ
 *   - Verify SHRZ overlap is evaluated separately from UDZ boundaries with
 *     indicative-approximate provenance metadata
 *   - Verify fail-closed states for missing/unknown/ineligible zoning, zero/negative
 *     erf area, missing coordinates, and Null Island [0, 0]
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test executed by `npx tsx --test` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  InclusionaryIncentiveService,
  DEFAULT_INCLUSIONARY_ASSUMPTIONS,
} from '@/services/planning/InclusionaryIncentiveService';
import { DevelopmentChargesService } from '@/services/planning/DevelopmentChargesService';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { COCT_SHRZ_BOUNDARIES } from '@/data/coctShrzBoundaries';

// Coordinates in EPSG:4326 [lng, lat]
const COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ: [number, number] = [18.452, -33.930];
const COORD_CLAREMONT_INSIDE_SHRZ_OUTSIDE_UDZ: [number, number] = [18.468, -33.988];
const COORD_CONSTANTIA_OUTSIDE_BOTH: [number, number] = [18.415, -34.030];

describe('InclusionaryIncentiveService', () => {
  it('computes base vs inclusionary bonus yield for a GR2 parcel inside UDZ and SHRZ', () => {
    const result = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR2',
      erfAreaSqm: 1200,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      parcelLabel: '12345',
      suburb: 'Woodstock',
      setAsideSharePct: 20,
      bonusFloorFactorPct: 25,
      averageUnitSizeSqm: 50,
      parkingZone: 'Standard',
      applyAffordableDcExemption: true,
      estimatedBuildCostPerSqmZar: 15000,
    });

    assert.equal(result.status, 'available');
    assert.equal(result.zoningCode, 'GR2');
    assert.equal(result.scenario.baseFloorFactor, 1);
    assert.equal(result.scenario.bonusFloorFactor, 1.25);
    assert.equal(result.scenario.baseGfaSqm, 1200);
    assert.equal(result.scenario.bonusGfaSqm, 1500);
    assert.equal(result.scenario.additionalGfaSqm, 300);
    assert.equal(result.scenario.baseUnits, 24);
    assert.equal(result.scenario.totalBonusScenarioUnits, 30);
    assert.equal(result.scenario.affordableUnits, 6);
    assert.equal(result.scenario.marketUnits, 24);
    assert.equal(result.scenario.netUnitGain, 6);

    // Stacked summary mirrors individual modules
    assert.equal(result.stackedSummary.baseGfaSqm, 1200);
    assert.equal(result.stackedSummary.bonusGfaSqm, 1500);
    assert.equal(result.stackedSummary.marketUnits, 24);
    assert.equal(result.stackedSummary.affordableUnits, 6);
    assert.ok(result.stackedSummary.dcRebateZar > 0);
    // 50 m2 * R15,000/m2 = R750,000/unit exceeds the R350,000 s1(1) apartment cap -> R0 low-cost UDZ NPV
    assert.equal(result.udz.s13quatLowCostEligible, false);
    assert.equal(result.udz.s13quatScheduleApplied, 'none');
    assert.equal(result.stackedSummary.udzTaxNpvZar, 0);
    assert.equal(
      result.stackedSummary.totalStackedFinancialBenefitZar,
      Math.round(result.stackedSummary.dcRebateZar + result.stackedSummary.udzTaxNpvZar)
    );

    // Provenance disclosures separate draft policy from promulgated rules and carry accurate citations
    assert.match(result.provenance.draftPolicyNote, /draft municipal policy/i);
    assert.match(result.provenance.statutoryRulesNote, /MPBL Item 139/);
    assert.match(result.provenance.spatialBoundariesNote, /Government Gazette No\. 26866 and No\. 36195/);
    assert.equal(result.provenance.spatialBoundariesNote.includes('26860'), false);
    assert.equal(result.provenance.spatialBoundariesNote.includes('Western Cape Provincial Gazette'), false);
  });

  it('blocks default GR4 1,200 m2 R797,500/unit scenario from s13quat(3A)(a) relief and supports 11-year s13quat(3)(a) fallback', () => {
    const defaultGr4 = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR4',
      erfAreaSqm: 1200,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      parcelLabel: '1234',
      suburb: 'Woodstock',
    });

    assert.equal(defaultGr4.status, 'available');
    assert.equal(defaultGr4.udz.eligibility.isEligible, true);
    assert.equal(defaultGr4.udz.unitCostZar, 797500);
    assert.equal(defaultGr4.udz.s13quatLowCostEligible, false);
    assert.equal(defaultGr4.udz.s13quatScheduleApplied, 'none');
    assert.equal(defaultGr4.udz.amortization, null);
    assert.equal(defaultGr4.udz.npvTaxSavingsZar, 0);
    assert.equal(defaultGr4.stackedSummary.udzTaxNpvZar, 0);
    assert.equal(defaultGr4.udz.canFallbackToNewErection, true);
    assert.match(defaultGr4.udz.scheduleSummary, /350[\s,]000/);

    // Explicit fallback to standard 11-year Section 13quat(3)(a) new_erection schedule
    const fallbackGr4 = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR4',
      erfAreaSqm: 1200,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      udzTaxSchedulePreference: 'new_erection',
    });

    assert.equal(fallbackGr4.status, 'available');
    assert.equal(fallbackGr4.udz.s13quatLowCostEligible, false);
    assert.equal(fallbackGr4.udz.s13quatScheduleApplied, 'new_erection');
    assert.ok(fallbackGr4.udz.amortization !== null);
    assert.equal(fallbackGr4.udz.amortization.annualSchedule.length, 11);
    assert.deepEqual(
      fallbackGr4.udz.amortization.annualSchedule.map((r) => r.ratePercent),
      [20, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8]
    );
    assert.ok(fallbackGr4.udz.npvTaxSavingsZar > 0);
    assert.equal(fallbackGr4.udz.amortization.disclaimer.includes('13quad'), false);
    assert.match(fallbackGr4.udz.amortization.disclaimer, /Section 13quat/);
  });

  it('computes PT1 and PT2 parking bay reductions vs Standard area', () => {
    const baseInput = {
      zoningCode: 'GR2',
      erfAreaSqm: 1200,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      setAsideSharePct: 20,
      bonusFloorFactorPct: 25,
      averageUnitSizeSqm: 50,
    };

    const std = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      ...baseInput,
      parkingZone: 'Standard',
    });
    const pt1 = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      ...baseInput,
      parkingZone: 'PT1',
    });
    const pt2 = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      ...baseInput,
      parkingZone: 'PT2',
    });

    assert.equal(std.status, 'available');
    assert.equal(pt1.status, 'available');
    assert.equal(pt2.status, 'available');

    // GR2: Standard 1.0, PT1 0.75, PT2 0.0 on 30 bonus units
    assert.equal(std.parking.bonusScenarioBaysActive, 30);
    assert.equal(std.parking.parkingBaySavingsFromTransitZone, 0);

    assert.equal(pt1.parking.bonusScenarioBaysActive, 23); // ceil(30 * 0.75) = 23
    assert.equal(pt1.parking.parkingBaySavingsFromTransitZone, 7);

    assert.equal(pt2.parking.bonusScenarioBaysActive, 0);
    assert.equal(pt2.parking.parkingBaySavingsFromTransitZone, 30);
    assert.equal(pt2.parking.parkingBayDeltaVsBase, 0);
  });

  it('computes exact six-service DC rebate via DevelopmentChargesService.estimate and displays MPBL Item 139 disclaimer', () => {
    const withExemption = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'MU2',
      erfAreaSqm: 800,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      setAsideSharePct: 25,
      bonusFloorFactorPct: 20,
      averageUnitSizeSqm: 60,
      applyAffordableDcExemption: true,
    });

    const withoutExemption = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'MU2',
      erfAreaSqm: 800,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      setAsideSharePct: 25,
      bonusFloorFactorPct: 20,
      averageUnitSizeSqm: 60,
      applyAffordableDcExemption: false,
    });

    assert.equal(withExemption.status, 'available');
    assert.equal(withoutExemption.status, 'available');

    const expectedAffordableDc = DevelopmentChargesService.estimate({
      landUseCategory: 'mixed_use',
      baselineUnits: 0,
      proposedUnits: withExemption.scenario.affordableUnits,
      ssruOrAffordableExemption: true,
    });

    assert.equal(withExemption.developmentCharges.fullSchemeEstimate.items.length, 6);
    assert.equal(
      withExemption.developmentCharges.affordableExemptionRebateZar,
      expectedAffordableDc.exemptionDiscountZar
    );
    assert.equal(withoutExemption.developmentCharges.affordableExemptionRebateZar, 0);
    assert.equal(
      withoutExemption.developmentCharges.netPayableDcExclVatZar,
      withoutExemption.developmentCharges.fullSchemeGrossDcZar
    );
    assert.ok(
      withExemption.developmentCharges.netPayableDcExclVatZar <
        withoutExemption.developmentCharges.netPayableDcExclVatZar
    );
    assert.match(withExemption.developmentCharges.disclaimer, /MPBL Item 139/);
  });

  it('computes 7-year s13quat(3A)(a) tax allowance (25%, 13% x 5, 10%) for compliant low-cost units inside UDZ and blocks non-compliant/post-sunset/outside UDZ', () => {
    const insideUdz = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GB1',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      setAsideSharePct: 20,
      bonusFloorFactorPct: 20,
      averageUnitSizeSqm: 35,
      estimatedBuildCostPerSqmZar: 9500, // R332,500/unit <= R350,000 apartment cap
      lowCostRentalCapConfirmed: true,
      bringIntoUseDate: '2029-06-30',
    });

    assert.equal(insideUdz.status, 'available');
    assert.equal(insideUdz.udz.eligibility.isEligible, true);
    assert.equal(insideUdz.udz.s13quatLowCostEligible, true);
    assert.equal(insideUdz.udz.s13quatScheduleApplied, 'low_cost_residential');
    assert.ok(insideUdz.udz.amortization !== null);
    assert.equal(insideUdz.udz.amortization.annualSchedule.length, 7);
    assert.deepEqual(
      insideUdz.udz.amortization.annualSchedule.map((r) => r.ratePercent),
      [25, 13, 13, 13, 13, 13, 10]
    );

    const directAmortization = UdzTaxService.calculateAmortization({
      capexZar: insideUdz.udz.qualifyingCapexZar,
      projectType: 'low_cost_residential',
      acquisitionMode: 'direct_cost',
      marginalTaxRatePercent: DEFAULT_INCLUSIONARY_ASSUMPTIONS.marginalTaxRatePercent,
      discountRatePercent: DEFAULT_INCLUSIONARY_ASSUMPTIONS.discountRatePercent,
      coord: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      unitType: 'apartment',
      unitCostZar: 332500,
      lowCostRentalCapConfirmed: true,
      bringIntoUseDate: '2029-06-30',
    });
    assert.equal(insideUdz.udz.npvTaxSavingsZar, directAmortization.npvTaxSavingsZar);

    // Unconfirmed 1% rental cap -> R0
    const unconfirmedRental = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GB1',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      averageUnitSizeSqm: 35,
      estimatedBuildCostPerSqmZar: 9500,
      lowCostRentalCapConfirmed: false,
      bringIntoUseDate: '2029-06-30',
    });
    assert.equal(unconfirmedRental.status, 'available');
    assert.equal(unconfirmedRental.udz.s13quatLowCostEligible, false);
    assert.equal(unconfirmedRental.udz.npvTaxSavingsZar, 0);

    // Past 31 March 2030 Section 13quat(5) sunset -> R0 even with compliant unit cost & rental cap
    const pastSunset = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GB1',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      averageUnitSizeSqm: 35,
      estimatedBuildCostPerSqmZar: 9500,
      lowCostRentalCapConfirmed: true,
      bringIntoUseDate: '2030-04-01',
    });
    assert.equal(pastSunset.status, 'available');
    assert.equal(pastSunset.udz.s13quatLowCostEligible, false);
    assert.equal(pastSunset.udz.s13quatScheduleApplied, 'none');
    assert.equal(pastSunset.udz.canFallbackToNewErection, false);
    assert.equal(pastSunset.udz.npvTaxSavingsZar, 0);

    // Standalone dwelling cap R300,000 enforced directly in UdzTaxService
    const standaloneOverCap = UdzTaxService.calculateAmortization({
      capexZar: 3_100_000,
      projectType: 'low_cost_residential',
      unitType: 'standalone',
      unitCostZar: 310_000,
      lowCostRentalCapConfirmed: true,
      bringIntoUseDate: '2028-03-31',
    });
    assert.equal(standaloneOverCap.npvTaxSavingsZar, 0);
    assert.equal(standaloneOverCap.annualSchedule.length, 0);
    assert.equal(standaloneOverCap.lowCostEligibility?.eligible, false);

    // Outside UDZ: zero UDZ tax benefit and distance to nearest boundary
    const outsideUdz = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR2',
      erfAreaSqm: 1000,
      coordinates: COORD_CONSTANTIA_OUTSIDE_BOTH,
    });

    assert.equal(outsideUdz.status, 'available');
    assert.equal(outsideUdz.udz.eligibility.isEligible, false);
    assert.equal(outsideUdz.udz.amortization, null);
    assert.equal(outsideUdz.udz.npvTaxSavingsZar, 0);
    assert.ok(outsideUdz.udz.eligibility.distanceMeters > 0);
    assert.match(outsideUdz.udz.scheduleSummary, /Unavailable/i);
  });

  it('reports gazetted SHRZ overlap separately from UDZ boundaries with National Government Gazette metadata including Athlone, Retreat, Milnerton, and Somerset West', () => {
    // Claremont/Wynberg corridor is inside gazetted SHRZ but outside indicative UDZ
    const claremont = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR4',
      erfAreaSqm: 900,
      coordinates: COORD_CLAREMONT_INSIDE_SHRZ_OUTSIDE_UDZ,
    });

    assert.equal(claremont.status, 'available');
    assert.equal(claremont.shrz.isEligible, true);
    assert.equal(claremont.shrz.zoneId, 'shrz-cct-claremont-wynberg');
    assert.equal(claremont.shrz.distanceMeters, 0);
    assert.equal(claremont.shrz.boundaryQuality, 'gazetted-simplified');
    assert.match(claremont.shrz.gazetteNotice ?? '', /National Government Gazette/i);
    assert.match(claremont.shrz.authority, /National Minister of Human Settlements/i);
    assert.equal(claremont.shrz.provenanceNote.includes('Western Cape Provincial Gazette'), false);

    // Separate from UDZ!
    assert.equal(claremont.udz.eligibility.isEligible, false);
    assert.equal(claremont.udz.npvTaxSavingsZar, 0);
    assert.ok(claremont.udz.eligibility.distanceMeters > 0);

    // Required metropolitan SHRZ nodes must resolve inside their gazetted zones with zero false negatives
    const requiredNodes: Array<{ label: string; coord: [number, number]; expectedZoneId: string }> = [
      { label: 'Athlone CBD', coord: [18.501, -33.965], expectedZoneId: 'shrz-cct-athlone-cbd' },
      { label: 'Retreat/Steenberg', coord: [18.468, -34.060], expectedZoneId: 'shrz-cct-retreat-steenberg' },
      { label: 'Milnerton/Montague Gardens', coord: [18.505, -33.876], expectedZoneId: 'shrz-cct-milnerton-montague-gardens' },
      { label: 'Somerset West/Strand', coord: [18.848, -34.082], expectedZoneId: 'shrz-cct-somerset-west-strand' },
    ];
    for (const node of requiredNodes) {
      const shrz = InclusionaryIncentiveService.checkShrzEligibility(node.coord);
      assert.equal(shrz.isEligible, true, `Expected ${node.label} to be inside a gazetted SHRZ`);
      assert.equal(shrz.zoneId, node.expectedZoneId, `Expected ${node.label} to match ${node.expectedZoneId}`);
      assert.ok(shrz.gazetteNotice && shrz.gazetteNotice.includes('National Government Gazette'));
      assert.ok(shrz.effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(shrz.effectiveDate));
    }

    // Every SHRZ polygon carries required gazette & provenance fields without Western Cape Provincial Gazette
    assert.ok(COCT_SHRZ_BOUNDARIES.length >= 15);
    for (const zone of COCT_SHRZ_BOUNDARIES) {
      assert.equal(zone.boundaryQuality, 'gazetted-simplified');
      assert.ok(zone.gazetteNotice.includes('National Government Gazette'));
      assert.match(zone.effectiveDate, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(zone.provenanceNote.length > 20);
      assert.equal(zone.provenanceNote.includes('Western Cape Provincial Gazette'), false);
    }
  });

  it('rejects Null Island [0, 0] and out-of-range WGS84 coordinates in checkShrzEligibility', () => {
    assert.throws(
      () => InclusionaryIncentiveService.checkShrzEligibility([0, 0]),
      /Null-Island|SpatialThresholdFailure/i
    );
    assert.throws(
      () => InclusionaryIncentiveService.checkShrzEligibility([200, -33.92]),
      /out of EPSG:4326 bounds/i
    );
    assert.throws(
      () => InclusionaryIncentiveService.checkShrzEligibility([Number.NaN, -33.92]),
      /finite numeric/i
    );
  });

  it('fails closed with Unavailable on missing zoning, unknown zoning, zero area, or invalid coordinates', () => {
    const missingZoning = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: '',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
    });
    assert.equal(missingZoning.status, 'unavailable');
    assert.ok(missingZoning.unavailableReasons.some((r) => /zoning/i.test(r)));

    const unknownZoning = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'UNKNOWN_ZONE_XYZ',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
    });
    assert.equal(unknownZoning.status, 'unavailable');
    assert.ok(unknownZoning.unavailableReasons.some((r) => /not a recognized/i.test(r)));

    const zeroArea = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR2',
      erfAreaSqm: 0,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
    });
    assert.equal(zeroArea.status, 'unavailable');
    assert.ok(zeroArea.unavailableReasons.some((r) => /erf area/i.test(r)));

    const nullIsland = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR2',
      erfAreaSqm: 1000,
      coordinates: [0, 0],
    });
    assert.equal(nullIsland.status, 'unavailable');
    assert.ok(nullIsland.unavailableReasons.some((r) => /coordinates/i.test(r)));

    const missingCoords = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GR2',
      erfAreaSqm: 1000,
      coordinates: null,
    });
    assert.equal(missingCoords.status, 'unavailable');
    assert.ok(missingCoords.unavailableReasons.some((r) => /coordinates/i.test(r)));

    const ineligibleIndustrial = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
      zoningCode: 'GI1',
      erfAreaSqm: 1000,
      coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
    });
    assert.equal(ineligibleIndustrial.status, 'ineligible_zoning');
    assert.ok(ineligibleIndustrial.unavailableReasons.some((r) => /does not support/i.test(r)));

    // SR1 and SR2 must return ineligible_zoning citing DMS 2015 Item 21 with zero stacked bonuses
    for (const singleZone of ['SR1', 'SR2']) {
      const res = InclusionaryIncentiveService.evaluateInclusionaryIncentives({
        zoningCode: singleZone,
        erfAreaSqm: 1200,
        coordinates: COORD_WOODSTOCK_INSIDE_UDZ_AND_SHRZ,
      });
      assert.equal(res.status, 'ineligible_zoning', `Expected ${singleZone} to be rejected as ineligible_zoning`);
      assert.ok(
        res.unavailableReasons.some((r) => /DMS 2015 Item 21/i.test(r)),
        `Expected ${singleZone} rejection to cite DMS 2015 Item 21`
      );
    }
  });
});
