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
 *   - Verify SSRU / affordable housing toggle emits non-zeroing
 *     eligibility verification disclosure without zeroing charges
 *   - Verify fail-closed zoning inference and unmapped_zoning results
 *   - Verify tariff effective/expiry date validation (active vs expired)
 *   - Verify suburb-agnostic bottleneck descriptions and neutral
 *     Cape Town metro fallback
 *   - Enforce static regression guards against wrong statutory citations,
 *     legacy sector IDs, hardcoded Retreat/Cafda strings, and hardcoded
 *     provenance versions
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
  evaluateDcScheduleStatus,
  inferDcLandUseFromZoning,
} from '../DevelopmentChargesService';
import {
  InfrastructureDemandService,
  CAPE_TOWN_METRO_BASELINE_LABEL,
} from '../InfrastructureDemandService';
import { getStatutoryCitation } from '../../permitwise/statutoryCitationRegistry';

test('DevelopmentChargesService computes itemized six-service residential DC with verified citations', () => {
  const est = DevelopmentChargesService.estimate({
    landUseCategory: 'single_residential',
    baselineUnits: 1,
    proposedUnits: 5,
    asOfDate: '2026-05-15',
  });

  assert.equal(est.status, 'estimated');
  assert.equal(est.scheduleStatus, 'active');
  assert.equal(est.authoritativePayableWithheld, false);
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

  const rates = COCT_DC_UNIT_RATES_ZAR.residentialPerUnit.single_residential;
  const expectedGross =
    4 * (rates.roads + rates.public_transport + rates.stormwater + rates.sewerage + rates.water + rates.solid_waste);

  assert.equal(est.grossTotalZar, expectedGross);
  assert.equal(est.exemptionDiscountZar, 0);
  assert.equal(est.exemptionVerificationRequired, false);
  assert.equal(est.netPayableZar, expectedGross);
  assert.equal(est.tariffEffectiveDate, COCT_DC_TARIFF_META.tariffEffectiveDate);
  assert.equal(est.tariffExpiryDate, '2026-06-30');

  const canonicalCitation = getStatutoryCitation('DEVELOPMENT_CHARGES_POLICY_41358');
  assert.equal(est.statutoryReference, canonicalCitation.fullCitation);
  assert.match(est.statutoryReference, /SPLUMA Section 49/i);
  assert.match(est.statutoryReference, /MPBL Sections 66 and 100\(2\)\(b\)/i);
  assert.match(est.statutoryReference, /Policy 41358/i);
  assert.doesNotMatch(est.statutoryReference, /Item\s+139/i);
  assert.doesNotMatch(est.disclaimer, /Item\s+139/i);
  assert.match(est.disclaimer, /municipal civil engineers/i);
});

test('DevelopmentChargesService floors net demand and charges at zero when proposed <= baseline', () => {
  const equalCase = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 10,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 300,
    proposedCommercialFloorAreaM2: 300,
    asOfDate: '2026-05-15',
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
    asOfDate: '2026-05-15',
  });
  assert.equal(lowerCase.netAdditionalUnits, 0);
  assert.equal(lowerCase.netAdditionalCommercialFloorAreaM2, 0);
  assert.equal(lowerCase.grossTotalZar, 0);
  assert.equal(lowerCase.netPayableZar, 0);
});

test('DevelopmentChargesService never zeroes residential charges on SSRU toggle and emits verification disclosure', () => {
  const gr20WithToggle = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 20,
    ssruOrAffordableExemption: true,
    asOfDate: '2026-05-15',
  });

  assert.ok(gr20WithToggle.grossTotalZar > 0);
  assert.equal(gr20WithToggle.exemptionDiscountZar, 0);
  assert.equal(gr20WithToggle.netPayableZar, gr20WithToggle.grossTotalZar);
  assert.equal(gr20WithToggle.exemptionVerificationRequired, true);
  assert.ok(gr20WithToggle.exemptionReason);
  assert.match(gr20WithToggle.exemptionReason, /City of Cape Town municipal civil engineers/i);
  assert.match(gr20WithToggle.exemptionReason, /SSRU/i);
  assert.ok(gr20WithToggle.items.every((item) => item.exemptionDiscountZar === 0 && item.netChargeZar === item.grossChargeZar));

  const mixedWithToggle = DevelopmentChargesService.estimate({
    landUseCategory: 'mixed_use',
    baselineUnits: 0,
    proposedUnits: 10,
    baselineCommercialFloorAreaM2: 0,
    proposedCommercialFloorAreaM2: 200,
    ssruOrAffordableExemption: true,
    asOfDate: '2026-05-15',
  });

  assert.equal(mixedWithToggle.exemptionDiscountZar, 0);
  assert.equal(mixedWithToggle.netPayableZar, mixedWithToggle.grossTotalZar);
  assert.equal(mixedWithToggle.exemptionVerificationRequired, true);
});

test('inferDcLandUseFromZoning maps supported DMS codes and fails closed (null) for unmapped or empty zones', () => {
  assert.equal(inferDcLandUseFromZoning('SR1'), 'single_residential');
  assert.equal(inferDcLandUseFromZoning('GR4'), 'general_residential');
  assert.equal(inferDcLandUseFromZoning('GB1'), 'commercial_retail');
  assert.equal(inferDcLandUseFromZoning('LB2'), 'commercial_office');
  assert.equal(inferDcLandUseFromZoning('GI1'), 'industrial');
  assert.equal(inferDcLandUseFromZoning('MU2'), 'mixed_use');

  for (const unmapped of ['AG', 'OS1', 'CO1', 'TR1', 'UT', '', '   ', null, undefined]) {
    assert.equal(
      inferDcLandUseFromZoning(unmapped),
      null,
      `Expected inferDcLandUseFromZoning(${JSON.stringify(unmapped)}) to return null`,
    );
  }
});

test('DevelopmentChargesService.estimate fails closed with unmapped_zoning instead of defaulting to general_residential', () => {
  for (const zoning of ['AG', 'OS1', 'CO1', 'TR1', 'UT', '']) {
    const est = DevelopmentChargesService.estimate({
      zoning,
      baselineUnits: 0,
      proposedUnits: 4,
      asOfDate: '2026-05-15',
    });

    assert.equal(est.status, 'unmapped_zoning');
    assert.equal(est.landUseCategory, null);
    assert.equal(est.authoritativePayableWithheld, true);
    assert.equal(est.items.length, 0);
    assert.equal(est.grossTotalZar, 0);
    assert.equal(est.netPayableZar, 0);
    assert.ok(est.unmappedZoningReason);
    assert.match(est.unmappedZoningReason, /supported land-use category|municipal civil engineer/i);
  }
});

test('DevelopmentChargesService flags FY 2025/26 tariff schedule as expired after 2026-06-30', () => {
  assert.equal(evaluateDcScheduleStatus('2026-06-30'), 'active');
  assert.equal(evaluateDcScheduleStatus('2026-07-01'), 'expired');

  const activeEstimate = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 10,
    asOfDate: '2026-06-30',
  });
  assert.equal(activeEstimate.scheduleStatus, 'active');
  assert.equal(activeEstimate.status, 'estimated');
  assert.equal(activeEstimate.authoritativePayableWithheld, false);
  assert.equal(activeEstimate.tariffExpiredNotice, null);

  const expiredEstimate = DevelopmentChargesService.estimate({
    landUseCategory: 'general_residential',
    baselineUnits: 0,
    proposedUnits: 10,
    asOfDate: '2026-07-01',
  });
  assert.equal(expiredEstimate.scheduleStatus, 'expired');
  assert.equal(expiredEstimate.status, 'tariff_expired');
  assert.equal(expiredEstimate.authoritativePayableWithheld, true);
  assert.equal(expiredEstimate.tariffExpiryDate, '2026-06-30');
  assert.ok(expiredEstimate.tariffExpiredNotice);
  assert.match(expiredEstimate.tariffExpiredNotice, /expired|Policy 41358/i);
});

test('InfrastructureDemandService generates suburb-agnostic bottlenecks and neutral Cape Town metro fallback', () => {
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
  assert.ok((metroSim.developmentCharges?.grossTotalZar ?? 0) > 0);
});

test('Regression guards: zero stale statutory citations, legacy sector IDs, Retreat/Cafda defaults, or hardcoded DC versions', () => {
  const wrongCitationPattern = new RegExp(['MPBL', 'Item', '139'].join('\\s+'), 'i');
  const legacySectorPattern = new RegExp(['public', 'transport', 'community'].join('_'));

  const auditedFiles = [
    'src/services/planning/DevelopmentChargesService.ts',
    'src/components/planning/BulkServicesDcEstimator.tsx',
    'src/components/planning/SecondDwellingScreenerPanel.tsx',
    'src/pages/SecondDwellingScreenerPage.tsx',
    'src/types/planning.ts',
    'src/services/planning/__tests__/DevelopmentChargesService.unit.test.ts',
  ];

  for (const relPath of auditedFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(src, wrongCitationPattern, `${relPath} must not contain erroneous statutory citation`);
    assert.doesNotMatch(src, legacySectorPattern, `${relPath} must not contain legacy combined sector ID`);
  }

  const routesSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/server/routes/planningWorkspaceRoutes.ts'),
    'utf8',
  );
  assert.match(routesSrc, /COCT_DC_TARIFF_META\.tariffScheduleVersion/);
  assert.doesNotMatch(routesSrc, /'CSIR-2025\.1 \/ CoCT-DC-2025\.07'/);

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
