/**
 * ============================================================
 * FILE: src/services/planning/__tests__/AdaptiveReuseFeasibilityService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for AdaptiveReuseFeasibilityService and
 *   UdzTaxService.compareRefurbishmentVsNewErection covering DMS 2015
 *   conversion rights, floor-plate daylighting tiers, PT1/PT2 parking bay
 *   deltas, net DC conversion credits, and UDZ refurbishment vs. new-build NPV.
 *
 * RESPONSIBILITIES:
 *   - Verify as-of-right Flats conversion status across GB1-GB7 and MU1-MU3
 *   - Verify consent/rezoning flagging and fail-closed behavior on unknown zoning
 *   - Verify floor-plate depth tiers (<=14m, 14-18m, >18m, missing/unverified)
 *   - Verify STANDARD, PT1, and PT2 off-street parking bay deltas and GIS layer ref
 *   - Verify UDZ refurbishment vs. new-erection comparison (direct & developer deemed)
 *   - Verify EPSG:4326 [lng, lat] validation and Null Island [0, 0] fail-closed guard
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite verified by npm run test:discover.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveReuseFeasibilityService,
  CONVERSION_CORRIDOR_ZONES,
} from '../AdaptiveReuseFeasibilityService';
import { UdzTaxService } from '../../tax/UdzTaxService';
import { COCT_ODP_LAYERS } from '../../../registry/gisEndpoints';

test('AdaptiveReuseFeasibilityService verifies GB1-GB7 and MU1-MU3 as primary-right Flats conversion zones', () => {
  for (const zone of CONVERSION_CORRIDOR_ZONES) {
    const res = AdaptiveReuseFeasibilityService.evaluateZoningConversionRights(zone);
    assert.equal(res.isVerifiedZoning, true, `Expected ${zone} to be verified`);
    assert.equal(res.normalizedZone, zone);
    assert.equal(res.isConversionCorridorZone, true);
    assert.equal(res.regulatoryStatus, 'PRIMARY_RIGHT', `Expected Flats PRIMARY_RIGHT in ${zone}`);
    assert.equal(res.isAsOfRightConversion, true);
    assert.ok(res.flatsMatch);
  }
});

test('AdaptiveReuseFeasibilityService flags rezoning/non-qualifying zones and fails closed on unknown zoning', () => {
  const industrial = AdaptiveReuseFeasibilityService.evaluateZoningConversionRights('GI1');
  assert.equal(industrial.isVerifiedZoning, true);
  assert.equal(industrial.isConversionCorridorZone, false);
  assert.equal(industrial.regulatoryStatus, 'REZONING_REQUIRED');
  assert.equal(industrial.isAsOfRightConversion, false);

  for (const unknown of [undefined, null, '', '   ', 'ZZ99_UNKNOWN']) {
    const res = AdaptiveReuseFeasibilityService.evaluateZoningConversionRights(unknown);
    assert.equal(res.isVerifiedZoning, false);
    assert.equal(res.normalizedZone, null);
    assert.equal(res.regulatoryStatus, 'UNVERIFIED');
    assert.equal(res.isAsOfRightConversion, false);
    assert.match(res.explanation, /missing or unrecognized/i);
  }
});

test('AdaptiveReuseFeasibilityService classifies floor-plate daylighting tiers and labels unverified assumptions', () => {
  const optimal = AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting(14, 'user_entered');
  assert.equal(optimal.tier, 'optimal');
  assert.equal(optimal.isVerified, false);
  assert.match(optimal.provenanceLabel, /unverified/i);

  const intervention = AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting(16.5, 'user_entered');
  assert.equal(intervention.tier, 'lightwell_intervention');
  assert.equal(intervention.isVerified, false);

  const deepRisk = AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting(21, 'parcel_derived');
  assert.equal(deepRisk.tier, 'deep_plate_risk');
  assert.equal(deepRisk.isVerified, false);
  assert.match(deepRisk.provenanceLabel, /unverified/i);

  const missing = AdaptiveReuseFeasibilityService.evaluateFloorPlateDaylighting(null);
  assert.equal(missing.tier, 'unverified');
  assert.equal(missing.depthMeters, null);
});

test('AdaptiveReuseFeasibilityService computes STANDARD, PT1, and PT2 parking bay deltas with CoCT parkingPt1 reference', () => {
  // 5,000 m2 office -> 60 flats:
  // STANDARD: 200 office bays vs 75 flat bays => +125 surplus
  // PT1: 100 office bays vs 60 flat bays => +40 surplus
  // PT2: 0 vs 0 => exempt
  const surplus = AdaptiveReuseFeasibilityService.evaluateParkingBayDelta({
    baselineOfficeGlaM2: 5000,
    proposedCommercialGlaM2: 0,
    proposedResidentialUnits: 60,
    siteAreaSqm: 1500,
    parkingZone: 'PT1',
  });

  assert.equal(surplus.selectedZone, 'PT1');
  assert.equal(surplus.surrenderedOfficeBays, 100);
  assert.equal(surplus.requiredFlatBays, 60);
  assert.equal(surplus.netBayDelta, 40);
  assert.equal(surplus.status, 'surplus');
  assert.equal(surplus.parkingLayerSource.url, COCT_ODP_LAYERS.parkingPt1.url);
  assert.equal(surplus.parkingLayerSource.layerId, COCT_ODP_LAYERS.parkingPt1.layerId);

  const byZone = new Map(surplus.zoneComparisons.map((r) => [r.parkingZone, r]));
  assert.equal(byZone.get('STANDARD')?.netBayDelta, 125);
  assert.equal(byZone.get('PT1')?.netBayDelta, 40);
  assert.equal(byZone.get('PT2')?.netBayDelta, 0);
  assert.equal(byZone.get('PT2')?.status, 'exempt');

  // Shortfall scenario: 1,000 m2 office (20 PT1 bays) vs 60 flats (60 PT1 bays) => -40 shortfall
  const shortfall = AdaptiveReuseFeasibilityService.evaluateParkingBayDelta({
    baselineOfficeGlaM2: 1000,
    proposedCommercialGlaM2: 0,
    proposedResidentialUnits: 60,
    parkingZone: 'PT1',
  });
  assert.equal(shortfall.netBayDelta, -40);
  assert.equal(shortfall.status, 'shortfall');
});

test('UdzTaxService.compareRefurbishmentVsNewErection models 5-yr vs 11-yr and 30% vs 55% developer deemed capex', () => {
  const direct = UdzTaxService.compareRefurbishmentVsNewErection({
    refurbishmentCapexZar: 50_000_000,
    purchaseMode: 'direct_cost',
    marginalTaxRatePercent: 27,
    discountRatePercent: 10,
  });

  assert.equal(direct.refurbishment.annualSchedule.length, 5);
  assert.equal(direct.newErection.annualSchedule.length, 11);
  assert.equal(direct.refurbishment.deemedQualifyingPercent, 100);
  assert.equal(direct.newErection.deemedQualifyingPercent, 100);
  assert.equal(direct.paybackAdvantageYears, 6);
  assert.equal(direct.preferredStrategy, 'refurbishment');
  assert.ok(direct.npvDeltaZar > 0, '5-yr refurbishment should have higher NPV than 11-yr new erection at equal direct capex');

  const developer = UdzTaxService.compareRefurbishmentVsNewErection({
    refurbishmentCapexZar: 50_000_000,
    purchaseMode: 'developer_purchase',
    marginalTaxRatePercent: 27,
    discountRatePercent: 10,
  });

  assert.equal(developer.refurbishment.deemedQualifyingPercent, 30);
  assert.equal(developer.newErection.deemedQualifyingPercent, 55);
  assert.equal(developer.refurbishment.totalQualifyingCapexZar, 15_000_000);
  assert.equal(developer.newErection.totalQualifyingCapexZar, 27_500_000);
  assert.equal(developer.preferredStrategy, 'new_erection');
  assert.ok(developer.npvDeltaZar < 0);
});

test('AdaptiveReuseFeasibilityService end-to-end CBD GB7 conversion succeeds and fails closed on invalid coordinates or zoning', () => {
  // Valid Cape Town CBD GB7 parcel inside UDZ
  const cbdReport = AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse({
    zoning: 'GB7',
    coord: [18.4241, -33.9249],
    siteAreaSqm: 1800,
    baselineOfficeGlaM2: 5000,
    proposedCommercialGlaM2: 0,
    proposedResidentialUnits: 60,
    floorPlateDepthMeters: 13.5,
    parkingZone: 'PT1',
    enableConversionCredit: true,
    refurbishmentCapexZar: 60_000_000,
    udzPurchaseMode: 'direct_cost',
  });

  assert.equal(cbdReport.verdict, 'VIABLE');
  assert.equal(cbdReport.zoning.normalizedZone, 'GB7');
  assert.equal(cbdReport.zoning.regulatoryStatus, 'PRIMARY_RIGHT');
  assert.equal(cbdReport.floorPlate.tier, 'optimal');
  assert.equal(cbdReport.parking.netBayDelta, 40);
  assert.equal(cbdReport.developmentCharges.conversionCreditEnabled, true);
  assert.equal(cbdReport.developmentCharges.netPayableZar, 315600);
  assert.equal(cbdReport.udz.coordinateStatus, 'VALID');
  assert.equal(cbdReport.udz.eligibility?.isEligible, true);
  assert.ok(cbdReport.udz.comparison);
  assert.ok(cbdReport.udz.comparison.npvDeltaZar > 0);
  assert.match(cbdReport.disclaimers.dms2015, /DMS 2015/i);
  assert.match(cbdReport.disclaimers.developmentCharges, /MPBL Item 139/i);
  assert.match(cbdReport.disclaimers.udzTax, /Section 13quat/i);

  // Fail closed on unknown zoning + Null Island [0, 0]
  const failClosed = AdaptiveReuseFeasibilityService.evaluateAdaptiveReuse({
    zoning: null,
    coord: [0, 0],
    baselineOfficeGlaM2: 2000,
    proposedResidentialUnits: 25,
    floorPlateDepthMeters: null,
  });

  assert.equal(failClosed.verdict, 'UNVERIFIED');
  assert.equal(failClosed.zoning.isVerifiedZoning, false);
  assert.equal(failClosed.udz.coordinateStatus, 'UNVERIFIED');
  assert.equal(failClosed.udz.eligibility, null);
  assert.equal(failClosed.udz.comparison, null);
  assert.equal(failClosed.floorPlate.tier, 'unverified');
});
