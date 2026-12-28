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
 *   - Assert buildUrl requests OFC_SBRB_NAME,SL_OFC_SBRB_KEY
 *   - Assert toFeatureCollection populates numeric suburbKey and guards missing keys
 *   - Assert fetchAllFeatures fetches offset 0 once and falls back cleanly on host failure
 *
 * ARCHITECTURE ROLE:
 *   The generator writes a committed artifact that every map render
 *   depends on, so its geometry conversion and fetch/key pipeline need guard rails.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./generate-suburb-choropleth.mjs (ringsToGeometry, buildUrl, fetchAllFeatures, toFeatureCollection)
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation.
 *   - 2026-12-28: Added unit coverage for SL_OFC_SBRB_KEY outFields, suburbKey
 *     extraction/guard, and single offset-0 fetching in fetchAllFeatures.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildUrl,
  DEFAULT_OUT_FIELDS,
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

test('buildUrl requests OFC_SBRB_NAME,SL_OFC_SBRB_KEY with deterministic pagination params', () => {
  const url = new URL(buildUrl('https://citymaps.capetown.gov.za', 200));
  assert.equal(url.searchParams.get('outFields'), DEFAULT_OUT_FIELDS);
  assert.equal(url.searchParams.get('outFields'), 'OFC_SBRB_NAME,SL_OFC_SBRB_KEY');
  assert.equal(url.searchParams.get('orderByFields'), 'OBJECTID');
  assert.equal(url.searchParams.get('resultOffset'), '200');
  assert.equal(url.searchParams.get('resultRecordCount'), '200');
  assert.equal(url.searchParams.get('outSR'), '4326');
});

test('toFeatureCollection extracts numeric SL_OFC_SBRB_KEY and rejects features missing suburbKey', () => {
  const validCollection = toFeatureCollection(
    [
      {
        attributes: { OFC_SBRB_NAME: 'Parow', SL_OFC_SBRB_KEY: 101 },
        geometry: { rings: [OUTER] },
      },
      {
        attributes: { OFC_SBRB_NAME: 'Parow Industria', SL_OFC_SBRB_KEY: 102 },
        geometry: { rings: [OUTER] },
      },
    ],
    { minFeatures: 2 },
  );

  assert.equal(validCollection.features.length, 2);
  assert.equal(validCollection.features[0].properties.suburb, 'PAROW');
  assert.equal(validCollection.features[0].properties.suburbKey, 101);
  assert.equal(validCollection.features[1].properties.suburb, 'PAROW INDUSTRIA');
  assert.equal(validCollection.features[1].properties.suburbKey, 102);

  assert.throws(
    () =>
      toFeatureCollection(
        [
          {
            attributes: { OFC_SBRB_NAME: 'Parow', SL_OFC_SBRB_KEY: null },
            geometry: { rings: [OUTER] },
          },
        ],
        { minFeatures: 1 },
      ),
    /missing a numeric suburbKey/,
  );
});

test('fetchAllFeatures fetches offset 0 once per run and reuses the initial host-selection response', async () => {
  const requestedOffsets = [];
  const requestedHosts = [];
  const fakeFetchJson = async (urlString) => {
    const parsed = new URL(urlString);
    const offset = Number(parsed.searchParams.get('resultOffset'));
    requestedOffsets.push(offset);
    requestedHosts.push(parsed.origin);

    if (offset === 0) {
      return {
        features: [
          { attributes: { OFC_SBRB_NAME: 'SEA POINT', SL_OFC_SBRB_KEY: 1 }, geometry: { rings: [OUTER] } },
        ],
        exceededTransferLimit: true,
      };
    }
    if (offset === 1) {
      return {
        features: [
          { attributes: { OFC_SBRB_NAME: 'GREEN POINT', SL_OFC_SBRB_KEY: 2 }, geometry: { rings: [OUTER] } },
        ],
        exceededTransferLimit: false,
      };
    }
    throw new Error(`unexpected offset ${offset}`);
  };

  const features = await fetchAllFeatures({
    fetchJsonImpl: fakeFetchJson,
    hosts: ['https://primary.example', 'https://fallback.example'],
    useCache: false,
    pageAttempts: 1,
    sleepImpl: async () => {},
  });

  assert.equal(features.length, 2);
  assert.deepEqual(requestedOffsets, [0, 1], 'offset 0 must be fetched only once');
  assert.deepEqual(requestedHosts, ['https://primary.example', 'https://primary.example']);
});

test('fetchAllFeatures falls back cleanly to secondary host without re-fetching offset 0', async () => {
  const calls = [];
  const fakeFetchJson = async (urlString) => {
    const parsed = new URL(urlString);
    const offset = Number(parsed.searchParams.get('resultOffset'));
    calls.push(`${parsed.origin}@${offset}`);

    if (parsed.origin === 'https://primary.example') {
      throw new Error('upstream HTTP 503');
    }
    return {
      features: [
        { attributes: { OFC_SBRB_NAME: 'ATHLONE', SL_OFC_SBRB_KEY: 5 }, geometry: { rings: [OUTER] } },
      ],
      exceededTransferLimit: false,
    };
  };

  const features = await fetchAllFeatures({
    fetchJsonImpl: fakeFetchJson,
    hosts: ['https://primary.example', 'https://fallback.example'],
    useCache: false,
    pageAttempts: 1,
    sleepImpl: async () => {},
  });

  assert.equal(features.length, 1);
  assert.deepEqual(calls, ['https://primary.example@0', 'https://fallback.example@0']);
});
