/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/coctSchemaAndErrorGuards.unit.test.ts
 * PURPOSE:
 *   Deterministic offline unit tests verifying:
 *   - searchCCTParcels uses canonical CoCT Property/FeatureServer/0 fields
 *     (PRTY_NMBR, OFC_SBRB_NAME, ALT_NAME) and preserves SQL single-quote escaping
 *   - proxiedFetch and normalizeGeoJSON reject HTTP 200 ArcGIS error envelopes
 *   - searchCCTParcels never caches HTTP 200 ArcGIS error envelopes in geoJsonQueryCache
 *   - queryFeatureServer rejects HTTP 200 ArcGIS error envelopes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { queryFeatureServer, COCT_FEATURE_ENDPOINTS } from '@/agent-core/tools/arcGisQuery';
import { normalizeGeoJSON, searchCCTParcels } from '@/source_connectors/cctOpenDataClient';
import { ArcGisEnvelopeError, extractArcGisError } from '@/utils/arcgisErrorEnvelope';

describe('CoCT schema fields and HTTP 200 ArcGIS error-envelope guards', () => {
  test('extractArcGisError and normalizeGeoJSON reject HTTP 200 ArcGIS error envelopes', () => {
    const errorPayload = {
      error: {
        code: 400,
        message: 'Unable to complete operation.',
        details: ["'outFields' parameter is invalid"],
      },
    };
    const extracted = extractArcGisError(errorPayload);
    assert.ok(extracted);
    assert.equal(extracted.code, 400);
    assert.equal(extracted.message, 'Unable to complete operation.');

    assert.throws(() => normalizeGeoJSON(errorPayload), ArcGisEnvelopeError);

    const validFc = { type: 'FeatureCollection', features: [] };
    assert.equal(extractArcGisError(validFc), null);
    assert.deepEqual(normalizeGeoJSON(validFc), validFc);
  });

  test('queryFeatureServer rejects HTTP 200 ArcGIS error envelopes', async () => {
    const mockFetch = (async () =>
      ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          error: {
            code: 400,
            message: 'Unable to complete operation.',
            details: ["'outFields' parameter is invalid"],
          },
        }),
      }) as Response) as typeof fetch;

    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249], outFields: ['OBJECTID'] },
          mockFetch
        ),
      (err: unknown) => err instanceof ArcGisEnvelopeError && err.code === 400
    );
  });

  test('searchCCTParcels queries PRTY_NMBR for numeric terms, OFC_SBRB_NAME/ALT_NAME for text, escapes single quotes, and never caches HTTP 200 ArcGIS error envelopes', async () => {
    const originalFetch = globalThis.fetch;
    const prevViteBase = process.env.VITE_API_BASE_URL;
    const prevApiBase = process.env.API_BASE_URL;
    process.env.VITE_API_BASE_URL = 'http://127.0.0.1:3000';
    process.env.API_BASE_URL = 'http://127.0.0.1:3000';

    const requestedUrls: string[] = [];
    let attemptForRetryTerm = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);

      const parsedOuter = new URL(urlStr);
      const innerUrl = parsedOuter.searchParams.get('url') ?? '';
      const innerWhere = innerUrl ? new URL(innerUrl).searchParams.get('where') ?? '' : '';

      if (innerWhere.includes('RETRYERR')) {
        attemptForRetryTerm += 1;
        if (attemptForRetryTerm === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 400,
                message: 'Unable to complete operation.',
                details: ['simulated upstream error'],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 501,
                geometry: { type: 'Point', coordinates: [18.42, -33.92] },
                properties: { OBJECTID: 501, PRTY_NMBR: '501', OFC_SBRB_NAME: 'RETRYERR' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 1,
              geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              properties: { OBJECTID: 1, PRTY_NMBR: '998877', OFC_SBRB_NAME: 'CLIFTON' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      // 1. Numeric query -> PRTY_NMBR
      await searchCCTParcels('998877');
      const numericInner = new URL(new URL(requestedUrls[0]).searchParams.get('url') ?? '');
      const numericWhere = numericInner.searchParams.get('where') ?? '';
      assert.equal(numericWhere, "PRTY_NMBR = '998877'");
      assert.equal(numericWhere.includes('TAG_VALUE'), false);

      // 2. Text query with apostrophe -> OFC_SBRB_NAME / ALT_NAME + escaped single quote
      await searchCCTParcels("O'Connor");
      const textInner = new URL(new URL(requestedUrls[1]).searchParams.get('url') ?? '');
      const textWhere = textInner.searchParams.get('where') ?? '';
      assert.equal(
        textWhere,
        "OFC_SBRB_NAME LIKE 'O''CONNOR%' OR ALT_NAME LIKE 'O''CONNOR%'"
      );
      assert.equal(textWhere.includes('Town_name'), false);
      assert.equal(textWhere.includes('MUNICNAME'), false);

      // 3. HTTP 200 ArcGIS error envelope -> returns empty FC and is NOT cached in geoJsonQueryCache
      const firstRetryRes = await searchCCTParcels('retryerr');
      assert.deepEqual(firstRetryRes.features, []);
      assert.equal(attemptForRetryTerm, 1);

      const secondRetryRes = await searchCCTParcels('retryerr');
      assert.equal(attemptForRetryTerm, 2, 'Error envelope must not have been cached in geoJsonQueryCache');
      assert.equal(secondRetryRes.features.length, 1);
      assert.equal(secondRetryRes.features[0].properties.PRTY_NMBR, '501');
    } finally {
      globalThis.fetch = originalFetch;
      if (prevViteBase === undefined) {
        delete process.env.VITE_API_BASE_URL;
      } else {
        process.env.VITE_API_BASE_URL = prevViteBase;
      }
      if (prevApiBase === undefined) {
        delete process.env.API_BASE_URL;
      } else {
        process.env.API_BASE_URL = prevApiBase;
      }
    }
  });
});
