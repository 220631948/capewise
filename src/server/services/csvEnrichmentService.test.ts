/**
 * ============================================================
 * FILE: src/server/services/csvEnrichmentService.test.ts
 * PURPOSE:
 *   Co-located unit tests for src/server/services/csvEnrichmentService.ts
 *   covering cache-lookup normalization, coordinate and geometry parsers,
 *   batch CSV enrichment, and GIS feature enrichment with offline stubs.
 * RESPONSIBILITIES:
 *   - Verify cache key normalizers and WKT/GeoJSON/coordinate guards
 *   - Verify enrichCsvBatch for erf+suburb, ambiguous, address, coordinate,
 *     Null Island, and oversized-field rows
 *   - Verify input row order preservation and onRowProcessed callback
 *   - Verify enrichGisFeaturesBatch with cadastre and zoning stubs
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for src/server/services/csvEnrichmentService.ts.
 * KEY ELEMENTS:
 *   - enrichCsvBatch, enrichGisFeaturesBatch
 *   - normalizeAddressCacheKey, normalizeCoordCacheKey, normalizeErfSuburbCacheKey
 *   - isNullIsland, isValidLngLat, parseWktPoint, parseGeoJSONGeometry, coordEach
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./csvEnrichmentService.ts
 * DATA FLOW:
 *   Input: Synthetic CSV rows, GeoJSON features, and deterministic dep stubs
 *   Output: EnrichedRowResult status, geometry, and provenance assertions
 * CHANGE NOTES:
 *   - Initial co-located unit test suite for csvEnrichmentService.ts.
 * AI AGENT NOTES:
 *   - Uses injected CsvEnrichmentDeps only; zero live ArcGIS/Nominatim calls.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import {
  MAX_FIELDS_PER_ROW,
  clearEnrichmentCachesForTesting,
  configureNominatimRateLimitForTesting,
  coordEach,
  enrichCsvBatch,
  enrichGisFeaturesBatch,
  isNullIsland,
  isValidLngLat,
  normalizeAddressCacheKey,
  normalizeCoordCacheKey,
  normalizeErfSuburbCacheKey,
  parseGeoJSONGeometry,
  parseWktPoint,
  type CsvEnrichmentDeps,
  type CsvRowRecord,
  type EnrichedRowResult,
} from './csvEnrichmentService.ts';

function makeParcelFeature(erfNumber: string, suburb: string, lng = 18.4241, lat = -33.9249): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: {
      PRTY_NMBR: erfNumber,
      OFC_SBRB_NAME: suburb,
      SG26_CODE: `C01600070000${erfNumber.padStart(4, '0')}00000`,
      Shape__Area: 650,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lng - 0.0002, lat - 0.0002],
        [lng + 0.0002, lat - 0.0002],
        [lng + 0.0002, lat + 0.0002],
        [lng - 0.0002, lat + 0.0002],
        [lng - 0.0002, lat - 0.0002],
      ]],
    },
  };
}

function makeZoningFeature(code = 'GR4', desc = 'General Residential 4'): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: {
      INT_ZONE_CODE: code,
      INT_ZONE_DESC: desc,
    },
    geometry: {
      type: 'Point',
      coordinates: [18.4241, -33.9249],
    },
  };
}

describe('csvEnrichmentService pure helpers', () => {
  test('cache key normalizers produce stable canonical keys', () => {
    assert.equal(normalizeAddressCacheKey('  12   Main   Rd, Sea Point  '), '12 main rd, sea point');
    assert.equal(normalizeCoordCacheKey(18.4241234, -33.9249876), '18.42412,-33.92499');
    assert.equal(normalizeErfSuburbCacheKey(' 1234 ', ' sea   point '), '1234|SEA POINT');
  });

  test('coordinate and geometry guards reject Null Island and invalid bounds', () => {
    assert.equal(isNullIsland([0, 0]), true);
    assert.equal(isNullIsland([18.4241, -33.9249]), false);
    assert.equal(isValidLngLat([18.4241, -33.9249]), true);
    assert.equal(isValidLngLat([0, 0]), false);
    assert.equal(isValidLngLat([181, -33]), false);
    assert.equal(isValidLngLat([18, -95]), false);
  });

  test('parseWktPoint and parseGeoJSONGeometry parse valid inputs and reject invalid ones', () => {
    assert.deepEqual(parseWktPoint('POINT (18.4241 -33.9249)'), { lng: 18.4241, lat: -33.9249 });
    assert.equal(parseWktPoint('POINT (0 0)'), null);
    assert.equal(parseWktPoint('NOT A WKT'), null);

    const parsed = parseGeoJSONGeometry(JSON.stringify({ type: 'Point', coordinates: [18.42, -33.92] }));
    assert.deepEqual(parsed, { type: 'Point', coordinates: [18.42, -33.92] });
    assert.equal(parseGeoJSONGeometry('not json'), null);

    const visited: number[][] = [];
    coordEach(
      {
        type: 'LineString',
        coordinates: [
          [18.4, -33.9],
          [18.5, -33.95],
        ],
      },
      (coord) => visited.push(coord),
    );
    assert.equal(visited.length, 2);
  });
});

describe('enrichCsvBatch', () => {
  beforeEach(() => {
    clearEnrichmentCachesForTesting();
    configureNominatimRateLimitForTesting(0);
  });

  test('enriches erf+suburb, address, and coordinate rows while preserving input order', async () => {
    const processed: EnrichedRowResult[] = [];
    const deps: CsvEnrichmentDeps = {
      maxConcurrency: 2,
      queryParcelsByErfSuburb: async (erf, suburb) => {
        if (erf === '1234') return [makeParcelFeature('1234', suburb)];
        if (erf === '9999') {
          return [
            makeParcelFeature('9999', 'SEA POINT', 18.39, -33.91),
            makeParcelFeature('9999', 'CLAREMONT', 18.46, -33.98),
          ];
        }
        return [];
      },
      geocodeAddress: async (query) => {
        if (query.toLowerCase().includes('kloof')) {
          return {
            lng: 18.411,
            lat: -33.93,
            address: '10 Kloof St, Gardens, Cape Town',
            source: 'opencage',
          };
        }
        return null;
      },
      queryParcelsByPoint: async (lng, lat) => [makeParcelFeature('5555', 'GARDENS', lng, lat)],
      queryZoningByPoint: async () => makeZoningFeature('GB1', 'General Business 1'),
    };

    const rows: CsvRowRecord[] = [
      { erf: '1234', suburb: 'SEA POINT' },
      { erf: '9999', suburb: 'CAPE TOWN' },
      { address: '10 Kloof St, Gardens' },
      { longitude: 18.4241, latitude: -33.9249 },
      { longitude: 0, latitude: 0 },
    ];

    const results = await enrichCsvBatch(rows, undefined, deps, (item) => processed.push(item));

    assert.equal(results.length, 5);
    assert.equal(processed.length, 5);
    assert.deepEqual(
      results.map((r) => r.row),
      [1, 2, 3, 4, 5],
    );

    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].zoningCode, 'GB1');

    assert.equal(results[1].status, 'ambiguous');

    assert.equal(results[2].status, 'matched');
    assert.equal(results[2].erfNumber, '5555');

    assert.equal(results[3].status, 'matched');
    assert.equal(results[3].erfNumber, '5555');

    assert.equal(results[4].status, 'failed');
  });

  test('rejects rows exceeding MAX_FIELDS_PER_ROW', async () => {
    const oversizedRow: CsvRowRecord = {};
    for (let i = 0; i <= MAX_FIELDS_PER_ROW; i++) {
      oversizedRow[`col_${i}`] = `val_${i}`;
    }

    const results = await enrichCsvBatch([oversizedRow], undefined, {
      geocodeAddress: async () => null,
      queryParcelsByErfSuburb: async () => [],
      queryParcelsByPoint: async () => [],
      queryZoningByPoint: async () => null,
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'failed');
    assert.match(results[0].reason ?? '', /Too many/i);
  });
});

describe('enrichGisFeaturesBatch', () => {
  beforeEach(() => {
    clearEnrichmentCachesForTesting();
  });

  test('enriches user-supplied GIS features against cadastre and zoning stubs', async () => {
    const deps: CsvEnrichmentDeps = {
      queryParcelsByPoint: async (lng, lat) => {
        if (lng > 18.42) return [makeParcelFeature('777', 'OBSERVATORY', lng, lat)];
        return [];
      },
      queryZoningByPoint: async () => makeZoningFeature('SR1', 'Single Residential 1'),
    };

    const results = await enrichGisFeaturesBatch(
      [
        {
          index: 1,
          id: 'feat-1',
          geometry: { type: 'Point', coordinates: [18.47, -33.94] },
          properties: { name: 'Parcel A' },
        },
        {
          index: 2,
          id: 'feat-2',
          geometry: { type: 'Point', coordinates: [18.39, -33.91] },
          properties: { name: 'Parcel B' },
        },
      ],
      undefined,
      deps,
    );

    assert.equal(results.length, 2);
    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].zoningCode, 'SR1');
    assert.equal(results[1].status, 'matched');
    assert.equal(results[1].verificationStatus, 'user-supplied');
    assert.equal(results[1].erfNumber, 'feat-2');
  });
});
