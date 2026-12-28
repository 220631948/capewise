/**
 * ============================================================
 * FILE: scripts/data/generate-suburb-choropleth.test.mjs
 * PURPOSE:
 *   Unit tests for the Esri-ring to GeoJSON conversion used by the
 *   suburb boundary generator.
 *
 * RESPONSIBILITIES:
 *   - Assert single-ring polygons, holes and multi-part suburbs
 *   - Assert malformed rings are dropped instead of rendering garbage
 *   - Assert buildUrl requests SL_OFC_SBRB_KEY in outFields
 *   - Assert fetchAllFeatures performs only one page-0 fetch per run
 *   - Assert toFeatureCollection extracts numeric SL_OFC_SBRB_KEY into suburbKey
 *   - Assert buildSuburbCrosswalk fails on missing keys or collisions
 *
 * ARCHITECTURE ROLE:
 *   The generator writes committed artifacts that every map render
 *   depends on, so its geometry conversion, key extraction, and crosswalk
 *   validation need hermetic guard rails.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./generate-suburb-choropleth.mjs
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation.
 *   - 2026-12-28: Added buildUrl, SL_OFC_SBRB_KEY extraction, single page-0
 *     fetch, and buildSuburbCrosswalk collision/key guard tests.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSuburbCrosswalk,
  buildUrl,
  fetchAllFeatures,
  ringsToGeometry,
  toFeatureCollection,
} from './generate-suburb-choropleth.mjs';

// Clockwise square 0..10 (shoelace negative -> exterior ring).
const OUTER = [
  [0, 0],
  [0, 10],
  [10, 10],
  [10, 0],
  [0, 0],
];
// Counter-clockwise square 2..8 (shoelace positive -> hole).
const HOLE = [
  [2, 2],
  [8, 2],
  [8, 8],
  [2, 8],
  [2, 2],
];

test('a single ring becomes a Polygon with one ring', () => {
  const geometry = ringsToGeometry([OUTER]);
  assert.equal(geometry.type, 'Polygon');
  assert.deepEqual(geometry.coordinates, [OUTER]);
});

test('a counter-clockwise ring inside the outer ring becomes a hole', () => {
  const geometry = ringsToGeometry([OUTER, HOLE]);
  assert.equal(geometry.type, 'Polygon');
  assert.equal(geometry.coordinates.length, 2);
  assert.deepEqual(geometry.coordinates[1], HOLE);
});

test('two disjoint outer rings become a MultiPolygon', () => {
  const second = OUTER.map(([x, y]) => [x + 40, y + 40]);
  const geometry = ringsToGeometry([OUTER, second]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('rings with too few points are ignored', () => {
  assert.equal(ringsToGeometry([]), null);
  assert.equal(ringsToGeometry([[0, 0], [1, 1]]), null);
});

test('an unclosed ring is ignored instead of producing invalid geometry', () => {
  // ArcGIS sometimes omits the closing vertex; this must not reach the artifact.
  const UNCLOSED = [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
  ];
  assert.equal(ringsToGeometry([UNCLOSED]), null);
  // A valid closed ring still passes alongside an unclosed sibling.
  const geometry = ringsToGeometry([UNCLOSED, OUTER]);
  assert.equal(geometry.type, 'Polygon');
  assert.deepEqual(geometry.coordinates, [OUTER]);
});

test('rings holding non-finite coordinates are ignored', () => {
  const BROKEN = [
    [Number.NaN, 0],
    [0, 10],
    [10, 10],
    [10, 0],
    [Number.NaN, 0],
  ];
  assert.equal(ringsToGeometry([BROKEN]), null);
});

test('an enclosed counter-clockwise ring becomes a hole', () => {
  const HOLE_HERE = [
    [2, 2],
    [8, 2],
    [8, 8],
    [2, 8],
    [2, 2],
  ];
  const geometry = ringsToGeometry([OUTER, HOLE_HERE]);
  assert.equal(geometry.type, 'Polygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('a disjoint counter-clockwise ring becomes its own polygon part', () => {
  // Far outside OUTER, so no outer contains it: it must not be treated as a
  // hole and silently discarded.
  const FAR_CCW = [
    [100, 100],
    [110, 100],
    [110, 110],
    [100, 110],
    [100, 100],
  ];
  const geometry = ringsToGeometry([OUTER, FAR_CCW]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
  const outerParts = geometry.coordinates.map((part) => part.length);
  assert.ok(outerParts.includes(1), 'each part stays a single-ring polygon');
});

test('rings lacking a consistent orientation fall back to separate parts', () => {
  const first = HOLE;
  const second = HOLE.map(([x, y]) => [x + 40, y + 40]);
  const geometry = ringsToGeometry([first, second]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('buildUrl includes SL_OFC_SBRB_KEY in outFields and pagination parameters', () => {
  const url = new URL(buildUrl('https://citymaps.capetown.gov.za', 200));
  const outFields = (url.searchParams.get('outFields') ?? '').split(',');
  assert.ok(outFields.includes('OFC_SBRB_NAME'), 'outFields must include OFC_SBRB_NAME');
  assert.ok(outFields.includes('SL_OFC_SBRB_KEY'), 'outFields must include SL_OFC_SBRB_KEY');
  assert.equal(url.searchParams.get('orderByFields'), 'OBJECTID');
  assert.equal(url.searchParams.get('resultOffset'), '200');
  assert.equal(url.searchParams.get('outSR'), '4326');
});

test('toFeatureCollection extracts numeric SL_OFC_SBRB_KEY into properties.suburbKey', () => {
  const collection = toFeatureCollection(
    [
      {
        attributes: { OFC_SBRB_NAME: 'Parow', SL_OFC_SBRB_KEY: 401 },
        geometry: { rings: [OUTER] },
      },
      {
        attributes: { OFC_SBRB_NAME: 'Parow Industria', SL_OFC_SBRB_KEY: 402 },
        geometry: { rings: [OUTER] },
      },
    ],
    { minFeatures: 1 },
  );

  assert.equal(collection.features.length, 2);
  assert.deepEqual(
    collection.features.map((f) => f.properties),
    [
      { suburb: 'PAROW', suburbKey: 401 },
      { suburb: 'PAROW INDUSTRIA', suburbKey: 402 },
    ],
  );
});

test('fetchAllFeatures executes only one page-0 fetch per run', async () => {
  const requestedOffsets = [];
  const fakeFetch = async (url) => {
    const parsed = new URL(url);
    const offset = parsed.searchParams.get('resultOffset');
    requestedOffsets.push(offset);
    if (offset === '0') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          exceededTransferLimit: true,
          features: [
            { attributes: { OFC_SBRB_NAME: 'PAROW', SL_OFC_SBRB_KEY: 1 }, geometry: { rings: [OUTER] } },
            { attributes: { OFC_SBRB_NAME: 'STRAND', SL_OFC_SBRB_KEY: 2 }, geometry: { rings: [OUTER] } },
          ],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        exceededTransferLimit: false,
        features: [
          { attributes: { OFC_SBRB_NAME: 'ATHLONE', SL_OFC_SBRB_KEY: 3 }, geometry: { rings: [OUTER] } },
        ],
      }),
    };
  };

  const features = await fetchAllFeatures({
    fetchImpl: fakeFetch,
    pageSize: 2,
    useCache: false,
    sleepImpl: async () => {},
  });

  assert.equal(features.length, 3);
  assert.deepEqual(requestedOffsets, ['0', '2']);
  assert.equal(
    requestedOffsets.filter((offset) => offset === '0').length,
    1,
    'page 0 must be fetched exactly once per run',
  );
});

test('buildSuburbCrosswalk fails when any polygon lacks a numeric suburbKey', () => {
  const collection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { suburb: 'PAROW', suburbKey: 1 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'STRAND', suburbKey: null }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
    ],
  };

  assert.throws(
    () => buildSuburbCrosswalk(collection, [{ OFFICIAL_SUBURB: 'PAROW' }]),
    /lack a numeric suburbKey/i,
  );
});

test('buildSuburbCrosswalk fails when two distinct polygons map to the same canonical valuation key', () => {
  const collection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { suburb: 'CAMPS BAY / BAKOVEN', suburbKey: 10 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'CAMPS BAY-BAKOVEN', suburbKey: 11 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
    ],
  };

  assert.throws(
    () => buildSuburbCrosswalk(collection, [{ OFFICIAL_SUBURB: 'CAMPS BAY / BAKOVEN' }]),
    /crosswalk collision/i,
  );
});

test('buildSuburbCrosswalk keeps INDUSTRIA, VILLAGE, and EXTENSION distinct and supports curated aliases', () => {
  const collection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { suburb: 'PAROW', suburbKey: 1 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'PAROW INDUSTRIA', suburbKey: 2 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'MONTANA', suburbKey: 3 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'MONTANA EXTENSION', suburbKey: 4 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'MACASSAR', suburbKey: 5 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'MACASSAR VILLAGE', suburbKey: 6 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
      { type: 'Feature', properties: { suburb: 'OLD SPELLING', suburbKey: 7 }, geometry: { type: 'Polygon', coordinates: [OUTER] } },
    ],
  };

  const crosswalk = buildSuburbCrosswalk(
    collection,
    [
      { OFFICIAL_SUBURB: 'PAROW' },
      { OFFICIAL_SUBURB: 'PAROW INDUSTRIA' },
      { OFFICIAL_SUBURB: 'MONTANA' },
      { OFFICIAL_SUBURB: 'MONTANA EXTENSION' },
      { OFFICIAL_SUBURB: 'MACASSAR' },
      { OFFICIAL_SUBURB: 'MACASSAR VILLAGE' },
      { OFFICIAL_SUBURB: 'NEW SPELLING' },
    ],
    {
      aliases: { 'OLD SPELLING': 'NEW SPELLING' },
      generatedAt: '2026-12-28T00:00:00.000Z',
    },
  );

  assert.equal(crosswalk.polygonCount, 7);
  assert.equal(crosswalk.matchedCount, 7);
  assert.equal(crosswalk.unmatchedCount, 0);
  assert.deepEqual(crosswalk.bySuburbKey, {
    '1': 'PAROW',
    '2': 'PAROW INDUSTRIA',
    '3': 'MONTANA',
    '4': 'MONTANA EXTENSION',
    '5': 'MACASSAR',
    '6': 'MACASSAR VILLAGE',
    '7': 'NEW SPELLING',
  });
});
