/**
 * ============================================================
 * FILE: scripts/dms2015.schedule_repository.test.ts
 * PURPOSE:
 *   End-to-end verification suite for the externalized CoCT DMS 2015
 *   statutory JSON schedule, strict JSON Schema validation, shared
 *   DmsScheduleRepository loader, cross-service parity across all 27
 *   Cape Town zones, and ConsolidationYieldService fixes (assembly-only
 *   requests, split-zone height, adjoining-zone dissolved setback width,
 *   and @turf/area fail-closed geodesic parcel area).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import area from '@turf/area';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  REQUIRED_DMS_ZONE_CODES,
  validateDmsSchedule,
  getZoneRules,
  resolveEnvelope,
} from '../src/services/permitwise/DmsScheduleRepository';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
} from '../src/services/permitwise/dms2015RulesMatrix';
import { DevelopmentRightsService } from '../src/services/planning/DevelopmentRightsService';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService';
import {
  ConsolidationYieldService,
  resolveZoneEnvelope,
  handleConsolidationYieldRequest,
} from '../src/services/permitwise/ConsolidationYieldService';
import { evaluateAssembly } from '../src/services/permitwise/CadastralAssemblyService';
import type { AssemblyEvaluationResult, CadastralParcelInput } from '../src/types/siteAssembly';
import {
  DEFAULT_LIQUOR_SCHEDULE_PATH,
  DEFAULT_LIQUOR_SCHEMA_PATH,
  DEFAULT_SCHEDULE_PATH,
  DEFAULT_SCHEMA_PATH,
  verifyDmsScheduleDocument,
  verifyLiquorBylawScheduleDocument,
} from './qa/verify-dms-schedule.mjs';

const SIDE = 0.0002; // ~22 m square at Cape Town latitude (~400 m² geodesic)
const makeSquare = (x: number, y: number) => ({
  type: 'Feature' as const,
  properties: {},
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [x, y],
        [x + SIDE, y],
        [x + SIDE, y + SIDE],
        [x, y + SIDE],
        [x, y],
      ],
    ],
  },
});

describe('CoCT DMS 2015 Versioned JSON Schedule & Schema Validation', () => {
  const schemaDoc = JSON.parse(fs.readFileSync(DEFAULT_SCHEMA_PATH, 'utf8'));
  const scheduleDoc = JSON.parse(fs.readFileSync(DEFAULT_SCHEDULE_PATH, 'utf8'));

  it('1. Canonical coct-dms-2015.json passes strict JSON Schema validation with zero errors', () => {
    const errors = verifyDmsScheduleDocument(scheduleDoc, schemaDoc);
    assert.deepEqual(errors, [], `Expected zero schema errors, got: ${errors.join('; ')}`);
    assert.equal(Object.keys(scheduleDoc.zones).length, REQUIRED_DMS_ZONE_CODES.length);
  });

  it('2. Schema validator fails closed when a required zone or required field is omitted', () => {
    const missingZone = structuredClone(scheduleDoc);
    delete missingZone.zones.MU3;
    const zoneErrors = verifyDmsScheduleDocument(missingZone, schemaDoc);
    assert.ok(zoneErrors.some((e: string) => e.includes('MU3')), 'Must flag missing MU3 zone');
    assert.throws(() => validateDmsSchedule(missingZone), /missing required zone "MU3"/);

    const missingField = structuredClone(scheduleDoc);
    delete missingField.zones.GB4.maxFloorFactor;
    const fieldErrors = verifyDmsScheduleDocument(missingField, schemaDoc);
    assert.ok(fieldErrors.some((e: string) => e.includes('maxFloorFactor')), 'Must flag missing maxFloorFactor');
    assert.throws(() => validateDmsSchedule(missingField), /GB4.*maxFloorFactor/);
  });

  it('2b. CI verifier rejects fabricated effectiveDate, 7-band SR1 splits, non-null SR1 coverage, colliding Schedule 3 items, and wrong GR6 limits', () => {
    // (a) Fabricated future effectiveDate
    const fabricatedDate = structuredClone(scheduleDoc);
    fabricatedDate.effectiveDate = '2026-10-26';
    const dateErrors = verifyDmsScheduleDocument(fabricatedDate, schemaDoc);
    assert.ok(
      dateErrors.some((e: string) => e.includes('promulgated CoCT MPBL commencement date')),
      `Expected fabricated effectiveDate rejection, got: ${dateErrors.join('; ')}`,
    );

    // (b) 7-band SR1 split (legacy >350-500 / >500-650)
    const sevenBandSr1 = structuredClone(scheduleDoc);
    sevenBandSr1.sr1AreaBands.splice(2, 1,
      { ...scheduleDoc.sr1AreaBands[2], maxAreaSqm: 500 },
      { ...scheduleDoc.sr1AreaBands[2], maxAreaSqm: 650 },
    );
    const bandErrors = verifyDmsScheduleDocument(sevenBandSr1, schemaDoc);
    assert.ok(
      bandErrors.some((e: string) => e.includes('sr1AreaBands') && (e.includes('6') || e.includes('at most'))),
      `Expected 7-band SR1 rejection, got: ${bandErrors.join('; ')}`,
    );

    // (c) Non-null SR1 coveragePct
    const nonNullSr1Coverage = structuredClone(scheduleDoc);
    nonNullSr1Coverage.sr1AreaBands[0].coveragePct = 75;
    const covErrors = verifyDmsScheduleDocument(nonNullSr1Coverage, schemaDoc);
    assert.ok(
      covErrors.some((e: string) => e.includes('coveragePct') && e.includes('null')),
      `Expected non-null SR1 coverage rejection, got: ${covErrors.join('; ')}`,
    );

    // (d) Cross-family Schedule 3 item collision (e.g. GB1 citing MU1 Item 63)
    const collidingItems = structuredClone(scheduleDoc);
    collidingItems.zones.GB1.bylawSection = 'CoCT MPBL Items 63-64';
    const itemErrors = verifyDmsScheduleDocument(collidingItems, schemaDoc);
    assert.ok(
      itemErrors.some((e: string) => e.includes('GB1') && e.includes('collides across zone families')),
      `Expected Schedule 3 item collision rejection, got: ${itemErrors.join('; ')}`,
    );

    // (e) Wrong GR6 limits (legacy 2.5 FF / 70% coverage)
    const wrongGr6 = structuredClone(scheduleDoc);
    wrongGr6.zones.GR6.maxFloorFactor = 2.5;
    wrongGr6.zones.GR6.maxCoveragePct = 70;
    const gr6Errors = verifyDmsScheduleDocument(wrongGr6, schemaDoc);
    assert.ok(
      gr6Errors.some((e: string) => e.includes('GR6') && e.includes('5')),
      `Expected GR6 floor factor rejection, got: ${gr6Errors.join('; ')}`,
    );
    assert.ok(
      gr6Errors.some((e: string) => e.includes('GR6') && e.includes('60')),
      `Expected GR6 coverage rejection, got: ${gr6Errors.join('; ')}`,
    );
  });

  it('2c. Golden assertions: commenced 2025-10-01 metadata, SR1 Item 22 bands, SR1 additionalUses, and GR6 limits', () => {
    assert.equal(scheduleDoc.effectiveDate, '2025-10-01');
    assert.equal(scheduleDoc.sr1AreaBands.length, 6);

    const sr1_800 = resolveEnvelope('SR1', 800)!;
    assert.equal(sr1_800.coveragePct, null);
    assert.equal(sr1_800.maxCoverageSqm, null);
    assert.equal(sr1_800.permissibleGfaSqm, 1500);
    assert.equal(sr1_800.maxHeightRoofMeters, 11.0);

    const sr1_2500 = resolveEnvelope('SR1', 2500)!;
    assert.equal(sr1_2500.streetSetbackM, 6.0);

    const sr1Rules = getZoneRules('SR1')!;
    assert.equal(sr1Rules.maxCoveragePct, null);
    const additionalNames = sr1Rules.additionalUses.map((u) => u.useName);
    assert.ok(additionalNames.includes('Second dwelling'));
    assert.ok(additionalNames.includes('Third dwelling'));
    assert.ok(additionalNames.includes('Small-scale rental units'));
    const secondDwelling = sr1Rules.additionalUses.find((u) => u.useName === 'Second dwelling');
    assert.ok(!secondDwelling?.conditions?.includes('MPBL §35'), 'Must not cite fabricated MPBL §35');
    assert.ok(!secondDwelling?.conditions?.includes('120'), 'Must not cite fabricated 120 m² cap');

    const gr6 = getZoneRules('GR6')!;
    assert.equal(gr6.maxFloorFactor, 5.0);
    assert.equal(gr6.maxCoveragePct, 60);
  });

  it('2d. DMS schedule validator rejects fabricated liquor uses, disallowed alcohol zones, and GB/MU item drift', () => {
    const fabricatedUse = structuredClone(scheduleDoc);
    fabricatedUse.zones.GB1.primaryUses.push({
      useName: 'Liquor shop',
      sectionReference: 'CoCT MPBL Item 59(a)',
    });
    const fabricatedErrors = verifyDmsScheduleDocument(fabricatedUse, schemaDoc);
    assert.ok(
      fabricatedErrors.some((e: string) => e.includes('Liquor shop')),
      'Must reject fabricated "Liquor shop" DMS use',
    );

    const disallowedAlcohol = structuredClone(scheduleDoc);
    disallowedAlcohol.zones.SR2.consentUses.push({
      useName: 'Sale of alcoholic beverages',
      applicationType: 'Section 42(i) Consent Use',
      sectionReference: 'CoCT MPBL Item 26(c)',
    });
    const sr2Errors = verifyDmsScheduleDocument(disallowedAlcohol, schemaDoc);
    assert.ok(
      sr2Errors.some((e: string) => e.includes('SR2') && e.includes('Sale of alcoholic beverages')),
      'Must reject Sale of alcoholic beverages in SR2',
    );

    const itemDrift = structuredClone(scheduleDoc);
    const gb2Biz = itemDrift.zones.GB2.primaryUses.find((u: any) => u.useName === 'Business premises');
    gb2Biz.sectionReference = 'CoCT MPBL Item 55(a)';
    const driftErrors = verifyDmsScheduleDocument(itemDrift, schemaDoc);
    assert.ok(
      driftErrors.some((e: string) => e.includes('GB2') && e.includes('Item 59(a)')),
      'Must reject GB parent-item drift from Item 59(a)',
    );
  });

  it('2e. CoCT 2013 Liquor By-law JSON schedule passes strict schema validation and rejects statutory regressions', () => {
    const liquorSchema = JSON.parse(fs.readFileSync(DEFAULT_LIQUOR_SCHEMA_PATH, 'utf8'));
    const liquorDoc = JSON.parse(fs.readFileSync(DEFAULT_LIQUOR_SCHEDULE_PATH, 'utf8'));

    const errors = verifyLiquorBylawScheduleDocument(liquorDoc, liquorSchema, scheduleDoc);
    assert.deepEqual(errors, [], `Expected zero liquor schedule errors, got: ${errors.join('; ')}`);

    const badOpening = structuredClone(liquorDoc);
    badOpening.offConsumption.standardOpeningTime = '08:00';
    const openingErrors = verifyLiquorBylawScheduleDocument(badOpening, liquorSchema, scheduleDoc);
    assert.ok(
      openingErrors.some((e: string) => e.includes('standardOpeningTime') || e.includes('09:00')),
      'Must reject 08:00 off-consumption opening',
    );

    const badCat2 = structuredClone(liquorDoc);
    badCat2.categories.CATEGORY_2.extendedHoursEligible = true;
    const cat2Errors = verifyLiquorBylawScheduleDocument(badCat2, liquorSchema, scheduleDoc);
    assert.ok(
      cat2Errors.some((e: string) => e.includes('CATEGORY_2') && e.includes('Section 6(5)')),
      'Must reject Category 2 extended on-consumption eligibility',
    );
  });

  it('3. DmsScheduleRepository freezes schedule at startup and covers all 27 standard CoCT zones', () => {
    assert.equal(dmsScheduleRepository.version, DMS_SCHEDULE_VERSION);
    assert.equal(dmsScheduleRepository.zoneCodes.length, REQUIRED_DMS_ZONE_CODES.length);
    assert.ok(Object.isFrozen(dmsScheduleRepository.zoneCodes));
    assert.ok(Object.isFrozen(DMS_2015_RULES_MATRIX));
    assert.ok(Object.isFrozen(getZoneRules('SR1')));

    for (const code of REQUIRED_DMS_ZONE_CODES) {
      const rules = getZoneRules(code);
      assert.ok(rules, `Zone ${code} must exist in repository`);
      assert.equal(rules.code, code);
      assert.ok(rules.bylawSection && rules.bylawSection.length > 0, `Zone ${code} must carry bylawSection`);
      assert.ok(resolveEnvelope(code, 1000), `Envelope must resolve for ${code}`);
    }
  });

  it('4. All four services return identical zone limits and SR1 bands across all 27 zones', () => {
    const testArea = 1000;
    for (const code of REQUIRED_DMS_ZONE_CODES) {
      const repoRules = getZoneRules(code)!;
      const repoEnv = resolveEnvelope(code, testArea)!;
      const matrixRules = getDmsZoningRules(code);
      const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: code,
        erfAreaSqm: testArea,
      });
      const yieldEnv = resolveZoneEnvelope(code, testArea);
      const screening = PlanningScreeningService.evaluateProposal(
        { id: `erf-${code}`, erfNumber: '101', zoning: code, areaSqm: testArea } as any,
        {
          proposedLandUse: 'Test Use',
          estimatedFloorAreaM2: Math.round(repoEnv.permissibleGfaSqm),
          proposedHeightM: repoEnv.maxHeightMeters,
          estimatedUnits: 1,
          parkingBaysProvided: 5,
        },
      );

      // Matrix parity
      assert.equal(matrixRules.maxFloorFactor, repoRules.maxFloorFactor, `${code} matrix floorFactor`);
      assert.equal(matrixRules.maxCoveragePct, repoRules.maxCoveragePct, `${code} matrix coverage`);
      assert.equal(matrixRules.maxHeightM, repoRules.maxHeightM, `${code} matrix height`);

      // DevelopmentRightsService parity
      assert.equal(devRights.coveragePct, repoEnv.coveragePct, `${code} devRights coveragePct`);
      assert.equal(devRights.maxGfaSqm, Math.round(repoEnv.permissibleGfaSqm), `${code} devRights maxGfaSqm`);
      assert.equal(devRights.setbacks.streetSetbackM, repoEnv.streetSetbackM, `${code} devRights streetSetbackM`);
      assert.equal(devRights.setbacks.commonSetbackM, repoEnv.commonSetbackM, `${code} devRights commonSetbackM`);
      assert.equal(devRights.dmsScheduleVersion, DMS_SCHEDULE_VERSION, `${code} devRights scheduleVersion`);

      // ConsolidationYieldService parity
      assert.equal(yieldEnv.permissibleGfaSqm, repoEnv.permissibleGfaSqm, `${code} yield permissibleGfaSqm`);
      assert.equal(yieldEnv.maxHeightMeters, repoEnv.maxHeightMeters, `${code} yield maxHeightMeters`);
      assert.equal(yieldEnv.commonSetbackM, repoEnv.commonSetbackM, `${code} yield commonSetbackM`);

      // PlanningScreeningService parity (exact boundary passes, +1m/+10m² triggers constraint)
      const farRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01');
      const heightRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02');
      assert.equal(farRule?.status, 'clear', `${code} screening FAR at exact limit`);
      assert.equal(heightRule?.status, 'clear', `${code} screening height at exact limit`);
      assert.equal(screening.datasetVersions.dms_schedule, DMS_SCHEDULE_VERSION);
    }

    // SR1 band parity across all 6 official Item 22 area tiers
    for (const sampleArea of [150, 300, 500, 800, 1200, 2500]) {
      const repoEnv = resolveEnvelope('SR1', sampleArea)!;
      const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: 'SR1',
        erfAreaSqm: sampleArea,
      });
      const yieldEnv = resolveZoneEnvelope('SR1', sampleArea);

      assert.equal(devRights.coveragePct, repoEnv.coveragePct, `SR1 ${sampleArea}m² coveragePct`);
      assert.equal(devRights.maxGfaSqm, Math.round(repoEnv.permissibleGfaSqm), `SR1 ${sampleArea}m² maxGfaSqm`);
      assert.equal(devRights.setbacks.streetSetbackM, yieldEnv.streetSetbackM, `SR1 ${sampleArea}m² streetSetbackM`);
      assert.equal(devRights.setbacks.commonSetbackM, yieldEnv.commonSetbackM, `SR1 ${sampleArea}m² commonSetbackM`);
    }
  });
});

describe('ConsolidationYieldService Statutory Fixes (Assembly-Only, Split-Zone, Geodesic Area)', () => {
  const gb7Poly = makeSquare(18.4230, -33.9240);
  const mu2Poly = makeSquare(18.4230 + SIDE, -33.9240);

  const gb7Mu2Parcels: CadastralParcelInput[] = [
    {
      sg26: 'C01600010000200100000',
      erfNumber: '2001',
      allotmentArea: 'CAPE TOWN',
      zoningCode: 'GB7',
      areaSqm: 500,
      geometry: gb7Poly,
    },
    {
      sg26: 'C01600010000200200000',
      erfNumber: '2002',
      allotmentArea: 'CAPE TOWN',
      zoningCode: 'MU2',
      areaSqm: 500,
      geometry: mu2Poly,
    },
  ];

  it('5. AssemblyEvaluation-only HTTP request succeeds (200) for GB7 + MU2 with accurate height, 0m² setback expansion, and schedule version', async () => {
    const assemblyEvaluation = evaluateAssembly({ parcels: gb7Mu2Parcels });
    assert.ok(Array.isArray(assemblyEvaluation.parcels) && assemblyEvaluation.parcels.length === 2);

    let statusCode = 0;
    let body: any = null;
    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'planner_1' } },
        body: { assemblyEvaluation },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.dmsScheduleVersion, DMS_SCHEDULE_VERSION);
    assert.equal(body.data.consolidated.isSplitZoned, true);
    assert.equal(body.data.consolidated.maxHeightMeters, 60.0, 'GB7 (60m) + MU2 (25m) split-zone height must be 60m, not 10m');
    assert.equal(body.data.consolidated.buildableFootprintExpansionSqm, 0, 'GB7 (0m) + MU2 (0m) dissolved setback expansion must be 0m²');
    assert.equal(body.data.consolidated.permissibleGfaSqm, 8000, '500*12 + 500*4 = 8000m²');
  });

  it('6. AssemblyEvaluation-only request WITHOUT parcels array still succeeds via primaryCluster.zoningBreakdown', async () => {
    const fullEval = evaluateAssembly({ parcels: gb7Mu2Parcels });
    const legacyEvalWithoutParcels: AssemblyEvaluationResult = { ...fullEval };
    delete legacyEvalWithoutParcels.parcels;

    let statusCode = 0;
    let body: any = null;
    await handleConsolidationYieldRequest(
      {
        auth: { decodedToken: { uid: 'planner_1' } },
        body: { assemblyEvaluation: legacyEvalWithoutParcels },
      },
      {
        status: (code) => {
          statusCode = code;
          return { json: (b) => { body = b; } };
        },
        json: (b) => { body = b; },
      },
    );

    assert.equal(statusCode, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.consolidated.maxHeightMeters, 60.0);
    assert.equal(body.data.consolidated.buildableFootprintExpansionSqm, 0);
    assert.equal(body.data.dmsScheduleVersion, DMS_SCHEDULE_VERSION);
  });

  it('7. Missing parcel areaSqm computes geodesically via @turf/area instead of fabricating 500m²', () => {
    const expectedArea1 = Math.round(area(gb7Poly) * 100) / 100;
    const expectedArea2 = Math.round(area(mu2Poly) * 100) / 100;
    assert.notEqual(expectedArea1, 500, 'Test polygon geodesic area must differ from legacy 500m² fallback');

    const zeroAreaParcels: CadastralParcelInput[] = gb7Mu2Parcels.map((p) => ({
      ...p,
      areaSqm: 0,
    }));

    const result = ConsolidationYieldService.evaluateYield({ parcels: zeroAreaParcels });
    assert.equal(result.ok, true);
    assert.equal(result.baseline.parcels[0].areaSqm, expectedArea1);
    assert.equal(result.baseline.parcels[1].areaSqm, expectedArea2);
  });

  it('8. Fails closed with INVALID_PARCEL_AREA when both areaSqm and geometry are absent', () => {
    const result = ConsolidationYieldService.evaluateYield({
      parcels: [
        { sg26: 'C01600010000200100000', erfNumber: '2001', allotmentArea: 'CAPE', zoningCode: 'SR1', areaSqm: 0, geometry: undefined as any },
        { sg26: 'C01600010000200200000', erfNumber: '2002', allotmentArea: 'CAPE', zoningCode: 'SR1', areaSqm: 0, geometry: undefined as any },
      ],
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, 'INVALID_PARCEL_AREA');
  });
});
