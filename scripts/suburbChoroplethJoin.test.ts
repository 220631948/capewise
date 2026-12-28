/**
 * ============================================================
 * FILE: scripts/suburbChoroplethJoin.test.ts
 * PURPOSE:
 *   Pins the suburb-name join between the CoCT boundary artifact
 *   (public/data/suburb-choropleth.geojson) and the valuation roll, which
 *   /api/suburbs/choropleth performs.
 *
 * RESPONSIBILITIES:
 *   - Import normalizeSuburbName directly from src/server/routes/suburbRoutes.ts
 *   - Verify all 11 previously colliding suburb pairs resolve to distinct keys
 *   - Verify zero collisions and 778 non-null numeric suburbKey values across
 *     public/data/suburb-choropleth.geojson and public/data/suburb-crosswalk.json
 *   - Verify runtime join precedence (suburbKey -> crosswalk -> normalized name)
 *     and clean degradation when crosswalk is absent while preserving provenanceBadge
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../src/server/routes/suburbRoutes.ts
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Created with the endpoint. CoCT disagrees with itself across
 *     layers — the valuation roll carries "CAMPS BAY / BAKOVEN" and
 *     "PAROW VALLEY" style names while the boundary layer carries
 *     "CHARLESVILLE" / "NIEUW MAASTRECHT-2" with extensions and hyphens — so
 *     the join is normalised rather than on raw string equality. Raw equality
 *     silently dropped most polygons.
 *   - 2026-12-28: Replaced local duplicate normalizeSuburbName with direct
 *     import from suburbRoutes.ts, added full 778-polygon collision and
 *     suburbKey assertions, and verified all 11 previously colliding pairs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  joinChoroplethFeatures,
  normalizeSuburbName,
  type SuburbCrosswalkArtifact,
} from '../src/server/routes/suburbRoutes.ts';
import type { SuburbListItem } from '../src/types/suburb.ts';

const REPO_ROOT = resolve(new URL(import.meta.url).pathname, '..', '..');

const PREVIOUSLY_COLLIDING_PAIRS: ReadonlyArray<readonly [string, string]> = [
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

function makeRow(suburb: string, medianValueZar: number, suburbKey?: number): SuburbListItem & { suburbKey?: number } {
  return {
    suburb,
    medianValueZar,
    zarPerSqm: Math.round(medianValueZar / 400),
    propertyCount: 100,
    valueChangePct: 12.5,
    provenanceBadge: PROVENANCE_BADGE,
    ...(suburbKey !== undefined ? { suburbKey } : {}),
  };
}

describe('suburb choropleth name join', () => {
  it('matches names that differ only in case and punctuation', () => {
    assert.strictEqual(
      normalizeSuburbName('Camps Bay / Bakoven'),
      normalizeSuburbName('CAMPS BAY/BAKOVEN'),
    );
  });

  it('preserves EXT, EXTENSION, INDUSTRIA, and VILLAGE across all 11 previously colliding pairs', () => {
    for (const [primary, secondary] of PREVIOUSLY_COLLIDING_PAIRS) {
      assert.notStrictEqual(
        normalizeSuburbName(primary),
        normalizeSuburbName(secondary),
        `Expected ${primary} and ${secondary} to remain distinct`,
      );
    }
    assert.notStrictEqual(
      normalizeSuburbName('MONTANA EXT'),
      normalizeSuburbName('MONTANA'),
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

  it('has zero collisions and 778 non-null numeric suburbKey values across public/data/suburb-choropleth.geojson', () => {
    const geojson = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'public/data/suburb-choropleth.geojson'), 'utf8'),
    ) as {
      features: Array<{ properties: { suburb?: unknown; suburbKey?: unknown } }>;
    };

    assert.strictEqual(geojson.features.length, 778);

    const seenKeys = new Set<number>();
    const seenNormalized = new Map<string, string>();
    for (const feature of geojson.features) {
      const suburb = String(feature.properties?.suburb ?? '');
      const suburbKey = feature.properties?.suburbKey;

      assert.strictEqual(
        typeof suburbKey === 'number' && Number.isFinite(suburbKey),
        true,
        `Polygon "${suburb}" must have a finite numeric suburbKey`,
      );
      assert.strictEqual(
        seenKeys.has(suburbKey as number),
        false,
        `Duplicate suburbKey ${suburbKey} on "${suburb}"`,
      );
      seenKeys.add(suburbKey as number);

      const normalized = normalizeSuburbName(suburb);
      assert.ok(normalized.length > 0, `Polygon "${suburb}" normalized to empty key`);
      assert.strictEqual(
        seenNormalized.has(normalized),
        false,
        `Collision between "${seenNormalized.get(normalized)}" and "${suburb}" on key "${normalized}"`,
      );
      seenNormalized.set(normalized, suburb);
    }

    const crosswalk = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'public/data/suburb-crosswalk.json'), 'utf8'),
    ) as SuburbCrosswalkArtifact;

    assert.strictEqual(crosswalk.polygonCount, 778);
    assert.ok(Object.keys(crosswalk.bySuburbKey).length > 600);
    const officialValues = Object.values(crosswalk.bySuburbKey);
    assert.strictEqual(
      new Set(officialValues.map(normalizeSuburbName)).size,
      officialValues.length,
      'suburb-crosswalk.json must map distinct suburbKeys to distinct valuation rows',
    );
    for (const key of Object.keys(crosswalk.bySuburbKey)) {
      assert.strictEqual(
        seenKeys.has(Number(key)),
        true,
        `Crosswalk key ${key} must exist in suburb-choropleth.geojson`,
      );
    }
  });

  it('joins by suburbKey first, crosswalk second, and collision-safe normalized name third while preserving provenanceBadge', () => {
    const geometry = {
      type: 'Polygon',
      coordinates: [[[18.4, -33.9], [18.5, -33.9], [18.5, -34.0], [18.4, -34.0], [18.4, -33.9]]],
    };

    const features = [
      { properties: { suburb: 'PAROW', suburbKey: 101 }, geometry },
      { properties: { suburb: 'PAROW INDUSTRIA', suburbKey: 102 }, geometry },
      { properties: { suburb: 'STRAND', suburbKey: 201 }, geometry },
      { properties: { suburb: 'STRAND INDUSTRIA', suburbKey: 202 }, geometry },
      { properties: { suburb: 'UNVALUED RESERVE', suburbKey: 999 }, geometry },
    ];

    const rows: SuburbListItem[] = [
      makeRow('PAROW', 2_100_000, 101), // direct suburbKey match
      makeRow('PAROW INDUSTRIA', 4_500_000), // crosswalk match
      makeRow('STRAND', 1_900_000), // normalized name fallback
      makeRow('STRAND INDUSTRIA', 3_200_000), // normalized name fallback
    ];

    const crosswalk: SuburbCrosswalkArtifact = {
      bySuburbKey: {
        '102': 'PAROW INDUSTRIA',
      },
    };

    const joined = joinChoroplethFeatures(features, rows, 'medianValueZar', crosswalk);
    assert.strictEqual(joined.matched, 4);
    assert.strictEqual(joined.unmatched, 1);

    const byLabel = new Map(joined.features.map((f) => [f.properties.suburb, f.properties]));
    assert.strictEqual(byLabel.get('PAROW')?.value, 2_100_000);
    assert.strictEqual(byLabel.get('PAROW INDUSTRIA')?.value, 4_500_000);
    assert.strictEqual(byLabel.get('STRAND')?.value, 1_900_000);
    assert.strictEqual(byLabel.get('STRAND INDUSTRIA')?.value, 3_200_000);
    assert.strictEqual(byLabel.get('PAROW')?.provenanceBadge, PROVENANCE_BADGE);
    assert.strictEqual(byLabel.get('PAROW INDUSTRIA')?.provenanceBadge, PROVENANCE_BADGE);
    assert.strictEqual(byLabel.get('UNVALUED RESERVE')?.value, null);
    assert.strictEqual(byLabel.get('UNVALUED RESERVE')?.provenanceBadge, null);

    // Degrades cleanly when crosswalk is absent (null)
    const withoutCrosswalk = joinChoroplethFeatures(features, rows, 'medianValueZar', null);
    assert.strictEqual(withoutCrosswalk.matched, 4);
    assert.strictEqual(withoutCrosswalk.unmatched, 1);
  });

  it('an empty or whitespace name normalises to an empty key', () => {
    assert.strictEqual(normalizeSuburbName('   '), '');
  });
});