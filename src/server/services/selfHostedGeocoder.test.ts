/**
 * ============================================================
 * FILE: src/server/services/selfHostedGeocoder.test.ts
 * PURPOSE:
 *   Unit tests verifying that selfHostedGeocoder.ts and osmGeocoder.ts
 *   route forward and reverse geocoding exclusively to the configured
 *   internal self-hosted geocoder endpoint and hard-block public
 *   nominatim.openstreetmap.org / third-party hosts.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  forwardGeocodeSelfHosted,
  reverseGeocodeSelfHosted,
  resolveSelfHostedGeocoderConfig,
} from './selfHostedGeocoder.ts';
import { createOsmGeocoderTool } from '../../agent-core/tools/osmGeocoder.ts';

test('resolveSelfHostedGeocoderConfig rejects public nominatim.openstreetmap.org', () => {
  const prev = process.env.SELF_HOSTED_GEOCODER_URL;
  process.env.SELF_HOSTED_GEOCODER_URL = 'https://nominatim.openstreetmap.org';
  try {
    assert.throws(
      () => resolveSelfHostedGeocoderConfig(),
      /disallowed external geocoder host/i,
    );
  } finally {
    if (prev === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = prev;
  }
});

test('forwardGeocodeSelfHosted calls internal Nominatim with za country scoping and returns [lng, lat]', async () => {
  const prevUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const prevProv = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';
  const calledUrls: string[] = [];

  try {
    const results = await forwardGeocodeSelfHosted('12 Main Road, Sea Point', {
      fetchImpl: (async (url: string | URL) => {
        calledUrls.push(String(url));
        return new Response(
          JSON.stringify([
            { display_name: '12 Main Road, Sea Point, Cape Town', lat: '-33.9165', lon: '18.3879', importance: 0.85 },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].source, 'self-hosted-geocoder');
    assert.strictEqual(results[0].lng, 18.3879);
    assert.strictEqual(results[0].lat, -33.9165);
    const calledUrl = new URL(calledUrls[0]);
    assert.strictEqual(calledUrl.origin, 'http://geocoder.internal:8080');
    assert.strictEqual(calledUrl.pathname, '/search');
    assert.strictEqual(calledUrl.searchParams.get('countrycodes'), 'za');
    assert.strictEqual(calledUrl.hostname, 'geocoder.internal');
  } finally {
    if (prevUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = prevUrl;
    if (prevProv === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = prevProv;
  }
});

test('reverseGeocodeSelfHosted rejects Null Island [0, 0] and parses self-hosted Pelias response', async () => {
  const prevUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const prevProv = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://pelias.internal:4000';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'pelias';

  try {
    const nullIsland = await reverseGeocodeSelfHosted(0, 0);
    assert.strictEqual(nullIsland, null);

    const rev = await reverseGeocodeSelfHosted(-33.9249, 18.4241, {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { label: 'Cape Town Civic Centre', confidence: 0.92 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch,
    });
    assert.ok(rev);
    assert.strictEqual(rev.source, 'self-hosted-geocoder');
    assert.strictEqual(rev.address, 'Cape Town Civic Centre');
    assert.strictEqual(rev.lng, 18.4241);
  } finally {
    if (prevUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = prevUrl;
    if (prevProv === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = prevProv;
  }
});

test('agent-core createOsmGeocoderTool uses self-hosted endpoint and declares internal egress', async () => {
  const calledUrls: string[] = [];
  const tool = createOsmGeocoderTool({
    fetch: (async (url: string | URL) => {
      calledUrls.push(String(url));
      return new Response(
        JSON.stringify([
          { display_name: 'Bellville, Cape Town', lat: '-33.9001', lon: '18.6294', importance: 0.8 },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch,
  } as any);

  assert.deepEqual(tool.egress, ['self-hosted-geocoder']);

  const prevUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';

  try {
    const out = await tool.handler({ query: 'Bellville' }, {
      userId: 'u1',
      tenantId: 't1',
      sessionId: 's1',
      signal: new AbortController().signal,
    } as any);
    assert.ok(Array.isArray(out.content) && out.content.length > 0);
    assert.strictEqual(calledUrls.length, 1);
    const calledUrl = new URL(calledUrls[0]);
    assert.strictEqual(calledUrl.origin, 'http://geocoder.internal:8080');
    assert.strictEqual(calledUrl.pathname, '/search');
    assert.strictEqual(calledUrl.hostname, 'geocoder.internal');
  } finally {
    if (prevUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = prevUrl;
  }
});
