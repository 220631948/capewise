/**
 * ============================================================
 * FILE: src/server/services/csvEnrichmentService.test.ts
 * PURPOSE:
 *   Offline unit tests for src/server/services/csvEnrichmentService.ts
 *   covering cache key normalization, coordinate guards, WKT/GeoJSON parsing,
 *   coordinate iteration, and batch CSV / GIS feature enrichment via injected deps.
 *
 * RESPONSIBILITIES:
 *   - Verify normalizeAddressCacheKey, normalizeCoordCacheKey, normalizeErfSuburbCacheKey
 *   - Verify isNullIsland, isValidLngLat, parseWktPoint, parseGeoJSONGeometry, coordEach
 *   - Verify enrichCsvBatch for lat/lng (valid & Null Island), WKT, GeoJSON,
 *     street address geocoding, erf+suburb (matched/ambiguous/unmatched), and progress callbacks
 *   - Verify enrichGisFeaturesBatch enriches polygon features without network calls
 *   - Reset in-memory caches between tests via clearEnrichmentCachesForTesting
 *
 * ARCHITECTURE ROLE:
 *   Co-located test suite for csvEnrichmentService.ts (100% offline).
 *
 * KEY ELEMENTS:
 *   - enrichCsvBatch, enrichGisFeaturesBatch
 *   - parseWktPoint, parseGeoJSONGeometry, coordEach
 *   - clearEnrichmentCachesForTesting
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./csvEnrichmentService.ts
 * ============================================================
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearEnrichmentCachesForTesting,
  coordEach,
  CSV_PARCEL_OUT_FIELDS,
  CSV_ZONING_OUT_FIELDS,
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
} from './csvEnrichmentService.ts';

const SAMPLE_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4235, -33.9245],
      [18.4245, -33.9245],
      [18.4245, -33.9255],
      [18.4235, -33.9255],
      [18.4235, -33.9245],
    ],
  ],
};

function makeParcelFeature(erf: string, suburb: string): GeoJSON.Feature {
  return {
    type: 'Feature',
    geometry: SAMPLE_POLYGON,
    properties: {
      PRTY_NMBR: erf,
      OFC_SBRB_NAME: suburb,
      ADR_NO: '12',
      STR_NAME: 'MAIN',
      LU_STR_NAME_TYPE: 'RD',
      Shape__Area: 625,
    },
  };
}

function makeZoningFeature(code: string, desc: string): GeoJSON.Feature {
  return {
    type: 'Feature',
    geometry: null as unknown as GeoJSON.Geometry,
    properties: {
      INT_ZONE_CODE: code,
      INT_ZONE_DESC: desc,
    },
  };
}

describe('csvEnrichmentService pure helpers', () => {
  beforeEach(() => {
    clearEnrichmentCachesForTesting();
  });

  it('normalizes cache keys consistently', () => {
    assert.equal(normalizeAddressCacheKey('  12 Main   Rd, Sea Point  '), '12 main rd, sea point');
    assert.equal(normalizeCoordCacheKey(18.42412345, -33.92498765), '18.42412,-33.92499');
    assert.equal(normalizeErfSuburbCacheKey(' 1234 ', '  Sea   Point '), '1234|SEA POINT');
  });

  it('exports explicit ArcGIS outFields projections rather than wildcard *', () => {
    assert.ok(CSV_PARCEL_OUT_FIELDS.includes('PRTY_NMBR'));
    assert.ok(!CSV_PARCEL_OUT_FIELDS.includes('*'));
    assert.ok(CSV_ZONING_OUT_FIELDS.includes('INT_ZONE_CODE'));
    assert.ok(!CSV_ZONING_OUT_FIELDS.includes('*'));
  });

  it('guards Null Island and validates WGS84 [lng, lat] bounds', () => {
    assert.equal(isNullIsland([0, 0]), true);
    assert.equal(isNullIsland([18.4241, -33.9249]), false);
    assert.equal(isValidLngLat([18.4241, -33.9249]), true);
    assert.equal(isValidLngLat([0, 0]), false);
    assert.equal(isValidLngLat([181, -33.9]), false);
    assert.equal(isValidLngLat([18.4, -91]), false);
  });

  it('parses WKT POINT and GeoJSON geometries and iterates coordinates via coordEach', () => {
    assert.deepEqual(parseWktPoint('POINT (18.4241 -33.9249)'), { lng: 18.4241, lat: -33.9249 });
    assert.equal(parseWktPoint('POINT (0 0)'), null);
    assert.equal(parseWktPoint('INVALID WKT'), null);

    const parsedGeom = parseGeoJSONGeometry(JSON.stringify(SAMPLE_POLYGON));
    assert.equal(parsedGeom?.type, 'Polygon');
    assert.equal(parseGeoJSONGeometry('not-json'), null);

    const visited: number[][] = [];
    coordEach(SAMPLE_POLYGON, (coord) => visited.push(coord));
    assert.equal(visited.length, 5);
    assert.deepEqual(visited[0], [18.4235, -33.9245]);
  });
});

describe('enrichCsvBatch offline pipeline', () => {
  beforeEach(() => {
    clearEnrichmentCachesForTesting();
  });

  it('enriches lat/lng rows, rejects Null Island, and never fabricates valuationZar', async () => {
    const deps: CsvEnrichmentDeps = {
      queryParcelsByPoint: async () => [makeParcelFeature('1234', 'SEA POINT')],
      queryZoningByPoint: async () => makeZoningFeature('GR4', 'General Residential 4'),
      geocodeAddress: async () => null,
      queryParcelsByErfSuburb: async () => [],
      maxConcurrency: 2,
    };

    const progressCalls: unknown[] = [];
    const results = await enrichCsvBatch(
      [
        { latitude: '-33.9249', longitude: '18.4241' },
        { latitude: '0', longitude: '0' },
      ],
      { latitude: 'latitude', longitude: 'longitude' },
      deps,
      (completed) => progressCalls.push(completed),
    );

    assert.equal(results.length, 2);
    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].erfNumber, '1234');
    assert.equal(results[0].zoningCode, 'GR4');
    assert.equal(results[0].valuationZar, null);
    assert.equal(results[0].verificationStatus, 'verified-source-record');

    assert.equal(results[1].status, 'failed');
    assert.equal(results[1].geometry, null);
    assert.equal(progressCalls.length, 2);
  });

  it('enriches WKT POINT and GeoJSON geometry rows offline', async () => {
    const deps: CsvEnrichmentDeps = {
      queryParcelsByPoint: async () => [makeParcelFeature('555', 'GREEN POINT')],
      queryZoningByPoint: async () => makeZoningFeature('MU2', 'Mixed Use 2'),
      geocodeAddress: async () => null,
      queryParcelsByErfSuburb: async () => [],
    };

    const results = await enrichCsvBatch(
      [
        { wkt: 'POINT (18.4241 -33.9249)' },
        { geojson: JSON.stringify(SAMPLE_POLYGON) },
      ],
      { wkt: 'wkt', geojson: 'geojson' },
      deps,
    );

    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].zoningCode, 'MU2');
    assert.equal(results[1].status, 'matched');
    assert.equal(results[1].geometry?.type, 'Polygon');
  });

  it('handles street address geocoding and erf+suburb matched, ambiguous, and unmatched outcomes', async () => {
    const deps: CsvEnrichmentDeps = {
      geocodeAddress: async (query) =>
        query.toLowerCase().includes('kloof')
          ? { lng: 18.41, lat: -33.93, address: '10 Kloof St, Gardens', source: 'opencage' }
          : null,
      queryParcelsByPoint: async () => [makeParcelFeature('800', 'GARDENS')],
      queryZoningByPoint: async () => makeZoningFeature('GB1', 'General Business 1'),
      queryParcelsByErfSuburb: async (erf, suburb) => {
        if (erf === '100' && suburb.toUpperCase() === 'CLAREMONT') {
          return [makeParcelFeature('100', 'CLAREMONT')];
        }
        if (erf === '200') {
          return [
            makeParcelFeature('200', 'RONDEBOSCH'),
            makeParcelFeature('200', 'RONDEBOSCH'),
          ];
        }
        return [];
      },
    };

    const results = await enrichCsvBatch(
      [
        { streetAddress: '10 Kloof St, Gardens', erfNumber: '', suburb: '' },
        { streetAddress: '', erfNumber: '100', suburb: 'Claremont' },
        { streetAddress: '', erfNumber: '200', suburb: 'Rondebosch' },
        { streetAddress: '', erfNumber: '999', suburb: 'Nowhere' },
      ],
      { streetAddress: 'streetAddress', erfNumber: 'erfNumber', suburb: 'suburb' },
      deps,
    );

    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].zoningCode, 'GB1');

    assert.equal(results[1].status, 'matched');
    assert.equal(results[1].erfNumber, '100');

    assert.equal(results[2].status, 'ambiguous');
    assert.equal(results[2].verificationStatus, 'ambiguous');

    assert.equal(results[3].status, 'failed');
    assert.equal(results[3].verificationStatus, 'unmatched');
  });
});

describe('enrichGisFeaturesBatch offline pipeline', () => {
  beforeEach(() => {
    clearEnrichmentCachesForTesting();
  });

  it('enriches valid GIS polygon features using injected parcel and zoning resolvers', async () => {
    const deps: CsvEnrichmentDeps = {
      queryParcelsByPoint: async () => [makeParcelFeature('777', 'WOODSTOCK')],
      queryZoningByPoint: async () => makeZoningFeature('MU1', 'Mixed Use 1'),
      geocodeAddress: async () => null,
      queryParcelsByErfSuburb: async () => [],
    };

    const results = await enrichGisFeaturesBatch(
      [
        {
          index: 0,
          id: 'feat-1',
          geometry: SAMPLE_POLYGON,
          properties: { name: 'Site A' },
        },
      ],
      undefined,
      deps,
    );

    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'matched');
    assert.equal(results[0].erfNumber, '777');
    assert.equal(results[0].zoningCode, 'MU1');
    assert.equal(results[0].valuationZar, null);
  });
});
