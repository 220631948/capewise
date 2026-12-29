/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/searchCctStreetAddresses.unit.test.ts
 * PURPOSE:
 *   Unit tests for client-side City of Cape Town street-address search
 *   (`searchCctStreetAddresses` in `src/source_connectors/cctOpenDataClient.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify street-address queries hit both `STREET_ADDRESS_NUMBERS_ENDPOINT`
 *     (`ODP_SPLIT_6/FeatureServer/1`) and `parcelsEndpoint` via `/api/proxy`
 *   - Verify single quotes are escaped in ArcGIS `WHERE` clauses
 *   - Verify Null Island `[0,0]` and out-of-Western-Cape features are rejected
 *   - Verify duplicate addresses across layers collapse while distinct addresses remain
 *   - Verify AbortSignal cancellation propagates AbortError
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run via `tsx --test`.
 *
 * KEY ELEMENTS:
 *   - searchCctStreetAddresses
 *   - STREET_ADDRESS_NUMBERS_ENDPOINT
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cctOpenDataClient
 *
 * DATA FLOW:
 *   Input: street address query strings + mocked global fetch responses
 *   Output: assertions on proxied URLs, escaped WHERE clauses, and validated CctAddressRecord[]
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for `searchCctStreetAddresses`.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/source_connectors/__tests__/searchCctStreetAddresses.unit.test.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  searchCctStreetAddresses,
  STREET_ADDRESS_NUMBERS_ENDPOINT,
  CCT_OPEN_DATA_CONFIG,
} from '../cctOpenDataClient';

function withMockedWindowAndFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
  fn: () => Promise<void>,
): Promise<void> {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).window = {
    location: {
      origin: 'http://localhost:3000',
      protocol: 'http:',
      hostname: 'localhost',
      port: '3000',
    },
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;

  return fn().finally(() => {
    (globalThis as Record<string, unknown>).window = prevWindow;
    globalThis.fetch = prevFetch;
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('searchCctStreetAddresses queries street address points and parcel street fields via /api/proxy and deduplicates results', async () => {
  const requestedTargets: string[] = [];

  await withMockedWindowAndFetch(
    (url) => {
      const parsed = new URL(url);
      assert.equal(parsed.pathname, '/api/proxy');
      const upstream = parsed.searchParams.get('url') ?? '';
      requestedTargets.push(upstream);

      if (upstream.startsWith(STREET_ADDRESS_NUMBERS_ENDPOINT)) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4105, -33.9278] },
              properties: {
                OBJECTID: 101,
                ADR_NO: 14,
                STR_NAME: 'KLOOF',
                FULL_ADR: '14 KLOOF ROAD',
                OFC_SBRB_NAME: 'GARDENS',
              },
            },
          ],
        });
      }

      if (upstream.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            // Duplicate of the street address point above — should be deduplicated
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.4104, -33.9277], [18.4106, -33.9277], [18.4106, -33.9279], [18.4104, -33.9279], [18.4104, -33.9277]]],
              },
              properties: {
                OBJECTID: 201,
                ADR_NO: 14,
                STR_NAME: 'KLOOF',
                LU_STR_NAME_TYPE: 'ROAD',
                OFC_SBRB_NAME: 'GARDENS',
              },
            },
            // Distinct street address from parcel layer — should be retained
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.3891, -33.9182], [18.3893, -33.9182], [18.3893, -33.9184], [18.3891, -33.9184], [18.3891, -33.9182]]],
              },
              properties: {
                OBJECTID: 202,
                ADR_NO: 14,
                STR_NAME: 'KLOOF',
                LU_STR_NAME_TYPE: 'ROAD',
                OFC_SBRB_NAME: 'SEA POINT',
              },
            },
          ],
        });
      }

      return jsonResponse({ type: 'FeatureCollection', features: [] });
    },
    async () => {
      const results = await searchCctStreetAddresses('14 Kloof Road');
      assert.equal(requestedTargets.length, 2);
      assert.ok(requestedTargets.some((u) => u.startsWith(STREET_ADDRESS_NUMBERS_ENDPOINT)));
      assert.ok(requestedTargets.some((u) => u.startsWith(CCT_OPEN_DATA_CONFIG.parcelsEndpoint)));
      assert.equal(results.length, 2);
      assert.equal(results[0].fullAdr, '14 KLOOF ROAD, GARDENS');
      assert.equal(results[0].center.lng, 18.4105);
      assert.equal(results[0].center.lat, -33.9278);
      assert.equal(results[0].provenance, 'cct-odp-street-address-numbers');
      assert.equal(results[1].fullAdr, '14 KLOOF ROAD, SEA POINT');
    },
  );
});

test('searchCctStreetAddresses escapes single quotes in ArcGIS WHERE clauses', async () => {
  const whereClauses: string[] = [];

  await withMockedWindowAndFetch(
    (url) => {
      const upstream = new URL(url).searchParams.get('url') ?? '';
      const upstreamUrl = new URL(upstream);
      const where = upstreamUrl.searchParams.get('where') ?? '';
      whereClauses.push(where);
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    },
    async () => {
      await searchCctStreetAddresses("7 O'Connor Road");
      assert.equal(whereClauses.length, 2);
      for (const clause of whereClauses) {
        assert.ok(clause.includes("O''CONNOR"), `Expected escaped quote in WHERE clause: ${clause}`);
        assert.ok(!clause.includes("O'CONNOR"), `Found unescaped single quote in WHERE clause: ${clause}`);
      }
    },
  );
});

test('searchCctStreetAddresses rejects Null Island and out-of-Western-Cape coordinates', async () => {
  await withMockedWindowAndFetch(
    (url) => {
      const upstream = new URL(url).searchParams.get('url') ?? '';
      if (upstream.startsWith(STREET_ADDRESS_NUMBERS_ENDPOINT)) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            // Null Island — must be rejected
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [0, 0] },
              properties: { OBJECTID: 301, FULL_ADR: '1 NULL ISLAND RD', OFC_SBRB_NAME: 'CAPE TOWN' },
            },
            // Johannesburg — outside Western Cape bounds, must be rejected
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [28.0473, -26.2041] },
              properties: { OBJECTID: 302, FULL_ADR: '1 COMMISSIONER ST', OFC_SBRB_NAME: 'JOHANNESBURG' },
            },
            // Valid Cape Town coordinate — must be kept
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4201, -33.9225] },
              properties: { OBJECTID: 303, FULL_ADR: '22 LONG STREET', OFC_SBRB_NAME: 'CAPE TOWN CBD' },
            },
          ],
        });
      }
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    },
    async () => {
      const results = await searchCctStreetAddresses('22 Long Street');
      assert.equal(results.length, 1);
      assert.equal(results[0].objectId, 303);
      assert.equal(results[0].fullAdr, '22 LONG STREET, CAPE TOWN CBD');
    },
  );
});

test('searchCctStreetAddresses skips pure numeric ERF queries and propagates AbortError', async () => {
  let fetchCalls = 0;

  await withMockedWindowAndFetch(
    () => {
      fetchCalls += 1;
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    },
    async () => {
      const numericResults = await searchCctStreetAddresses('12345');
      assert.deepEqual(numericResults, []);
      assert.equal(fetchCalls, 0);

      const controller = new AbortController();
      controller.abort();
      await assert.rejects(
        () => searchCctStreetAddresses('10 Adderley Street', { signal: controller.signal }),
        (err: unknown) => err instanceof Error && err.name === 'AbortError',
      );
      assert.equal(fetchCalls, 0);
    },
  );
});
