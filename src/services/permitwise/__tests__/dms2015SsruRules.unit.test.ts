/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/dms2015SsruRules.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying SR1, SR2, and GR2 setbacks, parkingRules schedules,
 *   third-dwelling rules, 8–12 unit SSRU rules, and SSRU INTENT_MAPPINGS
 *   in dms2015RulesMatrix.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify SR2 and GR2 define explicit setbacks and parkingRules
 *   - Verify SR1, SR2, and GR2 include Third dwelling and Small-scale rental units
 *   - Verify ssruRules 8–12 unit range and zero-common-boundary metadata
 *   - Verify natural language SSRU & third-dwelling intent resolution
 *
 * ARCHITECTURE ROLE:
 *   Hermetic domain unit test auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../dms2015RulesMatrix
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
  matchLandUseIntent,
  resolveStatutoryUseName,
} from '../dms2015RulesMatrix';

test('SR2 and GR2 define explicit setbacks and parkingRules schedules', () => {
  const sr2 = DMS_2015_RULES_MATRIX.SR2;
  assert.ok(sr2, 'SR2 exists in DMS_2015_RULES_MATRIX');
  assert.equal(sr2.streetSetbackM, 1.0);
  assert.equal(sr2.commonSetbackM, 0.0);
  assert.deepEqual(sr2.parkingRules, { standardRatio: 1.0, pt1Ratio: 0.5, pt2Ratio: 0.0 });

  const gr2 = DMS_2015_RULES_MATRIX.GR2;
  assert.ok(gr2, 'GR2 exists in DMS_2015_RULES_MATRIX');
  assert.equal(gr2.streetSetbackM, 4.5);
  assert.equal(gr2.commonSetbackM, 3.0);
  assert.deepEqual(gr2.parkingRules, { standardRatio: 1.25, pt1Ratio: 0.75, pt2Ratio: 0.0 });
});

test('SR1, SR2, and GR2 define third-dwelling and 8 to 12 unit SSRU rules', () => {
  for (const code of ['SR1', 'SR2', 'GR2'] as const) {
    const rules = getDmsZoningRules(code);
    assert.ok(rules.ssruRules?.eligible, `${code} must be SSRU eligible`);
    assert.equal(rules.ssruRules?.minUnits, 8, `${code} SSRU minUnits is 8`);
    assert.equal(rules.ssruRules?.maxUnits, 12, `${code} SSRU maxUnits is 12`);
    assert.equal(rules.ssruRules?.zeroCommonBoundaryPermitted, true);

    const hasThirdDwelling = rules.additionalUses.some((u) => u.useName === 'Third dwelling');
    assert.equal(hasThirdDwelling, true, `${code} must define Third dwelling`);

    const hasSsru = rules.additionalUses.some((u) => u.useName === 'Small-scale rental units');
    assert.equal(hasSsru, true, `${code} must define Small-scale rental units`);
  }
});

test('INTENT_MAPPINGS resolves SSRU and third-dwelling natural language queries', () => {
  assert.equal(resolveStatutoryUseName('ssru'), 'Small-scale rental units');
  assert.equal(resolveStatutoryUseName('small-scale rental'), 'Small-scale rental units');
  assert.equal(resolveStatutoryUseName('micro-developer'), 'Small-scale rental units');
  assert.equal(resolveStatutoryUseName('backyard rental'), 'Small-scale rental units');
  assert.equal(resolveStatutoryUseName('third dwelling'), 'Third dwelling');
  assert.equal(resolveStatutoryUseName('3rd dwelling'), 'Third dwelling');

  const matchSr2 = matchLandUseIntent('small-scale rental', 'SR2');
  assert.ok(matchSr2);
  assert.equal(matchSr2.statutoryUseName, 'Small-scale rental units');
  assert.equal(matchSr2.regulatoryStatus, 'ADDITIONAL_USE');

  const matchGr2 = matchLandUseIntent('third dwelling', 'GR2');
  assert.ok(matchGr2);
  assert.equal(matchGr2.statutoryUseName, 'Third dwelling');
  assert.equal(matchGr2.regulatoryStatus, 'ADDITIONAL_USE');
});
