/**
 * ============================================================
 * FILE: scripts/dms2015.registry_parity_and_yield.test.ts
 * PURPOSE:
 *   Cross-service statutory parity tests for the consolidated CoCT DMS 2015
 *   registry and regression tests for ConsolidationYieldService math fixes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import area from '@turf/area';
import {
  DMS_SCHEDULE_VERSION,
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
  resolveSr1Envelope,
  resolveZoneEnvelope,
} from '../src/services/permitwise/dms2015RulesMatrix';
import { DevelopmentRightsService } from '../src/services/planning/DevelopmentRightsService';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService';
import {
  ConsolidationYieldService,
  handleConsolidationYieldRequest,
} from '../src/services/permitwise/ConsolidationYieldService';
import { evaluateAssembly } from '../src/services/permitwise/CadastralAssemblyService';
import type { AssemblyEvaluationResult, CadastralParcelInput } from '../src/types/siteAssembly';

const parcelPolyA = {
  type: 'Feature' as const,
  properties: { erfNumber: '2001' },
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [18.4230, -33.9240],
        [18.4240, -33.9240],
        [18.4240, -33.9250],
        [18.4230, -33.9250],
        [18.4230, -33.9240],
      ],
    ],
  },
};

const parcelPolyB = {
  type: 'Feature' as const,
  properties: { erfNumber: '2002' },
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [18.4240, -33.9240],
        [18.4250, -33.9240],
        [18.4250, -33.9250],
        [18.4240, -33.9250],
        [18.4240, -33.9240],
      ],
    ],
  },
};

describe('DMS 2015 Canonical Registry Parity & Consolidation Yield Math', () => {
  it('1. All 15 previously missing CoCT DMS 2015 zones resolve to real statutory rules (never OTHER)', () => {
    const newlyCoveredZones = [
      'GR3',
      'GR5',
      'GR6',
      'GB2',
      'GB3',
      'GB5',
      'GB6',
      'MU3',
      'LB1',
      'LB2',
      'OS1',
      'OS2',
      'OS3',
      'CO1',
      'CO2',
    ];

    for (const code of newlyCoveredZones) {
      const rules = getDmsZoningRules(code);
      assert.equal(rules.code, code, `${code} must resolve to exact zone code`);
      assert.notEqual(rules.category, 'OTHER', `${code} must not fall back to OTHER`);
      assert.equal(typeof rules.maxFloorFactor, 'number', `${code} must define maxFloorFactor`);
      assert.equal(typeof rules.maxCoveragePct, 'number', `${code} must define maxCoveragePct`);
      assert.equal(typeof rules.maxHeightM, 'number', `${code} must define maxHeightM`);
      assert.equal(typeof rules.streetSetbackM, 'number', `${code} must define streetSetbackM`);
      assert.equal(typeof rules.commonSetbackM, 'number', `${code} must define commonSetbackM`);
      assert.ok(rules.primaryUses.length > 0, `${code} must define primaryUses`);
    }

    assert.equal(Object.keys(DMS_2015_RULES_MATRIX).length, 27);
  });

  it('2. Cross-service parity: dms2015RulesMatrix, DevelopmentRightsService, PlanningScreeningService, and ConsolidationYieldService agree on shared zones', () => {
    const sharedZones = ['SR2', 'GR4', 'GB4', 'MU1', 'GB1', 'GB5', 'GB7', 'MU2', 'MU3', 'GI1', 'LB1', 'OS1', 'CO1'];
    const testAreaSqm = 1000;

    for (const code of sharedZones) {
      const matrixRules = getDmsZoningRules(code);
      const yieldEnvelope = resolveZoneEnvelope(code, testAreaSqm);
      const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: code,
        erfAreaSqm: testAreaSqm,
      });
      const screening = PlanningScreeningService.evaluateProposal(
        {
          id: `erf-${code}`,
          erfNumber: `100-${code}`,
          zoning: code,
          areaSqm: testAreaSqm,
        } as any,
        {
          proposedLandUse: 'Test',
          estimatedFloorAreaM2: Math.round(yieldEnvelope.permissibleGfaSqm) + 10,
          estimatedUnits: 2,
          proposedHeightM: yieldEnvelope.maxHeightMeters + 1,
          parkingBaysProvided: 10,
        },
      );

      // Matrix vs ConsolidationYieldService
      assert.equal(yieldEnvelope.floorFactor, matrixRules.maxFloorFactor, `${code} floorFactor mismatch`);
      assert.equal(yieldEnvelope.coveragePct, matrixRules.maxCoveragePct, `${code} coveragePct mismatch`);
      assert.equal(yieldEnvelope.maxHeightMeters, matrixRules.maxHeightM, `${code} maxHeightM mismatch`);
      assert.equal(yieldEnvelope.streetSetbackM, matrixRules.streetSetbackM, `${code} streetSetbackM mismatch`);
      assert.equal(yieldEnvelope.commonSetbackM, matrixRules.commonSetbackM, `${code} commonSetbackM mismatch`);

      // DevelopmentRightsService vs canonical envelope
      assert.equal(devRights.coveragePct, yieldEnvelope.coveragePct, `${code} DevRights coveragePct mismatch`);
      assert.equal(devRights.maxGfaSqm, Math.round(yieldEnvelope.permissibleGfaSqm), `${code} DevRights maxGfaSqm mismatch`);
      assert.equal(devRights.setbacks.streetSetbackM, yieldEnvelope.streetSetbackM, `${code} DevRights streetSetbackM mismatch`);
      assert.equal(devRights.setbacks.commonSetbackM, yieldEnvelope.commonSetbackM, `${code} DevRights commonSetbackM mismatch`);

      // PlanningScreeningService vs canonical envelope
      const farRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01');
      const heightRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02');
      assert.ok(farRule, `${code} screening must include MPBL-FAR-01`);
      assert.ok(heightRule, `${code} screening must include MPBL-HEIGHT-02`);
      assert.equal(
        farRule.thresholdValue,
        `Max ${yieldEnvelope.floorFactor} (${Math.round(yieldEnvelope.permissibleGfaSqm)}m²)`,
        `${code} screening FAR threshold must match canonical registry`,
      );
      assert.ok(
        heightRule.thresholdValue.startsWith(`${yieldEnvelope.maxHeightMeters}m`),
        `${code} screening height threshold must match canonical registry`,
      );
      assert.equal(
        screening.datasetVersions['dms_schedule_version'],
        DMS_SCHEDULE_VERSION,
        `${code} screening must attach DMS_SCHEDULE_VERSION`,
      );
    }
  });

  it('3. Cross-service parity across all SR1 area tiers', () => {
    const sr1Areas = [150, 300, 450, 600, 800, 1200, 2500];

    for (const erfAreaSqm of sr1Areas) {
      const sr1Env = resolveSr1Envelope(erfAreaSqm);
      const zoneEnv = resolveZoneEnvelope('SR1', erfAreaSqm);
      const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: 'SR1',
        erfAreaSqm,
      });
      const screening = PlanningScreeningService.evaluateProposal(
        {
          id: `sr1-${erfAreaSqm}`,
          erfNumber: `${erfAreaSqm}`,
          zoning: 'SR1',
          areaSqm: erfAreaSqm,
        } as any,
        {
          proposedLandUse: 'Residential',
          estimatedFloorAreaM2: Math.round(sr1Env.permissibleGfaSqm) + 1,
          estimatedUnits: 1,
          proposedHeightM: 12.0,
          parkingBaysProvided: 2,
        },
      );

      assert.deepEqual(zoneEnv, sr1Env, `resolveZoneEnvelope('SR1', ${erfAreaSqm}) must equal resolveSr1Envelope`);
      assert.equal(devRights.hasStatutoryCoverageLimit, false, `SR1 ${erfAreaSqm}m² has no statutory coverage cap`);
      assert.equal(devRights.coveragePct, 100, `SR1 ${erfAreaSqm}m² backward-compatible coveragePct`);
      assert.equal(devRights.maxGfaSqm, Math.round(sr1Env.permissibleGfaSqm), `SR1 ${erfAreaSqm}m² GFA mismatch`);
      assert.equal(devRights.setbacks.streetSetbackM, sr1Env.streetSetbackM, `SR1 ${erfAreaSqm}m² street setback mismatch`);
      assert.equal(devRights.setbacks.commonSetbackM, sr1Env.commonSetbackM, `SR1 ${erfAreaSqm}m² common setback mismatch`);

      const farRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01');
      assert.equal(
        farRule?.thresholdValue,
        `Max ${sr1Env.floorFactor} (${Math.round(sr1Env.permissibleGfaSqm)}m²)`,
        `SR1 ${erfAreaSqm}m² screening FAR threshold mismatch`,
      );
    }
  });

  it('4. POST /api/permitwise/assembly/consolidation-yield succeeds (200) for assemblyEvaluation-only payloads', async () => {
    const rawParcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000200100000',
        erfNumber: '2001',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'GB7',
        areaSqm: 800,
        geometry: parcelPolyA,
      },
      {
        sg26: 'C01600010000200200000',
        erfNumber: '2002',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'MU2',
        areaSqm: 600,
        geometry: parcelPolyB,
      },
    ];

    const assemblyEvaluation = evaluateAssembly({ parcels: rawParcels });

    // 4a. Direct CadastralAssemblyService output without repeating parcels
    let statusCode = 0;
    let body: any = null;
    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'planner-uid-1' } },
        body: { assemblyEvaluation },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (payload) => { body = payload; } };
        },
        json: (payload) => { body = payload; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.ok, true);
    assert.equal(body.data.dmsScheduleVersion, DMS_SCHEDULE_VERSION);
    assert.equal(body.data.totalParcels, 2);
    assert.equal(body.data.consolidated.consolidatedAreaSqm, 1400);

    // 4b. Legacy/minimal AssemblyEvaluationResult with only primaryCluster.zoningBreakdown (no parcels field)
    const minimalAssemblyEval: AssemblyEvaluationResult = {
      ...assemblyEvaluation,
    };
    delete minimalAssemblyEval.parcels;
    delete minimalAssemblyEval.adjoiningPairs;

    let minStatus = 0;
    let minBody: any = null;
    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'planner-uid-1' } },
        body: { assemblyEvaluation: minimalAssemblyEval },
      },
      {
        status: (code) => {
          minStatus = code;
          return { json: (payload) => { minBody = payload; } };
        },
        json: (payload) => { minBody = payload; },
      },
    );

    assert.equal(minStatus, 200);
    assert.equal(minBody.success, true);
    assert.equal(minBody.data.ok, true);
    assert.equal(minBody.data.consolidated.maxHeightMeters, 60.0);
    assert.equal(minBody.data.consolidated.buildableFootprintExpansionSqm, 0);
  });

  it('5. Consolidating GB7 + MU2 reports actual split-zone height (60.0m, not 10.0m) and 0 m² dissolved setback expansion', () => {
    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000200100000',
        erfNumber: '2001',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'GB7',
        areaSqm: 1000,
        geometry: parcelPolyA,
      },
      {
        sg26: 'C01600010000200200000',
        erfNumber: '2002',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'MU2',
        areaSqm: 1000,
        geometry: parcelPolyB,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });

    assert.equal(result.ok, true);
    assert.equal(result.isContiguous, true);
    assert.equal(result.consolidated.isSplitZoned, true);
    assert.equal(result.consolidated.maxHeightMeters, 60.0, 'GB7 + MU2 must report 60.0m height, not 10.0m');
    assert.ok(result.consolidated.internalSetbackDissolvedMeters > 0, 'Must detect shared boundary length');
    assert.equal(
      result.consolidated.buildableFootprintExpansionSqm,
      0,
      'Zero-setback zones (GB7 + MU2) must report 0 m² dissolved setback expansion',
    );
    assert.equal(result.lift.footprintExpansionSqm, 0);
  });

  it('6. Parcel with areaSqm: 0 and valid GeoJSON computes geodesic area via @turf/area instead of defaulting to 500 m²', () => {
    const expectedAreaA = Math.round(area(parcelPolyA) * 100) / 100;
    const expectedAreaB = Math.round(area(parcelPolyB) * 100) / 100;
    assert.notEqual(expectedAreaA, 500, 'Fixture polygon area must differ from legacy 500 m² fallback');

    const parcels: CadastralParcelInput[] = [
      {
        sg26: 'C01600010000200100000',
        erfNumber: '2001',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'GB1',
        areaSqm: 0,
        geometry: parcelPolyA,
      },
      {
        sg26: 'C01600010000200200000',
        erfNumber: '2002',
        allotmentArea: 'CAPE TOWN',
        zoningCode: 'GB1',
        areaSqm: 0,
        geometry: parcelPolyB,
      },
    ];

    const result = ConsolidationYieldService.evaluateYield({ parcels });
    assert.equal(result.ok, true);
    assert.equal(result.baseline.parcels[0].areaSqm, expectedAreaA);
    assert.equal(result.baseline.parcels[1].areaSqm, expectedAreaB);
    assert.equal(
      result.consolidated.consolidatedAreaSqm,
      Math.round((expectedAreaA + expectedAreaB) * 100) / 100,
    );
  });

  it('7. Fails closed with 400 INVALID_PARCEL_AREA when both areaSqm and valid geometry are absent', async () => {
    let statusCode = 0;
    let body: any = null;

    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'planner-uid-1' } },
        body: {
          parcels: [
            {
              sg26: 'C01600010000200100000',
              erfNumber: '2001',
              allotmentArea: 'CAPE TOWN',
              zoningCode: 'SR1',
              areaSqm: 0,
              geometry: null as any,
            },
            {
              sg26: 'C01600010000200200000',
              erfNumber: '2002',
              allotmentArea: 'CAPE TOWN',
              zoningCode: 'SR1',
              areaSqm: 600,
              geometry: parcelPolyB,
            },
          ],
        },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (payload) => { body = payload; } };
        },
        json: (payload) => { body = payload; },
      },
    );

    assert.equal(statusCode, 400);
    assert.equal(body.success, false);
    assert.equal(body.code, 'INVALID_PARCEL_AREA');
  });
});
