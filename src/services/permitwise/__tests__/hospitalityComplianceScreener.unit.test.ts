/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/hospitalityComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for deterministic hospitality compliance screening,
 *   DMS Table 13 retail/restaurant parking parity with OpportunityScoringService,
 *   compliance flag invariants, and /hospitality-screener URL helpers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHospitalityParking,
  screenHospitalityCompliance,
  type HospitalityParkingZone,
  type Table13CommercialUse,
} from '@/services/permitwise/hospitalityComplianceScreener';
import { OpportunityScoringService } from '@/services/permitwise/OpportunityScoringService';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { STATUTORY_DISCLAIMER } from '@/services/permitwise/dms2015RulesMatrix';
import {
  buildHospitalityScreenerPath,
  parseHospitalityGfa,
  parseHospitalityParkingZone,
  parseHospitalityUse,
  parseHospitalityZone,
} from '@/utils/hospitalityScreenerUrl';

describe('hospitalityComplianceScreener', () => {
  it('matches OpportunityScoringService DMS Table 13 parking ratios for retail and restaurant across STANDARD, PT1, and PT2', () => {
    const uses: Table13CommercialUse[] = ['retail', 'restaurant'];
    const zones: HospitalityParkingZone[] = ['STANDARD', 'PT1', 'PT2'];
    const gfaSamples = [75, 100, 180, 200, 350, 1000];

    for (const use of uses) {
      for (const parkingZone of zones) {
        for (const gfa of gfaSamples) {
          const screenerParking = computeHospitalityParking(use, gfa, parkingZone);
          const canonical = OpportunityScoringService.calculateDmsParkingRequirement(
            use,
            500,
            gfa,
            parkingZone
          );

          assert.strictEqual(
            screenerParking.standardBayRequirement,
            canonical.standardBayRequirement,
            `Standard bays mismatch for ${use} ${gfa}m2 ${parkingZone}`
          );
          assert.strictEqual(
            screenerParking.effectiveBayRequirement,
            canonical.effectiveBayRequirement,
            `Effective bays mismatch for ${use} ${gfa}m2 ${parkingZone}`
          );
          assert.strictEqual(
            screenerParking.reliefFactor,
            canonical.reliefFactor,
            `Relief factor mismatch for ${use} ${gfa}m2 ${parkingZone}`
          );
        }
      }
    }
  });

  it('classifies GB1 restaurant as PRIMARY_RIGHT, LB1 restaurant as CONSENT_REQUIRED, and SR1 restaurant as REZONING_REQUIRED', () => {
    const gb1 = screenHospitalityCompliance({
      zoneCode: 'GB1',
      usePreset: 'restaurant',
      gfaSqm: 200,
      parkingZone: 'STANDARD',
    });
    assert.strictEqual(gb1.pathway, 'PRIMARY_RIGHT');
    assert.strictEqual(gb1.parking.effectiveBayRequirement, 8);
    assert.strictEqual(gb1.disclaimer, STATUTORY_DISCLAIMER);
    assert.ok(!gb1.statutoryCitation.includes('§'));

    const lb1 = screenHospitalityCompliance({
      zoneCode: 'LB1',
      usePreset: 'restaurant',
      gfaSqm: 200,
      parkingZone: 'PT1',
    });
    assert.strictEqual(lb1.pathway, 'CONSENT_REQUIRED');
    assert.strictEqual(lb1.parking.effectiveBayRequirement, 4);
    assert.ok(lb1.applicationType?.includes('Section 42(i)'));

    const sr1 = screenHospitalityCompliance({
      zoneCode: 'SR1',
      usePreset: 'restaurant',
      gfaSqm: 150,
      parkingZone: 'PT2',
    });
    assert.strictEqual(sr1.pathway, 'REZONING_REQUIRED');
    assert.strictEqual(sr1.parking.effectiveBayRequirement, 0);
    assert.ok(sr1.applicationType?.includes('Section 42(a)'));
  });

  it('surfaces liquor 500m sensitive-use and fire compliance prompts and preserves false compliance flags', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const res = screenHospitalityCompliance({
      zoneCode: 'MU2',
      usePreset: 'liquor_hospitality',
      gfaSqm: 250,
      parkingZone: 'STANDARD',
    });

    assert.strictEqual(res.pathway, 'PRIMARY_RIGHT');
    assert.strictEqual(res.commercialClearanceApproved, false);
    assert.strictEqual(res.popiaWarrantyCleared, false);
    assert.ok(res.compliancePrompts.some((p) => p.id === 'liquor-licensing'));
    assert.ok(res.compliancePrompts.some((p) => p.id === 'fire-safety'));
    assert.ok(
      res.conditions.some((c) =>
        c.includes('Traffic impact, liquor/business licensing, and fire compliance apply')
      )
    );
  });

  it('parses and builds non-PII /hospitality-screener shareable URL query parameters safely', () => {
    assert.strictEqual(parseHospitalityUse('liquor_hospitality'), 'liquor_hospitality');
    assert.strictEqual(parseHospitalityUse('invalid'), undefined);
    assert.strictEqual(parseHospitalityZone('gb1 — local commercial'), 'GB1');
    assert.strictEqual(parseHospitalityGfa('250'), 250);
    assert.strictEqual(parseHospitalityGfa('5'), undefined);
    assert.strictEqual(parseHospitalityParkingZone('pt1'), 'PT1');

    const path = buildHospitalityScreenerPath({
      use: 'liquor_hospitality',
      zone: 'GB2',
      gfa: 300,
      parking: 'PT1',
      erf: '1234',
      suburb: 'Sea Point',
    });
    assert.strictEqual(
      path,
      '/hospitality-screener?use=liquor_hospitality&zone=GB2&gfa=300&parking=PT1&erf=1234&suburb=Sea+Point'
    );
  });
});
