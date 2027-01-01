/**
 * ============================================================
 * FILE: src/services/commercial/__tests__/commercialErfLookupClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for lookupCommercialErf() covering 200 parcel normalization,
 *   409 suburb filtering, 404 error code extraction, 503/non-OK failures,
 *   invalid JSON bodies, network errors, missing fetch, and useResolvedApiUrl.
 *
 * RESPONSIBILITIES:
 *   - Verify normalized parcel fields and raw payload preservation on 200
 *   - Verify 409 filters payload.suburbs to non-empty strings
 *   - Verify 404 extracts errorData.code and errorData.error
 *   - Verify 503, invalid JSON, network error, and fetch_unavailable results
 *   - Verify relative vs resolveApiUrl() URL resolution
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/services/commercial/commercialErfLookupClient.ts.
 *
 * KEY ELEMENTS:
 *   - lookupCommercialErf() contract assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../commercialErfLookupClient
 *
 * DATA FLOW:
 *   Input: stubbed globalThis.fetch responses and lookup options
 *   Output: assertions on discriminated CommercialErfLookupResult values
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for commercialErfLookupClient.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lookupCommercialErf } from '../commercialErfLookupClient';

async function withMockFetch<T>(
  mockFetch: typeof fetch | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const prevFetch = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch | undefined }).fetch = mockFetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

describe('commercialErfLookupClient', () => {
  it('returns fetch_unavailable when global fetch is missing', async () => {
    await withMockFetch(undefined, async () => {
      const result = await lookupCommercialErf({ erfNumber: '1234' });
      assert.deepStrictEqual(result, { kind: 'fetch_unavailable' });
    });
  });

  it('normalizes 200 parcel fields, preserves raw payload, and uses relative URL by default', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          found: true,
          erfNumber: ' 1234 ',
          suburb: ' SEA POINT ',
          zoning: ' GR2 ',
          extentM2: 642.5,
          address: ' 10 Main Road ',
          sg26Code: 'C01600000000123400000',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({
        erfNumber: ' 1234 ',
        suburb: ' Sea Point ',
      });

      assert.strictEqual(requestedUrls.length, 1);
      assert.strictEqual(requestedUrls[0], '/api/commercial/lookup/erf?erfNumber=1234&suburb=Sea+Point');
      assert.strictEqual(result.kind, 'ok');
      assert.deepStrictEqual(result.parcel, {
        erfNumber: '1234',
        suburb: 'SEA POINT',
        zoning: 'GR2',
        extentM2: 642.5,
        address: '10 Main Road',
      });
      assert.strictEqual(result.payload.sg26Code, 'C01600000000123400000');
    });
  });

  it('falls back to query erf/suburb and null extentM2 for missing or non-finite 200 fields', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          erfNumber: '   ',
          zoning: 42,
          extentM2: Number.NaN,
          address: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({
        erfNumber: '9876',
        suburb: 'GARDENS',
      });

      assert.strictEqual(result.kind, 'ok');
      assert.deepStrictEqual(result.parcel, {
        erfNumber: '9876',
        suburb: 'GARDENS',
        zoning: '',
        extentM2: null,
        address: '',
      });
    });
  });

  it('filters 409 payload.suburbs to non-empty strings', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: ['SEA POINT', '  ', '', 123, null, 'CAMPS BAY'],
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({ erfNumber: '1234' });
      assert.strictEqual(result.kind, 'ambiguous');
      assert.strictEqual(result.status, 409);
      assert.deepStrictEqual(result.suburbs, ['SEA POINT', 'CAMPS BAY']);
    });
  });

  it('extracts 404 errorData.code and error message', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          code: 'ERF_NOT_FOUND_IN_SUBURB',
          error: 'Not found in suburb',
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({
        erfNumber: '1029',
        suburb: 'Wrong Suburb',
      });
      assert.strictEqual(result.kind, 'not_found');
      assert.strictEqual(result.status, 404);
      assert.strictEqual(result.errorCode, 'ERF_NOT_FOUND_IN_SUBURB');
      assert.strictEqual(result.errorMessage, 'Not found in suburb');
    });
  });

  it('returns unavailable on 503 and other non-OK responses', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          code: 'CADASTRE_UNAVAILABLE',
          error: 'Upstream timeout',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({ erfNumber: '1029' });
      assert.strictEqual(result.kind, 'unavailable');
      assert.strictEqual(result.status, 503);
      assert.strictEqual(result.errorCode, 'CADASTRE_UNAVAILABLE');
      assert.strictEqual(result.errorMessage, 'Upstream timeout');
    });
  });

  it('handles invalid JSON response bodies safely without throwing', async () => {
    const mockFetch = (async () =>
      new Response('<html>Bad Gateway</html>', {
        status: 502,
        headers: { 'Content-Type': 'text/html' },
      })) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({ erfNumber: '1029' });
      assert.strictEqual(result.kind, 'unavailable');
      assert.strictEqual(result.status, 502);
      assert.strictEqual(result.errorCode, null);
      assert.strictEqual(result.errorMessage, null);
      assert.deepStrictEqual(result.payload, {});
    });
  });

  it('returns network_error when fetch rejects', async () => {
    const boom = new Error('ECONNRESET');
    const mockFetch = (async () => {
      throw boom;
    }) as typeof fetch;

    await withMockFetch(mockFetch, async () => {
      const result = await lookupCommercialErf({ erfNumber: '1029' });
      assert.strictEqual(result.kind, 'network_error');
      assert.strictEqual(result.error, boom);
    });
  });

  it('applies resolveApiUrl when useResolvedApiUrl is true and omits suburb param when empty', async () => {
    const requestedUrls: string[] = [];
    const prevBase = process.env.VITE_API_BASE_URL;
    process.env.VITE_API_BASE_URL = 'https://api.capewise.test';

    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ erfNumber: '555', suburb: 'CLAREMONT' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockFetch(mockFetch, async () => {
        const result = await lookupCommercialErf({
          erfNumber: '555',
          suburb: '   ',
          useResolvedApiUrl: true,
        });
        assert.strictEqual(result.kind, 'ok');
        assert.strictEqual(
          requestedUrls[0],
          'https://api.capewise.test/api/commercial/lookup/erf?erfNumber=555'
        );
      });
    } finally {
      if (prevBase === undefined) {
        delete process.env.VITE_API_BASE_URL;
      } else {
        process.env.VITE_API_BASE_URL = prevBase;
      }
    }
  });
});
