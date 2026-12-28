/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Unit tests for openDataCatalogService.ts verifying explicit outFields
 *   projection (never outFields=*), verified Theme_Based CoCT URLs,
 *   citymaps -> esapqa host failover, and ArcGIS HTTP-200 { error } surfacing.
 *
 * RESPONSIBILITIES:
 *   - Verify buildDatasetOutFields emits OBJECTID + dataset.keyFields (no '*')
 *   - Verify queryOpenDatasetGeoJson sends explicit outFields in proxied query URL
 *   - Verify CoCT catalog datasets route to citymaps.capetown.gov.za first and
 *     fail over to esapqa.capetown.gov.za on HTTP 503 or ArcGIS { error }
 *   - Verify HTTP-200 { error } payloads throw ArcGisPayloadError instead of
 *     returning a silent empty FeatureCollection
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../openDataCatalogService, ../../lib/arcgisPayloadGuard
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_OPEN_DATASETS,
  buildDatasetOutFields,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
} from '../openDataCatalogService';
import { ArcGisPayloadError } from '../../lib/arcgisPayloadGuard';

describe('openDataCatalogService — explicit outFields, failover, and ArcGIS error surfacing', () => {
  it('uses verified Theme_Based paths on primary CoCT host for all 5 ODP_SPLIT datasets', () => {
    const odpIds = [
      'cct-myciti-stations',
      'cct-parking-zones',
      'cct-health-facilities',
      'cct-public-libraries',
      'cct-public-parks',
    ];
    for (const id of odpIds) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Missing curated dataset ${id}`);
      assert.match(
        ds.serviceUrl,
        /^https:\/\/citymaps\.capetown\.gov\.za\/agsext\/rest\/services\/Theme_Based\/ODP_SPLIT_\d+\/FeatureServer$/,
        `${id} should resolve to primary CoCT host Theme_Based path`
      );
    }
  });

  it('builds explicit outFields with OBJECTID + keyFields and never emits *', () => {
    for (const dataset of CURATED_OPEN_DATASETS) {
      const outFields = buildDatasetOutFields(dataset);
      assert.notEqual(outFields, '*');
      assert.ok(!outFields.split(',').includes('*'));
      assert.ok(outFields.split(',').includes('OBJECTID'));
      for (const field of dataset.keyFields) {
        assert.ok(outFields.split(',').includes(field));
      }
    }
  });

  it('queryOpenDatasetGeoJson emits explicit outFields and fails over from citymaps to esapqa', async () => {
    const dataset = getOpenDatasetById('cct-public-libraries')!;
    const seenTargetUrls: string[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      const rawUrl = String(input);
      const parsedProxy = new URL(rawUrl, 'http://localhost');
      const targetUrl = parsedProxy.searchParams.get('url') ?? '';
      seenTargetUrls.push(targetUrl);

      if (new URL(targetUrl).hostname === 'citymaps.capetown.gov.za') {
        return new Response('Service Unavailable', { status: 503 });
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 1, LIBRARY_NAME: 'Central Library', SUBURB: 'CBD' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const payload = await queryOpenDatasetGeoJson(dataset, {
      limit: 10,
      fetchImpl: mockFetch,
    });

    assert.equal(seenTargetUrls.length, 2);
    assert.equal(new URL(seenTargetUrls[0]).hostname, 'citymaps.capetown.gov.za');
    assert.equal(new URL(seenTargetUrls[1]).hostname, 'esapqa.capetown.gov.za');

    const queryParams = new URL(seenTargetUrls[0]).searchParams;
    assert.equal(queryParams.get('outFields'), 'OBJECTID,LIBRARY_NAME,SUBURB,WIFI_AVAILABLE');
    assert.equal(payload.recordCount, 1);
    assert.equal(payload.featureCollection.features.length, 1);
  });

  it('surfaces ArcGIS HTTP-200 { error } payloads as ArcGisPayloadError instead of empty FeatureCollection', async () => {
    const dataset = getOpenDatasetById('cct-land-parcels')!;
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 400, message: 'Unable to complete operation.' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    await assert.rejects(
      () => queryOpenDatasetGeoJson(dataset, { limit: 5, fetchImpl: mockFetch }),
      (err: unknown) =>
        err instanceof ArcGisPayloadError &&
        err.code === 400 &&
        /Unable to complete operation/.test(err.message)
    );
  });
});
