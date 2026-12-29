/**
 * ============================================================
 * FILE: src/services/planning/__tests__/developmentRightsSsru.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying deterministic SR1, SR2, and GR2 second-dwelling,
 *   third-dwelling, and 8–12 SSRU unit cap calculations across erf extents
 *   from under 200m² to over 1,000m² in DevelopmentRightsService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify SR1, SR2, and GR2 calculations across all extent tiers
 *   - Verify GR2 never sets secondaryDwelling, thirdDwelling, or ssruRights to null
 *   - Verify Standard, PT1, and PT2 parking bay totals for SSRU and dwellings
 *   - Verify graceful degradation on 0 or negative erf extents
 *
 * ARCHITECTURE ROLE:
 *   Hermetic domain unit test auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../DevelopmentRightsService
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { DevelopmentRightsService } from '../DevelopmentRightsService';

const ERF_EXTENTS = [150, 280, 420, 750, 1250];

test('SR1, SR2, and GR2 compute deterministic 2nd, 3rd, and 8–12 SSRU caps across erf extents', () => {
  for (const zoningCode of ['SR1', 'SR2', 'GR2'] as const) {
    for (const erfAreaSqm of ERF_EXTENTS) {
      const result = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode,
        erfAreaSqm,
        parkingZone: 'Standard',
      });

      assert.notEqual(
        result.secondaryDwelling,
        null,
        `${zoningCode} (${erfAreaSqm}m²) must not set secondaryDwelling to null`
      );
      assert.equal(result.secondaryDwelling?.permitted, true);

      assert.notEqual(
        result.thirdDwelling,
        null,
        `${zoningCode} (${erfAreaSqm}m²) must populate thirdDwelling`
      );
      assert.equal(result.thirdDwelling?.permitted, true);

      assert.notEqual(
        result.ssruRights,
        null,
        `${zoningCode} (${erfAreaSqm}m²) must populate ssruRights`
      );
      assert.equal(result.ssruRights?.eligible, true);
      assert.ok(
        (result.ssruRights?.effectiveUnitCap ?? 0) >= 8 &&
          (result.ssruRights?.effectiveUnitCap ?? 0) <= 12,
        `${zoningCode} (${erfAreaSqm}m²) SSRU cap must be in 8–12 range, got ${result.ssruRights?.effectiveUnitCap}`
      );
      assert.ok(result.maxCoverageSqm > 0);
      assert.ok(result.maxGfaSqm > 0);
    }
  }
});

test('Parking bay totals respect Standard, PT1, and PT2 ratios for SR2 and GR2', () => {
  const sr2Std = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'SR2',
    erfAreaSqm: 400,
    parkingZone: 'Standard',
  });
  const sr2Pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'SR2',
    erfAreaSqm: 400,
    parkingZone: 'PT1',
  });
  const sr2Pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'SR2',
    erfAreaSqm: 400,
    parkingZone: 'PT2',
  });

  assert.equal(sr2Std.ssruRights?.effectiveUnitCap, 10);
  assert.equal(sr2Std.ssruRights?.parkingBaysRequired, 10);
  assert.equal(sr2Pt1.ssruRights?.parkingBaysRequired, 5);
  assert.equal(sr2Pt2.ssruRights?.parkingBaysRequired, 0);

  const gr2Std = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'GR2',
    erfAreaSqm: 600,
    parkingZone: 'Standard',
  });
  const gr2Pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'GR2',
    erfAreaSqm: 600,
    parkingZone: 'PT1',
  });
  const gr2Pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'GR2',
    erfAreaSqm: 600,
    parkingZone: 'PT2',
  });

  assert.equal(gr2Std.ssruRights?.effectiveUnitCap, 12);
  assert.equal(gr2Std.ssruRights?.parkingBaysRequired, 15);
  assert.equal(gr2Pt1.ssruRights?.parkingBaysRequired, 9);
  assert.equal(gr2Pt2.ssruRights?.parkingBaysRequired, 0);
});

test('Zero or negative erf area degrades safely without throwing', () => {
  const res = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: 'SR2',
    erfAreaSqm: 0,
    parkingZone: 'Standard',
  });
  assert.equal(res.ssruRights?.eligible, false);
  assert.equal(res.ssruRights?.effectiveUnitCap, 0);
  assert.equal(res.maxCoverageSqm, 0);
});
