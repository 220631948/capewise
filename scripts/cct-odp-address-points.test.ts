/**
 * ============================================================
 * FILE: scripts/cct-odp-address-points.test.ts
 * PURPOSE:
 *   TDD test suite for CCT Street Address Numbers Tier 3 query
 *   (ODP_SPLIT_6 / layer 1) in cctOpenDataClient.ts.
 *   Covers AC-1 (interface shape), AC-2/AC-3 (query + provenance),
 *   Null Island rejection, Western Cape bounds rejection,
 *   live-query field mapping, and service-unavailable fallback.
 * RESPONSIBILITIES: Assert address-record contract and rejection/fallback behaviour.
 * ARCHITECTURE ROLE: Runtime regression suite executed by test:quality.
 * KEY ELEMENTS: Mocked globalThis.fetch for deterministic upstream responses.
 * DATA FLOW: (lng, lat) -> /api/proxy -> ODP_SPLIT_6/layer 1 -> CctAddressRecord[].
 * CHANGE NOTES:
 *   - 2026-11-28: Created for AC-1 through AC-4 (Tier 3 street address points).
 * ============================================================
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  queryCctStreetAddressNumbers,
  type CctAddressRecord,
} from '../src/source_connectors/cctOpenDataClient';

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
});
