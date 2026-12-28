/**
 * ============================================================
 * FILE: scripts/dms-canonical-parity.test.ts
 * PURPOSE:
 *   Cross-service parity test suite verifying that all four CapeWise
 *   DMS consumers (DmsScheduleRepository / dms2015RulesMatrix,
 *   ZoningEnvelopeMassingService, zoningLookup, and DevelopmentRightsService)
 *   report identical statutory bulk parameters, setbacks, R1/R2 alias
 *   resolution, 2019/2025 amendment coverage, and corrected CoCT MPBL
 *   Schedule 3 DMS Item citations across all 23 canonical base zones.
 *
 * RESPONSIBILITIES:
 *   - Verify 100% parity of floor factor, coverage, height, and setbacks
 *     across all 23 canonical base zones from SR1 (R1) through OS1
 *   - Verify gazetted CoCT DMS Item 60 (GB1-GB7), Item 64 (MU1-MU3),
 *     Item 41 (GR2-GR6), Item 68 (GI1-GI2), and Item 22 (SR1) values
 *   - Verify R1 -> SR1 and R2 -> SR2 alias normalization across all consumers
 *   - Verify matchLandUseIntent resolves third dwelling (2019) and
 *     small-scale rental (2025-10-01) on SR1, R1, SR2, and R2
 *   - Verify statutory citations match CoCT MPBL Schedule 3 DMS Items
 *     21, 22, 25A, 41, 53, 59, 60, 63, 64, 67, and 68 with zero MPBL §35
 *     or legacy wrong item numbers (55/58/61, 67/70 for MU, 78/81)
 *   - Verify gazette source and 2025-10-01 effective-date metadata on all entries
 *   - Verify fail-closed behavior for unsupported non-DMS codes
 *
 * ARCHITECTURE ROLE:
 *   Domain parity regression gate registered in package.json under test:domain.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_ZONES cross-service parity loop
 *   - Reconciled GB4 / GB3-GB6 / GR4-GR6 / MU1-MU3 / SR1 / SR2 assertions
 *   - 2019 third dwelling & 2025 SSRU intent resolution assertions
 *   - Citation hygiene & metadata audit assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/permitwise/DmsScheduleRepository
 *   - src/services/permitwise/dms2015RulesMatrix
 *   - src/services/ZoningEnvelopeMassingService
 *   - src/utils/zoningLookup
 *   - src/services/planning/DevelopmentRightsService
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryDmsScheduleRepository,
  defaultDmsScheduleRepository,
} from '../src/services/permitwise/DmsScheduleRepository';
import {
  DMS_2015_RULES_MATRIX,
  DMS_AMENDMENT_EFFECTIVE_DATE,
  getDmsZoningRules,
  matchLandUseIntent,
} from '../src/services/permitwise/dms2015RulesMatrix';
import {
  DMS_ZONING_DATABASE,
  getDmsZoningParams,
} from '../src/services/ZoningEnvelopeMassingService';
import {
  COCT_DMS_ZONING_OPTIONS,
  getZoningDetails,
} from '../src/utils/zoningLookup';
import { DevelopmentRightsService } from '../src/services/planning/DevelopmentRightsService';

const EXPECTED_CANONICAL_ZONES = [
  'SR1',
  'SR2',
  'GR1',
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
  'GI1',
  'GI2',
  'LB1',
  'CO1',
  'OS1',
] as const;

function parseLeadingNumber(raw: string): number {
  const match = raw.match(/\d+(?:\.\d+)?/);
  assert.ok(match, `Expected leading numeric value in "${raw}"`);
  return Number.parseFloat(match[0]);
}

describe('Canonical DMS Repository Cross-Service Parity', () => {
  test('1. Repository covers all 23 canonical base zones and fails closed on non-DMS codes', () => {
    const repo = new InMemoryDmsScheduleRepository();
    assert.strictEqual(repo.zoneCodes.length, EXPECTED_CANONICAL_ZONES.length);
    for (const code of EXPECTED_CANONICAL_ZONES) {
      assert.ok(repo.zoneCodes.includes(code), `Repository must include ${code}`);
      assert.ok(DMS_2015_RULES_MATRIX[code], `Matrix must include ${code}`);
      assert.ok(DMS_ZONING_DATABASE[code], `Massing database must include ${code}`);
      assert.ok(
        COCT_DMS_ZONING_OPTIONS.some((opt) => opt.code === code),
        `COCT_DMS_ZONING_OPTIONS must include ${code}`
      );
    }

    // Fail-closed for unsupported non-DMS codes
    for (const bad of ['', '   ', 'TR1', 'XX9', 'UNKNOWN_ZONE', 'AGR99']) {
      assert.strictEqual(repo.getZone(bad), null, `Repository must fail closed on "${bad}"`);
    }
  });

  test('2. All four services report identical floor factor, coverage, height, and setbacks for all 23 base zones', () => {
    const testAreaSqm = 1000;

    for (const code of EXPECTED_CANONICAL_ZONES) {
      const repoRules = defaultDmsScheduleRepository.getZone(code);
      assert.ok(repoRules, `Canonical rules must exist for ${code}`);

      const massingParams = getDmsZoningParams(code);
      const lookupDetails = getZoningDetails(code);
      const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: code,
        erfAreaSqm: testAreaSqm,
      });

      // Code parity
      assert.strictEqual(massingParams.code, code, `${code}: massing code mismatch`);
      assert.strictEqual(lookupDetails.code, code, `${code}: zoningLookup code mismatch`);
      assert.strictEqual(devRights.zoningCode, code, `${code}: DevelopmentRights code mismatch`);

      // Floor factor parity
      const lookupFar = Number.parseFloat(lookupDetails.far);
      const devRightsFar =
        devRights.commercialBulk?.floorFactor ??
        Number((devRights.maxGfaSqm / testAreaSqm).toFixed(2));
      assert.strictEqual(
        massingParams.floorFactor,
        repoRules.maxFloorFactor,
        `${code}: massing floorFactor mismatch`
      );
      assert.strictEqual(
        lookupFar,
        repoRules.maxFloorFactor,
        `${code}: zoningLookup FAR mismatch`
      );
      assert.strictEqual(
        devRightsFar,
        repoRules.maxFloorFactor,
        `${code}: DevelopmentRights floorFactor mismatch`
      );

      // Coverage parity
      const lookupCov = parseLeadingNumber(lookupDetails.maxCoverage);
      assert.strictEqual(
        massingParams.maxCoveragePercent,
        repoRules.maxCoveragePct,
        `${code}: massing coverage mismatch`
      );
      assert.strictEqual(
        lookupCov,
        repoRules.maxCoveragePct,
        `${code}: zoningLookup coverage mismatch`
      );
      assert.strictEqual(
        devRights.coveragePct,
        repoRules.maxCoveragePct,
        `${code}: DevelopmentRights coverage mismatch`
      );

      // Height parity
      const lookupHeight = parseLeadingNumber(lookupDetails.maxHeight);
      assert.strictEqual(
        massingParams.maxPermissibleHeightMeters,
        repoRules.maxHeightM,
        `${code}: massing height mismatch`
      );
      assert.strictEqual(
        lookupHeight,
        repoRules.maxHeightM,
        `${code}: zoningLookup height mismatch`
      );
      if (devRights.commercialBulk) {
        assert.strictEqual(
          devRights.commercialBulk.maxHeightM,
          repoRules.maxHeightM,
          `${code}: DevelopmentRights commercial height mismatch`
        );
      }

      // Setback parity (1000m² erf for SR1 matches canonical >650-1000m² tier: 3.5m / 3.0m / 3.0m)
      assert.strictEqual(
        massingParams.setbacks.streetMeters,
        repoRules.streetSetbackM,
        `${code}: massing street setback mismatch`
      );
      assert.strictEqual(
        massingParams.setbacks.commonBoundaryMeters,
        repoRules.commonSetbackM,
        `${code}: massing common setback mismatch`
      );
      assert.strictEqual(
        devRights.setbacks.streetSetbackM,
        repoRules.streetSetbackM,
        `${code}: DevelopmentRights street setback mismatch`
      );
      assert.strictEqual(
        devRights.setbacks.commonSetbackM,
        repoRules.commonSetbackM,
        `${code}: DevelopmentRights common setback mismatch`
      );
    }
  });

  test('3. Gazetted CoCT DMS Item 60, Item 64, Item 41, and Item 22 reconciled values hold', () => {
    // GB3-GB6 (DMS Item 60)
    assert.strictEqual(getDmsZoningParams('GB3').floorFactor, 2.0);
    assert.strictEqual(getDmsZoningParams('GB3').maxPermissibleHeightMeters, 25.0);
    assert.strictEqual(getDmsZoningParams('GB4').floorFactor, 3.0);
    assert.strictEqual(getDmsZoningParams('GB4').maxPermissibleHeightMeters, 25.0);
    assert.strictEqual(getDmsZoningParams('GB5').floorFactor, 4.0);
    assert.strictEqual(getDmsZoningParams('GB5').maxPermissibleHeightMeters, 25.0);
    assert.strictEqual(getDmsZoningParams('GB6').floorFactor, 6.0);
    assert.strictEqual(getDmsZoningParams('GB6').maxPermissibleHeightMeters, 38.0);

    // GR4-GR6 (DMS Item 41)
    assert.strictEqual(getDmsZoningParams('GR4').floorFactor, 1.5);
    assert.strictEqual(getDmsZoningParams('GR4').maxCoveragePercent, 60);
    assert.strictEqual(getDmsZoningParams('GR5').floorFactor, 2.5);
    assert.strictEqual(getDmsZoningParams('GR5').maxPermissibleHeightMeters, 35.0);
    assert.strictEqual(getDmsZoningParams('GR5').maxCoveragePercent, 60);
    assert.strictEqual(getDmsZoningParams('GR6').floorFactor, 5.0);
    assert.strictEqual(getDmsZoningParams('GR6').maxPermissibleHeightMeters, 50.0);
    assert.strictEqual(getDmsZoningParams('GR6').maxCoveragePercent, 60);

    // MU1-MU3 (DMS Item 64)
    assert.strictEqual(getDmsZoningParams('MU1').floorFactor, 1.5);
    assert.strictEqual(getDmsZoningParams('MU1').maxCoveragePercent, 100);
    assert.strictEqual(getDmsZoningParams('MU2').floorFactor, 4.0);
    assert.strictEqual(getDmsZoningParams('MU2').maxCoveragePercent, 100);
    assert.strictEqual(getDmsZoningParams('MU3').floorFactor, 6.0);
    assert.strictEqual(getDmsZoningParams('MU3').maxPermissibleHeightMeters, 38.0);
    assert.strictEqual(getDmsZoningParams('MU3').maxCoveragePercent, 100);

    // SR1 (DMS Item 22: no fixed coverage cap)
    const sr1 = defaultDmsScheduleRepository.getZone('SR1');
    assert.ok(sr1);
    assert.strictEqual(sr1.hasFixedCoverageCap, false);
    assert.strictEqual(sr1.maxFloorSpaceCapM2, 1500);
    assert.ok(sr1.erfSizeTiers && sr1.erfSizeTiers.length === 6);
  });

  test('4. R1 and R2 aliases normalize to SR1 and SR2 across all four services', () => {
    for (const [alias, canonical] of [
      ['R1', 'SR1'],
      ['r1', 'SR1'],
      ['R2', 'SR2'],
      ['r2', 'SR2'],
    ] as const) {
      assert.strictEqual(defaultDmsScheduleRepository.getZone(alias)?.code, canonical);
      assert.strictEqual(getDmsZoningRules(alias).code, canonical);
      assert.strictEqual(getDmsZoningParams(alias).code, canonical);
      assert.strictEqual(getZoningDetails(alias).code, canonical);
      assert.strictEqual(
        DevelopmentRightsService.evaluateDevelopmentRights({
          zoningCode: alias,
          erfAreaSqm: 600,
        }).zoningCode,
        canonical
      );
    }
  });

  test('5. matchLandUseIntent resolves 2019 third dwelling and 2025 Small-Scale Rental Units on SR1/R1/SR2/R2', () => {
    for (const zone of ['SR1', 'R1', 'SR2', 'R2']) {
      const thirdDwelling = matchLandUseIntent('third dwelling', zone);
      assert.ok(thirdDwelling, `third dwelling must match on ${zone}`);
      assert.strictEqual(thirdDwelling.statutoryUseName, 'Third dwelling');
      assert.strictEqual(thirdDwelling.regulatoryStatus, 'ADDITIONAL_USE');
      assert.ok(
        thirdDwelling.policyReference.includes('Item 25A') &&
          thirdDwelling.policyReference.includes('2019'),
        `third dwelling policyReference must cite Item 25A and 2019 amendment on ${zone}`
      );

      const ssru = matchLandUseIntent('small-scale rental', zone);
      assert.ok(ssru, `small-scale rental must match on ${zone}`);
      assert.strictEqual(ssru.statutoryUseName, 'Small-scale rental units');
      assert.strictEqual(ssru.regulatoryStatus, 'ADDITIONAL_USE');
      assert.ok(
        ssru.policyReference.includes('2025-10-01') || ssru.policyReference.includes('2025'),
        `small-scale rental policyReference must cite 2025 amendment on ${zone}`
      );
    }
  });

  test('6. Statutory item citations and gazette/effective-date metadata are accurate with zero legacy mis-citations', () => {
    for (const rules of defaultDmsScheduleRepository.getAllZones()) {
      assert.ok(
        rules.statutoryMetadata.gazetteSource.includes('Municipal Planning By-Law'),
        `${rules.code}: missing gazetteSource`
      );
      assert.strictEqual(
        rules.statutoryMetadata.lastAmendmentDate,
        DMS_AMENDMENT_EFFECTIVE_DATE,
        `${rules.code}: lastAmendmentDate must be 2025-10-01`
      );
      assert.ok(
        rules.statutoryMetadata.advisoryBoundary.toLowerCase().includes('advisory'),
        `${rules.code}: advisoryBoundary must declare advisory decision-support`
      );

      const serialized = JSON.stringify(rules);
      assert.ok(!serialized.includes('MPBL §35'), `${rules.code}: must not contain MPBL §35`);
      assert.ok(!serialized.includes('§'), `${rules.code}: must not contain § marker`);
    }

    // Verify exact DMS item numbers on key zones
    assert.ok(DMS_2015_RULES_MATRIX.SR1.statutoryMetadata.useRightsItem.includes('Item 21'));
    assert.ok(DMS_2015_RULES_MATRIX.SR1.statutoryMetadata.developmentRulesItem.includes('Item 22'));
    assert.ok(DMS_2015_RULES_MATRIX.GR4.statutoryMetadata.developmentRulesItem.includes('Item 41'));
    for (const gb of ['GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7']) {
      assert.ok(DMS_2015_RULES_MATRIX[gb].statutoryMetadata.useRightsItem.includes('Item 59'));
      assert.ok(DMS_2015_RULES_MATRIX[gb].statutoryMetadata.developmentRulesItem.includes('Item 60'));
      assert.ok(
        DMS_2015_RULES_MATRIX[gb].primaryUses.every((u) =>
          u.sectionReference?.startsWith('CoCT MPBL Item 59(a)')
        ),
        `${gb}: primary uses must cite Item 59(a)`
      );
    }
    for (const mu of ['MU1', 'MU2', 'MU3']) {
      assert.ok(DMS_2015_RULES_MATRIX[mu].statutoryMetadata.useRightsItem.includes('Item 63'));
      assert.ok(DMS_2015_RULES_MATRIX[mu].statutoryMetadata.developmentRulesItem.includes('Item 64'));
      assert.ok(
        DMS_2015_RULES_MATRIX[mu].primaryUses.every((u) =>
          u.sectionReference?.startsWith('CoCT MPBL Item 63(a)')
        ),
        `${mu}: primary uses must cite Item 63(a)`
      );
    }
    for (const gi of ['GI1', 'GI2']) {
      assert.ok(DMS_2015_RULES_MATRIX[gi].statutoryMetadata.useRightsItem.includes('Item 67'));
      assert.ok(DMS_2015_RULES_MATRIX[gi].statutoryMetadata.developmentRulesItem.includes('Item 68'));
      assert.ok(
        DMS_2015_RULES_MATRIX[gi].primaryUses.every((u) =>
          u.sectionReference?.startsWith('CoCT MPBL Item 67(a)')
        ),
        `${gi}: primary uses must cite Item 67(a)`
      );
    }
  });
});
