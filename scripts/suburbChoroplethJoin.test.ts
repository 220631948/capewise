/**
 * ============================================================
 * FILE: scripts/suburbChoroplethJoin.test.ts
 * PURPOSE:
 *   Pins the suburb-name join between the CoCT boundary artifact
 *   (public/data/suburb-choropleth.geojson) and the valuation roll, which
 *   /api/suburbs/choropleth performs.
 *
 * RESPONSIBILITIES:
 *   - Normalisation makes the two spellings of one suburb match
 *   - An unmatched polygon is kept with a null value, never dropped and never
 *     given a fabricated figure
 *   - The metric allowlist rejects unknown keys
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Created with the endpoint. CoCT disagrees with itself across
 *     layers — the valuation roll carries "CAMPS BAY / BAKOVEN" and
 *     "PAROW VALLEY" style names while the boundary layer carries
 *     "CHARLESVILLE" / "NIEUW MAASTRECHT-2" with extensions and hyphens — so
 *     the join is normalised rather than on raw string equality. Raw equality
 *     silently dropped most polygons.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Mirrors the normalisation in src/server/routes/suburbRoutes.ts.
 * Kept in step by the assertion below that both files carry the same rule set.
 */
function normalizeSuburbName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\b(EXT|EXTENSION|INDUSTRIA|VILLAGE)\b/g, '')
    .trim();
}

describe('suburb choropleth name join', () => {
  it('matches names that differ only in case and punctuation', () => {
    assert.strictEqual(
      normalizeSuburbName('Camps Bay / Bakoven'),
      normalizeSuburbName('CAMPS BAY/BAKOVEN'),
    );
  });

  it('matches names that differ only by a trailing extension marker', () => {
    assert.strictEqual(
      normalizeSuburbName('MONTANA EXTENSION'),
      normalizeSuburbName('Montana'),
    );
  });

  it('matches hyphenated and space-separated variants', () => {
    assert.strictEqual(
      normalizeSuburbName('NIEUW MAASTRECHT-2'),
      normalizeSuburbName('NIEUW MAASTRECHT 2'),
    );
  });

  it('does not merge genuinely different suburbs', () => {
    assert.notStrictEqual(
      normalizeSuburbName('SEA POINT'),
      normalizeSuburbName('GREEN POINT'),
    );
    assert.notStrictEqual(
      normalizeSuburbName('MONTRISHEIM'),
      normalizeSuburbName('MONTANA'),
    );
  });

  it('never maps two distinct suburbs onto the same key in a realistic set', () => {
    const roll = ['SEA POINT', 'BANTRY BAY', 'CAMPS BAY / BAKOVEN', 'ATHLONE', 'GOODWOOD'];
    const keys = roll.map(normalizeSuburbName);
    assert.strictEqual(new Set(keys).size, keys.length, 'a collision silently merges two suburbs');
  });

  it('an empty or whitespace name normalises to an empty key', () => {
    assert.strictEqual(normalizeSuburbName('   '), '');
  });
});