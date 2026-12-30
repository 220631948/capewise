/**
 * ============================================================
 * FILE: src/services/planning/__tests__/DevelopmentChargesService.unit.test.ts
 * PURPOSE:
 *   Unit and regression test suite for CoCT FY 2026/27 Policy 41358
 *   DevelopmentChargesService and coupled InfrastructureDemandService.
 *
 * RESPONSIBILITIES:
 *   - Verify six-service Policy 41358 engineering-unit math across
 *     residential (with SR1 erf-size tiers), commercial, industrial,
 *     and mixed-use categories
 *   - Verify tariff schedule provenance (FY 2026/27, 2026-07-01..2027-06-30)
 *     and expiry detection when date exceeds effectiveTo
 *   - Verify zero-flooring when proposed demand is less than or equal
 *     to existing baseline
 *   - Verify fail-closed inferDcLandUseFromZoning and unmapped_zoning
 *     estimate responses (AG, OS1, CO1, TR1, UT, blank, undefined)
 *   - Verify gated SSRU and subsidized housing eligibility rules so
 *     unverified claims retain full gross liability instead of R 0
 *   - Verify coupled physical demand (water, sewerage, solid waste)
 *     between InfrastructureDemandService and DevelopmentChargesService
 *   - Enforce static regression guards: zero deprecated MPBL citation
 *     or legacy merged-service ID strings in target DC files, and zero
 *     hardcoded Retreat or Cafda strings in InfrastructureDemandService.ts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite verified by npm run test:discover.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DevelopmentChargesService,
  COCT_DC_SERVICES,
  COCT_DC_TARIFF_META,
  COCT_DC_UNIT_ENGINEERING_COSTS_ZAR,
  COCT_DC_DEMAND_FACTORS,
  inferDcLandUseFromZoning,
  resolveSr1ErfSizeTier,
  isTariffScheduleExpired,
} from '../DevelopmentChargesService';
import {
  InfrastructureDemandService,
  CAPE_TOWN_METRO_BASELINE_LABEL,
} from '../InfrastructureDemandService';

test('DevelopmentChargesService computes FY 2026/27 Policy 41358 six-service engineering-unit DC with SR1 erf-size tiers', () => {
  const est = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    erfAreaSqm: 750,
    baselineUnits: 1,
    proposedUnits: 5,
    asOfDate: '2026-12-29',
  });

  assert.equal(est.status, 'calculated');
  assert.equal(est.sr1ErfSizeTier, 'sr1_500_to_1000');
  assert.equal(est.items.length, 6);
  assert.deepEqual(
    est.items.map((i) => i.serviceId),
    ['roads', 'public_transport', 'stormwater', 'sewerage', 'water', 'solid_waste'],
  );
  assert.deepEqual(
    est.items.map((i) => i.serviceId),
    COCT_DC_SERVICES.map((s) => s.id),
  );
  assert.equal(est.netAdditionalUnits, 4);

  const factors = COCT_DC_DEMAND_FACTORS.sr1ByErfSizeTier.sr1_500_to_1000;
  const expectedGross = Number(
    COCT_DC_SERVICES.reduce((sum, svc) => {
      const demand = 4 * factors[svc.id];
      return sum + Math.round(demand * COCT_DC_UNIT_ENGINEERING_COSTS_ZAR[svc.id] * 100) / 100;
    }, 0).toFixed(2),
  );

  assert.equal(est.grossTotalZar, expectedGross);
  assert.equal(est.exemptionDiscountZar, 0);
  assert.equal(est.netPayableZar, expectedGross);
  assert.equal(est.tariffEffectiveDate, '2026-07-01');
  assert.equal(est.tariffEffectiveFrom, '2026-07-01');
  assert.equal(est.tariffEffectiveTo, '2027-06-30');
  assert.equal(est.financialYear, 'FY 2026/27');
  assert.equal(est.tariffScheduleVersion, 'CoCT-DC-2026.07');
  assert.equal(est.tariffScheduleExpired, false);
  assert.equal(est.tariffExpiryNotice, null);
  assert.match(est.statutoryReference, /SPLUMA Section 49/i);
  assert.match(est.statutoryReference, /MPBL Sections 66 and 100\(2\)\(b\)/i);
  assert.match(est.statutoryReference, /Policy 41358/i);
  assert.match(est.disclaimer, /municipal civil engineers/i);

  // Verify SR1 erf-size tier progression: <250 < 250-500 < 500-1000 < >1000
  const smallErf = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    erfAreaSqm: 200,
    baselineUnits: 0,
    proposedUnits: 1,
  });
  const mediumErf = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    erfAreaSqm: 400,
    baselineUnits: 0,
    proposedUnits: 1,
  });
  const largeErf = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    erfAreaSqm: 1400,
    baselineUnits: 0,
    proposedUnits: 1,
  });

  assert.equal(resolveSr1ErfSizeTier(200).tier, 'sr1_lt_250');
  assert.equal(resolveSr1ErfSizeTier(400).tier, 'sr1_250_to_500');
  assert.equal(resolveSr1ErfSizeTier(750).tier, 'sr1_500_to_1000');
  assert.equal(resolveSr1ErfSizeTier(1400).tier, 'sr1_gt_1000');
  assert.ok((smallErf.netPayableZar ?? 0) < (mediumErf.netPayableZar ?? 0));
  assert.ok((mediumErf.netPayableZar ?? 0) < (largeErf.netPayableZar ?? 0));
});

test('DevelopmentChargesService flags expired tariff schedule when current date exceeds effectiveTo', () => {
  assert.equal(isTariffScheduleExpired('2026-07-01'), false);
  assert.equal(isTariffScheduleExpired('2027-06-30'), false);
  assert.equal(isTariffScheduleExpired('2027-07-01'), true);

  const expiredEst = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    erfAreaSqm: 600,
    baselineUnits: 0,
    proposedUnits: 1,
    asOfDate: '2027-07-01',
  });
  assert.equal(expiredEst.tariffScheduleExpired, true);
  assert.ok(expiredEst.tariffExpiryNotice && expiredEst.tariffExpiryNotice.includes('2027-06-30'));
});

test('DevelopmentChargesService floors net demand and charges at zero when proposed <= baseline', () => {
  const equalCase = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 10,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 300,
    proposedCommercialFloorAreaM2: 300,
  });
  assert.equal(equalCase.status, 'calculated');
  assert.equal(equalCase.netAdditionalUnits, 0);
  assert.equal(equalCase.netAdditionalCommercialFloorAreaM2, 0);
  assert.equal(equalCase.grossTotalZar, 0);
  assert.equal(equalCase.netPayableZar, 0);
  assert.ok(equalCase.items.every((item) => item.grossChargeZar === 0 && item.netChargeZar === 0));

  const lowerCase = DevelopmentChargesService.estimate({
    landUseCategory: 'mixed_use',
    baselineUnits: 12,
    proposedUnits: 6,
    baselineCommercialFloorAreaM2: 500,
    proposedCommercialFloorAreaM2: 200,
  });
  assert.equal(lowerCase.status, 'calculated');
  assert.equal(lowerCase.netAdditionalUnits, 0);
  assert.equal(lowerCase.netAdditionalCommercialFloorAreaM2, 0);
  assert.equal(lowerCase.grossTotalZar, 0);
  assert.equal(lowerCase.netPayableZar, 0);
});

test('inferDcLandUseFromZoning and DevelopmentChargesService fail closed on unmapped or blank zoning', () => {
  assert.equal(inferDcLandUseFromZoning('SR1'), 'single_residential');
  assert.equal(inferDcLandUseFromZoning('GR4'), 'general_residential');
  assert.equal(inferDcLandUseFromZoning('GB1'), 'commercial_retail');
  assert.equal(inferDcLandUseFromZoning('LB2'), 'commercial_office');
  assert.equal(inferDcLandUseFromZoning('GI1'), 'industrial');
  assert.equal(inferDcLandUseFromZoning('MU2'), 'mixed_use');

  for (const unmapped of ['AG', 'OS1', 'CO1', 'TR1', 'UT', '', undefined, null]) {
    assert.equal(
      inferDcLandUseFromZoning(unmapped),
      null,
      `Expected inferDcLandUseFromZoning(${String(unmapped)}) to return null`,
    );
  }

  const agEst = DevelopmentChargesService.estimate({
    zoningCode: 'AG',
    baselineUnits: 0,
    proposedUnits: 4,
  });
  assert.equal(agEst.status, 'unmapped_zoning');
  assert.equal(agEst.landUseCategory, null);
  assert.equal(agEst.grossTotalZar, null);
  assert.equal(agEst.netPayableZar, null);
  assert.equal(agEst.netPayableInclVatZar, null);
  assert.equal(agEst.items.length, 0);
  assert.ok(agEst.unmappedZoningReason && agEst.unmappedZoningReason.includes('AG'));

  const blankEst = DevelopmentChargesService.estimate({
    baselineUnits: 0,
    proposedUnits: 4,
  });
  assert.equal(blankEst.status, 'unmapped_zoning');
  assert.equal(blankEst.netPayableZar, null);
});

test('DevelopmentChargesService gates SSRU and subsidized housing relief behind structured eligibility', () => {
  // Unverified 20-unit general_residential scheme with boolean toggle MUST NOT zero to R 0
  const unverified20Unit = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 20,
    ssruOrAffordableExemption: true,
  });
  assert.equal(unverified20Unit.status, 'calculated');
  assert.equal(unverified20Unit.exemptionStatus, 'unverified');
  assert.equal(unverified20Unit.ssruOrAffordableExemption, false);
  assert.equal(unverified20Unit.exemptionDiscountZar, 0);
  assert.ok((unverified20Unit.grossTotalZar ?? 0) > 0);
  assert.equal(unverified20Unit.netPayableZar, unverified20Unit.grossTotalZar);
  assert.ok(unverified20Unit.exemptionVerificationNotes.length > 0);

  // 20-unit scheme claiming SSRU exceeds the 8-unit small-scale cap -> stays unverified
  const oversizedSsru = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    zoningCode: 'GR2',
    baselineUnits: 0,
    proposedUnits: 20,
    exemptionEligibility: {
      requested: true,
      pathway: 'ssru_qualifying',
      zoningCode: 'GR2',
      unitFloorAreaM2: 50,
      municipalValuationZar: 450000,
    },
  });
  assert.equal(oversizedSsru.exemptionStatus, 'unverified');
  assert.equal(oversizedSsru.netPayableZar, oversizedSsru.grossTotalZar);

  // Verified SSRU (<= 8 units, <= 100 m2, <= R500,000 valuation, qualifying zoning) applies residential discount
  const verifiedSsru = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    zoningCode: 'SR2',
    erfAreaSqm: 220,
    baselineUnits: 1,
    proposedUnits: 5,
    exemptionEligibility: {
      requested: true,
      pathway: 'ssru_qualifying',
      zoningCode: 'SR2',
      unitFloorAreaM2: 42,
      municipalValuationZar: 380000,
    },
  });
  assert.equal(verifiedSsru.exemptionStatus, 'verified');
  assert.equal(verifiedSsru.ssruOrAffordableExemption, true);
  assert.equal(verifiedSsru.exemptionDiscountZar, verifiedSsru.grossTotalZar);
  assert.equal(verifiedSsru.netPayableZar, 0);

  // Verified subsidized housing programme on mixed-use scheme exempts residential while preserving commercial GLA DC
  const verifiedMixedSubsidised = DevelopmentChargesService.estimate({
    landUseCategory: 'mixed_use',
    baselineUnits: 0,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 0,
    proposedCommercialFloorAreaM2: 200,
    exemptionEligibility: {
      requested: true,
      pathway: 'subsidised_housing_programme',
      unitFloorAreaM2: 55,
      approvedHousingProgramme: 'social_housing_shra',
      municipalProgrammeConfirmed: true,
    },
  });

  const retailFactors = COCT_DC_DEMAND_FACTORS.nonResidentialPer100m2Gla.commercial_retail;
  const expectedCommercialOnly = Number(
    COCT_DC_SERVICES.reduce((sum, svc) => {
      const demand = 2 * retailFactors[svc.id];
      return sum + Math.round(demand * COCT_DC_UNIT_ENGINEERING_COSTS_ZAR[svc.id] * 100) / 100;
    }, 0).toFixed(2),
  );

  assert.equal(verifiedMixedSubsidised.exemptionStatus, 'verified');
  assert.ok((verifiedMixedSubsidised.exemptionDiscountZar ?? 0) > 0);
  assert.equal(verifiedMixedSubsidised.netPayableZar, expectedCommercialOnly);
  assert.ok(
    verifiedMixedSubsidised.exemptionReason &&
      verifiedMixedSubsidised.exemptionReason.includes('SOCIAL_HOUSING_SHRA'),
  );
});

test('InfrastructureDemandService couples physical demand with DevelopmentChargesService and generates suburb-agnostic bottlenecks', () => {
  const seaPointSim = InfrastructureDemandService.simulateDemand(
    {
      scenarioName: 'Sea Point Infill',
      targetSuburbOrDistrict: 'Sea Point',
      landUseCategory: 'general_residential',
      projectedNewUnits: 600,
      projectedNewPopulation: 2040,
      targetDensityUnitsPerHa: 80,
      implementationYear: 2026,
      suburbPropertyCount: 3000,
    },
    'tenant_test',
  );

  assert.equal(seaPointSim.input.targetSuburbOrDistrict, 'Sea Point');
  assert.equal(seaPointSim.baseline.existingUnits, 3000);
  assert.ok(seaPointSim.projected.bottlenecksIdentified.length >= 3);
  for (const b of seaPointSim.projected.bottlenecksIdentified) {
    assert.ok(b.description.includes('Sea Point'), `Expected Sea Point in description: ${b.description}`);
    assert.ok(b.suggestedCapitalProject.includes('Sea Point'), `Expected Sea Point in capital project: ${b.suggestedCapitalProject}`);
    assert.doesNotMatch(b.description, /retreat|cafda/i);
    assert.doesNotMatch(b.suggestedCapitalProject, /retreat|cafda/i);
  }
  assert.ok(seaPointSim.developmentCharges);
  assert.equal(seaPointSim.developmentCharges?.status, 'calculated');
  assert.equal(seaPointSim.developmentCharges?.items.length, 6);

  // Coupled physical demand outputs match between InfrastructureDemandService and DevelopmentChargesService
  const waterItem = seaPointSim.developmentCharges?.items.find((i) => i.serviceId === 'water');
  const sewerItem = seaPointSim.developmentCharges?.items.find((i) => i.serviceId === 'sewerage');
  const wasteItem = seaPointSim.developmentCharges?.items.find((i) => i.serviceId === 'solid_waste');
  assert.equal(waterItem?.demandQuantity, seaPointSim.projected.waterDailyDemandKilolitres);
  assert.equal(sewerItem?.demandQuantity, seaPointSim.projected.sanitationDailyEffluentKilolitres);
  assert.equal(wasteItem?.demandQuantity, seaPointSim.projected.solidWasteWeeklyTonnes);

  // Blank suburb falls back to neutral Cape Town metro baseline
  const metroSim = InfrastructureDemandService.simulateDemand({
    scenarioName: 'Metro Fallback Probe',
    targetSuburbOrDistrict: '',
    projectedNewUnits: 0,
    projectedNewPopulation: 0,
    commercialFloorAreaM2: 400,
    landUseCategory: 'commercial_office',
    targetDensityUnitsPerHa: 45,
    implementationYear: 2026,
  });

  assert.equal(metroSim.input.targetSuburbOrDistrict, CAPE_TOWN_METRO_BASELINE_LABEL);
  assert.equal(metroSim.projected.waterDailyDemandKilolitres, 0);
  assert.ok((metroSim.developmentCharges?.netPayableZar ?? 0) > 0);
});

test('Regression guard: zero deprecated DC citation or legacy service ID strings in DC files, and zero Retreat/Cafda defaults', () => {
  const checkedFiles = [
    'src/services/planning/DevelopmentChargesService.ts',
    'src/components/planning/BulkServicesDcEstimator.tsx',
    'src/components/planning/SecondDwellingScreenerPanel.tsx',
    'src/pages/SecondDwellingScreenerPage.tsx',
  ];

  const staleCitationRe = new RegExp(['Item', '139'].join('\\s+'), 'i');
  const legacyServiceRe = new RegExp(['public', 'transport', 'community'].join('_'), 'i');

  for (const relPath of checkedFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(src, staleCitationRe, `${relPath} must not contain stale statutory citation`);
    assert.doesNotMatch(
      src,
      legacyServiceRe,
      `${relPath} must not contain deprecated merged service ID`,
    );
  }

  const serviceSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/planning/InfrastructureDemandService.ts'),
    'utf8',
  );
  assert.doesNotMatch(
    serviceSrc,
    /retreat|cafda/i,
    'InfrastructureDemandService.ts must not contain hardcoded Retreat or Cafda strings',
  );

  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const routeBlock =
    serverSrc
      .split("app.post('/api/planning/simulate-infrastructure'")[1]
      ?.split('app.get(')[0] || '';
  assert.ok(routeBlock.length > 0, 'Could not locate /api/planning/simulate-infrastructure in server.ts');
  assert.doesNotMatch(
    routeBlock,
    /retreat|cafda/i,
    'POST /api/planning/simulate-infrastructure must not default to Retreat or Cafda Village',
  );
  assert.equal(COCT_DC_TARIFF_META.tariffScheduleVersion, 'CoCT-DC-2026.07');
});
