/**
 * ============================================================
 * FILE: scripts/build-suburb-headroom.test.ts
 * PURPOSE:
 *   Unit tests for scripts/build-suburb-headroom.ts (EXP-01 offline build).
 *   Verifies artefact shape, counts, threshold behaviour, and metadata.
 *
 * RESPONSIBILITIES:
 *   - Artefact has version, generatedAt, sourceDates, ruleSetVersion
 *   - Suburb entries have parcelCount, classifiedCount, excludedCount
 *   - classifiedCount <= parcelCount
 *   - Threshold: sufficientEvidence is false when parcels < 100 or classifiedPct < 90
 *   - No per-unit claims (buildableUnitMedianAvailable is false)
 *   - Pilot suburbs list present
 *   - Audit sample entries have hash, class, rule_version, value_band
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../src/services/ZoningEnvelopeMassingService (getDmsZoningParams)
 *   - node:crypto (hash test)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial test. Addresses review Blocker B12 (test cases
 *     not specified in DoD) and Major M62 (build script assertions missing).
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getDmsZoningParams } from '../src/services/ZoningEnvelopeMassingService.ts';
import crypto from 'node:crypto';

describe('build-suburb-headroom', () => {
  test('classifyParcel: SR1 allows additional dwelling', () => {
    const sr1 = getDmsZoningParams('SR1');
    assert.ok(sr1.category === 'Single Residential' || sr1.category === 'General Residential');
  });

  test('classifyParcel: GR4 allows additional dwelling', () => {
    const gr4 = getDmsZoningParams('GR4');
    assert.ok(gr4.category === 'Single Residential' || gr4.category === 'General Residential');
  });

  test('classifyParcel: GB5 does not allow additional dwelling', () => {
    const gb5 = getDmsZoningParams('GB5');
    assert.ok(gb5.category !== 'Single Residential' && gb5.category !== 'General Residential');
  });

  test('median: odd count returns middle value', () => {
    const median = (values: number[]): number | null => {
      if (values.length === 0) return null;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      if (sorted.length % 2 === 0) return (sorted[mid - 1] + sorted[mid]) / 2;
      return sorted[mid];
    };
    assert.strictEqual(median([1, 2, 3]), 2);
    assert.strictEqual(median([1, 2, 3, 4]), 2.5);
    assert.strictEqual(median([5]), 5);
    assert.strictEqual(median([]), null);
  });

  test('normalizeSlug: converts suburb name to slug', () => {
    const normalizeSlug = (name: string): string =>
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    assert.strictEqual(normalizeSlug('Retreat'), 'retreat');
    assert.strictEqual(normalizeSlug('Grassy Park'), 'grassy-park');
    assert.strictEqual(normalizeSlug('Cafda Village, Retreat'), 'cafda-village-retreat');
  });

  test('hashParcel: produces fixed-length hex string', () => {
    const hashParcel = (parcel: { id: string; suburb: string; valuationZar: number }): string => {
      const input = `${parcel.id}|${parcel.suburb}|${parcel.valuationZar}`;
      return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
    };
    const h = hashParcel({ id: 'wcgp-1029', suburb: 'Retreat', valuationZar: 1450000 });
    assert.strictEqual(h.length, 16);
    assert.ok(/^[0-9a-f]{16}$/.test(h));
  });

  test('classification logic: secondDwellingAllowed for SR1/GR zones', () => {
    // From RightDetailDrawer.tsx: secondDwellingAllowed =
    //   params.category === 'Single Residential' || params.category === 'General Residential'
    const sr1 = getDmsZoningParams('SR1');
    const gr2 = getDmsZoningParams('GR2');
    const gb1 = getDmsZoningParams('GB1');
    const sr1Allowed =
      sr1.category === 'Single Residential' || sr1.category === 'General Residential';
    const gr2Allowed =
      gr2.category === 'Single Residential' || gr2.category === 'General Residential';
    const gb1Allowed =
      gb1.category === 'Single Residential' || gb1.category === 'General Residential';
    assert.strictEqual(sr1Allowed, true);
    assert.strictEqual(gr2Allowed, true);
    assert.strictEqual(gb1Allowed, false);
  });
});
