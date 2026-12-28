/**
 * ============================================================
 * FILE: scripts/suburbChoroplethJoin.test.ts
 * PURPOSE:
 *   Pins the suburb-name join between the CoCT boundary artifact
 *   (public/data/suburb-choropleth.geojson) and the valuation roll, which
 *   /api/suburbs/choropleth performs.
 *
 * RESPONSIBILITIES:
 *   - Normalisation makes the two spellings of one suburb match without stripping
 *     EXT, EXTENSION, INDUSTRIA, or VILLAGE
 *   - All 11 previously colliding Cape Town suburb pairs map to distinct keys
 *   - All polygons in public/data/suburb-choropleth.geojson have numeric suburbKey
 *     values and zero normalized name collisions
 *   - Primary suburbKey join and collision-safe normalized name fallback never
 *     overwrite colliding rows or relabel unmatched polygons
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../src/server/routes/suburbRoutes.ts (normalizeSuburbName, joinChoroplethFeatures)
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Created with the endpoint. CoCT disagrees with itself across
 *     layers — the valuation roll carries "CAMPS BAY / BAKOVEN" and
 *     "PAROW VALLEY" style names while the boundary layer carries
 *     "CHARLESVILLE" / "NIEUW MAASTRECHT-2" with extensions and hyphens — so
 *     the join is normalised rather than on raw string equality. Raw equality
 *     silently dropped most polygons.
 *   - 2026-12-28: Imported normalizeSuburbName and joinChoroplethFeatures directly
 *     from src/server/routes/suburbRoutes.ts, removed the MONTANA EXTENSION === Montana
 *     assertion, added real GeoJSON zero-collision + suburbKey coverage checks, and
 *     added primary suburbKey + collision-safe fallback join tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  joinChoroplethFeatures,
  normalizeSuburbName,
} from '../src/server/routes/suburbRoutes.ts';
import type { SuburbListItem } from '../src/types/suburb.ts';

const REPO_ROOT = resolve(new URL(import.meta.url).pathname, '..', '..');
const GEOJSON_PATH = resolve(REPO_ROOT, 'public/data/suburb-choropleth.geojson');

const PREVIOUSLY_COLLIDING_PAIRS: ReadonlyArray<[string, string]> = [
  ['BELLVILLE SOUTH', 'BELLVILLE SOUTH INDUSTRIA'],
  ['BROADLANDS', 'BROADLANDS VILLAGE'],
  ['EERSTERIVIER', 'EERSTERIVIER INDUSTRIA'],
  ['ELSIES RIVER', 'ELSIES RIVER INDUSTRIA'],
  ['GORDONS BAY', 'GORDONS BAY VILLAGE'],
  ['KRAAIFONTEIN', 'KRAAIFONTEIN INDUSTRIA'],
  ['MACASSAR', 'MACASSAR VILLAGE'],
  ['MONTANA', 'MONTANA EXTENSION'],
  ['PAROW', 'PAROW INDUSTRIA'],
  ['STIKLAND', 'STIKLAND INDUSTRIA'],
  ['STRAND', 'STRAND INDUSTRIA'],
];

const PROVENANCE_BADGE = 'CCT Open Data Portal — municipal valuation roll GV2025';

function makeRow(overrides: Partial<SuburbListItem> & { suburb: string }): SuburbListItem {
  return {
    suburbKey: null,
    medianValueZar: 1_500_000,
    zarPerSqm: 3_000,
    propertyCount: 100,
    valueChangePct: 12.5,
    provenanceBadge: PROVENANCE_BADGE,
    ...overrides,
  };
}

describe('suburb choropleth name join', () => {
  it('matches names that differ only in case and punctuation', () => {
    assert.strictEqual(
      normalizeSuburbName('Camps Bay / Bakoven'),
      normalizeSuburbName('CAMPS BAY/BAKOVEN'),
    );
  });

  it('keeps all 11 previously colliding suburb pairs distinct', () => {
    for (const [base, variant] of PREVIOUSLY_COLLIDING_PAIRS) {
      assert.notStrictEqual(
        normalizeSuburbName(base),
        normalizeSuburbName(variant),
        `${base} must not collide with ${variant}`,
      );
    }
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

  it('has zero normalized name collisions and valid numeric suburbKey on every polygon in public/data/suburb-choropleth.geojson', () => {
    const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8')) as {
      features: Array<{ properties: { suburb: string; suburbKey: unknown } }>;
    };

    assert.ok(
      geojson.features.length >= 778,
      `expected at least 778 suburb polygons, got ${geojson.features.length}`,
    );

    const seenKeys = new Map<string, string>();
    const collisions: Array<[string, string]> = [];
    const missingSuburbKey: string[] = [];

    for (const feature of geojson.features) {
      const name = feature.properties?.suburb;
      const key = feature.properties?.suburbKey;
      if (typeof key !== 'number' || !Number.isFinite(key)) {
        missingSuburbKey.push(String(name));
      }
      const normalized = normalizeSuburbName(String(name ?? ''));
      const existing = seenKeys.get(normalized);
      if (existing) {
        collisions.push([existing, name]);
      } else {
        seenKeys.set(normalized, name);
      }
    }

    assert.deepStrictEqual(missingSuburbKey, [], 'every GeoJSON polygon must carry a numeric suburbKey');
    assert.deepStrictEqual(collisions, [], 'no two polygons in suburb-choropleth.geojson may normalize to the same key');
  });

  it('an empty or whitespace name normalises to an empty key', () => {
    assert.strictEqual(normalizeSuburbName('   '), '');
  });

  it('joins by suburbKey first and falls back to collision-safe normalized name without relabeling unmatched polygons', () => {
    const polygon = { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.41, -33.9], [18.41, -33.91], [18.4, -33.91], [18.4, -33.9]]] };
    const artifactFeatures = [
      { properties: { suburb: 'PAROW', suburbKey: 101 }, geometry: polygon },
      { properties: { suburb: 'PAROW INDUSTRIA', suburbKey: 102 }, geometry: polygon },
      { properties: { suburb: 'CAMPS BAY/BAKOVEN', suburbKey: 103 }, geometry: polygon },
      { properties: { suburb: 'COLLIDING SUBURB', suburbKey: 104 }, geometry: polygon },
      { properties: { suburb: 'UNVALUED INDUSTRIAL', suburbKey: 105 }, geometry: polygon },
    ];

    const rows: SuburbListItem[] = [
      makeRow({ suburb: 'Parow Official', suburbKey: 101, medianValueZar: 2_100_000 }),
      makeRow({ suburb: 'Camps Bay / Bakoven', suburbKey: null, medianValueZar: 9_800_000 }),
      // Two rows that normalize to the same name (punctuation-only difference) must not overwrite each other
      makeRow({ suburb: 'Colliding-Suburb', suburbKey: null, medianValueZar: 1_100_000 }),
      makeRow({ suburb: 'Colliding Suburb', suburbKey: null, medianValueZar: 2_200_000 }),
    ];

    const result = joinChoroplethFeatures(artifactFeatures, rows, 'medianValueZar');
    assert.strictEqual(result.matched, 2);
    assert.strictEqual(result.unmatched, 3);

    // Matched by suburbKey even though display label differs
    assert.strictEqual(result.features[0].properties.suburb, 'Parow Official');
    assert.strictEqual(result.features[0].properties.value, 2_100_000);
    assert.strictEqual(result.features[0].properties.provenanceBadge, PROVENANCE_BADGE);

    // PAROW INDUSTRIA stays unmatched with its own label and null value (never inherits PAROW)
    assert.strictEqual(result.features[1].properties.suburb, 'PAROW INDUSTRIA');
    assert.strictEqual(result.features[1].properties.value, null);
    assert.strictEqual(result.features[1].properties.provenanceBadge, null);

    // Matched by collision-safe normalized name fallback
    assert.strictEqual(result.features[2].properties.suburb, 'Camps Bay / Bakoven');
    assert.strictEqual(result.features[2].properties.value, 9_800_000);
    assert.strictEqual(result.features[2].properties.provenanceBadge, PROVENANCE_BADGE);

    // Colliding normalized name rows are excluded instead of overwriting each other
    assert.strictEqual(result.features[3].properties.suburb, 'COLLIDING SUBURB');
    assert.strictEqual(result.features[3].properties.value, null);

    // Unmatched polygon preserves its original label
    assert.strictEqual(result.features[4].properties.suburb, 'UNVALUED INDUSTRIAL');
    assert.strictEqual(result.features[4].properties.value, null);
  });
});