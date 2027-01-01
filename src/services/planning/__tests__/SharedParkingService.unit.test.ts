/**
 * ============================================================
 * FILE: src/services/planning/__tests__/SharedParkingService.unit.test.ts
 * PURPOSE:
 *   Unit tests for deterministic DMS Item 137 unshared parking and
 *   DMS Item 138 shared-parking optimization in SharedParkingService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify DMS Item 138 mixed-use occupancy matrices yield bay savings vs DMS Item 137
 *   - Verify single-use proposals produce 0 bay savings
 *   - Verify fail-closed UNKNOWN_COVERAGE disables PT1/PT2 reductions until manual override
 *   - Verify explicit manual override applies requested PT1/PT2 zone with warning
 *   - Verify PT2 zone returns 0 bays cleanly without NaN
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:all.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SharedParkingService } from '../SharedParkingService';

describe('SharedParkingService', () => {
  test('computes DMS Item 138 weekday/weekend matrices and bay savings for mixed-use developments', () => {
    const result = SharedParkingService.evaluateSharedParking(
      [
        { useType: 'residential', quantity: 50 },
        { useType: 'office', quantity: 2000 },
        { useType: 'retail', quantity: 500 },
      ],
      {
        parkingZoneCoverage: 'LIVE',
        liveParkingZone: 'Standard',
      },
    );

    // Unshared Standard: 50*1.75=88 + 20*4=80 + 5*4=20 = 188 bays
    assert.strictEqual(result.unsharedTotalBays, 188);
    assert.strictEqual(result.weekdayMatrix.length, 6);
    assert.strictEqual(result.weekendMatrix.length, 6);
    assert.ok(result.sharedPeakBays < result.unsharedTotalBays);
    assert.ok(result.baySavings > 0);
    assert.ok(result.baySavingsPct > 0);
    assert.strictEqual(result.citations.dmsItem138.key, 'DMS_ITEM_138_SHARED_PARKING');
    assert.strictEqual(result.citations.dmsItem137.key, 'DMS_ITEM_137_PARKING');
  });

  test('fails closed on UNKNOWN_COVERAGE by disabling PT1/PT2 reductions until explicit manual override', () => {
    const failClosed = SharedParkingService.evaluateSharedParking(
      [{ useType: 'office', quantity: 1000 }],
      {
        parkingZoneCoverage: 'UNKNOWN_COVERAGE',
        liveParkingZone: null,
        manualOverrideEnabled: false,
      },
    );

    assert.strictEqual(failClosed.effectiveParkingZone, 'Standard');
    assert.strictEqual(failClosed.ptReductionDisabled, true);
    assert.strictEqual(failClosed.isManualOverride, false);
    assert.strictEqual(failClosed.unsharedTotalBays, 40);
    assert.ok(failClosed.warnings.some((w) => w.includes('UNKNOWN_COVERAGE')));

    const withOverride = SharedParkingService.evaluateSharedParking(
      [{ useType: 'office', quantity: 1000 }],
      {
        parkingZoneCoverage: 'UNKNOWN_COVERAGE',
        liveParkingZone: null,
        manualOverrideEnabled: true,
        manualParkingZone: 'PT1',
      },
    );

    assert.strictEqual(withOverride.effectiveParkingZone, 'PT1');
    assert.strictEqual(withOverride.isManualOverride, true);
    assert.strictEqual(withOverride.ptReductionDisabled, false);
    assert.strictEqual(withOverride.unsharedTotalBays, 25);
    assert.ok(withOverride.warnings.some((w) => w.includes('Manual parking zone override')));
  });

  test('handles live PT2 zero-parking zone cleanly without NaN', () => {
    const pt2 = SharedParkingService.evaluateSharedParking(
      [
        { useType: 'residential', quantity: 40 },
        { useType: 'retail', quantity: 600 },
      ],
      {
        parkingZoneCoverage: 'LIVE',
        liveParkingZone: 'PT2',
      },
    );

    assert.strictEqual(pt2.effectiveParkingZone, 'PT2');
    assert.strictEqual(pt2.unsharedTotalBays, 0);
    assert.strictEqual(pt2.sharedPeakBays, 0);
    assert.strictEqual(pt2.baySavings, 0);
    assert.strictEqual(pt2.baySavingsPct, 0);
    assert.ok(!Number.isNaN(pt2.baySavingsPct));
  });

  test('single-use proposal has zero shared-parking bay savings', () => {
    const single = SharedParkingService.evaluateSharedParking(
      [{ useType: 'office', quantity: 1000 }],
      {
        parkingZoneCoverage: 'LIVE',
        liveParkingZone: 'Standard',
      },
    );
    assert.strictEqual(single.unsharedTotalBays, 40);
    assert.strictEqual(single.sharedPeakBays, 40);
    assert.strictEqual(single.baySavings, 0);
    assert.strictEqual(single.baySavingsPct, 0);
  });
});
