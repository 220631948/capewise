/**
 * ============================================================
 * FILE: scripts/test-udz-tax.test.ts
 * PURPOSE:
 *   CI-discovered node:test suite validating SARS Section 13quat UDZ
 *   spatial demarcations, tax amortization calculations, NPV math,
 *   coordinate boundary assertions, compliance requirements, and
 *   agent-core tool and deterministic planner intent resolution.
 *
 * RESPONSIBILITIES:
 *   - Validate Null-Island [0,0] and coordinate bounding assertions
 *   - Test point-in-polygon resolution for CoCT UDZ nodes (CBD, Woodstock, Retreat)
 *   - Verify SARS Section 13quat multi-year amortization schedules and NPV
 *   - Verify statutory compliance requirement checklists and provenance metadata
 *   - Test agent-core tool execution and deterministic planner NL extraction
 *
 * ARCHITECTURE ROLE:
 *   Promoted from legacy `scripts/test-udz-tax.ts` into CI test discovery.
 *
 * KEY ELEMENTS:
 *   - 8 test groups covering spatial, financial, statutory, GIS, provenance,
 *     agent contracts, and planner NL extraction
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../src/services/tax/UdzTaxService
 *   - ../src/agent-core/tools/taxUdzSimulator
 *   - ../src/agent-core/planner/deterministicPlanner
 *
 * DATA FLOW:
 *   Input: Test coordinates, capital expenditure amounts, project types, NL queries
 *   Output: TAP test results via node:test
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created and expanded for UDZ tax amortization & planner wiring.
 *   - 2026-11-11: Updated s13quat(3)(a) new-erection (11-year) and s13quat(3A)(a)
 *     low-cost residential (7-year) schedules.
 *   - 2026-12-28: Promoted to `scripts/test-udz-tax.test.ts` using node:test +
 *     node:assert/strict for CI auto-discovery.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [longitude, latitude] coordinate convention enforced.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UdzTaxService } from '../src/services/tax/UdzTaxService';
import { createTaxUdzSimulatorTool } from '../src/agent-core/tools/taxUdzSimulator';
import {
  classifyIntent,
  extractTaxInputs,
  plan,
} from '../src/agent-core/planner/deterministicPlanner';
import type { AgentEngineDeps } from '../src/agent-core/types';

describe('SARS Section 13quat UDZ Tax Suite', () => {
  describe('1. Spatial Invariants & Coordinate Guardrails', () => {
    it('rejects Null-Island [0,0] and out-of-bounds EPSG:4326 coordinates', () => {
      assert.throws(() => UdzTaxService.checkEligibility([0, 0]), /Null-Island/);
      assert.throws(() => UdzTaxService.checkEligibility([200, -33.92]), /out of EPSG:4326 bounds/);
    });
  });

  describe('2. CoCT UDZ Spatial Demarcation & Eligibility', () => {
    it('classifies CBD and Woodstock inside UDZ and Retreat outside UDZ', () => {
      const cbdResult = UdzTaxService.checkEligibility([18.4241, -33.9249]);
      assert.equal(cbdResult.isEligible, true);
      assert.equal(cbdResult.zoneName, 'Cape Town Inner City & Foreshore UDZ');
      assert.equal(cbdResult.distanceMeters, 0);

      const woodstockResult = UdzTaxService.checkEligibility([18.4500, -33.9300]);
      assert.equal(woodstockResult.isEligible, true);
      assert.equal(woodstockResult.zoneName, 'Woodstock & Salt River Corridor UDZ');

      const retreatResult = UdzTaxService.checkEligibility([18.4720, -34.0580]);
      assert.equal(retreatResult.isEligible, false);
      assert.ok(retreatResult.distanceMeters > 10000);
      assert.ok(retreatResult.nearestZoneName.length > 0);
    });

    it('computes point-to-polygon distance and polygon parcel intersection', () => {
      const voortrekkerPointResult = UdzTaxService.checkEligibility([18.5500, -33.9000]);
      assert.equal(voortrekkerPointResult.isEligible, false);
      assert.ok(
        voortrekkerPointResult.distanceMeters > 500 && voortrekkerPointResult.distanceMeters < 650,
        `expected ~568m, got ${voortrekkerPointResult.distanceMeters}m`,
      );

      const overlappingParcel: GeoJSON.Feature<GeoJSON.Polygon> = {
        type: 'Feature',
        properties: { erfNumber: '99999' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.4200, -33.9200],
              [18.4300, -33.9200],
              [18.4300, -33.9300],
              [18.4200, -33.9300],
              [18.4200, -33.9200],
            ],
          ],
        },
      };
      const polygonEligibility = UdzTaxService.checkEligibility(overlappingParcel);
      assert.equal(polygonEligibility.isEligible, true);
      assert.equal(polygonEligibility.distanceMeters, 0);
    });
  });

  describe('3. SARS Section 13quat Amortization Calculations', () => {
    it('calculates 5-year refurbishment schedule and NPV', () => {
      const refurbCalc = UdzTaxService.calculateAmortization({
        capexZar: 10000000,
        projectType: 'refurbishment',
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
      });

      assert.equal(refurbCalc.projectType, 'refurbishment');
      assert.equal(refurbCalc.annualSchedule.length, 5);
      assert.equal(refurbCalc.totalWriteOffZar, 10000000);
      assert.equal(refurbCalc.totalTaxSavingsZar, 2700000);
      assert.equal(refurbCalc.annualSchedule[0].ratePercent, 20);
      assert.equal(refurbCalc.annualSchedule[0].writeOffZar, 2000000);
      assert.equal(refurbCalc.annualSchedule[0].taxSavingsZar, 540000);
      assert.equal(refurbCalc.annualSchedule[4].cumulativeWriteOffZar, 10000000);
      assert.ok(
        refurbCalc.npvTaxSavingsZar > 0 && refurbCalc.npvTaxSavingsZar < refurbCalc.totalTaxSavingsZar,
      );
    });

    it('calculates 11-year new erection schedule (s13quat(3)(a): 20% + 8% x 10)', () => {
      const newErectionCalc = UdzTaxService.calculateAmortization({
        capexZar: 50000000,
        projectType: 'new_erection',
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
      });

      assert.equal(newErectionCalc.annualSchedule.length, 11);
      assert.equal(newErectionCalc.annualSchedule[0].ratePercent, 20);
      assert.equal(newErectionCalc.annualSchedule[1].ratePercent, 8);
      assert.equal(newErectionCalc.annualSchedule[10].ratePercent, 8);
      assert.equal(newErectionCalc.totalWriteOffZar, 50000000);
      assert.equal(newErectionCalc.totalTaxSavingsZar, 13500000);
    });

    it('calculates 7-year low-cost residential schedule (s13quat(3A)(a): 25% + 13% x 5 + 10%)', () => {
      const lowCostCalc = UdzTaxService.calculateAmortization({
        capexZar: 20000000,
        projectType: 'low_cost_residential',
        marginalTaxRatePercent: 45,
        discountRatePercent: 10,
      });

      assert.equal(lowCostCalc.annualSchedule.length, 7);
      assert.equal(lowCostCalc.annualSchedule[0].ratePercent, 25);
      assert.equal(lowCostCalc.annualSchedule[1].ratePercent, 13);
      assert.equal(lowCostCalc.annualSchedule[5].ratePercent, 13);
      assert.equal(lowCostCalc.annualSchedule[6].ratePercent, 10);
      assert.equal(lowCostCalc.totalWriteOffZar, 20000000);
      assert.equal(lowCostCalc.totalTaxSavingsZar, 9000000);
    });

    it('applies developer purchase deemed qualifying ratios (55% new, 30% refurb) and edge clamps', () => {
      const devNewCalc = UdzTaxService.calculateAmortization({
        capexZar: 100000000,
        projectType: 'new_erection',
        acquisitionMode: 'developer_new',
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
      });
      assert.equal(devNewCalc.acquisitionMode, 'developer_new');
      assert.equal(devNewCalc.deemedQualifyingPercent, 55);
      assert.equal(devNewCalc.rawExpenditureZar, 100000000);
      assert.equal(devNewCalc.totalQualifyingCapexZar, 55000000);
      assert.equal(devNewCalc.totalTaxSavingsZar, 14850000);

      const devRefurbCalc = UdzTaxService.calculateAmortization({
        capexZar: 10000000,
        projectType: 'refurbishment',
        acquisitionMode: 'developer_refurb',
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
      });
      assert.equal(devRefurbCalc.acquisitionMode, 'developer_refurb');
      assert.equal(devRefurbCalc.deemedQualifyingPercent, 30);
      assert.equal(devRefurbCalc.totalQualifyingCapexZar, 3000000);

      const zeroCalc = UdzTaxService.calculateAmortization({ capexZar: 0, projectType: 'refurbishment' });
      assert.equal(zeroCalc.totalQualifyingCapexZar, 0);
      assert.equal(zeroCalc.totalTaxSavingsZar, 0);

      const negativeCalc = UdzTaxService.calculateAmortization({ capexZar: -5000000, projectType: 'refurbishment' });
      assert.equal(negativeCalc.totalQualifyingCapexZar, 0);

      const zeroTaxCalc = UdzTaxService.calculateAmortization({
        capexZar: 10000000,
        projectType: 'refurbishment',
        marginalTaxRatePercent: 0,
      });
      assert.equal(zeroTaxCalc.marginalTaxRatePercent, 0);
      assert.equal(zeroTaxCalc.totalTaxSavingsZar, 0);
    });
  });

  describe('4. Statutory Requirements, GeoJSON Boundaries & Provenance', () => {
    it('emits SARS compliance checklists and statutory disclaimer', () => {
      const refurbCalc = UdzTaxService.calculateAmortization({
        capexZar: 10000000,
        projectType: 'refurbishment',
      });
      assert.ok(refurbCalc.sarsRequirements.length >= 4);
      assert.ok(refurbCalc.sarsRequirements.some((r) => r.code === 'UDZ-LOC-CERT'));
      assert.ok(refurbCalc.sarsRequirements.some((r) => r.code === 'TAX-PRAC'));
      assert.ok(refurbCalc.sarsRequirements.some((r) => r.code === 'LAND-EXCL'));
      assert.ok(refurbCalc.disclaimer.includes('Section 13quad'));
    });

    it('exports 3 Polygon UDZ boundaries with indicative provenance metadata', () => {
      const geojson = UdzTaxService.getBoundariesGeoJson();
      assert.equal(geojson.type, 'FeatureCollection');
      assert.equal(geojson.features.length, 3);
      assert.equal(geojson.features[0].geometry.type, 'Polygon');

      const allUdzZones = UdzTaxService.getAllBoundaries();
      assert.equal(allUdzZones.length, 3);
      for (const zone of allUdzZones) {
        assert.equal(zone.boundaryQuality, 'indicative-approximate');
        assert.ok(typeof zone.provenanceNote === 'string' && zone.provenanceNote.length > 0);
      }

      const cbdResult = UdzTaxService.checkEligibility([18.4241, -33.9249]);
      const retreatResult = UdzTaxService.checkEligibility([18.4720, -34.0580]);
      assert.equal(cbdResult.boundaryQuality, 'indicative-approximate');
      assert.ok(cbdResult.provenanceNote.length > 0);
      assert.equal(retreatResult.boundaryQuality, 'indicative-approximate');
      assert.ok(retreatResult.provenanceNote.length > 0);
    });
  });

  describe('5. Agent Core Tool & Deterministic Planner', () => {
    it('executes tax_udz_simulator with Tier-0 computed evidence', async () => {
      const mockDeps: AgentEngineDeps = {
        fetch: async () => new Response('{}'),
        now: () => new Date('2026-09-14T12:00:00.000Z'),
        newId: () => 'test-id',
      };
      const taxTool = createTaxUdzSimulatorTool(mockDeps);
      assert.equal(taxTool.name, 'tax_udz_simulator');
      assert.equal(taxTool.tier, 'spatial');
      assert.equal(taxTool.costEstimateCent, 0);

      const result = await taxTool.handler(
        {
          capexZar: 15000000,
          projectType: 'refurbishment',
          coord: [18.4241, -33.9249],
        },
        { traceId: 'test-trace', userId: 'u1', tenantId: 't1', sessionId: 's1', budgetRemainingCent: 100 },
      );
      assert.equal(result.evidence.length, 1);
      assert.equal(result.evidence[0].tier, 0);
      assert.equal(result.evidence[0].toolName, 'tax_udz_simulator');
      assert.equal(result.content.length, 2);
    });

    it('classifies UDZ intents, extracts capex/projectType safely, and wires plan()', () => {
      assert.equal(
        classifyIntent('What is the SARS Section 13quad tax incentive for Cape Town CBD?'),
        'tax_udz_inquiry',
      );
      assert.equal(
        classifyIntent('Calculate UDZ depreciation for building refurbishment'),
        'tax_udz_inquiry',
      );

      const plannedRun = plan({
        query: 'Calculate UDZ depreciation for building refurbishment',
        center: [18.4241, -33.9249],
      });
      assert.equal(plannedRun.intent, 'tax_udz_inquiry');
      assert.equal(plannedRun.steps.length, 2);
      assert.equal(plannedRun.steps[0].toolName, 'tax_udz_simulator');
      assert.equal(plannedRun.steps[1].toolName, 'evidence_compile');

      assert.deepEqual(extractTaxInputs('What tax break for a R50m new building in the CBD?'), {
        capexZar: 50000000,
        projectType: 'new_erection',
      });
      assert.deepEqual(extractTaxInputs('Calculate UDZ depreciation to refurbish offices for R2.5 million'), {
        capexZar: 2500000,
        projectType: 'refurbishment',
      });
      assert.deepEqual(extractTaxInputs('low-cost housing UDZ incentive for R20m development'), {
        capexZar: 20000000,
        projectType: 'low_cost_residential',
      });
      assert.deepEqual(extractTaxInputs('What is the UDZ tax incentive?'), {
        capexZar: 10000000,
        projectType: 'refurbishment',
      });
      assert.equal(extractTaxInputs('UDZ tax on R-5m refurbishment').capexZar, 10000000);
      assert.deepEqual(extractTaxInputs('UDZ tax on R0 new erection'), {
        capexZar: 10000000,
        projectType: 'new_erection',
      });
      assert.deepEqual(extractTaxInputs(''), { capexZar: 10000000, projectType: 'refurbishment' });
      assert.equal(extractTaxInputs('R tax incentive?').capexZar, 10000000);
      assert.equal(extractTaxInputs('UDZ tax on R999 billion new erection').capexZar, 10000000);
      assert.equal(
        extractTaxInputs('What is the SARS Section 13quad tax incentive for Cape Town CBD?').capexZar,
        10000000,
      );

      const redosStart = performance.now();
      const taxExtractRedos = extractTaxInputs(`${'0'.repeat(50_000)}a`);
      const redosElapsedMs = performance.now() - redosStart;
      assert.equal(taxExtractRedos.capexZar, 10000000);
      assert.ok(redosElapsedMs < 250, `extractTaxInputs took ${redosElapsedMs.toFixed(2)}ms`);

      const taxPlanE2E = plan({
        query: 'Calculate UDZ depreciation for a R50m new erection',
        center: [18.4241, -33.9249],
      });
      assert.equal(taxPlanE2E.intent, 'tax_udz_inquiry');
      assert.equal((taxPlanE2E.steps[0].input as { capexZar: number }).capexZar, 50000000);
      assert.equal((taxPlanE2E.steps[0].input as { projectType: string }).projectType, 'new_erection');
    });
  });
});
