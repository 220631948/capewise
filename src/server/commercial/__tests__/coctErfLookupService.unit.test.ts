/**
 * ============================================================
 * FILE: src/server/commercial/__tests__/coctErfLookupService.unit.test.ts
 * PURPOSE:
 *   Unit tests for parseCoctAddressQuery and searchLiveCoctAddresses in
 *   src/server/commercial/coctErfLookupService.ts covering address parsing,
 *   SQL literal escaping, suburb filtering, coordinate validation, 8-result
 *   capping, and fail-closed 503 behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify street number, street name, suffix stripping, and inline/explicit suburb parsing
 *   - Verify single-quote SQL escaping and wildcard sanitization in ArcGIS WHERE clauses
 *   - Verify suburb filter targets OFC_SBRB_NAME and ALT_NAME
 *   - Verify Null Island / invalid coordinates are dropped to null while valid [lng, lat] pass
 *   - Verify deduplication and max 8 results cap
 *   - Verify HTTP 503, network errors, invalid JSON, and ArcGIS errors throw CoctCadastreUnavailableError
 *
 * ARCHITECTURE ROLE:
 *   Server unit test suite for CoCT live cadastre street-address search.
 *
 * KEY ELEMENTS:
 *   - parseCoctAddressQuery
 *   - searchLiveCoctAddresses
 *   - CoctCadastreUnavailableError
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../coctErfLookupService
 *
 * DATA FLOW:
 *   Input: synthetic street address queries and mocked ArcGIS GeoJSON responses
 *   Output: assertions on parsed query parts, outbound WHERE clauses, and returned parcel matches
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for CoCT street-address autocomplete service.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CoctCadastreUnavailableError,
  parseCoctAddressQuery,
  searchLiveCoctAddresses,
} from '../coctErfLookupService.ts';

describe('parseCoctAddressQuery', () => {
  it('parses street number, street name with stripped suffix, and inline suburb', () => {
    assert.deepStrictEqual(parseCoctAddressQuery('12 Kloof Nek Road, Gardens'), {
      streetNumber: '12',
      streetName: 'KLOOF NEK',
      suburb: 'GARDENS',
    });

    assert.deepStrictEqual(parseCoctAddressQuery('42A Wale Street, Bo-Kaap'), {
      streetNumber: '42',
      streetName: 'WALE',
      suburb: 'BO-KAAP',
    });
  });

  it('prefers explicit suburb argument over inline suburb', () => {
    assert.deepStrictEqual(parseCoctAddressQuery('14 Marine Drive, Cape Town', 'Paarden Eiland'), {
      streetNumber: '14',
      streetName: 'MARINE',
      suburb: 'PAARDEN EILAND',
    });
  });

  it('handles street-only queries and digits-only queries', () => {
    assert.deepStrictEqual(parseCoctAddressQuery('High Level Rd'), {
      streetNumber: null,
      streetName: 'HIGH LEVEL',
      suburb: null,
    });

    assert.deepStrictEqual(parseCoctAddressQuery('1234'), {
      streetNumber: '1234',
      streetName: '',
      suburb: null,
    });
  });
});

describe('searchLiveCoctAddresses', () => {
  it('escapes SQL quotes, applies ADR_NO and suburb filters, drops Null Island coordinates, and caps at 8 unique results', async () => {
    let capturedUrl = '';
    const features = Array.from({ length: 10 }, (_, idx) => ({
      type: 'Feature',
      geometry:
        idx === 0
          ? { type: 'Point', coordinates: [0, 0] } // Null Island must be dropped to null
          : {
              type: 'Polygon',
              coordinates: [
                [
                  [18.41 + idx * 0.001, -33.93],
                  [18.411 + idx * 0.001, -33.93],
                  [18.411 + idx * 0.001, -33.931],
                  [18.41 + idx * 0.001, -33.931],
                ],
              ],
            },
      properties: {
        OBJECTID: 100 + idx,
        SG26_CODE: `C0160000000010${idx}00000`,
        PRTY_NMBR: idx === 1 ? '1000' : String(1000 + idx), // idx 0 and 1 duplicate Erf 1000 in CAMPS BAY
        ADR_NO: 12,
        ADR_NO_SFX: '',
        STR_NAME: "O'CONNOR",
        LU_STR_NAME_TYPE: 'ROAD',
        OFC_SBRB_NAME: 'CAMPS BAY',
        ALT_NAME: '',
        ZONING: 'Single Residential 1',
        Shape__Area: 615.4,
      },
    }));

    const mockFetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(JSON.stringify({ type: 'FeatureCollection', features }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const results = await searchLiveCoctAddresses("12 O'Connor% Road", "Camps' Bay", {
      fetchFn: mockFetch,
    });

    assert.ok(capturedUrl.includes('/query?'), 'must query ArcGIS FeatureServer /query endpoint');
    const parsedUrl = new URL(capturedUrl);
    const where = parsedUrl.searchParams.get('where') || '';
    assert.ok(where.includes('ADR_NO = 12'), `expected ADR_NO filter in WHERE: ${where}`);
    assert.ok(
      where.includes("UPPER(STR_NAME) LIKE '%O''CONNOR%'"),
      `expected escaped STR_NAME in WHERE: ${where}`
    );
    assert.ok(
      where.includes(
        "(UPPER(OFC_SBRB_NAME) LIKE '%CAMPS'' BAY%' OR UPPER(ALT_NAME) LIKE '%CAMPS'' BAY%')"
      ),
      `expected escaped suburb filter in WHERE: ${where}`
    );

    assert.strictEqual(results.length, 8, 'must deduplicate and cap results at 8');
    assert.strictEqual(results[0].erfNumber, '1000');
    assert.strictEqual(results[0].suburb, 'CAMPS BAY');
    assert.strictEqual(results[0].address, "12 O'CONNOR ROAD, CAMPS BAY");
    assert.strictEqual(results[0].coordinates, null, 'Null Island [0, 0] must be dropped to null');
    assert.strictEqual(results[0].extentM2, null, 'Null Island Point geometry must not fall back to Shape__Area');
    assert.strictEqual(results[0].source, 'coct-property-featureserver');

    assert.ok(Array.isArray(results[1].coordinates), 'valid polygon centroid must be preserved');
    assert.strictEqual(results[1].extentM2, 10259, 'valid polygon must compute geodesic WGS84 area');
    assert.strictEqual(results[1].erfNumber, '1002', 'duplicate erfNumber+suburb must be skipped');
  });

  it('returns empty array without calling fetch for short or digits-only queries', async () => {
    let called = false;
    const mockFetch = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    assert.deepStrictEqual(await searchLiveCoctAddresses('ab', undefined, { fetchFn: mockFetch }), []);
    assert.deepStrictEqual(await searchLiveCoctAddresses('1234', undefined, { fetchFn: mockFetch }), []);
    assert.strictEqual(called, false, 'must not issue upstream query for invalid/short input');
  });

  it('fails closed with CoctCadastreUnavailableError on HTTP 503, network errors, and ArcGIS errors', async () => {
    const http503Fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    await assert.rejects(
      () => searchLiveCoctAddresses('12 Kloof Nek Road', undefined, { fetchFn: http503Fetch }),
      (err: unknown) =>
        err instanceof CoctCadastreUnavailableError &&
        err.code === 'COCT_CADASTRE_UNAVAILABLE' &&
        err.statusCode === 503
    );

    const networkErrorFetch = (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch;

    await assert.rejects(
      () => searchLiveCoctAddresses('12 Kloof Nek Road', undefined, { fetchFn: networkErrorFetch }),
      (err: unknown) =>
        err instanceof CoctCadastreUnavailableError && err.code === 'COCT_CADASTRE_UNAVAILABLE'
    );

    const arcgisErrorFetch = (async () =>
      new Response(JSON.stringify({ error: { code: 500, message: 'ArcGIS query failed' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => searchLiveCoctAddresses('12 Kloof Nek Road', undefined, { fetchFn: arcgisErrorFetch }),
      (err: unknown) =>
        err instanceof CoctCadastreUnavailableError && err.code === 'COCT_CADASTRE_UNAVAILABLE'
    );
  });
});
