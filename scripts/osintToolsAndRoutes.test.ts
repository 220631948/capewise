/**
 * ============================================================
 * FILE: scripts/osintToolsAndRoutes.test.ts
 * PURPOSE:
 *   Unit tests verifying OSINT timeout enforcement, STAC Planetary Computer
 *   fallback, ODbL/Copernicus/ESA CC-BY attribution, and the new
 *   `western_cape_gis` and `streetview_metadata` agent-core tools.
 *
 * RUN:
 *   npx tsx --test scripts/osintToolsAndRoutes.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { queryFeatureServer, COCT_FEATURE_ENDPOINTS } from '../src/agent-core/tools/arcGisQuery';
import { createOsmQueryTool } from '../src/agent-core/tools/osmQuery';
import { createStacSentinelNdviTool } from '../src/agent-core/tools/stacSentinelNdvi';
import { createWesternCapeGisTool } from '../src/agent-core/tools/westernCapeGis';
import { createStreetViewMetadataTool } from '../src/agent-core/tools/streetViewMetadata';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '../src/agent-core/tools/registry';
import { validateDagPlan } from '../src/agent-core/planner/dagValidator';
import { getOsintAttribution } from '../src/server/http/osintEgressManifest';
import { registerPlacesRoutes } from '../src/server/routes/placesRoutes';
import type { AgentEngineDeps, AgentToolContext } from '../src/agent-core/types';

const TEST_CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'session-1',
  traceId: 'trace-osint-1',
  budgetRemainingCent: 1000,
};

function makeDeps(fetchImpl: typeof fetch): AgentEngineDeps {
  return {
    fetch: fetchImpl,
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'test-id',
  };
}

function makeHangingFetch(): typeof fetch {
  return ((_url: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new Error('aborted'));
      });
    })) as typeof fetch;
}

async function httpRequest(
  app: express.Express,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<{ status: number; headers: Record<string, string>; body: any }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        return reject(new Error('failed to bind ephemeral port'));
      }
      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const text = await res.text();
        let parsed: any = text;
        try {
          parsed = JSON.parse(text);
        } catch {
          // keep text
        }
        const headers: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
        server.close(() => resolve({ status: res.status, headers, body: parsed }));
      } catch (err) {
        server.close(() => reject(err));
      }
    });
  });
}

describe('OSINT timeout enforcement across arcGisQuery, placesRoutes, and stacSentinelNdvi', () => {
  it('arcGisQuery enforces per-request timeout via fetchWithOsintPolicy', async () => {
    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249] },
          makeHangingFetch(),
          { timeoutMs: 25 }
        ),
      /timed out after 25ms/
    );
  });

  it('placesRoutes GET /api/places/nearby and POST /api/places/nearbySearch enforce per-request timeout', async () => {
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-places-key-local';
    try {
      const app = express();
      app.use(express.json());
      registerPlacesRoutes(app, {
        getDb: () => null,
        adminAuth: null,
        mapsLimiter: (_req, _res, next) => next(),
        fetchImpl: makeHangingFetch(),
        timeoutMs: 25,
      });

      const nearbyRes = await httpRequest(
        app,
        'GET',
        '/api/places/nearby?lat=-33.9249&lng=18.4241&radius=800'
      );
      assert.strictEqual(nearbyRes.status, 500);

      const searchRes = await httpRequest(app, 'POST', '/api/places/nearbySearch', {
        center: [18.4241, -33.9249],
        radiusMeters: 800,
        categories: ['education'],
      });
      assert.strictEqual(searchRes.status, 502);
      assert.match(String(searchRes.body.details ?? ''), /timed out after 25ms/);
    } finally {
      if (prevKey === undefined) {
        delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      } else {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
      }
    }
  });
});

describe('stac_sentinel_ndvi fallback & Copernicus/ESA CC-BY attribution', () => {
  const sampleScene = {
    id: 'S2A_MSIL2A_20261220T082341_N0511_R121_T34HBH',
    properties: {
      datetime: '2026-12-20T08:23:41Z',
      'eo:cloud_cover': 6.4,
    },
    assets: {
      rendered_preview: { href: 'https://planetarycomputer.microsoft.com/preview.png' },
      B04: { href: 'https://planetarycomputer.microsoft.com/B04.tif' },
      B08: { href: 'https://planetarycomputer.microsoft.com/B08.tif' },
    },
  };

  it('emits Copernicus and ESA CC-BY attribution when Element84 primary succeeds', async () => {
    const tool = createStacSentinelNdviTool({
      fetch: (async (url: RequestInfo | URL) => {
        assert.strictEqual(new URL(String(url)).hostname, 'earth-search.aws.element84.com');
        return new Response(JSON.stringify({ features: [sampleScene] }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await tool.handler({ bbox: [18.38, -33.95, 18.46, -33.9] }, TEST_CTX);
    assert.strictEqual(result.evidence.length, 1);
    assert.strictEqual(result.evidence[0].sourceUrl, 'https://earth-search.aws.element84.com/v1');
    const joined = result.evidence[0].assertions.join(' | ');
    assert.match(joined, /Copernicus Sentinel-2/);
    assert.match(joined, /ESA.*CC BY/);
  });

  it('falls back to planetarycomputer.microsoft.com when earth-search returns HTTP 503', async () => {
    const calls: string[] = [];
    const tool = createStacSentinelNdviTool({
      fetch: (async (url: RequestInfo | URL) => {
        const u = String(url);
        calls.push(u);
        if (new URL(u).hostname === 'earth-search.aws.element84.com') {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(JSON.stringify({ features: [sampleScene] }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await tool.handler({ bbox: [18.38, -33.95, 18.46, -33.9] }, TEST_CTX);
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(new URL(calls[0]).hostname, 'earth-search.aws.element84.com');
    const fallbackUrl = new URL(calls[1]);
    assert.strictEqual(fallbackUrl.hostname, 'planetarycomputer.microsoft.com');
    assert.strictEqual(fallbackUrl.pathname, '/api/stac/v1/search');
    assert.strictEqual(result.evidence.length, 1);
    assert.strictEqual(
      result.evidence[0].sourceUrl,
      'https://planetarycomputer.microsoft.com/api/stac/v1'
    );
    const joined = result.evidence[0].assertions.join(' | ');
    assert.match(joined, /Copernicus Sentinel-2/);
    assert.match(joined, /ESA.*CC BY/);
    assert.match(joined, /Microsoft Planetary Computer/);
  });

  it('falls back to planetarycomputer.microsoft.com when earth-search times out', async () => {
    const calls: string[] = [];
    const tool = createStacSentinelNdviTool(
      {
        fetch: ((url: RequestInfo | URL, init?: RequestInit) => {
          const u = String(url);
          calls.push(u);
          if (new URL(u).hostname === 'earth-search.aws.element84.com') {
            return makeHangingFetch()(url, init);
          }
          return Promise.resolve(
            new Response(JSON.stringify({ features: [sampleScene] }), { status: 200 })
          );
        }) as typeof fetch,
      },
      { timeoutMs: 25 }
    );

    const result = await tool.handler({ bbox: [18.38, -33.95, 18.46, -33.9] }, TEST_CTX);
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(
      result.evidence[0].sourceUrl,
      'https://planetarycomputer.microsoft.com/api/stac/v1'
    );
    const joined = result.evidence[0].assertions.join(' | ');
    assert.match(joined, /Copernicus Sentinel-2/);
    assert.match(joined, /ESA.*CC BY/);
  });
});

describe('osm_query ODbL attribution alongside Overpass remarks', () => {
  it('always emits ODbL attribution even when payload.remark is present', async () => {
    const tool = createOsmQueryTool(
      makeDeps((async () =>
        new Response(
          JSON.stringify({
            remark: 'runtime note: partial timeout window applied',
            elements: [{ type: 'node', id: 101, lat: -33.9249, lon: 18.4241, tags: { amenity: 'school' } }],
          }),
          { status: 200 }
        )) as typeof fetch)
    );

    const result = await tool.handler({ query: '[out:json];node(101);out;' }, TEST_CTX);
    assert.strictEqual(result.evidence.length, 1);
    const assertions = result.evidence[0].assertions;
    assert.ok(
      assertions.some((a) => a.includes('Overpass remark: runtime note: partial timeout window applied')),
      'Overpass remark must be preserved'
    );
    assert.ok(
      assertions.includes('OSM data is © OpenStreetMap contributors (ODbL)'),
      'ODbL attribution must always be emitted alongside Overpass remark'
    );
  });
});

describe('western_cape_gis & streetview_metadata tools', () => {
  it('are registered in REGISTERED_TOOL_NAMES, built by createDefaultRegistry, and pass validateDagPlan', () => {
    assert.ok(REGISTERED_TOOL_NAMES.has('western_cape_gis'));
    assert.ok(REGISTERED_TOOL_NAMES.has('streetview_metadata'));

    const registry = createDefaultRegistry(
      makeDeps((async () => new Response('{}')) as typeof fetch)
    );
    const names = new Set(registry.map((t) => t.name));
    assert.ok(names.has('western_cape_gis'));
    assert.ok(names.has('streetview_metadata'));

    const planCheck = validateDagPlan({
      query: 'Check provincial overlays and Street View availability',
      steps: [
        {
          stepId: 's1',
          toolName: 'western_cape_gis',
          input: { center: [18.4241, -33.9249], layer: 'provincial_cadastre' },
          rationale: 'Query Western Cape provincial cadastre',
        },
        {
          stepId: 's2',
          toolName: 'streetview_metadata',
          input: { center: [18.4241, -33.9249], mode: 'availability' },
          rationale: 'Check Google Street View availability',
        },
      ],
    });
    assert.strictEqual(planCheck.valid, true, `Plan rejected: ${planCheck.error}`);
  });

  it('western_cape_gis rejects Null-Island [0,0] and emits manifest attribution on success', async () => {
    const tool = createWesternCapeGisTool({
      fetch: (async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: { FARM_NAME: 'Constantia' }, geometry: null }],
          }),
          { status: 200 }
        )) as typeof fetch,
    });

    await assert.rejects(
      () => tool.handler({ center: [0, 0] }, TEST_CTX),
      /Null-Island/
    );

    const res = await tool.handler(
      { center: [18.4241, -33.9249], layer: 'provincial_cadastre' },
      TEST_CTX
    );
    assert.strictEqual(res.evidence.length, 1);
    assert.ok(
      res.evidence[0].assertions.includes(getOsintAttribution('gis.westerncape.gov.za')),
      'western_cape_gis must emit manifest attribution'
    );
  });

  it('streetview_metadata rejects Null-Island [0,0] and emits manifest attribution on success', async () => {
    let requestedUrl = '';
    const tool = createStreetViewMetadataTool({
      fetch: (async (url: RequestInfo | URL) => {
        requestedUrl = String(url);
        return new Response(
          JSON.stringify({
            available: true,
            metadata: { status: 'OK', pano_id: 'pano-cpt-1', date: '2026-08' },
          }),
          { status: 200 }
        );
      }) as typeof fetch,
    });

    await assert.rejects(
      () => tool.handler({ center: [0, 0] }, TEST_CTX),
      /Null-Island/
    );

    const res = await tool.handler(
      { center: [18.4241, -33.9249], mode: 'availability' },
      TEST_CTX
    );
    assert.match(requestedUrl, /^\/api\/property\/streetview-availability\?/);
    assert.strictEqual(res.evidence.length, 1);
    assert.ok(
      res.evidence[0].assertions.includes(getOsintAttribution('maps.googleapis.com')),
      'streetview_metadata must emit manifest attribution'
    );
  });
});
