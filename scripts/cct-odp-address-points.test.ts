/**
 * ============================================================
 * FILE: scripts/cct-odp-address-points.test.ts
 * PURPOSE:
 *   TDD test suite for CCT Street Address Numbers Tier 3 query
 *   (ODP_SPLIT_6 / layer 1) in cctOpenDataClient.ts and registry rights
 *   parity for address_points (DATA-023) in mapLayerRegistry.ts.
 *   Covers AC-1 (interface shape), AC-2/AC-3 (query + provenance),
 *   Null Island rejection, Western Cape bounds rejection,
 *   live-query field mapping, service-unavailable fallback,
 *   and layerDataRights / provenance / clustering metadata assertions.
 * RESPONSIBILITIES: Assert address-record contract, rejection/fallback behaviour, and approved registry rights.
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Mocked globalThis.fetch for deterministic upstream responses; mapLayerRegistry rights checks.
 * DATA FLOW: (lng, lat) -> /api/proxy -> ODP_SPLIT_6/layer 1 -> CctAddressRecord[]; registry id -> layerDataRights.
 * CHANGE NOTES:
 *   - 2026-11-28: Created for AC-1 through AC-4 (Tier 3 street address points).
 *   - 2026-12-11: Added layerDataRights('address_points') === 'approved', schools === 'unverified', and DATA-023 provenance/clustering assertions (Slice 3A).
 * ============================================================
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  queryCctStreetAddressNumbers,
  searchCctStreetAddresses,
  buildCctStreetAddressWhereClause,
  escapeArcGisSqlString,
  type CctAddressRecord,
} from '../src/source_connectors/cctOpenDataClient';
import { getLayer, layerDataRights } from '../src/registry/mapLayerRegistry';

const originalFetch = globalThis.fetch as typeof fetch | undefined;

describe('cct-odp-address-points (Tier 3 street address numbers)', () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
    process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch!;
  });

  function mockFetch(body: any, status = 200, contentType = 'application/geo+json') {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': contentType },
      })) as typeof fetch;
  }

  // Upstream server error (500). robustFetch retries 500 at most once, then
  // returns it; fetchJson throws ApiError; proxiedFetch catches -> empty.
  // Exercises the graceful-fallback path without the full 5-retry backoff.
  function mockFetchServerError() {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'service unavailable' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
  }

  test('AC-1: CctAddressRecord shape has all required fields', () => {
    const record: CctAddressRecord = {
      objectId: 123,
      adrNo: 2,
      adrNoPrf: null,
      adrNoSfx: null,
      strName: 'SURF Way',
      fullAdr: '2 SURF Way KOMMETJIE',
      ofcSbrbName: 'KOMMETJIE',
      luAdrStsKey: 1,
      luAdrTypeKey: null,
      center: { lng: 18.4, lat: -34.0 },
      source: 'cct-odp-street-address-numbers',
      retrievedAt: new Date().toISOString(),
      provenance: 'cct-odp-street-address-numbers',
    };

    assert.equal(record.source, 'cct-odp-street-address-numbers');
    assert.equal(record.provenance, 'cct-odp-street-address-numbers');
    assert.equal(typeof record.retrievedAt, 'string');
    assert.equal(typeof record.center.lng, 'number');
    assert.equal(typeof record.center.lat, 'number');
    // ISO 8601 parseable
    assert.equal(isNaN(Date.parse(record.retrievedAt)), false);
  });

  test('AC-2: Null Island [0,0] is rejected (empty array)', async () => {
    const result = await queryCctStreetAddressNumbers(0, 0);
    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 0);
  });

  test('AC-2: coordinates outside Western Cape bounds are rejected', async () => {
    // Johannesburg-ish (Gauteng), clearly outside Western Cape.
    const result = await queryCctStreetAddressNumbers(28.04, -26.20);
    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 0);

    // Null Island again via bounds path already covered; also invalid NaN.
    const nanResult = await queryCctStreetAddressNumbers(NaN as any, -34.0);
    assert.equal(nanResult.length, 0);
  });

  test('AC-2/AC-3: live query maps address records with verified provenance', async () => {
    mockFetch({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4061, -34.1234] },
          properties: {
            OBJECTID: 1001,
            ADR_NO: 2,
            ADR_NO_PRF: null,
            ADR_NO_SFX: null,
            STR_NAME: 'SURF Way',
            FULL_ADR: '2 SURF Way KOMMETJIE',
            OFC_SBRB_NAME: 'KOMMETJIE',
            LU_ADR_STS_KEY: 1,
            LU_ADR_TYPE_KEY: null,
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4062, -34.1235] },
          properties: {
            OBJECTID: 1002,
            ADR_NO: 1,
            ADR_NO_PRF: null,
            ADR_NO_SFX: null,
            STR_NAME: 'DIEMAR Road',
            FULL_ADR: '1 DIEMAR Road KOMMETJIE',
            OFC_SBRB_NAME: 'KOMMETJIE',
            LU_ADR_STS_KEY: 1,
            LU_ADR_TYPE_KEY: null,
          },
        },
      ],
    });

    const result = await queryCctStreetAddressNumbers(18.406, -34.123, 500);

    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 2);

    const first = result[0];
    assert.equal(first.source, 'cct-odp-street-address-numbers');
    assert.equal(first.provenance, 'cct-odp-street-address-numbers');
    assert.equal(typeof first.retrievedAt, 'string');
    assert.equal(isNaN(Date.parse(first.retrievedAt)), false);
    assert.equal(first.objectId, 1001);
    assert.equal(first.adrNo, 2);
    assert.equal(first.strName, 'SURF Way');
    assert.equal(first.fullAdr, '2 SURF Way KOMMETJIE');
    assert.equal(first.ofcSbrbName, 'KOMMETJIE');
    assert.equal(first.luAdrStsKey, 1);
    assert.equal(first.center.lng, 18.4061);
    assert.equal(first.center.lat, -34.1234);

    const second = result[1];
    assert.equal(second.objectId, 1002);
    assert.equal(second.adrNo, 1);
    assert.equal(second.strName, 'DIEMAR Road');
    assert.equal(second.fullAdr, '1 DIEMAR Road KOMMETJIE');
  });

  test('AC-5: service unavailable returns graceful fallback (empty array)', async () => {
    mockFetchServerError();
    const result = await queryCctStreetAddressNumbers(18.406, -34.123);
    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 0);
  });

  test('DATA-023: address_points carries approved rights while schools remains unverified', () => {
    assert.equal(layerDataRights('address_points'), 'approved');
    assert.equal(layerDataRights('street_address_numbers'), 'approved');
    assert.equal(layerDataRights('odp_address_numbers'), 'approved');
    assert.equal(layerDataRights('cct_address_numbers'), 'approved');
    assert.equal(layerDataRights('schools'), 'unverified');

    const layer = getLayer('address_points');
    assert.ok(layer, 'address_points layer must exist in MAP_LAYER_REGISTRY');
    assert.equal(layer.licenceDatasetId, 'DATA-023');
    assert.equal(layer.sourceId, 'cct-odp-street-address-numbers');
    assert.match(layer.attribution ?? '', /City of Cape Town/);
    assert.equal(layer.metadata?.epsg, '4326');
    assert.equal(layer.metadata?.recordCountEstimate, '866,457');
    assert.deepEqual(layer.metadata?.clustering, { radius: 60, maxZoom: 14 });
  });

  test('street search WHERE builder parses house number, street, suburb and escapes single quotes', () => {
    assert.equal(escapeArcGisSqlString("O'Connor's"), "O''Connor''s");

    assert.equal(buildCctStreetAddressWhereClause('12345'), null);
    assert.equal(buildCctStreetAddressWhereClause('Erf 12345'), null);
    assert.equal(buildCctStreetAddressWhereClause('a'), null);

    const full = buildCctStreetAddressWhereClause('15 Kloof Street, Gardens');
    assert.ok(full, 'expected WHERE clause for house number + street + suburb');
    assert.ok(full.includes('ADR_NO = 15'), `expected ADR_NO = 15 in ${full}`);
    assert.ok(full.includes("UPPER(STR_NAME) LIKE 'KLOOF%'"), `expected core street match in ${full}`);
    assert.ok(full.includes("UPPER(OFC_SBRB_NAME) LIKE 'GARDENS%'"), `expected suburb filter in ${full}`);

    const quoted = buildCctStreetAddressWhereClause("15 O'Brien Road, Gardens");
    assert.ok(quoted, 'expected WHERE clause with escaped single quote');
    assert.ok(quoted.includes("UPPER(STR_NAME) LIKE 'O''BRIEN%'"), `expected doubled single quote in ${quoted}`);
    assert.ok(quoted.includes("UPPER(FULL_ADR) LIKE '15 O''BRIEN ROAD%'"), `expected doubled single quote in FULL_ADR: ${quoted}`);
  });

  test('searchCctStreetAddresses returns valid Western Cape street points and rejects Null Island / out-of-bounds', async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4125, -33.9295] },
              properties: {
                OBJECTID: 5001,
                ADR_NO: 15,
                ADR_NO_PRF: null,
                ADR_NO_SFX: null,
                STR_NAME: 'KLOOF Street',
                FULL_ADR: '15 KLOOF Street GARDENS',
                OFC_SBRB_NAME: 'GARDENS',
                LU_ADR_STS_KEY: 1,
                LU_ADR_TYPE_KEY: null,
              },
            },
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [0, 0] },
              properties: {
                OBJECTID: 5002,
                ADR_NO: 15,
                STR_NAME: 'NULL ISLAND',
                FULL_ADR: '15 NULL ISLAND',
                OFC_SBRB_NAME: 'NOWHERE',
              },
            },
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [28.0473, -26.2041] },
              properties: {
                OBJECTID: 5003,
                ADR_NO: 15,
                STR_NAME: 'KLOOF Street',
                FULL_ADR: '15 KLOOF Street JOHANNESBURG',
                OFC_SBRB_NAME: 'JOHANNESBURG',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } },
      );
    }) as typeof fetch;

    const results = await searchCctStreetAddresses('15 Kloof Street, Gardens');
    assert.equal(results.length, 1);
    assert.equal(results[0].objectId, 5001);
    assert.equal(results[0].fullAdr, '15 KLOOF Street GARDENS');
    assert.equal(results[0].center.lng, 18.4125);
    assert.equal(results[0].center.lat, -33.9295);
    assert.equal(results[0].provenance, 'cct-odp-street-address-numbers');
    assert.equal(capturedUrls.length, 1);
    assert.ok(capturedUrls[0].includes('ODP_SPLIT_6'), 'must query ODP_SPLIT_6 street address layer');

    // Second identical call should hit in-memory cache
    const cachedResults = await searchCctStreetAddresses('15 Kloof Street, Gardens');
    assert.equal(cachedResults.length, 1);
    assert.equal(capturedUrls.length, 1);
  });
});
