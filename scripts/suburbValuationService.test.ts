/**
 * ============================================================
 * FILE: scripts/suburbValuationService.test.ts
 * PURPOSE:
 *   Unit tests for suburbValuationService.enrichSuburbStats.
 *   The service maps LIVE CoCT open-data valuation-roll rows
 *   (docs/planning/08-DATA-AND-LICENSING-BACKLOG.md; dataset
 *   Valuations_Suburbs_for_2022_and_2025) into SuburbListItem.
 *   It performs NO parcel-level aggregation — the upstream roll
 *   is already suburb-grain.
 *
 * RESPONSIBILITIES:
 *   - Pass through GV2025 median, ZAR/m² from building/land extent ratio
 *   - Null-guard every derived figure (never NaN, never undefined)
 *   - Compute value-change percentage GV2022 → GV2025
 *   - Preserve suburb name and property count
 *   - Carry the CoCT provenance badge on every row
 *   - Return an empty array for empty input
 *
 * DEPENDENCIES:
 *   - ../src/services/suburbValuationService
 *   - ../src/types/suburb (SuburbListItem)
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md.
 *   - 2026-11-27: Rewritten to the live CoCT roll contract. The original suite asserted a
 *     fixture-aggregation contract (parcel medians, 2-parcel minimum, DEMO tagging) that
 *     this service never implemented; it failed 6/8 on import. node:test imports added.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enrichSuburbStats } from '../src/services/suburbValuationService';
import type { SuburbListItem } from '../src/types/suburb';

/** One row of the live CoCT Valuations_Suburbs_for_2022_and_2025 FeatureServer. */
function makeRollRow(overrides: Partial<Record<string, unknown>> = {}): any {
  return {
    OFFICIAL_SUBURB: 'Test Suburb',
    GV2022_VAL: 900000,
    GV2025_VAL: 1000000,
    MED_TOT_BLD_AREA_m2: 400,
    MED_LAND_EXTENT_m2: 500,
    NUM_RES_PROP: 2,
    ...overrides,
  };
}

describe('enrichSuburbStats', () => {
  it('maps a live roll row to SuburbListItem fields', () => {
    const result = enrichSuburbStats([makeRollRow()]);

    assert.strictEqual(result.length, 1);
    const row: SuburbListItem = result[0];
    assert.strictEqual(row.suburb, 'Test Suburb');
    assert.strictEqual(row.medianValueZar, 1000000);
    // R1,000,000 / 500 m² land extent = R2,000 per m²
    assert.strictEqual(row.zarPerSqm, 2000);
    assert.strictEqual(row.propertyCount, 2);
    assert.ok(typeof row.provenanceBadge === 'string' && row.provenanceBadge.length > 0);
  });

  it('computes ZAR/m² from valuation ÷ land extent, not a building-coverage ratio', () => {
    // Regression: the service previously divided median building area by land extent,
    // producing a sub-unity "coverage" number that SuburbTable rendered as `R 1/m²`.
    const result = enrichSuburbStats([
      makeRollRow({
        GV2025_VAL: 2500000,
        MED_LAND_EXTENT_m2: 400,
        MED_TOT_BLD_AREA_m2: 260,
      }),
    ]);

    assert.strictEqual(result[0].zarPerSqm, 6250);
  });

  it('returns null ZAR/m² when the valuation is missing even if extents are present', () => {
    const result = enrichSuburbStats([
      makeRollRow({ GV2025_VAL: null, MED_LAND_EXTENT_m2: 500, MED_TOT_BLD_AREA_m2: 400 }),
    ]);

    assert.strictEqual(result[0].zarPerSqm, null);
  });

  it('computes GV2022 → GV2025 value-change percentage to one decimal', () => {
    const result = enrichSuburbStats([makeRollRow({ GV2022_VAL: 800000, GV2025_VAL: 1000000 })]);

    // (1,000,000 - 800,000) / 800,000 = 25%
    assert.strictEqual(result[0].valueChangePct, 25);
  });

  it('preserves negative value change for suburbs that lost value', () => {
    const result = enrichSuburbStats([makeRollRow({ GV2022_VAL: 1000000, GV2025_VAL: 800000 })]);

    assert.strictEqual(result[0].valueChangePct, -20);
  });

  it('returns null (never NaN) when GV2025 valuation is absent', () => {
    const result = enrichSuburbStats([makeRollRow({ GV2025_VAL: null })]);

    assert.strictEqual(result[0].medianValueZar, null);
  });

  it('returns null ZAR/m² when land extent is zero or missing', () => {
    for (const bad of [0, null, undefined]) {
      const result = enrichSuburbStats([
        makeRollRow({ MED_TOT_BLD_AREA_m2: 400, MED_LAND_EXTENT_m2: bad }),
      ]);
      assert.strictEqual(result[0].zarPerSqm, null);
    }
  });

  it('returns null value change when either valuation year is missing', () => {
    const noPrior = enrichSuburbStats([makeRollRow({ GV2022_VAL: null })]);
    assert.strictEqual(noPrior[0].valueChangePct, null);

    const zeroPrior = enrichSuburbStats([makeRollRow({ GV2022_VAL: 0 })]);
    assert.strictEqual(zeroPrior[0].valueChangePct, null);
  });

  it('defaults property count to 0 when the roll omits it', () => {
    const result = enrichSuburbStats([makeRollRow({ NUM_RES_PROP: undefined })]);

    assert.strictEqual(result[0].propertyCount, 0);
  });

  it('maps every input row independently and in order', () => {
    const result = enrichSuburbStats([
      makeRollRow({ OFFICIAL_SUBURB: 'Suburb X', GV2025_VAL: 1000000 }),
      makeRollRow({ OFFICIAL_SUBURB: 'Suburb Y', GV2025_VAL: 3000000 }),
      makeRollRow({ OFFICIAL_SUBURB: 'Suburb Z', GV2025_VAL: 2000000 }),
    ]);

    assert.deepStrictEqual(
      result.map((r) => [r.suburb, r.medianValueZar]),
      [
        ['Suburb X', 1000000],
        ['Suburb Y', 3000000],
        ['Suburb Z', 2000000],
      ],
    );
  });

  it('returns an empty array for empty input', () => {
    assert.deepStrictEqual(enrichSuburbStats([]), []);
  });

  it('tags every row with the CoCT GV2025 provenance badge', () => {
    const result = enrichSuburbStats([
      makeRollRow({ OFFICIAL_SUBURB: 'A' }),
      makeRollRow({ OFFICIAL_SUBURB: 'B' }),
    ]);

    for (const row of result) {
      assert.match(row.provenanceBadge, /CCT Open Data Portal/);
      assert.match(row.provenanceBadge, /GV2025/);
    }
  });
});