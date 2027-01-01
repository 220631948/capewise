/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/browserProxyRouting.test.ts
 * PURPOSE:
 *   Verifies that browser-side geospatial fetches for hosts omitted from
 *   PRODUCTION_CONTENT_SECURITY_POLICY connect-src route through /api/proxy
 *   on the active API origin while Node/server-side contexts keep direct
 *   upstream fetches intact.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveBrowserProxyUrl() behavior in Node and browser contexts
 *   - Verify hpozLiveAdapter routes esapqa.capetown.gov.za through /api/proxy
 *     in browsers unless deps.endpoint is provided, returning DATA-022 live data
 *   - Verify OsmTransportProvider routes Overpass POST probes and queries
 *     through /api/proxy in browsers without forbidden User-Agent headers
 *   - Verify UsgsSeismicProvider routes earthquake.usgs.gov GET requests
 *     through /api/proxy in browsers
 *   - Verify StacSentinelProvider keeps Element84 direct and routes fallback
 *     planetarycomputer.microsoft.com POST requests through /api/proxy in browsers
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - resolveBrowserProxyUrl() unit tests
 *   - Browser vs Node routing assertions for all four geospatial adapters
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/apiConfig
 *   - @/services/DataGovernor
 *   - @/services/planning/hpozLiveAdapter
 *   - @/services/geospatialProviders/OsmTransportProvider
 *   - @/services/geospatialProviders/UsgsSeismicProvider
 *   - @/services/geospatialProviders/StacSentinelProvider
 *
 * DATA FLOW:
 *   Input: Simulated browser window.location + mocked fetch implementations
 *   Output: Strict assertions on proxied vs direct URLs, headers, and payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify browser /api/proxy routing and Node direct-fetch parity.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { resolveBrowserProxyUrl } from '@/utils/apiConfig';
import { dataGovernor } from '@/services/DataGovernor';
import {
  clearLiveHpozCache,
  evaluateHeritageLive,
  fetchLiveHpozFeatures,
} from '@/services/planning/hpozLiveAdapter';
import { OsmTransportProvider } from '@/services/geospatialProviders/OsmTransportProvider';
import { UsgsSeismicProvider } from '@/services/geospatialProviders/UsgsSeismicProvider';
import { StacSentinelProvider } from '@/services/geospatialProviders/StacSentinelProvider';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_WINDOW = (globalThis as { window?: unknown }).window;

function installSimulatedBrowserWindow(url: string): void {
  const parsed = new URL(url);
  (globalThis as { window?: unknown }).window = {
    location: {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port,
      origin: parsed.origin,
      href: parsed.href,
    },
  };
}

function restoreWindow(): void {
  if (ORIGINAL_WINDOW === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = ORIGINAL_WINDOW;
  }
}

const SAMPLE_HPOZ_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 3,
        CNSR_AREA: 'Green Point HPOZ',
        GZT_NMBR: '4899',
        GZT_DATE: 779328000000,
        STTS: 'Declared',
        GRD: 'Grade 2',
        ML: 'Local',
        PLAN_NMBR: 'TPZ11293',
        FILE_NMBR: 'TP2428/20',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.405, -33.913],
            [18.412, -33.913],
            [18.412, -33.908],
            [18.405, -33.908],
            [18.405, -33.913],
          ],
        ],
      },
    },
  ],
};

beforeEach(() => {
  dataGovernor.clear();
  clearLiveHpozCache();
  restoreWindow();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  restoreWindow();
  dataGovernor.clear();
  clearLiveHpozCache();
});

describe('resolveBrowserProxyUrl()', () => {
  it('returns direct upstream URL in Node / server-side contexts', () => {
    const upstream = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';
    assert.strictEqual(resolveBrowserProxyUrl(upstream), upstream);
  });

  it('routes external URLs through /api/proxy on the Azure API origin on Firebase Hosting', () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/heritage');
    const upstream = 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query?f=geojson';
    const proxied = resolveBrowserProxyUrl(upstream);
    const parsed = new URL(proxied);
    assert.strictEqual(parsed.origin, 'https://capewise-fd-dev-api.azurewebsites.net');
    assert.strictEqual(parsed.pathname, '/api/proxy');
    assert.strictEqual(parsed.searchParams.get('url'), upstream);
  });

  it('routes external URLs through same-origin /api/proxy on localhost', () => {
    installSimulatedBrowserWindow('http://127.0.0.1:3001/app/heritage');
    const upstream = 'https://overpass-api.de/api/interpreter';
    const proxied = resolveBrowserProxyUrl(upstream);
    const parsed = new URL(proxied);
    assert.strictEqual(parsed.origin, 'http://127.0.0.1:3001');
    assert.strictEqual(parsed.pathname, '/api/proxy');
    assert.strictEqual(parsed.searchParams.get('url'), upstream);
  });
});

describe('hpozLiveAdapter — browser /api/proxy routing vs Node direct fetch', () => {
  it('routes browser GET requests through /api/proxy and returns live DATA-022 provenance', async () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/heritage');
    const capturedUrls: string[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_HPOZ_GEOJSON), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    }) as typeof fetch;

    const result = await evaluateHeritageLive([18.408, -33.91], undefined, {
      fetchImpl: mockFetch,
    });

    assert.strictEqual(capturedUrls.length, 1);
    const parsed = new URL(capturedUrls[0]);
    assert.strictEqual(parsed.origin, 'https://capewise-fd-dev-api.azurewebsites.net');
    assert.strictEqual(parsed.pathname, '/api/proxy');
    assert.ok(parsed.searchParams.get('url')?.startsWith('https://esapqa.capetown.gov.za/'));
    assert.strictEqual(result.dataSource, 'cct-odp-split3-live');
    assert.strictEqual(result.datasetId, 'DATA-022');
    assert.strictEqual(result.verdict, 'INSIDE_MAPPED_HPOZ');
  });

  it('bypasses /api/proxy when a custom deps.endpoint is explicitly supplied in browser mode', async () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/heritage');
    const capturedUrls: string[] = [];

    const mockFetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_HPOZ_GEOJSON), { status: 200 });
    }) as typeof fetch;

    await fetchLiveHpozFeatures({
      endpoint: 'https://custom-test-endpoint.local/hpoz/query',
      fetchImpl: mockFetch,
    });

    assert.strictEqual(capturedUrls.length, 1);
    assert.ok(capturedUrls[0].startsWith('https://custom-test-endpoint.local/hpoz/query?'));
  });

  it('keeps direct upstream fetch in Node contexts without /api/proxy', async () => {
    const capturedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_HPOZ_GEOJSON), { status: 200 });
    }) as typeof fetch;

    await fetchLiveHpozFeatures({ fetchImpl: mockFetch });

    assert.strictEqual(capturedUrls.length, 1);
    assert.ok(capturedUrls[0].startsWith('https://esapqa.capetown.gov.za/'));
  });
});

describe('OsmTransportProvider — browser server-side transit routes vs Node Overpass gateway', () => {
  it('routes checkHealth() and transit queries to server /api/context/transit* routes in browsers', async () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/map');
    const calls: Array<{ url: string; method?: string; headers: Record<string, string>; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const headerRecord: Record<string, string> = {};
      headers.forEach((v, k) => {
        headerRecord[k.toLowerCase()] = v;
      });
      const url = String(input);
      calls.push({
        url,
        method: init?.method,
        headers: headerRecord,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url.includes('/api/context/transit/health')) {
        return new Response(
          JSON.stringify({
            status: 'ready',
            message: 'Overpass endpoint operational',
            lastChecked: new Date().toISOString(),
            latencyMs: 12,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          transitScore: 65,
          nearestTransitStop: {
            id: 'osm_101',
            name: 'Civic Centre',
            type: 'bus_stop',
            coordinates: [18.4242, -33.9248],
            distanceMeters: 15,
          },
          busStopsCount500m: 1,
          railStationsCount1000m: 0,
          taxiRanksCount1000m: 0,
          walkabilityAssessment: 'GOOD',
          amenities: [],
          retrievedAt: new Date().toISOString(),
          attribution: '© OpenStreetMap contributors (ODbL 1.0)',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new OsmTransportProvider();
    const health = await provider.checkHealth();
    assert.strictEqual(health.status, 'ready');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(new URL(calls[0].url).pathname, '/api/context/transit/health');
    assert.strictEqual(calls[0].method, 'GET');
    assert.strictEqual(calls[0].headers['user-agent'], undefined, 'Browser requests must not send User-Agent');

    calls.length = 0;
    const transit = await provider.getPropertyTransitSummary(18.4241, -33.9249, 800);
    assert.strictEqual(transit.state, 'LIVE');
    assert.strictEqual(calls.length, 1);
    const transitUrl = new URL(calls[0].url);
    assert.strictEqual(transitUrl.pathname, '/api/context/transit');
    assert.strictEqual(transitUrl.searchParams.get('lon'), '18.4241');
    assert.strictEqual(transitUrl.searchParams.get('lat'), '-33.9249');
    assert.strictEqual(transitUrl.searchParams.get('radiusMeters'), '800');
    assert.strictEqual(calls[0].headers['user-agent'], undefined);
  });

  it('uses a single gateway-governed health check with compliant contact User-Agent in Node contexts', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const headerRecord: Record<string, string> = {};
      headers.forEach((v, k) => {
        headerRecord[k.toLowerCase()] = v;
      });
      calls.push({ url: String(input), headers: headerRecord });
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as typeof fetch;

    const provider = new OsmTransportProvider();
    await provider.checkHealth();
    assert.strictEqual(calls.length, 1, 'checkHealth must probe only the single active Overpass endpoint');
    assert.strictEqual(calls[0].url, 'https://overpass-api.de/api/interpreter');
    assert.notStrictEqual(calls[0].headers['user-agent'], 'CapeWise-GIS/2.0');
    assert.match(calls[0].headers['user-agent'] ?? '', /^CapeWise\/1\.0 \(.+\)$/);
  });
});

describe('UsgsSeismicProvider — browser /api/proxy GET routing', () => {
  it('routes checkHealth() and fetchRegionalEvents() through /api/proxy in browsers', async () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/map');
    const capturedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us-proxy-1',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.5, -33.9, 10] },
              properties: { title: 'M 3.0 - Western Cape', mag: 3.0, time: Date.now() },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new UsgsSeismicProvider();
    const health = await provider.checkHealth();
    assert.strictEqual(health.status, 'ready');
    const events = await provider.fetchRegionalEvents();
    assert.strictEqual(events.length, 1);

    assert.strictEqual(capturedUrls.length, 2);
    assert.strictEqual(new URL(capturedUrls[0]).pathname, '/api/proxy');
    assert.strictEqual(
      new URL(capturedUrls[0]).searchParams.get('url'),
      'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
    );
    assert.strictEqual(new URL(capturedUrls[1]).pathname, '/api/proxy');
    assert.strictEqual(
      new URL(capturedUrls[1]).searchParams.get('url'),
      'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson',
    );
  });
});

describe('StacSentinelProvider — browser /api/proxy fallback routing', () => {
  it('keeps Element84 direct and routes Planetary Computer fallback POST through /api/proxy in browsers', async () => {
    installSimulatedBrowserWindow('https://capewise-fd-dev.web.app/app/map');
    const calls: Array<{ url: string; method?: string; contentType: string | null; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method,
        contentType: headers.get('content-type'),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (url.startsWith('https://earth-search.aws.element84.com/')) {
        return new Response('Primary unavailable', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              id: 'S2A_PC_FALLBACK_001',
              properties: { datetime: '2026-12-29T08:30:00Z', 'eo:cloud_cover': 4.2 },
              assets: {},
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const provider = new StacSentinelProvider();
    const scenes = await provider.fetchStacScenes([18.4, -33.95, 18.45, -33.9], 30);

    assert.strictEqual(scenes.length, 1);
    assert.strictEqual(scenes[0].id, 'S2A_PC_FALLBACK_001');
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(calls[0].url, 'https://earth-search.aws.element84.com/v1/search');

    const fallbackParsed = new URL(calls[1].url);
    assert.strictEqual(fallbackParsed.origin, 'https://capewise-fd-dev-api.azurewebsites.net');
    assert.strictEqual(fallbackParsed.pathname, '/api/proxy');
    assert.strictEqual(
      fallbackParsed.searchParams.get('url'),
      'https://planetarycomputer.microsoft.com/api/stac/v1/search',
    );
    assert.strictEqual(calls[1].method, 'POST');
    assert.strictEqual(calls[1].contentType, 'application/json');
    assert.ok(calls[1].body && JSON.parse(calls[1].body).collections.includes('sentinel-2-l2a'));
  });
});
