/**
 * ============================================================
 * FILE: src/server/routes/ogcRoutes.test.ts
 * PURPOSE:
 *   HTTP handler tests for POST /api/ogc/inspect and GET /api/ogc/proxy:
 *   SSRF rejection, XML capability probing (including HTTP 200 WMTS fallback),
 *   content-type allowlist, caching, per-tenant rate limiting, and tenant
 *   isolation on saved external layerIds.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  createOgcInspectHandler,
  createOgcProxyHandler,
  TenantSlidingWindowLimiter,
} from './ogcRoutes.ts';
import type { AuthedRequest } from '../authGuard.ts';

function buildTestServer(options: {
  tenantId?: string | null;
  uid?: string;
  isSuperAdmin?: boolean;
  authenticated?: boolean;
  inspectDeps?: Parameters<typeof createOgcInspectHandler>[0];
  proxyDeps?: Parameters<typeof createOgcProxyHandler>[0];
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (options.authenticated !== false) {
      (req as AuthedRequest).auth = {
        decodedToken: { uid: options.uid ?? 'user-a' } as AuthedRequest['auth']['decodedToken'],
        identity: {
          uid: options.uid ?? 'user-a',
          email: 'user@example.com',
          role: options.isSuperAdmin ? 'super_admin' : 'standard_user',
          isSuperAdmin: Boolean(options.isSuperAdmin),
          tenantId: options.tenantId === undefined ? 'tenant-a' : options.tenantId,
        },
      };
    }
    next();
  });

  app.post('/api/ogc/inspect', createOgcInspectHandler(options.inspectDeps));
  app.get('/api/ogc/proxy', createOgcProxyHandler(options.proxyDeps));
  return app;
}

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = await new Promise<ReturnType<express.Express['listen']>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const PUBLIC_LOOKUP = async () => [{ address: '93.184.216.34', family: 4 }];

describe('POST /api/ogc/inspect', () => {
  it('rejects private network URLs with 403 and invalid schemes with 400', async () => {
    const app = buildTestServer({
      inspectDeps: { lookupAll: PUBLIC_LOOKUP },
    });

    await withServer(app, async (baseUrl) => {
      const r1 = await fetch(`${baseUrl}/api/ogc/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://127.0.0.1:8080/geoserver/wms' }),
      });
      assert.equal(r1.status, 403);

      const r2 = await fetch(`${baseUrl}/api/ogc/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'file:///etc/passwd' }),
      });
      assert.equal(r2.status, 400);
    });
  });

  it('falls back to WMTS even when WMS probe returns HTTP 200 non-WMS XML and marks non-CORS as requiresProxy', async () => {
    const wmtsXml = `<?xml version="1.0"?>
      <Capabilities version="1.0.0">
        <ServiceIdentification><Title>Municipal Ortho</Title></ServiceIdentification>
        <Contents>
          <Layer>
            <Identifier>ortho_2025</Identifier>
            <Title>Ortho 2025</Title>
            <TileMatrixSetLink><TileMatrixSet>EPSG:3857</TileMatrixSet></TileMatrixSetLink>
          </Layer>
          <TileMatrixSet><Identifier>EPSG:3857</Identifier><SupportedCRS>EPSG:3857</SupportedCRS></TileMatrixSet>
        </Contents>
      </Capabilities>`;

    const app = buildTestServer({
      inspectDeps: {
        lookupAll: PUBLIC_LOOKUP,
        fetchImpl: async (url: string) => {
          if (url.includes('service=WMS')) {
            return new Response('<ServiceExceptionReport/>', {
              status: 200,
              headers: { 'content-type': 'application/xml' },
            });
          }
          return new Response(wmtsXml, {
            status: 200,
            headers: { 'content-type': 'application/xml' },
          });
        },
      },
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ogc/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://gis.municipality.example/wmts' }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        serviceType: string;
        requiresProxy: boolean;
        layers: Array<{ name: string }>;
      };
      assert.equal(data.serviceType, 'WMTS');
      assert.equal(data.requiresProxy, true);
      assert.equal(data.layers[0]?.name, 'ortho_2025');
    });
  });
});

describe('GET /api/ogc/proxy', () => {
  it('relays allowlisted PNG tiles, caches on repeat, and rejects HTML/SVG with 415', async () => {
    let fetchCount = 0;
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const app = buildTestServer({
      proxyDeps: {
        lookupAll: PUBLIC_LOOKUP,
        fetchImpl: async (url: string) => {
          fetchCount += 1;
          if (url.includes('evil.html')) {
            return new Response('<html><script>alert(1)</script></html>', {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            });
          }
          return new Response(pngBytes, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          });
        },
      },
    });

    await withServer(app, async (baseUrl) => {
      const target = encodeURIComponent('https://gis.municipality.example/tile/0/0/0.png');
      const r1 = await fetch(`${baseUrl}/api/ogc/proxy?url=${target}`);
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get('x-capewise-cache'), 'MISS');
      assert.equal(r1.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(fetchCount, 1);

      const r2 = await fetch(`${baseUrl}/api/ogc/proxy?url=${target}`);
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get('x-capewise-cache'), 'HIT');
      assert.equal(fetchCount, 1);

      const badTarget = encodeURIComponent('https://gis.municipality.example/evil.html');
      const r3 = await fetch(`${baseUrl}/api/ogc/proxy?url=${badTarget}`);
      assert.equal(r3.status, 415);
    });
  });

  it('enforces tenant isolation when proxying a saved layerId', async () => {
    const app = buildTestServer({
      tenantId: 'tenant-b',
      uid: 'user-b',
      proxyDeps: {
        lookupAll: PUBLIC_LOOKUP,
        lookupLayerOwner: async (layerId: string) =>
          layerId === 'ext-secret-layer'
            ? { tenantId: 'tenant-a', ownerUid: 'user-a' }
            : null,
        fetchImpl: async () =>
          new Response(Buffer.from([0x89, 0x50]), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          }),
      },
    });

    await withServer(app, async (baseUrl) => {
      const target = encodeURIComponent('https://gis.municipality.example/tile.png');
      const res = await fetch(
        `${baseUrl}/api/ogc/proxy?url=${target}&layerId=ext-secret-layer`,
      );
      assert.equal(res.status, 403);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'TENANT_FORBIDDEN');
    });
  });

  it('enforces per-tenant rate limiting with HTTP 429', async () => {
    const app = buildTestServer({
      tenantId: 'tenant-rate',
      proxyDeps: {
        lookupAll: PUBLIC_LOOKUP,
        tenantLimiter: new TenantSlidingWindowLimiter({ maxRequests: 1, windowMs: 60_000 }),
        fetchImpl: async () =>
          new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/geo+json' },
          }),
      },
    });

    await withServer(app, async (baseUrl) => {
      const target = encodeURIComponent('https://gis.municipality.example/data.geojson');
      const first = await fetch(`${baseUrl}/api/ogc/proxy?url=${target}`);
      assert.equal(first.status, 200);

      const second = await fetch(`${baseUrl}/api/ogc/proxy?url=${target}`);
      assert.equal(second.status, 429);
      assert.ok(second.headers.get('retry-after'));
    });
  });
});
