/**
 * ============================================================
 * FILE: src/server/routes/artifactCaching.test.ts
 * PURPOSE:
 *   Unit and HTTP regression tests verifying in-memory caching,
 *   single-flight cold-start coalescing, missing-artifact 404/503
 *   handling, dev mtimeMs revalidation, and zero synchronous fs calls
 *   across /app/map SSR, production SPA fallback, and
 *   GET /api/suburbs/choropleth.
 *
 * RESPONSIBILITIES:
 *   - Verify src/entry-server.tsx caches MapShell HTML, coalesces
 *     concurrent cold-start loads, recovers after ENOENT, and uses
 *     zero sync fs APIs
 *   - Verify productionSpaRoutes.ts serves cached HTML on /app/map and
 *     SPA fallback, preserves missing-asset 404s, falls back cleanly on
 *     SSR error, and runs zero sync fs calls per request
 *   - Verify suburbRoutes.ts caches GeoJSON in production with zero
 *     steady-state disk I/O, coalesces cold-start loads, recovers after
 *     missing-file 503, and revalidates mtimeMs outside production
 *
 * ARCHITECTURE ROLE:
 *   Regression suite wired into `npm run test:unit`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:fs/promises, node:os, node:path
 *   - express
 *   - ../../entry-server.tsx
 *   - ./productionSpaRoutes.ts
 *   - ./suburbRoutes.ts
 *
 * RUN:
 *   npx tsx --test src/server/routes/artifactCaching.test.ts
 * ============================================================
 */

import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  renderMapShell,
  warmMapShellCache,
  resetMapShellCache,
} from '../../entry-server.tsx';
import {
  preloadProductionIndexHtml,
  registerProductionSpaRoutes,
} from './productionSpaRoutes.ts';
import {
  loadChoroplethArtifact,
  warmChoroplethCache,
  resetChoroplethCache,
  registerSuburbRoutes,
} from './suburbRoutes.ts';

const REPO_ROOT = path.resolve(new URL(import.meta.url).pathname, '..', '..', '..', '..');

const SAMPLE_INDEX_HTML =
  '<!doctype html><html><head><title>CapeWise</title></head><body><div id="root"></div></body></html>';

const SAMPLE_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { suburb: 'Sea Point' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.38, -33.91],
            [18.39, -33.91],
            [18.39, -33.92],
            [18.38, -33.92],
            [18.38, -33.91],
          ],
        ],
      },
    },
  ],
};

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
  ],
};

async function withServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

describe('static sync-fs guardrails on production hot paths', () => {
  it('src/entry-server.tsx contains zero existsSync or readFileSync calls', async () => {
    const src = stripComments(await fsp.readFile(path.join(REPO_ROOT, 'src/entry-server.tsx'), 'utf8'));
    assert.equal(/\bexistsSync\b/.test(src), false, 'src/entry-server.tsx must not call existsSync');
    assert.equal(/\breadFileSync\b/.test(src), false, 'src/entry-server.tsx must not call readFileSync');
  });

  it('src/server/routes/suburbRoutes.ts contains zero statSync or readFileSync calls', async () => {
    const src = stripComments(
      await fsp.readFile(path.join(REPO_ROOT, 'src/server/routes/suburbRoutes.ts'), 'utf8'),
    );
    assert.equal(/\bstatSync\b/.test(src), false, 'suburbRoutes.ts must not call statSync');
    assert.equal(/\breadFileSync\b/.test(src), false, 'suburbRoutes.ts must not call readFileSync');
  });

  it('server.ts production block and productionSpaRoutes.ts contain zero fs.existsSync calls', async () => {
    const spaSrc = stripComments(
      await fsp.readFile(path.join(REPO_ROOT, 'src/server/routes/productionSpaRoutes.ts'), 'utf8'),
    );
    assert.equal(/\bexistsSync\b/.test(spaSrc), false, 'productionSpaRoutes.ts must not call existsSync');
    assert.equal(/\breadFileSync\b/.test(spaSrc), false, 'productionSpaRoutes.ts must not call readFileSync');

    const serverSrc = await fsp.readFile(path.join(REPO_ROOT, 'server.ts'), 'utf8');
    const prodStart = serverSrc.indexOf("const distPath = path.resolve(process.cwd(), 'dist')");
    assert.notEqual(prodStart, -1, 'server.ts must contain production distPath block');
    const prodEnd = serverSrc.indexOf('setupServerErrorHandler(app)', prodStart);
    assert.notEqual(prodEnd, -1, 'server.ts must contain setupServerErrorHandler after production block');
    const prodBlock = stripComments(serverSrc.slice(prodStart, prodEnd));
    assert.equal(
      /\bexistsSync\b/.test(prodBlock),
      false,
      'server.ts production block must not call fs.existsSync',
    );
  });
});

describe('MapShell SSR caching (src/entry-server.tsx)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    resetMapShellCache();
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'capewise-ssr-'));
  });

  afterEach(async () => {
    mock.restoreAll();
    resetMapShellCache();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('coalesces concurrent cold-start calls and reuses cached HTML with zero subsequent disk reads', async () => {
    const indexPath = path.join(tmpDir, 'index.html');
    await fsp.writeFile(indexPath, SAMPLE_INDEX_HTML, 'utf8');

    const readSpy = mock.method(fsp, 'readFile');

    const results = await Promise.all([
      renderMapShell(tmpDir),
      renderMapShell(tmpDir),
      renderMapShell(tmpDir),
      renderMapShell(tmpDir),
    ]);

    assert.equal(readSpy.mock.callCount(), 1, 'concurrent cold-start calls must coalesce onto one readFile');
    for (const html of results) {
      assert.equal(html, results[0]);
      assert.ok(html.includes('CapeWise Interactive Spatial Intelligence Map'));
      assert.ok(html.includes('id="app-root-container"'));
    }

    // Subsequent steady-state calls must execute zero disk reads
    const cached = await renderMapShell(tmpDir);
    assert.equal(cached, results[0]);
    assert.equal(readSpy.mock.callCount(), 1, 'cached renderMapShell must not touch disk again');
  });

  it('warmMapShellCache preloads cache and returns null without throwing when dist/index.html is missing', async () => {
    const missing = await warmMapShellCache(tmpDir);
    assert.equal(missing, null);

    // Once index.html appears, renderMapShell recovers because the failed promise was cleared
    await fsp.writeFile(path.join(tmpDir, 'index.html'), SAMPLE_INDEX_HTML, 'utf8');
    const warmed = await warmMapShellCache(tmpDir);
    assert.ok(warmed && warmed.includes('CapeWise Interactive Spatial Intelligence Map'));

    const readSpy = mock.method(fsp, 'readFile');
    const afterWarm = await renderMapShell(tmpDir);
    assert.equal(afterWarm, warmed);
    assert.equal(readSpy.mock.callCount(), 0, 'warmed cache must serve without reading disk');
  });
});

describe('Production /app/map and SPA fallback routes (productionSpaRoutes.ts)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    resetMapShellCache();
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'capewise-spa-'));
  });

  afterEach(async () => {
    mock.restoreAll();
    resetMapShellCache();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('serves cached SSR /app/map and SPA fallback with zero sync fs calls on steady-state requests', async () => {
    await fsp.writeFile(path.join(tmpDir, 'index.html'), SAMPLE_INDEX_HTML, 'utf8');
    const cachedIndexHtml = await preloadProductionIndexHtml(tmpDir);
    assert.ok(Buffer.isBuffer(cachedIndexHtml));
    await warmMapShellCache(tmpDir);

    const app = express();
    registerProductionSpaRoutes(app, { distPath: tmpDir, cachedIndexHtml });

    const existsSyncSpy = mock.method(fs, 'existsSync');
    const readFileSyncSpy = mock.method(fs, 'readFileSync');
    const statSyncSpy = mock.method(fs, 'statSync');

    await withServer(app, async (baseUrl) => {
      const mapRes = await fetch(`${baseUrl}/app/map`);
      assert.equal(mapRes.status, 200);
      assert.match(mapRes.headers.get('content-type') ?? '', /text\/html; charset=utf-8/i);
      const mapBody = await mapRes.text();
      assert.ok(mapBody.includes('CapeWise Interactive Spatial Intelligence Map'));

      const spaRes = await fetch(`${baseUrl}/app/suburbs`);
      assert.equal(spaRes.status, 200);
      assert.match(spaRes.headers.get('content-type') ?? '', /text\/html; charset=utf-8/i);
      assert.equal(await spaRes.text(), SAMPLE_INDEX_HTML);

      const htmlPathRes = await fetch(`${baseUrl}/legacy.html`);
      assert.equal(htmlPathRes.status, 200);
      assert.equal(await htmlPathRes.text(), SAMPLE_INDEX_HTML);

      const supportRedirectRes = await fetch(`${baseUrl}/support.html`, { redirect: 'manual' });
      assert.equal(supportRedirectRes.status, 301);
      assert.equal(supportRedirectRes.headers.get('location'), '/support');

      const supportQueryRedirectRes = await fetch(
        `${baseUrl}/support.html?category=popia_paia_request&erf=1234`,
        { redirect: 'manual' },
      );
      assert.equal(supportQueryRedirectRes.status, 301);
      assert.equal(
        supportQueryRedirectRes.headers.get('location'),
        '/support?category=popia_paia_request&erf=1234',
      );

      const missingAssetRes = await fetch(`${baseUrl}/missing-bundle.js`);
      assert.equal(missingAssetRes.status, 404);
      assert.equal(await missingAssetRes.text(), 'Asset not found');
    });

    assert.equal(existsSyncSpy.mock.callCount(), 0, 'hot path must execute zero fs.existsSync calls');
    assert.equal(readFileSyncSpy.mock.callCount(), 0, 'hot path must execute zero fs.readFileSync calls');
    assert.equal(statSyncSpy.mock.callCount(), 0, 'hot path must execute zero fs.statSync calls');
  });

  it('falls back to cached dist/index.html when renderMapShell throws, and returns 404 when absent', async () => {
    const appWithCache = express();
    registerProductionSpaRoutes(appWithCache, {
      distPath: tmpDir,
      cachedIndexHtml: Buffer.from(SAMPLE_INDEX_HTML, 'utf8'),
      renderMapShell: async () => {
        throw new Error('simulated SSR failure');
      },
    });

    await withServer(appWithCache, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/app/map`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html; charset=utf-8/i);
      assert.equal(await res.text(), SAMPLE_INDEX_HTML);
    });

    const cachedMissing = await preloadProductionIndexHtml(tmpDir);
    assert.equal(cachedMissing, null);

    const appWithoutCache = express();
    registerProductionSpaRoutes(appWithoutCache, {
      distPath: tmpDir,
      cachedIndexHtml: cachedMissing,
    });

    await withServer(appWithoutCache, async (baseUrl) => {
      const mapRes = await fetch(`${baseUrl}/app/map`);
      assert.equal(mapRes.status, 404);
      assert.equal(await mapRes.text(), 'Not Found');

      const rootRes = await fetch(`${baseUrl}/`);
      assert.equal(rootRes.status, 404);
      assert.equal(await rootRes.text(), 'Not Found');
    });
  });
});

describe('Suburb choropleth caching (src/server/routes/suburbRoutes.ts)', () => {
  let tmpDir: string;
  let originalNodeEnv: string | undefined;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(async () => {
    originalNodeEnv = process.env.NODE_ENV;
    originalFetch = globalThis.fetch;
    resetChoroplethCache();
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'capewise-choropleth-'));
  });

  afterEach(async () => {
    mock.restoreAll();
    globalThis.fetch = originalFetch;
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    resetChoroplethCache();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('coalesces concurrent production cold-start loads and performs zero disk I/O after first load', async () => {
    process.env.NODE_ENV = 'production';
    const geoPath = path.join(tmpDir, 'suburb-choropleth.geojson');
    await fsp.writeFile(geoPath, JSON.stringify(SAMPLE_GEOJSON), 'utf8');

    const readSpy = mock.method(fsp, 'readFile');
    const statSpy = mock.method(fsp, 'stat');

    const results = await Promise.all([
      loadChoroplethArtifact(geoPath),
      loadChoroplethArtifact(geoPath),
      loadChoroplethArtifact(geoPath),
      loadChoroplethArtifact(geoPath),
    ]);

    assert.equal(readSpy.mock.callCount(), 1, 'concurrent cold-start loads must coalesce onto one readFile');
    assert.equal(statSpy.mock.callCount(), 0, 'production mode must not call stat');
    assert.equal(results[0].artifact.features.length, 1);

    // Subsequent calls execute zero disk calls even if file is removed
    await fsp.unlink(geoPath);
    const cached = await loadChoroplethArtifact(geoPath);
    assert.equal(cached.artifact.features.length, 1);
    assert.equal(readSpy.mock.callCount(), 1);
    assert.equal(statSpy.mock.callCount(), 0);
  });

  it('clears failed in-flight promise so retries recover once the choropleth artifact appears', async () => {
    process.env.NODE_ENV = 'production';
    const geoPath = path.join(tmpDir, 'missing-choropleth.geojson');

    await assert.rejects(() => loadChoroplethArtifact(geoPath));
    assert.equal(await warmChoroplethCache(geoPath), null);

    await fsp.writeFile(geoPath, JSON.stringify(SAMPLE_GEOJSON), 'utf8');
    const recovered = await loadChoroplethArtifact(geoPath);
    assert.equal(recovered.artifact.features.length, 1);
  });

  it('revalidates mtimeMs asynchronously outside production so local data refreshes work without restart', async () => {
    process.env.NODE_ENV = 'development';
    const geoPath = path.join(tmpDir, 'suburb-choropleth.geojson');
    await fsp.writeFile(geoPath, JSON.stringify(SAMPLE_GEOJSON), 'utf8');

    const first = await loadChoroplethArtifact(geoPath);
    assert.equal(first.artifact.features.length, 1);

    const updated = {
      type: 'FeatureCollection',
      features: [
        ...SAMPLE_GEOJSON.features,
        {
          type: 'Feature',
          properties: { suburb: 'Athlone' },
          geometry: SAMPLE_GEOJSON.features[0].geometry,
        },
      ],
    };
    await fsp.writeFile(geoPath, JSON.stringify(updated), 'utf8');
    // Bump mtime explicitly to avoid filesystem timestamp granularity flakiness
    const future = new Date(Date.now() + 5000);
    await fsp.utimes(geoPath, future, future);

    const refreshed = await loadChoroplethArtifact(geoPath);
    assert.equal(refreshed.artifact.features.length, 2);
  });

  it('GET /api/suburbs/choropleth executes zero sync fs calls during steady-state production requests', async () => {
    process.env.NODE_ENV = 'production';
    await warmChoroplethCache();

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.startsWith('http://127.0.0.1:')) {
        return originalFetch(input, init);
      }
      return new Response(JSON.stringify(MOCK_ROLL_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const app = express();
    registerSuburbRoutes(app);

    const existsSyncSpy = mock.method(fs, 'existsSync');
    const readFileSyncSpy = mock.method(fs, 'readFileSync');
    const statSyncSpy = mock.method(fs, 'statSync');

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/suburbs/choropleth?metric=medianValueZar`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
      const body = (await res.json()) as {
        type: string;
        metric: string;
        features: Array<{ properties: Record<string, unknown> }>;
      };
      assert.equal(body.type, 'FeatureCollection');
      assert.equal(body.metric, 'medianValueZar');
      assert.ok(body.features.length > 0);
    });

    assert.equal(existsSyncSpy.mock.callCount(), 0);
    assert.equal(readFileSyncSpy.mock.callCount(), 0);
    assert.equal(statSyncSpy.mock.callCount(), 0);
  });
});
