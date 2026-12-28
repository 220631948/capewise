/**
 * ============================================================
 * FILE: src/services/planning/__tests__/planningGeographyServices.unit.test.ts
 * PURPOSE:
 *   Verifies geography parameterization and honest empty states across
 *   UrbanObservatoryService, InfrastructureDemandService, ServiceHotspotService,
 *   UrbanChangeDetectionService, and CommunityMappingService.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UrbanObservatoryService } from '../UrbanObservatoryService.ts';
import { InfrastructureDemandService } from '../InfrastructureDemandService.ts';
import { ServiceHotspotService } from '../ServiceHotspotService.ts';
import { UrbanChangeDetectionService } from '../UrbanChangeDetectionService.ts';
import { CommunityMappingService, stripPii } from '../CommunityMappingService.ts';

const FORBIDDEN_RETREAT_LEAKS = [
  'Retreat Road',
  'Keysers River',
  'Cafda 11kV Substation',
  'Retreat CHC',
  'Retreat Main Rd',
  'Cafda Village',
];

function assertNoRetreatLeaks(payload: unknown, label: string) {
  const serialized = JSON.stringify(payload);
  for (const term of FORBIDDEN_RETREAT_LEAKS) {
    assert.equal(
      serialized.includes(term),
      false,
      `${label} must not leak hardcoded "${term}" when scoped to another suburb`,
    );
  }
}

test('UrbanObservatoryService parameterizes metrics and automated reports for non-Retreat suburbs', async () => {
  const suburbContext = {
    suburb: 'Sea Point',
    propertyCount: 4120,
    medianValueZar: 4_850_000,
    zarPerSqm: 42_500,
    valueChangePct: 9.4,
    provenanceBadge: 'Live GV2022',
  };

  const metrics = await UrbanObservatoryService.getObservatoryMetrics('suburb', 'Sea Point', suburbContext);
  assert.ok(metrics.length >= 4);
  assertNoRetreatLeaks(metrics, 'Sea Point observatory metrics');
  assert.ok(
    metrics.some((m) => m.title.includes('Registered Properties') && m.geographyName === 'Sea Point'),
    'Metrics should reflect supplied Sea Point suburb context',
  );

  const report = await UrbanObservatoryService.generateAutomatedReport(
    'district_infrastructure_scan',
    'Sea Point',
    'tenant-alpha',
    'planner-test',
    suburbContext,
  );
  assert.ok(report.title.includes('Sea Point'));
  assertNoRetreatLeaks(report, 'Sea Point automated report');
});

test('InfrastructureDemandService derives baselines and bottlenecks from selected suburb without Retreat/Cafda leaks', () => {
  const forecast = InfrastructureDemandService.simulateDemand(
    {
      scenarioName: 'Camps Bay Infill Stress Test',
      targetSuburbOrDistrict: 'Camps Bay',
      projectedNewUnits: 850,
      projectedNewPopulation: 2890,
      targetDensityUnitsPerHa: 45,
      implementationYear: 2030,
    },
    'tenant-alpha',
    {
      suburb: 'Camps Bay',
      propertyCount: 2850,
      medianValueZar: 12_500_000,
    },
  );

  assert.equal(forecast.input.targetSuburbOrDistrict, 'Camps Bay');
  assert.ok(forecast.projected.waterDailyDemandKilolitres > 0);
  assert.ok(forecast.projected.peakElectricityDemandMva > 0);
  assert.ok(forecast.projected.sanitationDailyEffluentKilolitres > 0);
  assert.ok(forecast.projected.bottlenecksIdentified.length > 0);
  assertNoRetreatLeaks(forecast, 'Camps Bay infrastructure forecast');
  assert.ok(
    forecast.projected.bottlenecksIdentified.every(
      (b) => b.description.includes('Camps Bay') && b.suggestedCapitalProject.includes('Camps Bay'),
    ),
    'Bottlenecks and capital projects should reference the selected suburb',
  );
});

test('ServiceHotspotService filters registered features by suburb and returns honest empty state for non-Retreat suburbs', async () => {
  const retreatClusters = await ServiceHotspotService.aggregateHotspots('Retreat / Cafda Village');
  assert.ok(retreatClusters.length >= 3, 'Retreat / Cafda Village should return registered service request clusters');

  const claremontClusters = await ServiceHotspotService.aggregateHotspots('Claremont');
  assert.deepEqual(
    claremontClusters,
    [],
    'Suburb with no registered service requests must return an honest empty array',
  );
});

test('UrbanChangeDetectionService filters registered features by suburb and returns honest empty state for non-Retreat suburbs', async () => {
  const cafdaObservations = await UrbanChangeDetectionService.getObservations('Cafda Village');
  assert.ok(cafdaObservations.length >= 2, 'Cafda Village should return registered change detections');

  const constantiaObservations = await UrbanChangeDetectionService.getObservations('Constantia');
  assert.deepEqual(
    constantiaObservations,
    [],
    'Suburb with no registered change detections must return an honest empty array',
  );
});

test('CommunityMappingService returns empty array for fresh tenant with zero hardcoded Retreat/Cafda seed records', async () => {
  const freshTenantPosts = await CommunityMappingService.getSubmissions('tenant-clean-isolation-test');
  assert.deepEqual(freshTenantPosts, []);
});

test('stripPii redacts emails, SA phones, and control chars in linear time without ReDoS', () => {
  assert.equal(
    stripPii('Contact planner+ward1@capetown.gov.za. Call 082 555 1234 or email a_b%c@sub.domain.co.za!'),
    'Contact [redacted-email]. Call [redacted-phone] or email [redacted-email]!',
  );
  assert.equal(stripPii('Invalid a@.com and user@localhost stay intact'), 'Invalid a@.com and user@localhost stay intact');
  assert.equal(stripPii('foo@bar@baz.com'), 'foo@[redacted-email]');
  assert.equal(stripPii('hello\u0000\u0007world'), 'helloworld');

  const pathologicalInputs = [
    '%'.repeat(50_000),
    '%'.repeat(50_000) + '@',
    'a@' + 'a.'.repeat(25_000),
  ];
  for (const input of pathologicalInputs) {
    const start = performance.now();
    const result = stripPii(input);
    const elapsedMs = performance.now() - start;
    assert.equal(result, input);
    assert.ok(elapsedMs < 250, `stripPii should run in linear time, took ${elapsedMs.toFixed(1)}ms`);
  }
});
