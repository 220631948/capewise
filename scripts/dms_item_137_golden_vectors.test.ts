/**
 * ============================================================
 * FILE: scripts/dms_item_137_golden_vectors.test.ts
 * PURPOSE:
 *   Hermetic golden-vector regression suite verifying CoCT MPBL Schedule 3
 *   (DMS) Chapter 15 Item 137 (Table 13) parking bay math, zone-specific
 *   height DMS item citations across all 12 zones, fail-closed validation,
 *   PT1/PT2 overlay lookup provenance and graceful degradation, and negative
 *   checks banning nonexistent parking by-law citations.
 *
 * RESPONSIBILITIES:
 *   - Assert every one of the 12 DMS zones defines explicit parkingRules and
 *     zone-specific heightItemReference (Items 22, 27, 35, 41, 61, 64, 68)
 *   - Assert exact DMS Item 137 bay counts across all 7 land use classes and
 *     all 3 parking regimes (STANDARD, PT1, PT2) in both DepartureDeltaService
 *     and OpportunityScoringService
 *   - Assert fail-closed 400 MISSING_PARCEL_FACTS for GB1, MU1, GI1 without GLA
 *     or parcel area, and 400 INVALID_SCENARIO_INPUT for zones lacking rules
 *   - Assert PtOverlayLookupService provenance tiers (AUTHORITATIVE_OVERLAY,
 *     DEMO_FIXTURE, CALLER_SUPPLIED), Null Island rejection, and timeout
 *     degradation to STANDARD without unverified PT relief
 *   - Ban "CoCT Parking Minimum Standards By-Law" in source files and outputs
 *
 * ARCHITECTURE ROLE:
 *   Quality gate registered in package.json (`test:quality`) and CI.
 *   100% hermetic — zero live network calls.
 *
 * KEY ELEMENTS:
 *   - 12-zone height & parking schedule assertions
 *   - 7-land-use x 3-regime golden vector matrix
 *   - Fail-closed HTTP 400 contract tests
 *   - Mocked fetchImpl PT overlay lookup tests
 *   - Static & runtime negative citation guard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/services/permitwise/dms2015RulesMatrix.ts
 *   - src/services/permitwise/PtOverlayLookupService.ts
 *   - src/services/permitwise/DepartureDeltaService.ts
 *   - src/services/permitwise/OpportunityScoringService.ts
 *   - src/services/planning/PlanningScreeningService.ts
 *
 * DATA FLOW:
 *   Input:  Static DMS golden vectors and mocked HTTP responses
 *   Output: Deterministic pass/fail assertions with zero live network I/O
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to prevent DMS Item 137 parking undercounts,
 *     hardcoded height item drift, and unverified PT1/PT2 concessions.
 *
 * AI AGENT NOTES:
 *   - Never add live network calls to this suite; always inject fetchImpl.
 *   - Do not weaken bay counts or citation assertions to mask regressions.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DMS_2015_RULES_MATRIX,
  DMS_ITEM_137_CITATION,
  SUPPORTED_LAND_USE_CLASSES,
  calculateDmsItem137Parking,
  type ParkingZone,
  type ProposedLandUseClass,
} from '../src/services/permitwise/dms2015RulesMatrix';
import {
  PtOverlayLookupService,
} from '../src/services/permitwise/PtOverlayLookupService';
import {
  DepartureDeltaService,
  handleDepartureEvaluationRequest,
  MissingParcelFactsError,
  InvalidScenarioInputError,
} from '../src/services/permitwise/DepartureDeltaService';
import {
  OpportunityScoringService,
  handleOpportunityEvaluationRequest,
} from '../src/services/permitwise/OpportunityScoringService';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService';

const VALID_SG26 = 'C0160001000004920000100000';
const BANNED_CITATION = 'CoCT Parking Minimum Standards By-Law';

function responseCapture() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: any) {
      this.body = body;
      return this;
    },
  };
}

const EXPECTED_ZONE_HEIGHT_ITEMS: Record<string, string> = {
  SR1: 'CoCT MPBL Item 22',
  SR2: 'CoCT MPBL Item 27',
  GR1: 'CoCT MPBL Item 35',
  GR2: 'CoCT MPBL Item 41',
  GR4: 'CoCT MPBL Item 41',
  GB1: 'CoCT MPBL Item 61',
  GB4: 'CoCT MPBL Item 61',
  GB7: 'CoCT MPBL Item 61',
  MU1: 'CoCT MPBL Item 64',
  MU2: 'CoCT MPBL Item 64',
  GI1: 'CoCT MPBL Item 68',
  GI2: 'CoCT MPBL Item 68',
};

test('Golden Vectors: all 12 DMS zones define explicit parkingRules and statutory height items', () => {
  const expectedZones = Object.keys(EXPECTED_ZONE_HEIGHT_ITEMS);
  assert.equal(expectedZones.length, 12);

  for (const zoneCode of expectedZones) {
    const rules = DMS_2015_RULES_MATRIX[zoneCode];
    assert.ok(rules, `Zone ${zoneCode} must exist in DMS_2015_RULES_MATRIX`);
    assert.equal(
      rules.heightItemReference,
      EXPECTED_ZONE_HEIGHT_ITEMS[zoneCode],
      `Zone ${zoneCode} heightItemReference mismatch`
    );
    assert.ok(rules.parkingRules, `Zone ${zoneCode} must define explicit parkingRules`);
    assert.equal(rules.parkingRules.policyReference, DMS_ITEM_137_CITATION);

    const evalResult = DepartureDeltaService.evaluateDepartures(
      VALID_SG26,
      zoneCode,
      {
        proposedHeightM: rules.maxHeightM ?? 10,
        proposedFloorFactor: rules.maxFloorFactor ?? 1.0,
        proposedCoveragePct: rules.maxCoveragePct ?? 50,
        proposedStreetSetbackM: rules.streetSetbackM ?? 3.5,
        proposedCommonSetbackM: rules.commonSetbackM ?? 3.0,
        proposedGlaSqm: 1000,
        expectedUnits: 10,
      },
      { areaSqm: 600 }
    );

    const heightDelta = evalResult.deltas.find((d) => d.dimension === 'HEIGHT');
    const parkingDelta = evalResult.deltas.find((d) => d.dimension === 'PARKING');
    assert.ok(heightDelta, `${zoneCode} missing HEIGHT delta`);
    assert.ok(parkingDelta, `${zoneCode} missing PARKING delta`);
    assert.equal(
      heightDelta.policyItem,
      `${EXPECTED_ZONE_HEIGHT_ITEMS[zoneCode]} Height Regulations`,
      `${zoneCode} emitted wrong height DMS item`
    );
    assert.equal(
      parkingDelta.policyItem,
      DMS_ITEM_137_CITATION,
      `${zoneCode} emitted wrong parking DMS citation`
    );
    assert.ok(
      !JSON.stringify(evalResult).includes(BANNED_CITATION),
      `${zoneCode} must never emit banned citation`
    );
  }
});

test('Golden Vectors: exact DMS Item 137 bay counts across all 7 land use classes and STANDARD/PT1/PT2', () => {
  assert.equal(SUPPORTED_LAND_USE_CLASSES.length, 7);

  const vectors: Array<{
    label: string;
    landUseClass: ProposedLandUseClass;
    zoneCode: string;
    siteAreaSqm: number;
    glaSqm: number;
    units?: number;
    expected: Record<ParkingZone, number>;
  }> = [
    {
      label: 'dwelling_house (erf <= 350 m²)',
      landUseClass: 'dwelling_house',
      zoneCode: 'SR1',
      siteAreaSqm: 300,
      glaSqm: 200,
      units: 1,
      expected: { STANDARD: 1, PT1: 1, PT2: 0 },
    },
    {
      label: 'dwelling_house (erf > 350 m²)',
      landUseClass: 'dwelling_house',
      zoneCode: 'SR1',
      siteAreaSqm: 500,
      glaSqm: 300,
      units: 1,
      expected: { STANDARD: 2, PT1: 1, PT2: 0 },
    },
    {
      label: 'second_dwelling (1 unit)',
      landUseClass: 'second_dwelling',
      zoneCode: 'SR1',
      siteAreaSqm: 500,
      glaSqm: 100,
      units: 1,
      expected: { STANDARD: 1, PT1: 1, PT2: 0 },
    },
    {
      label: 'flats (10 units -> 20 Standard / 13 PT1 / 0 PT2)',
      landUseClass: 'flats',
      zoneCode: 'GR2',
      siteAreaSqm: 800,
      glaSqm: 800,
      units: 10,
      expected: { STANDARD: 20, PT1: 13, PT2: 0 },
    },
    {
      label: 'office (1,000 m² GLA -> 40 Standard / 20 PT1 / 0 PT2)',
      landUseClass: 'office',
      zoneCode: 'GB1',
      siteAreaSqm: 1000,
      glaSqm: 1000,
      expected: { STANDARD: 40, PT1: 20, PT2: 0 },
    },
    {
      label: 'retail (1,000 m² GLA -> 40 Standard / 20 PT1 / 0 PT2)',
      landUseClass: 'retail',
      zoneCode: 'GB4',
      siteAreaSqm: 1000,
      glaSqm: 1000,
      expected: { STANDARD: 40, PT1: 20, PT2: 0 },
    },
    {
      label: 'restaurant (250 m² GLA -> 20 Standard / 10 PT1 / 0 PT2)',
      landUseClass: 'restaurant',
      zoneCode: 'MU1',
      siteAreaSqm: 500,
      glaSqm: 250,
      expected: { STANDARD: 20, PT1: 10, PT2: 0 },
    },
    {
      label: 'industry (1,000 m² GLA -> 20 Standard / 10 PT1 / 0 PT2)',
      landUseClass: 'industry',
      zoneCode: 'GI1',
      siteAreaSqm: 1000,
      glaSqm: 1000,
      expected: { STANDARD: 20, PT1: 10, PT2: 0 },
    },
  ];

  for (const vec of vectors) {
    for (const parkingZone of ['STANDARD', 'PT1', 'PT2'] as const) {
      const expectedBays = vec.expected[parkingZone];

      // 1. Direct DMS Item 137 matrix helper
      const direct = calculateDmsItem137Parking({
        landUseClass: vec.landUseClass,
        parkingZone,
        siteAreaSqm: vec.siteAreaSqm,
        glaSqm: vec.glaSqm,
        units: vec.units,
        zoneCode: vec.zoneCode,
      });
      assert.equal(
        direct.effectiveBayRequirement,
        expectedBays,
        `calculateDmsItem137Parking ${vec.label} [${parkingZone}]`
      );
      assert.equal(direct.policyReference, DMS_ITEM_137_CITATION);
      assert.ok(direct.ratioFormula.length > 0);

      // 2. DepartureDeltaService parity
      const dep = DepartureDeltaService.evaluateDepartures(
        VALID_SG26,
        vec.zoneCode,
        {
          proposedHeightM: 10,
          proposedFloorFactor: 1.0,
          proposedCoveragePct: 50,
          proposedStreetSetbackM: 3.5,
          proposedCommonSetbackM: 3.0,
          proposedLandUseClass: vec.landUseClass,
          proposedGlaSqm: vec.glaSqm,
          expectedUnits: vec.units,
          parkingZone,
        },
        { areaSqm: vec.siteAreaSqm }
      );
      const depParking = dep.deltas.find((d) => d.dimension === 'PARKING');
      assert.ok(depParking);
      assert.equal(
        depParking.statutoryLimit,
        expectedBays,
        `DepartureDeltaService ${vec.label} [${parkingZone}]`
      );
      assert.equal(dep.parkingZone, parkingZone);
      assert.equal(dep.parkingRatioFormula, direct.ratioFormula);

      // 3. OpportunityScoringService parity
      const opp = OpportunityScoringService.calculateDmsParkingRequirement(
        vec.landUseClass,
        vec.siteAreaSqm,
        vec.glaSqm,
        parkingZone,
        vec.units,
        vec.zoneCode
      );
      assert.equal(
        opp.effectiveBayRequirement,
        expectedBays,
        `OpportunityScoringService ${vec.label} [${parkingZone}]`
      );
      assert.equal(opp.policyReference, DMS_ITEM_137_CITATION);
      assert.equal(opp.ratioFormula, direct.ratioFormula);
    }
  }
});

test('Golden Vectors: fail-closed 400 MISSING_PARCEL_FACTS for GB1, MU1, GI1 without GLA or parcel area', async () => {
  for (const zoneCode of ['GB1', 'MU1', 'GI1']) {
    // Domain service throws MissingParcelFactsError
    assert.throws(
      () =>
        DepartureDeltaService.evaluateDepartures(VALID_SG26, zoneCode, {
          proposedHeightM: 10,
          proposedFloorFactor: 1.0,
          proposedCoveragePct: 50,
          proposedStreetSetbackM: 3.5,
          proposedCommonSetbackM: 3.0,
        }),
      (err: unknown) => err instanceof MissingParcelFactsError && err.code === 'MISSING_PARCEL_FACTS'
    );

    // Route handler returns HTTP 400 MISSING_PARCEL_FACTS
    const res = responseCapture();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: VALID_SG26 },
        headers: { authorization: 'Bearer valid-token' },
        body: {
          zoneCode,
          proposal: {
            proposedHeightM: 12,
            proposedFloorFactor: 1.5,
            proposedCoveragePct: 75,
            proposedStreetSetbackM: 3.5,
            proposedCommonSetbackM: 3.0,
          },
        },
      },
      res,
      {
        verifyToken: async () => ({ uid: 'golden-test-user' }),
        parcelsStore: [],
      }
    );

    assert.equal(res.statusCode, 400, `${zoneCode} without GLA/area must return 400`);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'MISSING_PARCEL_FACTS');
    assert.match(res.body.error, /proposedGlaSqm|areaSqm/);
  }
});

test('Golden Vectors: fail-closed rejection for zones lacking heightItemReference or parkingRules', () => {
  assert.throws(
    () =>
      DepartureDeltaService.evaluateDepartures(VALID_SG26, 'UNMAPPED_ZONE', {
        proposedHeightM: 10,
        proposedFloorFactor: 1.0,
        proposedCoveragePct: 50,
        proposedStreetSetbackM: 3.5,
        proposedCommonSetbackM: 3.0,
      }),
    (err: unknown) => err instanceof InvalidScenarioInputError && err.code === 'INVALID_SCENARIO_INPUT'
  );
});

test('Golden Vectors: PtOverlayLookupService provenance tiers, Null Island guard, and timeout degradation', async () => {
  // 1. Authoritative ODP ArcGIS PT1 hit
  const pt1Res = await PtOverlayLookupService.resolve(
    { coordinates: [18.4241, -33.9249] },
    {
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ features: [{ attributes: { PT_ZONE: 'PT1' } }] }),
      })) as unknown as typeof fetch,
    }
  );
  assert.equal(pt1Res.parkingZone, 'PT1');
  assert.equal(pt1Res.parkingZoneProvenance, 'AUTHORITATIVE_OVERLAY');
  assert.equal(pt1Res.verified, true);
  assert.equal(pt1Res.sourceId, 'odp_parking_pt1');

  // 2. Authoritative ODP ArcGIS PT2 hit
  const pt2Res = await PtOverlayLookupService.resolve(
    { coordinates: [18.4241, -33.9249] },
    {
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ features: [{ attributes: { PARKING_ZONE: 'PT2 Area' } }] }),
      })) as unknown as typeof fetch,
    }
  );
  assert.equal(pt2Res.parkingZone, 'PT2');
  assert.equal(pt2Res.parkingZoneProvenance, 'AUTHORITATIVE_OVERLAY');
  assert.equal(pt2Res.verified, true);

  // 3. Authoritative ODP ArcGIS miss (outside PT1/PT2) -> STANDARD
  const stdAuthRes = await PtOverlayLookupService.resolve(
    { coordinates: [18.4877, -34.0547] },
    {
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ features: [] }),
      })) as unknown as typeof fetch,
    }
  );
  assert.equal(stdAuthRes.parkingZone, 'STANDARD');
  assert.equal(stdAuthRes.parkingZoneProvenance, 'AUTHORITATIVE_OVERLAY');
  assert.equal(stdAuthRes.verified, true);

  // 4. ODP ArcGIS timeout / failure -> degrades gracefully to STANDARD (never applies unverified PT relief)
  const degradedRes = await PtOverlayLookupService.resolve(
    { callerParkingZone: 'PT2', coordinates: [18.4241, -33.9249] },
    {
      fetchImpl: (async () => {
        throw new Error('AbortError: timeout');
      }) as unknown as typeof fetch,
    }
  );
  assert.equal(degradedRes.parkingZone, 'STANDARD');
  assert.equal(degradedRes.parkingZoneProvenance, 'CALLER_SUPPLIED');
  assert.equal(degradedRes.verified, false);
  assert.ok(degradedRes.advisoryNotice && /unavailable|timed out/i.test(degradedRes.advisoryNotice));

  // 5. Demo fixture parcel store never claims AUTHORITATIVE_OVERLAY
  const demoRes = await PtOverlayLookupService.resolve({
    parcelRecord: { id: VALID_SG26, parkingZone: 'PT1' },
    parcelsStoreProvenance: 'DEMO_FIXTURE_CADASTRE',
  });
  assert.equal(demoRes.parkingZone, 'PT1');
  assert.equal(demoRes.parkingZoneProvenance, 'DEMO_FIXTURE');
  assert.equal(demoRes.verified, false);

  // 6. Caller-supplied PT1 without coordinates -> CALLER_SUPPLIED, never AUTHORITATIVE_OVERLAY
  const callerRes = await PtOverlayLookupService.resolve({
    callerParkingZone: 'PT1',
  });
  assert.equal(callerRes.parkingZone, 'PT1');
  assert.equal(callerRes.parkingZoneProvenance, 'CALLER_SUPPLIED');
  assert.equal(callerRes.verified, false);

  // 7. Null Island [0, 0] is rejected and never queried
  let fetchCalls = 0;
  const nullIslandRes = await PtOverlayLookupService.resolve(
    { coordinates: [0, 0] },
    {
      fetchImpl: (async () => {
        fetchCalls++;
        return { ok: true, status: 200, json: async () => ({ features: [] }) };
      }) as unknown as typeof fetch,
    }
  );
  assert.equal(fetchCalls, 0, 'Null Island [0,0] must never trigger a network query');
  assert.equal(nullIslandRes.parkingZone, 'STANDARD');
  assert.equal(nullIslandRes.parkingZoneProvenance, 'CALLER_SUPPLIED');
  assert.equal(nullIslandRes.verified, false);
});

test('Golden Vectors: route handlers attach parkingZoneProvenance and never self-promote caller input to AUTHORITATIVE_OVERLAY', async () => {
  // Departure route with authoritative mocked ODP PT1 lookup
  const depRes = responseCapture();
  await handleDepartureEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        zoneCode: 'GB1',
        coordinates: [18.4241, -33.9249],
        proposal: {
          proposedHeightM: 14,
          proposedFloorFactor: 1.5,
          proposedCoveragePct: 80,
          proposedStreetSetbackM: 3.5,
          proposedCommonSetbackM: 3.0,
          proposedGlaSqm: 1000,
          proposedLandUseClass: 'office',
          proposedParkingBays: 20,
        },
      },
    },
    depRes,
    {
      verifyToken: async () => ({ uid: 'golden-user' }),
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ features: [{ attributes: { PT_ZONE: 'PT1' } }] }),
      })) as unknown as typeof fetch,
    }
  );
  assert.equal(depRes.statusCode, 200);
  assert.equal(depRes.body.data.parkingZone, 'PT1');
  assert.equal(depRes.body.data.parkingZoneProvenance, 'AUTHORITATIVE_OVERLAY');
  const depParking = depRes.body.data.deltas.find((d: any) => d.dimension === 'PARKING');
  assert.equal(depParking.statutoryLimit, 20);
  assert.equal(depParking.departureRequired, false);

  // Opportunity route with caller-supplied PT1 (no coordinates) -> CALLER_SUPPLIED
  const oppRes = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        siteAreaSqm: 500,
        baseZoningCode: 'GB1',
        proposedLandUseClass: 'restaurant',
        parkingZone: 'PT1',
      },
    },
    oppRes,
    {
      verifyToken: async () => ({ uid: 'golden-user' }),
    }
  );
  assert.equal(oppRes.statusCode, 200);
  assert.equal(oppRes.body.data.parking.parkingZone, 'PT1');
  assert.equal(oppRes.body.data.parking.parkingZoneProvenance, 'CALLER_SUPPLIED');
  // 500 * 1.5 = 750 m² GFA -> PT1 restaurant = 1 bay/25m² = 30 bays
  assert.equal(oppRes.body.data.parking.effectiveBayRequirement, 30);

  // Direct service call attempting to self-declare AUTHORITATIVE_OVERLAY is demoted
  const selfDeclaredDep = DepartureDeltaService.evaluateDepartures(
    VALID_SG26,
    'SR1',
    {
      proposedHeightM: 8,
      proposedFloorFactor: 0.8,
      proposedCoveragePct: 40,
      proposedStreetSetbackM: 4,
      proposedCommonSetbackM: 3.5,
      parkingZone: 'PT2',
    },
    {
      areaSqm: 500,
      parkingZoneProvenance: 'AUTHORITATIVE_OVERLAY',
    }
  );
  assert.equal(selfDeclaredDep.parkingZoneProvenance, 'CALLER_SUPPLIED');

  const selfDeclaredOpp = OpportunityScoringService.evaluateOpportunity({
    sg26: VALID_SG26,
    siteAreaSqm: 500,
    baseZoningCode: 'SR1',
    proposedLandUseClass: 'dwelling_house',
    parkingZone: 'PT2',
    parkingZoneProvenance: 'AUTHORITATIVE_OVERLAY',
  });
  assert.equal(selfDeclaredOpp.parking.parkingZoneProvenance, 'CALLER_SUPPLIED');
});

test('Golden Vectors: negative guard bans "CoCT Parking Minimum Standards By-Law" in source and runtime outputs', () => {
  const checkedFiles = [
    'src/services/permitwise/dms2015RulesMatrix.ts',
    'src/services/permitwise/DepartureDeltaService.ts',
    'src/services/permitwise/OpportunityScoringService.ts',
    'src/services/permitwise/PtOverlayLookupService.ts',
    'src/services/planning/PlanningScreeningService.ts',
    'src/components/planning/permitwise/DepartureDeltaSimulator.tsx',
  ];

  for (const relPath of checkedFiles) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.ok(
      !content.includes(BANNED_CITATION),
      `${relPath} must not contain banned citation "${BANNED_CITATION}"`
    );
  }

  // Runtime check on PlanningScreeningService both shortfall and clear branches
  const parcel = {
    id: 'erf-100',
    erfNumber: '100',
    zoning: 'SR1',
    areaSqm: 500,
  } as any;

  const shortfall = PlanningScreeningService.evaluateProposal(parcel, {
    proposedLandUse: 'Dwelling house',
    estimatedFloorAreaM2: 200,
    estimatedUnits: 2,
    proposedHeightM: 8,
    parkingBaysProvided: 0,
  });
  const clear = PlanningScreeningService.evaluateProposal(parcel, {
    proposedLandUse: 'Dwelling house',
    estimatedFloorAreaM2: 200,
    estimatedUnits: 2,
    proposedHeightM: 8,
    parkingBaysProvided: 4,
  });

  for (const result of [shortfall, clear]) {
    const parkRule = result.ruleEvaluations.find((r) => r.ruleId === 'MPBL-PARK-03');
    assert.ok(parkRule);
    assert.equal(parkRule.policyReference, DMS_ITEM_137_CITATION);
    assert.ok(!JSON.stringify(result).includes(BANNED_CITATION));
  }
});
