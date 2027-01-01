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

  it('permits Boarding house as Primary Right in GR3, GR5, GR6, GB1, GB2, and LB1', () => {
    for (const zone of ['GR3', 'GR5', 'GR6', 'GB1', 'GB2', 'LB1']) {
      const result = evaluatePbsaCompliance({
        zoningCode: zone,
        bedsOrHabitableRooms: 20,
        requestedUse: 'Auto',
        parkingZone: 'Standard',
      });
      assert.equal(result.status, 'PERMITTED_PRIMARY', `Expected ${zone} to permit Boarding house as primary`);
      assert.equal(result.applicableUseCategory, 'Boarding house');
      assert.equal(result.boardingHouseRight, 'PRIMARY');
      assert.ok(result.parking !== null);
      assert.equal(result.parking.totalBaysRequired, 25); // 20 * 1.25 = 25
    }
  });

  it('requires Section 42(i) Consent Use for Institution in SR1, GR2, and GR4', () => {
    for (const zone of ['SR1', 'GR2', 'GR4']) {
      const result = evaluatePbsaCompliance({
        zoningCode: zone,
        bedsOrHabitableRooms: 16,
        requestedUse: 'Auto',
        parkingZone: 'PT1',
      });
      assert.equal(result.status, 'CONSENT_USE_REQUIRED', `Expected ${zone} to require consent use`);
      assert.equal(result.applicableUseCategory, 'Institution');
      assert.equal(result.institutionRight, 'CONSENT');
      assert.match(result.requiredApplication, /Consent Use/i);
      assert.ok(result.parking !== null);
      assert.equal(result.parking.totalBaysRequired, 4); // 16 * 0.25 = 4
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
  it('computes Standard, PT1, and PT2 Boarding house bays accurately', () => {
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
  });

  it('computes Standard, PT1, and PT2 Institution bays accurately', () => {
    const std = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      bedsOrHabitableRooms: 31,
      parkingZone: 'Standard',
    });
    assert.equal(std.ratioPerUnit, 0.5);
    assert.equal(std.totalBaysRequired, 16); // ceil(15.5)

    const pt1 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      bedsOrHabitableRooms: 31,
      parkingZone: 'PT1',
    });
    assert.equal(pt1.ratioPerUnit, 0.25);
    assert.equal(pt1.totalBaysRequired, 8); // ceil(7.75)

    const pt2 = DevelopmentRightsService.calculatePbsaParking({
      useCategory: 'INSTITUTION',
      bedsOrHabitableRooms: 31,
      parkingZone: 'PT2',
    });
    assert.equal(pt2.totalBaysRequired, 0);
  });
});
