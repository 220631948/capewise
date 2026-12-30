/**
 * ============================================================
 * FILE: src/services/__tests__/suburbStressService.unit.test.ts
 * PURPOSE:
 *   Unit tests for Suburb & Infrastructure Stress 360° statistical guardrails:
 *   - n >= 200 default leaderboard floor
 *   - n < 5 suppression (Hanover Park rule)
 *   - Industrial bulk denominator quarantine
 *   - Live ArcGIS outStatistics parsing and curated baseline fallback
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuburbStressRow,
  filterSuburbStressRows,
  getSuburbStressSnapshot,
  isIndustrialQuarantined,
  resetSuburbStressCache,
} from '../suburbStressService.ts';

describe('suburbStressService statistical guardrails', () => {
  it('suppresses all derived rates and scores when n < 5 (Hanover Park Rule)', () => {
    const row = buildSuburbStressRow({
      suburb: 'Hanover Park Pocket',
      propertyCount: 3,
      gv2022MedianZar: 500_000,
      gv2025MedianZar: 900_000,
      c3OpenCount: 15,
      waterUsageIndex: 120,
      arrearsSharePct: 30,
      provenance: 'curated-baseline',
    });

    assert.equal(row.suppressed, true);
    assert.equal(row.suppressionReason, 'sample_below_5_suppressed');
    assert.equal(row.stressTier, 'SUPPRESSED');
    assert.equal(row.stressScore, null);
    assert.equal(row.gvDeltaPct, null);
    assert.equal(row.c3Per100Properties, null);
    assert.equal(row.arrearsSharePct, null);
  });

  it('quarantines industrial bulk suburbs from residential stress scoring', () => {
    assert.equal(isIndustrialQuarantined('Epping Industrial'), true);
    const row = buildSuburbStressRow({
      suburb: 'EPPING INDUSTRIAL',
      propertyCount: 610,
      gv2022MedianZar: 8_400_000,
      gv2025MedianZar: 9_650_000,
      c3OpenCount: 290,
      waterUsageIndex: 285,
      arrearsSharePct: 5.5,
      provenance: 'curated-baseline',
    });
    assert.equal(row.industrialQuarantined, true);
    assert.equal(row.stressTier, 'QUARANTINED');
    assert.equal(row.stressScore, null);
  });

  it('enforces n >= 200 floor and hides industrial/suppressed rows by default', () => {
    const rows = [
      buildSuburbStressRow({ suburb: 'SMALL SUBURB', propertyCount: 120, gv2022MedianZar: 1_000_000, gv2025MedianZar: 1_100_000, c3OpenCount: 10, waterUsageIndex: 90, arrearsSharePct: 5, provenance: 'curated-baseline' }),
      buildSuburbStressRow({ suburb: 'TINY SUBURB', propertyCount: 2, gv2022MedianZar: 1_000_000, gv2025MedianZar: 1_100_000, c3OpenCount: 1, waterUsageIndex: 90, arrearsSharePct: 5, provenance: 'curated-baseline' }),
      buildSuburbStressRow({ suburb: 'EPPING INDUSTRIAL', propertyCount: 600, gv2022MedianZar: 8_000_000, gv2025MedianZar: 9_000_000, c3OpenCount: 100, waterUsageIndex: 250, arrearsSharePct: 4, provenance: 'curated-baseline' }),
      buildSuburbStressRow({ suburb: 'WOODSTOCK', propertyCount: 4120, gv2022MedianZar: 2_100_000, gv2025MedianZar: 2_480_000, c3OpenCount: 940, waterUsageIndex: 98, arrearsSharePct: 6.4, provenance: 'curated-baseline' }),
    ];

    const defaultSnap = filterSuburbStressRows(rows);
    assert.deepEqual(defaultSnap.rows.map((r) => r.suburb), ['WOODSTOCK']);
    assert.equal(defaultSnap.quarantinedCount, 1);
    assert.equal(defaultSnap.suppressedCount, 1);
    assert.equal(defaultSnap.minSampleFloor, 200);

    const withIndustrial = filterSuburbStressRows(rows, { includeIndustrial: true, includeSuppressed: true, minSample: 0 });
    assert.equal(withIndustrial.rows.length, 4);
  });

  it('falls back cleanly to curated baseline when live ArcGIS outStatistics fails', async () => {
    resetSuburbStressCache();
    const snap = await getSuburbStressSnapshot(
      { includeIndustrial: false },
      {
        fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
      },
    );
    assert.equal(snap.provenance, 'curated-baseline');
    assert.ok(snap.rows.length > 0);
    assert.ok(snap.rows.every((r) => !r.industrialQuarantined));
  });
});
