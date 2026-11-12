/**
 * ============================================================
 * FILE: scripts/suburbValuationService.test.ts
 * PURPOSE:
 *   Unit tests for suburbValuationService.enrichSuburbStats.
 *
 * RESPONSIBILITIES:
 *   - Pin the value-density formula (median value ÷ median land extent)
   - Pin the GV2022→GV2025 change rounding and sign handling
   - Pin null/zero guards and blank-name filtering
 *
 * ARCHITECTURE ROLE:
 *   Guards the one piece of arithmetic behind EXP-01. A silent change here
 *   would misstate every R/m² value on a public page.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../src/services/suburbValuationService
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Rewritten for the node:test runner (the previous file used
 *     jest globals that nothing installed) and corrected to assert the real
 *     GV2025_VAL / MED_LAND_EXTENT_m2 contract.
 *   - 2026-11-12: Updated for GV2022_VAL as the approved primary valuation
 *     source per CLAUDE.md.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enrichSuburbStats, type CoctSuburbValuationRow } from '../src/services/suburbValuationService.ts';

const KALK_BAY: CoctSuburbValuationRow = {
  OFFICIAL_SUBURB: 'KALK BAY',
  NUM_RES_PROP: 250,
  MED_LAND_EXTENT_m2: 453.5,
  GV2022_VAL: 6050000,
  GV2025_VAL: 8250000,
};

test('computes value density as median value divided by median land extent', () => {
  const [row] = enrichSuburbStats([KALK_BAY]);
  assert.equal(row.medianValueZar, 6050000);
  assert.equal(row.zarPerSqm, Math.round(6050000 / 453.5));
  assert.equal(row.zarPerSqm, 13341);
  assert.equal(row.propertyCount, 250);
  assert.equal(row.suburb, 'KALK BAY');
  assert.match(row.provenanceBadge, /GV2022/);
});

test('computes the 2022 to 2025 change in percent with one decimal', () => {
  const [row] = enrichSuburbStats([KALK_BAY]);
  // (8_250_000 - 6_050_000) / 6_050_000 = 36.36% -> 36.4
  assert.equal(row.valueChangePct, 36.4);
});

test('keeps negative movements signed', () => {
  const [row] = enrichSuburbStats([
    { OFFICIAL_SUBURB: 'DECLINE', NUM_RES_PROP: 10, MED_LAND_EXTENT_m2: 200, GV2022_VAL: 1000000, GV2025_VAL: 900000 },
  ]);
  assert.equal(row.valueChangePct, -10);
});

test('returns null metrics instead of Infinity or NaN when inputs are missing', () => {
  const [noExtent] = enrichSuburbStats([
    { OFFICIAL_SUBURB: 'NO EXTENT', NUM_RES_PROP: 5, MED_LAND_EXTENT_m2: 0, GV2025_VAL: 1000000, GV2022_VAL: 900000 },
  ]);
  assert.equal(noExtent.zarPerSqm, null);

  const [noValuation] = enrichSuburbStats([
    { OFFICIAL_SUBURB: 'NO VALUE', NUM_RES_PROP: 5, MED_LAND_EXTENT_m2: 300, GV2025_VAL: null, GV2022_VAL: 900000 },
  ]);
  assert.equal(noValuation.medianValueZar, 900000);
  assert.equal(noValuation.zarPerSqm, Math.round(900000 / 300));
  assert.equal(noValuation.valueChangePct, null);

  const [noPrior] = enrichSuburbStats([
    { OFFICIAL_SUBURB: 'NO PRIOR', NUM_RES_PROP: 5, MED_LAND_EXTENT_m2: 300, GV2025_VAL: 500000, GV2022_VAL: 0 },
  ]);
  assert.equal(noPrior.valueChangePct, null);
});

test('drops rows with a blank suburb name', () => {
  const rows = enrichSuburbStats([
    { OFFICIAL_SUBURB: '   ', NUM_RES_PROP: 1, MED_LAND_EXTENT_m2: 100, GV2025_VAL: 1, GV2022_VAL: 1 },
    KALK_BAY,
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].suburb, 'KALK BAY');
});
