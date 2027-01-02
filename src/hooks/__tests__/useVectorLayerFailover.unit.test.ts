/**
 * ============================================================
 * FILE: src/hooks/__tests__/useVectorLayerFailover.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying FALLBACK_VECTOR_LAYERS Parks endpoint parity
 *   against COCT_ODP_LAYERS.parks.url and bounded primary-to-WCG mirror
 *   failover behavior under hanging and HTTP 429 primary endpoints.
 *
 * RESPONSIBILITIES:
 *   - Assert both `parks` and `odp_parks` in FALLBACK_VECTOR_LAYERS resolve
 *     to COCT_ODP_LAYERS.parks.url (ODP_SPLIT_2/FeatureServer/3)
 *   - Assert a hanging primary endpoint with a configured WCG mirror fails
 *     over to the secondary mirror in <= 10s without four sequential retries
 *   - Assert an HTTP 429 primary response with a configured WCG mirror fails
 *     over to the secondary mirror instead of returning zero features
 *
 * ARCHITECTURE ROLE:
 *   Offline blocking PR unit test discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../useVectorLayer (FALLBACK_VECTOR_LAYERS)
 *   - ../../lib/arcgis (fetchArcGISLayerAsGeoJSON)
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, WCG_MIRROR_FALLBACK_BY_PRIMARY_URL)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit tests for Parks fallback URLs and bounded
 *     primary-to-WCG mirror failover.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FALLBACK_VECTOR_LAYERS } from '../useVectorLayer';
import { fetchArcGISLayerAsGeoJSON } from '../../lib/arcgis';
import {
  COCT_ODP_LAYERS,
  WCG_MIRROR_FALLBACK_BY_PRIMARY_URL,
} from '../../registry/gisEndpoints';

describe('FALLBACK_VECTOR_LAYERS Parks parity', () => {
  it('resolves both parks and odp_parks to COCT_ODP_LAYERS.parks.url', () => {
    const parks = FALLBACK_VECTOR_LAYERS.find((layer) => layer.id === 'parks');
    const odpParks = FALLBACK_VECTOR_LAYERS.find((layer) => layer.id === 'odp_parks');

    assert.ok(parks, 'parks must exist in FALLBACK_VECTOR_LAYERS');
    assert.ok(odpParks, 'odp_parks must exist in FALLBACK_VECTOR_LAYERS');
    assert.equal(parks.url, COCT_ODP_LAYERS.parks.url);
    assert.equal(odpParks.url, COCT_ODP_LAYERS.parks.url);
    assert.ok(
      !parks.url.includes('Wetlands'),
      'parks fallback URL must not point to Wetlands',
    );
    assert.ok(
      !odpParks.url.includes('Wetlands'),
      'odp_parks fallback URL must not point to Wetlands',
    );
  });
});

describe('Mirrored ArcGIS primary-to-WCG failover contract', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as unknown as { window?: unknown }).window;

  beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
      location: { origin: 'http://localhost:3000' },
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  it('fails over from a hanging primary endpoint to its WCG mirror within 10s without 4 retry cycles', async () => {
    const primaryUrl = COCT_ODP_LAYERS.libraries.url;
    const secondaryMirrorUrl = WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[primaryUrl];
    assert.ok(secondaryMirrorUrl, 'libraries must have a configured WCG mirror');

    const requestedUpstreamUrls: string[] = [];
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const parsed = new URL(String(input));
      const upstream = parsed.searchParams.get('url') ?? '';
      requestedUpstreamUrls.push(upstream);

      if (upstream.startsWith(primaryUrl)) {
        // Simulate a hanging primary endpoint that never responds until aborted.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        });
      }

      const body = String(init?.body ?? '');
      if (body.includes('returnIdsOnly')) {
        return Promise.resolve(
          new Response(JSON.stringify({ objectIds: [101] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { OBJECTID: 101, NAME: 'Central Library' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    }) as typeof fetch;

    const start = Date.now();
    // Mirror the exact primary -> secondary failover flow used in useVectorLayer.ts
    const primaryResult = await fetchArcGISLayerAsGeoJSON(
      primaryUrl,
      '*',
      undefined,
      null,
      undefined,
      undefined,
      { fastFail: true },
    );
    const primaryFailedEmpty =
      Boolean((primaryResult as { fallback?: boolean }).fallback) &&
      primaryResult.features.length === 0;
    assert.equal(primaryFailedEmpty, true, 'hanging primary with fastFail must flag fallback: true');

    const mirrorResult = await fetchArcGISLayerAsGeoJSON(
      secondaryMirrorUrl,
      '*',
      undefined,
      null,
    );
    const elapsedMs = Date.now() - start;

    const primaryCalls = requestedUpstreamUrls.filter((u) => u.startsWith(primaryUrl));
    const mirrorCalls = requestedUpstreamUrls.filter((u) => u.startsWith(secondaryMirrorUrl));

    assert.equal(primaryCalls.length, 1, 'hanging primary must fail over after 1 bounded timeout window');
    assert.ok(mirrorCalls.length >= 1, 'secondary WCG mirror must be invoked on failover');
    assert.ok(elapsedMs <= 10_000, `failover must complete within 10s, took ${elapsedMs}ms`);
    assert.equal(mirrorResult.features.length, 1);
  });

  it('fails over from an HTTP 429 primary endpoint to its WCG mirror immediately', async () => {
    const primaryUrl = COCT_ODP_LAYERS.health.url;
    const secondaryMirrorUrl = WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[primaryUrl];
    assert.ok(secondaryMirrorUrl, 'health must have a configured WCG mirror');

    const requestedUpstreamUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const parsed = new URL(String(input));
      const upstream = parsed.searchParams.get('url') ?? '';
      requestedUpstreamUrls.push(upstream);

      const body = String(init?.body ?? '');
      if (upstream.startsWith(primaryUrl)) {
        if (body.includes('returnIdsOnly')) {
          return new Response(JSON.stringify({ objectIds: [1, 2, 3] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ code: 'RATE_LIMITED' }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (body.includes('returnIdsOnly')) {
        return new Response(JSON.stringify({ objectIds: [202] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 202, NAME: 'Groote Schuur Hospital' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const primaryResult = await fetchArcGISLayerAsGeoJSON(
      primaryUrl,
      '*',
      undefined,
      null,
      undefined,
      undefined,
      { fastFail: true },
    );
    assert.equal((primaryResult as { fallback?: boolean }).fallback, true);
    assert.equal(primaryResult.features.length, 0);

    const mirrorResult = await fetchArcGISLayerAsGeoJSON(
      secondaryMirrorUrl,
      '*',
      undefined,
      null,
    );
    assert.equal(mirrorResult.features.length, 1);
    const primaryChunkCalls = requestedUpstreamUrls.filter((u) => u.startsWith(primaryUrl));
    assert.equal(primaryChunkCalls.length, 2, 'primary should issue countReq + 1 chunk before stopping on 429');
  });
});
