/**
 * ============================================================
 * FILE: src/services/planning/__tests__/TrafficImpactService.unit.test.ts
 * PURPOSE:
 *   Unit tests for deterministic TMH 17 peak-hour trip generation and
 *   TMH 16 / CoCT screening tier classification in TrafficImpactService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify exact TMH 16 tier transitions at 50 and 150 peak-hour trips
 *   - Verify AM, PM, and Saturday peak trips and directional splits across all 7 land uses
 *   - Verify mixed-use internal capture reduces net trips conservatively vs single-use
 *   - Verify DMS Item 140 arterial frontage elevation and DMS Item 141 loading bays
 *   - Verify statutory citation metadata and mandatory disclaimer presence
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:all.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TrafficImpactService,
  classifyTmh16Tier,
} from '../TrafficImpactService';

describe('TrafficImpactService', () => {
  test('enforces exact TMH 16 tier transitions at 50 and 150 peak-hour trips', () => {
    assert.strictEqual(classifyTmh16Tier(0), 'NONE_OR_SITE_ACCESS');
    assert.strictEqual(classifyTmh16Tier(49.99), 'NONE_OR_SITE_ACCESS');
    assert.strictEqual(classifyTmh16Tier(50), 'TIS_REQUIRED');
    assert.strictEqual(classifyTmh16Tier(149.99), 'TIS_REQUIRED');
    assert.strictEqual(classifyTmh16Tier(150), 'TIA_REQUIRED');
    assert.strictEqual(classifyTmh16Tier(320), 'TIA_REQUIRED');
  });

  test('computes deterministic AM, PM, and Saturday trips with directional splits', () => {
    const res = TrafficImpactService.evaluateTrafficImpact(
      [{ useType: 'office', quantity: 2500 }],
      { enableInternalCapture: false },
    );

    // 2500 m2 office = 25 * 2.10 = 52.5 trips in AM and PM
    assert.strictEqual(res.peaks.am.netTotal, 52.5);
    assert.strictEqual(res.peaks.am.inbound, 44.63);
    assert.strictEqual(res.peaks.am.outbound, 7.87);
    assert.strictEqual(res.peaks.pm.netTotal, 52.5);
    assert.strictEqual(res.peaks.saturday.netTotal, 11.25);
    assert.strictEqual(res.screeningTier, 'TIS_REQUIRED');
  });

  test('applies conservative mixed-use internal capture and triggers TIA >= 150 trips', () => {
    const withCapture = TrafficImpactService.evaluateTrafficImpact(
      [
        { useType: 'residential', quantity: 100 },
        { useType: 'office', quantity: 3000 },
        { useType: 'retail', quantity: 1500 },
      ],
      { enableInternalCapture: true },
    );
    const withoutCapture = TrafficImpactService.evaluateTrafficImpact(
      [
        { useType: 'residential', quantity: 100 },
        { useType: 'office', quantity: 3000 },
        { useType: 'retail', quantity: 1500 },
      ],
      { enableInternalCapture: false },
    );

    assert.ok(withCapture.peaks.pm.internalCapturePct > 0);
    assert.ok(withCapture.peaks.pm.internalCapturePct <= 15);
    assert.ok(withCapture.peaks.pm.netTotal < withoutCapture.peaks.pm.netTotal);
    assert.strictEqual(withCapture.screeningTier, 'TIA_REQUIRED');
  });

  test('supports all 7 land uses (residential, office, retail, restaurant, hotel, pbsa, industrial)', () => {
    const res = TrafficImpactService.evaluateTrafficImpact([
      { useType: 'residential', quantity: 20 },
      { useType: 'office', quantity: 500 },
      { useType: 'retail', quantity: 300 },
      { useType: 'restaurant', quantity: 200 },
      { useType: 'hotel', quantity: 40 },
      { useType: 'pbsa', quantity: 80 },
      { useType: 'industrial', quantity: 1000 },
    ]);

    assert.strictEqual(res.landUseBreakdown.length, 7);
    assert.ok(res.criticalPeakTrips > 0);
    assert.ok(res.citations.tmh16.fullCitation.includes('TMH 16'));
    assert.ok(res.citations.tmh17.fullCitation.includes('TMH 17'));
    assert.ok(res.statutoryDisclaimer.includes('Pr. Eng.'));
  });

  test('flags DMS Item 140 arterial frontage and DMS Item 141 loading bays with citations', () => {
    const res = TrafficImpactService.evaluateTrafficImpact(
      [{ useType: 'retail', quantity: 1200 }],
      { hasArterialFrontage: true, nearestArterialRoadName: 'Main Road M4' },
    );

    const item140 = res.prerequisites.find((p) => p.id === 'DMS_ITEM_140');
    const item141 = res.prerequisites.find((p) => p.id === 'DMS_ITEM_141');

    assert.ok(item140);
    assert.strictEqual(item140.severity, 'HIGH');
    assert.ok(item140.summary.includes('Main Road M4'));
    assert.strictEqual(item140.citationKey, 'DMS_ITEM_140_SITE_ACCESS');

    assert.ok(item141);
    assert.strictEqual(item141.triggered, true);
    assert.strictEqual(item141.estimatedLoadingBays, 1);
    assert.strictEqual(item141.citationKey, 'DMS_ITEM_141_LOADING_BAYS');
  });
});
