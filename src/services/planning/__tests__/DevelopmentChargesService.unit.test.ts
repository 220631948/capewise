/**
 * ============================================================
 * FILE: src/services/planning/__tests__/DevelopmentChargesService.unit.test.ts
 * PURPOSE:
 *   Unit and regression test suite for CoCT DevelopmentChargesService
 *   and the suburb-agnostic InfrastructureDemandService refactor.
 *
 * RESPONSIBILITIES:
 *   - Verify six-service Development Charges math across residential,
 *     commercial, industrial, and mixed-use categories
 *   - Verify zero-flooring when proposed demand is less than or equal
 *     to existing baseline
 *   - Verify SSRU / affordable housing exemption rebates residential
 *     DC while preserving commercial GLA DC
 *   - Verify suburb-agnostic bottleneck descriptions and neutral
 *     Cape Town metro fallback
 *   - Enforce static regression guard: zero hardcoded Retreat or Cafda
 *     strings in InfrastructureDemandService.ts and simulate-infrastructure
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
  COCT_DC_UNIT_RATES_ZAR,
  COCT_DC_TARIFF_META,
  inferDcLandUseFromZoning,
} from '../DevelopmentChargesService';
import {
  InfrastructureDemandService,
  CAPE_TOWN_METRO_BASELINE_LABEL,
} from '../InfrastructureDemandService';

test('DevelopmentChargesService computes itemized six-service residential DC accurately', () => {
  const est = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    baselineUnits: 1,
    proposedUnits: 5,
  });

  assert.equal(est.items.length, 6);
  assert.deepEqual(
    est.items.map((i) => i.serviceId),
    COCT_DC_SERVICES.map((s) => s.id),
  );
  assert.equal(est.netAdditionalUnits, 4);

  const rates = COCT_DC_UNIT_RATES_ZAR.residentialPerUnit.single_residential;
  const expectedGross =
    4 * (rates.roads + rates.stormwater + rates.water + rates.sewerage + rates.solid_waste + rates.public_transport_community);

  assert.equal(est.grossTotalZar, expectedGross);
  assert.equal(est.exemptionDiscountZar, 0);
  assert.equal(est.netPayableZar, expectedGross);
  assert.equal(est.tariffEffectiveDate, COCT_DC_TARIFF_META.tariffEffectiveDate);
  assert.match(est.statutoryReference, /MPBL|Municipal Planning By-Law Item 139/i);
  assert.match(est.disclaimer, /municipal civil engineers/i);
});

test('DevelopmentChargesService floors net demand and charges at zero when proposed <= baseline', () => {
  const equalCase = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 10,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 300,
    proposedCommercialFloorAreaM2: 300,
  });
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
  assert.equal(lowerCase.netAdditionalUnits, 0);
  assert.equal(lowerCase.netAdditionalCommercialFloorAreaM2, 0);
  assert.equal(lowerCase.grossTotalZar, 0);
  assert.equal(lowerCase.netPayableZar, 0);
});

test('DevelopmentChargesService applies SSRU/affordable exemption to residential units while preserving commercial GLA DC', () => {
  const mixedWithExemption = DevelopmentChargesService.estimate({
    landUseCategory: 'mixed_use',
    baselineUnits: 0,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 0,
    proposedCommercialFloorAreaM2: 200,
    ssruOrAffordableExemption: true,
  });

  const retailRates = COCT_DC_UNIT_RATES_ZAR.nonResidentialPer100m2Gla.commercial_retail;
  const expectedCommercialOnly =
    2 * (retailRates.roads + retailRates.stormwater + retailRates.water + retailRates.sewerage + retailRates.solid_waste + retailRates.public_transport_community);

  assert.ok(mixedWithExemption.exemptionDiscountZar > 0);
  assert.equal(mixedWithExemption.netPayableZar, expectedCommercialOnly);
  assert.ok(mixedWithExemption.exemptionReason && mixedWithExemption.exemptionReason.includes('SSRU'));

  const resOnlyExempt = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 8,
    ssruOrAffordableExemption: true,
  });
  assert.equal(resOnlyExempt.netPayableZar, 0);
  assert.equal(resOnlyExempt.exemptionDiscountZar, resOnlyExempt.grossTotalZar);
});

test('inferDcLandUseFromZoning maps Cape Town DMS codes to DC land-use categories', () => {
  assert.equal(inferDcLandUseFromZoning('SR1'), 'single_residential');
  assert.equal(inferDcLandUseFromZoning('GR4'), 'general_residential');
  assert.equal(inferDcLandUseFromZoning('GB1'), 'commercial_retail');
  assert.equal(inferDcLandUseFromZoning('LB2'), 'commercial_office');
  assert.equal(inferDcLandUseFromZoning('GI1'), 'industrial');
  assert.equal(inferDcLandUseFromZoning('MU2'), 'mixed_use');
  assert.equal(inferDcLandUseFromZoning(undefined), 'general_residential');
});

test('InfrastructureDemandService generates suburb-agnostic bottlenecks and neutral Cape Town metro fallback', () => {
  const seaPointSim = InfrastructureDemandService.simulateDemand(
    {
      scenarioName: 'Sea Point Infill',
      targetSuburbOrDistrict: 'Sea Point',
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
  assert.equal(seaPointSim.developmentCharges?.items.length, 6);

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

test('Regression guard: zero hardcoded Retreat or Cafda strings remain in InfrastructureDemandService.ts and simulate-infrastructure route', () => {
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
});

test('DevelopmentChargesService offsets residential charges per service when cross-use conversion credit is enabled', () => {
  const withCredit = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 60,
    baselineCommercialFloorAreaM2: 5000,
    proposedCommercialFloorAreaM2: 0,
    enableConversionCredit: true,
    baselineCommercialCategory: 'commercial_office',
  });

  const withoutCredit = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 60,
    baselineCommercialFloorAreaM2: 5000,
    proposedCommercialFloorAreaM2: 0,
    enableConversionCredit: false,
  });

  assert.equal(withCredit.conversionCreditEnabled, true);
  assert.equal(withCredit.surrenderedCommercialFloorAreaM2, 5000);
  assert.ok(withCredit.conversionCreditTotalZar > 0);
  assert.ok(withCredit.conversionCreditReason?.includes('5'));
  assert.equal(withoutCredit.conversionCreditEnabled, false);
  assert.equal(withoutCredit.conversionCreditTotalZar, 0);
  assert.equal(withoutCredit.surrenderedCommercialFloorAreaM2, 0);

  // Per-service netting: 5,000 m2 office (50 blocks) vs 60 general residential flats
  // Roads: 60*16200 = 972,000 vs 50*28500 = 1,425,000 -> floored at 0
  // Water: 60*4850 = 291,000 vs 50*3400 = 170,000 -> net 121,000
  // Sewerage: 60*7420 = 445,200 vs 50*5150 = 257,500 -> net 187,700
  // Solid waste: 60*1740 = 104,400 vs 50*1950 = 97,500 -> net 6,900
  const byId = new Map(withCredit.items.map((item) => [item.serviceId, item]));
  assert.equal(byId.get('roads')?.netChargeZar, 0);
  assert.equal(byId.get('stormwater')?.netChargeZar, 0);
  assert.equal(byId.get('public_transport_community')?.netChargeZar, 0);
  assert.equal(byId.get('water')?.netChargeZar, 121000);
  assert.equal(byId.get('sewerage')?.netChargeZar, 187700);
  assert.equal(byId.get('solid_waste')?.netChargeZar, 6900);

  assert.equal(withCredit.netPayableZar, 121000 + 187700 + 6900);
  assert.ok(withCredit.netPayableZar < withoutCredit.netPayableZar);

  // Verify InfrastructureDemandService forwards enableConversionCredit
  const sim = InfrastructureDemandService.simulateDemand({
    scenarioName: 'CBD Office to Flats Conversion',
    targetSuburbOrDistrict: 'Cape Town CBD',
    projectedNewUnits: 60,
    projectedNewPopulation: 150,
    targetDensityUnitsPerHa: 120,
    baselineUnits: 0,
    baselineCommercialFloorAreaM2: 5000,
    commercialFloorAreaM2: 0,
    landUseCategory: 'general_residential',
    enableConversionCredit: true,
    implementationYear: 2026,
  });

  assert.equal(sim.developmentCharges?.conversionCreditEnabled, true);
  assert.equal(sim.developmentCharges?.netPayableZar, withCredit.netPayableZar);
});

