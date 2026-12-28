/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Unit tests for openDataCatalogService.ts verifying explicit outFields
 *   projections (no outFields=*), ArcGIS error payload rejection, and
 *   centralized citymaps.capetown.gov.za Theme_Based endpoints.
 *
 * RESPONSIBILITIES:
 *   - Verify buildExplicitOutFields() includes OBJECTID + keyFields without '*'
 *   - Verify queryOpenDatasetGeoJson() sends explicit outFields instead of '*'
 *   - Verify queryOpenDatasetGeoJson() throws on HTTP-200 { error } and HTTP 502
 *   - Verify CURATED_OPEN_DATASETS contains zero esapqa or dead Hosted URLs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by npm run test:unit and npm run test:discover.
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_OPEN_DATASETS,
  buildExplicitOutFields,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
} from '../openDataCatalogService';

const originalFetch = globalThis.fetch;

describe('openDataCatalogService', () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('CURATED_OPEN_DATASETS uses citymaps Theme_Based URLs and zero esapqa/Hosted URLs', () => {
    for (const dataset of CURATED_OPEN_DATASETS) {
      assert.ok(
        !dataset.serviceUrl.includes('esapqa.capetown.gov.za'),
        `${dataset.id} must not hardcode esapqa.capetown.gov.za`
      );
      assert.ok(
        !dataset.serviceUrl.includes('/arcgis/rest/services/Hosted/'),
        `${dataset.id} must not reference dead /arcgis/rest/services/Hosted/ path`
      );
    }
  });

  test('buildExplicitOutFields includes OBJECTID and deduplicated keyFields without wildcard', () => {
    assert.equal(
      buildExplicitOutFields(['STOP_NAME', 'ROUTE_CODE', 'objectid', '*']),
      'OBJECTID,STOP_NAME,ROUTE_CODE'
    );
    assert.equal(buildExplicitOutFields([]), 'OBJECTID');
  });

  test('queryOpenDatasetGeoJson sends explicit outFields instead of outFields=*', async () => {
    let capturedProxyUrl = '';
    globalThis.fetch = (async (input: string | URL | Request) => {
      capturedProxyUrl = String(input);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 1, STOP_NAME: 'Civic Centre' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );
    }) as typeof fetch;

    const dataset = getOpenDatasetById('cct-myciti-stations');
    assert.ok(dataset, 'cct-myciti-stations dataset must exist');

    const payload = await queryOpenDatasetGeoJson(dataset, { limit: 10 });
    assert.equal(payload.recordCount, 1);

    const proxyParams = new URL(capturedProxyUrl, 'http://localhost').searchParams;
    const upstreamUrl = new URL(proxyParams.get('url') ?? '');
    const outFields = upstreamUrl.searchParams.get('outFields');
    assert.notEqual(outFields, '*', 'queryOpenDatasetGeoJson must not send outFields=*');
    assert.equal(outFields, 'OBJECTID,STOP_NAME,ROUTE_CODE,ACCESSIBLE');
  });

  test('queryOpenDatasetGeoJson rejects HTTP-200 ArcGIS { error } payloads and HTTP 502 responses', async () => {
    const dataset = getOpenDatasetById('cct-myciti-stations');
    assert.ok(dataset);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 400, message: 'Invalid field name' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => queryOpenDatasetGeoJson(dataset),
      /Invalid field name/
    );

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Upstream ArcGIS error (500): Service failed' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => queryOpenDatasetGeoJson(dataset),
      /Proxy error 502/
    );
  });
});
