/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/PbsaComplianceService.unit.test.ts
 * PURPOSE:
 *   Unit tests for PbsaComplianceService and DevelopmentRightsService.calculatePbsaParking.
 *   Verifies fail-closed ZONING_UNAVAILABLE handling, DMS 2015 Boarding house &
 *   Institution primary/consent/prohibited rules, and DMS Item 137 Standard/PT1/PT2
 *   parking bay calculations.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDhetStudentHousingNorms,
  evaluatePbsaCompliance,
  PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
} from '../PbsaComplianceService';
import { DevelopmentRightsService } from '../../planning/DevelopmentRightsService';

describe('PbsaComplianceService — fail-closed zoning & DMS 2015 rules', () => {
  it('fails closed to ZONING_UNAVAILABLE with zero permitted rights on missing or blank zoning', () => {
    for (const missing of [null, undefined, '', '   ']) {
      const result = evaluatePbsaCompliance({
        zoningCode: missing,
        bedsOrHabitableRooms: 24,
        parkingZone: 'Standard',
      });
      assert.equal(result.status, 'ZONING_UNAVAILABLE');
      assert.equal(result.applicableUseCategory, 'None');
      assert.equal(result.boardingHouseRight, 'UNAVAILABLE');
      assert.equal(result.institutionRight, 'UNAVAILABLE');
      assert.equal(result.parking, null);
      assert.deepEqual(result.conditions, []);
      assert.equal(result.statutoryDisclaimer, PBSA_STATUTORY_SAFE_HARBOR_NOTICE);
      assert.ok(result.statutoryDisclaimer.includes('Section 41 of the Planning Profession Act 36 of 2002'));
    }
  });

  it('fails closed to ZONING_UNAVAILABLE on unrecognized zoning codes', () => {
    const result = evaluatePbsaCompliance({
      zoningCode: 'UNKNOWN_ZONE_99',
      bedsOrHabitableRooms: 30,
      parkingZone: 'PT1',
    });
    assert.equal(result.status, 'ZONING_UNAVAILABLE');
    assert.equal(result.applicableUseCategory, 'None');
    assert.equal(result.parking, null);
    assert.deepEqual(result.conditions, []);
  });

  it('permits Boarding house as Primary Right across all 15 GR2-GR6, GB1-GB7, and MU1-MU3 zones (plus LB1)', () => {
    const allPrimaryBoardingHouseZones = [
      'GR2',
      'GR3',
      'GR4',
      'GR5',
      'GR6',
      'GB1',
      'GB2',
      'GB3',
      'GB4',
      'GB5',
      'GB6',
      'GB7',
      'MU1',
      'MU2',
      'MU3',
      'LB1',
    ];
    const primaryInstitutionZones = new Set([
      'GB1',
      'GB2',
      'GB3',
      'GB4',
      'GB5',
      'GB6',
      'GB7',
      'MU1',
      'MU2',
      'MU3',
    ]);

    for (const zone of allPrimaryBoardingHouseZones) {
      const result = evaluatePbsaCompliance({
        zoningCode: zone,
        habitableRooms: 20,
        beds: 40,
        requestedUse: 'Auto',
        parkingZone: 'Standard',
      });
      assert.equal(
        result.status,
        'PERMITTED_PRIMARY',
        `Expected ${zone} to permit Boarding house as primary`,
      );
      assert.equal(result.applicableUseCategory, 'Boarding house');
      assert.equal(result.boardingHouseRight, 'PRIMARY');
      assert.equal(result.requiredApplication, 'None (Primary Right)');
      if (primaryInstitutionZones.has(zone)) {
        assert.equal(
          result.institutionRight,
          'PRIMARY',
          `Expected ${zone} to permit Institution as primary`,
        );
      }
      assert.ok(result.parking !== null);
      assert.equal(result.parking.unitBasis, 'habitable room');
      assert.equal(result.parking.activeUnitCount, 20);
      assert.equal(result.parking.totalBaysRequired, 25); // 20 rooms * 1.25 = 25
    }
  });

  it('permits Institution as Primary Right across GB1-GB7 and MU1-MU3 when explicitly requested and sizes parking by beds', () => {
    for (const zone of ['GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3']) {
      const result = evaluatePbsaCompliance({
        zoningCode: zone,
        habitableRooms: 20,
        beds: 40,
        requestedUse: 'Institution',
        parkingZone: 'Standard',
      });
      assert.equal(result.status, 'PERMITTED_PRIMARY', `Expected ${zone} Institution primary`);
      assert.equal(result.applicableUseCategory, 'Institution');
      assert.equal(result.institutionRight, 'PRIMARY');
      assert.equal(result.requiredApplication, 'None (Primary Right)');
      assert.ok(result.parking !== null);
      assert.equal(result.parking.unitBasis, 'bed');
      assert.equal(result.parking.activeUnitCount, 40);
      assert.equal(result.parking.totalBaysRequired, 20); // 40 beds * 0.5 = 20
    }
  });

  it('requires Section 42(i) Consent Use for Institution in SR1 (and GR2/GR4 when Institution is explicitly requested)', () => {
    const sr1 = evaluatePbsaCompliance({
      zoningCode: 'SR1',
      habitableRooms: 8,
      beds: 16,
      requestedUse: 'Auto',
      parkingZone: 'PT1',
    });
    assert.equal(sr1.status, 'CONSENT_USE_REQUIRED');
    assert.equal(sr1.applicableUseCategory, 'Institution');
    assert.equal(sr1.boardingHouseRight, 'PROHIBITED');
    assert.equal(sr1.institutionRight, 'CONSENT');
    assert.match(sr1.requiredApplication, /Consent Use/i);
    assert.ok(sr1.parking !== null);
    assert.equal(sr1.parking.totalBaysRequired, 4); // 16 beds * 0.25 = 4

    for (const zone of ['GR2', 'GR4']) {
      const inst = evaluatePbsaCompliance({
        zoningCode: zone,
        habitableRooms: 8,
        beds: 16,
        requestedUse: 'Institution',
        parkingZone: 'PT1',
      });
      assert.equal(inst.status, 'CONSENT_USE_REQUIRED');
      assert.equal(inst.boardingHouseRight, 'PRIMARY');
      assert.equal(inst.institutionRight, 'CONSENT');
      assert.equal(inst.parking?.totalBaysRequired, 4);
    }
  });

  it('permits Institution as Primary Right in CO2 and requires Consent Use when Boarding house is requested', () => {
    const autoRes = evaluatePbsaCompliance({
      zoningCode: 'CO2',
      bedsOrHabitableRooms: 40,
      requestedUse: 'Auto',
      parkingZone: 'Standard',
    });
    assert.equal(autoRes.status, 'PERMITTED_PRIMARY');
    assert.equal(autoRes.applicableUseCategory, 'Institution');
    assert.equal(autoRes.parking?.totalBaysRequired, 20); // 40 * 0.5 = 20

    const bhRes = evaluatePbsaCompliance({
      zoningCode: 'CO2',
      bedsOrHabitableRooms: 40,
      requestedUse: 'Boarding house',
      parkingZone: 'Standard',
    });
    assert.equal(bhRes.status, 'CONSENT_USE_REQUIRED');
    assert.equal(bhRes.applicableUseCategory, 'Boarding house');
    assert.equal(bhRes.parking?.totalBaysRequired, 50); // 40 * 1.25 = 50
  });

  it('returns PROHIBITED with Section 42(a) Rezoning Application in industrial zones (GI1)', () => {
    const result = evaluatePbsaCompliance({
      zoningCode: 'GI1',
      bedsOrHabitableRooms: 50,
      parkingZone: 'Standard',
    });
    assert.equal(result.status, 'PROHIBITED');
    assert.equal(result.boardingHouseRight, 'PROHIBITED');
    assert.equal(result.institutionRight, 'PROHIBITED');
    assert.match(result.requiredApplication, /Section 42\(a\) Rezoning/i);
  });
});

describe('DevelopmentRightsService.calculatePbsaParking — DMS Item 137', () => {
  it('separates 20 habitable rooms from 40 beds across Standard, PT1, and PT2 for Boarding house and Institution', () => {
    const bhStd = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'Standard',
    });
    assert.equal(bhStd.unitBasis, 'habitable room');
    assert.equal(bhStd.activeUnitCount, 20);
    assert.equal(bhStd.habitableRooms, 20);
    assert.equal(bhStd.beds, 40);
    assert.equal(bhStd.ratioPerUnit, 1.25);
    assert.equal(bhStd.totalBaysRequired, 25);
    assert.match(bhStd.rationale, /20 habitable rooms/);

    const bhPt1 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'PT1',
    });
    assert.equal(bhPt1.ratioPerUnit, 0.75);
    assert.equal(bhPt1.totalBaysRequired, 15);

    const bhPt2 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'PT2',
    });
    assert.equal(bhPt2.totalBaysRequired, 0);
    assert.match(bhPt2.rationale, /20 habitable rooms/);

    const instStd = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'Standard',
    });
    assert.equal(instStd.unitBasis, 'bed');
    assert.equal(instStd.activeUnitCount, 40);
    assert.equal(instStd.ratioPerUnit, 0.5);
    assert.equal(instStd.totalBaysRequired, 20);
    assert.match(instStd.rationale, /40 beds/);

    const instPt1 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'PT1',
    });
    assert.equal(instPt1.ratioPerUnit, 0.25);
    assert.equal(instPt1.totalBaysRequired, 10);

    const instPt2 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      habitableRooms: 20,
      beds: 40,
      parkingZone: 'PT2',
    });
    assert.equal(instPt2.totalBaysRequired, 0);
    assert.match(instPt2.rationale, /40 beds/);
  });

  it('preserves backward compatibility for legacy bedsOrHabitableRooms callers', () => {
    const std = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      bedsOrHabitableRooms: 15,
      parkingZone: 'Standard',
    });
    assert.equal(std.ratioPerUnit, 1.25);
    assert.equal(std.totalBaysRequired, 19); // ceil(15 * 1.25 = 18.75) = 19

    const pt1 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      bedsOrHabitableRooms: 15,
      parkingZone: 'PT1',
    });
    assert.equal(pt1.ratioPerUnit, 0.75);
    assert.equal(pt1.totalBaysRequired, 12); // ceil(15 * 0.75 = 11.25) = 12

    const pt2 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'BOARDING_HOUSE',
      bedsOrHabitableRooms: 15,
      parkingZone: 'PT2',
    });
    assert.equal(pt2.ratioPerUnit, 0);
    assert.equal(pt2.totalBaysRequired, 0);
    assert.match(pt2.policyReference, /PT2/);

    const instStd = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      bedsOrHabitableRooms: 31,
      parkingZone: 'Standard',
    });
    assert.equal(instStd.ratioPerUnit, 0.5);
    assert.equal(instStd.totalBaysRequired, 16); // ceil(15.5)

    const instPt1 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      bedsOrHabitableRooms: 31,
      parkingZone: 'PT1',
    });
    assert.equal(instPt1.ratioPerUnit, 0.25);
    assert.equal(instPt1.totalBaysRequired, 8); // ceil(7.75)
  });
});

describe('evaluateDhetStudentHousingNorms — fail-closed DHET GN 897 of 2015 checks', () => {
  it('fails closed to INPUTS_REQUIRED when room-area and ablution inputs are blank', () => {
    const empty = evaluateDhetStudentHousingNorms({});
    assert.equal(empty.status, 'INPUTS_REQUIRED');
    assert.equal(empty.assessedCount, 0);
    assert.equal(empty.requiredFixturesPerType, null);
    assert.equal(empty.citation, 'DHET GN 897 of 2015');
    assert.ok(empty.findings.every((f) => f.status === 'INPUTS_REQUIRED'));

    // Partial inputs (only room area, blank ablutions) must not return COMPLIANT
    const roomOnly = evaluateDhetStudentHousingNorms({
      singleRoomAreaSqm: 9,
      doubleRoomAreaSqm: null,
      studentCount: null,
      toilets: null,
      showers: null,
      basins: null,
    });
    assert.equal(roomOnly.status, 'INPUTS_REQUIRED');
    assert.equal(roomOnly.findings.find((f) => f.id === 'single_room_area')?.status, 'PASS');

    // Partial inputs (only ablutions, blank room areas) must not return COMPLIANT
    const ablutionsOnly = evaluateDhetStudentHousingNorms({
      singleRoomAreaSqm: null,
      doubleRoomAreaSqm: null,
      studentCount: 20,
      toilets: 4,
      showers: 4,
      basins: 4,
    });
    assert.equal(ablutionsOnly.status, 'INPUTS_REQUIRED');
  });

  it('returns COMPLIANT when room areas and 1:5 ablution fixture ratios meet DHET GN 897 of 2015', () => {
    const compliant = evaluateDhetStudentHousingNorms({
      singleRoomAreaSqm: 8,
      doubleRoomAreaSqm: 14,
      studentCount: 40,
      toilets: 8,
      showers: 8,
      basins: 8,
    });
    assert.equal(compliant.status, 'COMPLIANT');
    assert.equal(compliant.requiredFixturesPerType, 8);
    assert.equal(compliant.passedCount, 5);
    assert.equal(compliant.failedCount, 0);
    for (const finding of compliant.findings) {
      assert.equal(finding.status, 'PASS');
      assert.ok(finding.detail.includes('DHET GN 897 of 2015'));
    }

    // Single-room-only scheme (doubleRoomAreaSqm omitted) with compliant ablutions
    const singleOnlyScheme = evaluateDhetStudentHousingNorms({
      singleRoomAreaSqm: 9.5,
      studentCount: 21, // ceil(21/5) = 5
      toilets: 5,
      showers: 5,
      basins: 5,
    });
    assert.equal(singleOnlyScheme.status, 'COMPLIANT');
    assert.equal(singleOnlyScheme.requiredFixturesPerType, 5);
    assert.equal(
      singleOnlyScheme.findings.find((f) => f.id === 'double_room_area')?.status,
      'INPUTS_REQUIRED',
    );
  });

  it('returns NON_COMPLIANT with deterministic findings when room areas or ablution ratios fail', () => {
    const nonCompliant = evaluateDhetStudentHousingNorms({
      singleRoomAreaSqm: 7.5,
      doubleRoomAreaSqm: 13,
      studentCount: 21, // requires 5 per fixture
      toilets: 4,
      showers: 5,
      basins: 0,
    });
    assert.equal(nonCompliant.status, 'NON_COMPLIANT');
    assert.equal(nonCompliant.requiredFixturesPerType, 5);
    assert.equal(nonCompliant.failedCount, 4);
    assert.equal(nonCompliant.passedCount, 1);

    assert.equal(nonCompliant.findings.find((f) => f.id === 'single_room_area')?.status, 'FAIL');
    assert.equal(nonCompliant.findings.find((f) => f.id === 'double_room_area')?.status, 'FAIL');
    assert.equal(nonCompliant.findings.find((f) => f.id === 'ablution_toilets')?.status, 'FAIL');
    assert.equal(nonCompliant.findings.find((f) => f.id === 'ablution_showers')?.status, 'PASS');
    assert.equal(nonCompliant.findings.find((f) => f.id === 'ablution_basins')?.status, 'FAIL');
    assert.ok(
      nonCompliant.findings
        .filter((f) => f.status === 'FAIL')
        .every((f) => f.detail.includes('DHET GN 897 of 2015')),
    );
  });
});
