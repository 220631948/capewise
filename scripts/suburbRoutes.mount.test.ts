/**
 * ============================================================
 * FILE: scripts/suburbRoutes.mount.test.ts
 * PURPOSE:
 *   Verifies that server.ts mounts registerSuburbRoutes(app) before the
 *   unmatched /api 404 catch-all and SPA fallback, and tests the mounted
 *   GET /api/suburbs and GET /api/suburbs/choropleth HTTP contracts.
 *
 * RESPONSIBILITIES:
 *   - Assert server.ts imports and invokes registerSuburbRoutes(app)
 *   - Assert registration occurs before the /api 404 catch-all and SPA fallback
 *   - Exercise GET /api/suburbs (validation, sorting/pagination, upstream errors)
 *   - Exercise GET /api/suburbs/choropleth (metric validation, FeatureCollection, errors)
 *
 * ARCHITECTURE ROLE:
 *   Regression gate wired into `npm run test:quality` preventing /api/suburbs
 *   and /api/suburbs/choropleth from silently drifting unmounted or 404ing.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - express
 *   - ../src/server/routes/suburbRoutes.ts
 *
 * RUN:
 *   npx tsx --test scripts/suburbRoutes.mount.test.ts
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { registerSuburbRoutes } from '../src/server/routes/suburbRoutes.ts';
import { resetSuburbListCache } from '../src/services/suburbRegistryService.ts';

const REPO_ROOT = resolve(new URL(import.meta.url).pathname, '..', '..');

const MOCK_ROLL_RESPONSE = {
  features: [
    {
      attributes: {
        OFFICIAL_SUBURB: 'Sea Point',
        GV2022_VAL: 3000000,
        GV2025_VAL: 3400000,
        MED_LAND_EXTENT_m2: 400,
        MED_TOT_BLD_AREA_m2: 260,
        NUM_RES_PROP: 1800,
      },
    },
    {
      attributes: {
        OFFICIAL_SUBURB: 'Athlone',
        GV2022_VAL: 900000,
        GV2025_VAL: 950000,
        MED_LAND_EXTENT_m2: 350,
        MED_TOT_BLD_AREA_m2: 160,
        NUM_RES_PROP: 4200,
      },
    },
  ],
};

async function requestJson(
  app: express.Express,
  path: string
): Promise<{ status: number; contentType: string | null; body: any }> {
  return new Promise((resolvePromise, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        return reject(new Error('Failed to bind ephemeral port'));
      }
      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}${path}`);
        const contentType = res.headers.get('content-type');
        const text = await res.text();
        let body: any;
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
        server.close(() => resolvePromise({ status: res.status, contentType, body }));
      } catch (err) {
        server.close(() => reject(err));
      }
    });
  });
}

function buildTestApp(): express.Express {
  const app = express();
  registerSuburbRoutes(app);
  // Mirror server.ts unmatched /api catch-all to prove mounted routes take precedence
  app.use((req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'not_found' });
    }
    next();
  });
  return app;
}

describe('suburbRoutes mount and HTTP contract', () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    resetSuburbListCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetSuburbListCache();
  });

  it('server.ts imports and mounts registerSuburbRoutes(app) before /api 404 and SPA fallback', () => {
    const serverSource = readFileSync(resolve(REPO_ROOT, 'server.ts'), 'utf8');

    assert.match(
      serverSource,
      /import\s*\{\s*registerSuburbRoutes\s*\}\s*from\s*['"]\.\/src\/server\/routes\/suburbRoutes(?:\.ts)?['"]/,
      'server.ts must import registerSuburbRoutes from ./src/server/routes/suburbRoutes'
    );

    const mountIdx = serverSource.indexOf('registerSuburbRoutes(app)');
    assert.notEqual(mountIdx, -1, 'server.ts must invoke registerSuburbRoutes(app)');

    const apiNotFoundIdx = serverSource.indexOf("req.path.startsWith('/api/')");
    assert.notEqual(apiNotFoundIdx, -1, 'server.ts must contain /api 404 catch-all');
    assert.ok(
      mountIdx < apiNotFoundIdx,
      'registerSuburbRoutes(app) must be mounted before the /api 404 catch-all'
    );

    const spaFallbackIdx = serverSource.indexOf('if (process.env.NODE_ENV !== "production")');
    assert.notEqual(spaFallbackIdx, -1, 'server.ts must contain SPA/Vite fallback block');
    assert.ok(
      mountIdx < spaFallbackIdx,
      'registerSuburbRoutes(app) must be mounted before SPA fallback middleware'
    );
  });

  it('GET /api/suburbs rejects invalid sort keys and directions with 400 (never 404)', async () => {
    const app = buildTestApp();

    const badSort = await requestJson(app, '/api/suburbs?sort=invalid');
    assert.equal(badSort.status, 400);
    assert.equal(badSort.body.error, 'invalid_sort_key');

    const badDir = await requestJson(app, '/api/suburbs?dir=sideways');
    assert.equal(badDir.status, 400);
    assert.equal(badDir.body.error, 'invalid_sort_direction');
  });

  it('GET /api/suburbs returns 200 paginated JSON payload when valuation roll responds', async () => {
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      assert.match(url, /Valuations_Suburbs_for_2022_and_2025/);
      return new Response(JSON.stringify(MOCK_ROLL_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = buildTestApp();
    const res = await requestJson(app, '/api/suburbs?search=sea&sort=medianValueZar&dir=desc&page=1&pageSize=10');

    assert.equal(res.status, 200);
    assert.match(res.contentType ?? '', /application\/json/);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.pageSize, 10);
    assert.equal(res.body.totalPages, 1);
    assert.equal(res.body.suburbs.length, 1);
    assert.equal(res.body.suburbs[0].suburb, 'Sea Point');
    assert.equal(res.body.suburbs[0].medianValueZar, 3400000);
    assert.ok(typeof res.body.source === 'string' && res.body.source.length > 0);
    assert.ok(typeof res.body.lastUpdated === 'string');
  });

  it('GET /api/suburbs serves repeated search, sort, and page requests from the valuation cache', async () => {
    let upstreamCalls = 0;
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      upstreamCalls += 1;
      return new Response(JSON.stringify(MOCK_ROLL_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = buildTestApp();
    const first = await requestJson(app, '/api/suburbs?search=sea&sort=medianValueZar&dir=desc&page=1');
    const second = await requestJson(app, '/api/suburbs?search=ath&sort=suburb&dir=asc&page=1');
    const third = await requestJson(app, '/api/suburbs?sort=propertyCount&dir=desc&page=1&pageSize=2');

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 200);
    assert.equal(second.body.suburbs[0].suburb, 'Athlone');
    assert.equal(upstreamCalls, 1, 'repeated /api/suburbs queries within TTL must hit cache');
  });

  it('GET /api/suburbs maps upstream failures to 502/504 (never 404)', async () => {
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      return new Response('Upstream error', { status: 503 });
    }) as typeof fetch;

    const app = buildTestApp();
    const unavailableRes = await requestJson(app, '/api/suburbs');
    assert.equal(unavailableRes.status, 502);
    assert.equal(unavailableRes.body.error, 'UPSTREAM_UNAVAILABLE');

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      const timeoutErr = new Error('timed out');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }) as typeof fetch;

    const timeoutRes = await requestJson(app, '/api/suburbs');
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.body.error, 'UPSTREAM_TIMEOUT');
  });

  it('GET /api/suburbs/summary returns metro totals, medians, valuation bands, top lists, and attribution', async () => {
    let upstreamCalls = 0;
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      upstreamCalls += 1;
      return new Response(JSON.stringify(MOCK_ROLL_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = buildTestApp();
    const res = await requestJson(app, '/api/suburbs/summary');

    assert.equal(res.status, 200);
    assert.match(res.contentType ?? '', /application\/json/);
    assert.equal(res.body.totalSuburbs, 2);
    assert.equal(res.body.valuedSuburbs, 2);
    assert.equal(res.body.totalProperties, 6000);
    assert.equal(res.body.medianValuationZar, 2175000);
    assert.equal(res.body.medianZarPerSqm, 5607);
    assert.equal(res.body.medianValueChangePct, 9.5);
    assert.ok(Array.isArray(res.body.valuationBands) && res.body.valuationBands.length === 5);
    assert.equal(res.body.valuationBands[0].label, '< R1M');
    assert.equal(res.body.valuationBands[0].suburbCount, 1);
    assert.equal(res.body.valuationBands[2].label, 'R2.5M – R5M');
    assert.equal(res.body.valuationBands[2].suburbCount, 1);
    assert.equal(res.body.topByValuation[0].suburb, 'Sea Point');
    assert.equal(res.body.topByGrowth[0].suburb, 'Sea Point');
    assert.equal(res.body.topByZarPerSqm[0].suburb, 'Sea Point');
    assert.match(res.body.source, /City of Cape Town Open Data Portal/);
    assert.equal(
      res.body.provenanceBadge,
      'CCT Open Data Portal — municipal valuation roll GV2025',
    );
    assert.ok(typeof res.body.lastUpdated === 'string');

    // Filtered summary reuses cache
    const filtered = await requestJson(app, '/api/suburbs/summary?search=ath');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.totalSuburbs, 1);
    assert.equal(filtered.body.totalProperties, 4200);
    assert.equal(filtered.body.medianValuationZar, 950000);
    assert.equal(upstreamCalls, 1, 'summary requests within TTL must reuse valuation cache');
  });

  it('GET /api/suburbs/summary maps upstream failures to 502 and 504', async () => {
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      return new Response('Upstream error', { status: 503 });
    }) as typeof fetch;

    const app = buildTestApp();
    const unavailableRes = await requestJson(app, '/api/suburbs/summary');
    assert.equal(unavailableRes.status, 502);
    assert.equal(unavailableRes.body.error, 'UPSTREAM_UNAVAILABLE');

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      const timeoutErr = new Error('timed out');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }) as typeof fetch;

    const timeoutRes = await requestJson(app, '/api/suburbs/summary');
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.body.error, 'UPSTREAM_TIMEOUT');
  });

  it('GET /api/suburbs/choropleth validates metric and returns non-404 FeatureCollection or 503', async () => {
    const app = buildTestApp();

    const badMetric = await requestJson(app, '/api/suburbs/choropleth?metric=invalid');
    assert.equal(badMetric.status, 400);
    assert.equal(badMetric.body.error, 'invalid_metric');

    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      return new Response(JSON.stringify(MOCK_ROLL_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const choroplethRes = await requestJson(app, '/api/suburbs/choropleth?metric=zarPerSqm');
    assert.notEqual(choroplethRes.status, 404);
    assert.match(choroplethRes.contentType ?? '', /application\/json/);

    const artifactExists = existsSync(resolve(REPO_ROOT, 'public/data/suburb-choropleth.geojson'));
    if (artifactExists) {
      assert.equal(choroplethRes.status, 200);
      assert.equal(choroplethRes.body.type, 'FeatureCollection');
      assert.equal(choroplethRes.body.metric, 'zarPerSqm');
      assert.ok(Array.isArray(choroplethRes.body.features) && choroplethRes.body.features.length > 0);
      assert.equal(typeof choroplethRes.body.matched, 'number');
      assert.equal(typeof choroplethRes.body.unmatched, 'number');
    } else {
      assert.equal(choroplethRes.status, 503);
      assert.equal(choroplethRes.body.error, 'CHOROPLETH_UNAVAILABLE');
    }
  });
});
