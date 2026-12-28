/**
 * ============================================================
 * FILE: src/server/routes/supportRouteGuard.test.ts
 * PURPOSE:
 *   Regression guard verifying that the orphaned static file
 *   public/support.html stays absent, firebase.json permanently
 *   redirects /support.html to /support without disturbing SEO
 *   rewrites or CSP, and Express dev/prod routes permanently
 *   redirect /support.html (preserving query strings) while
 *   serving the React SPA shell on /support.
 *
 * RESPONSIBILITIES:
 *   - Assert public/support.html does not exist on disk
 *   - Assert firebase.json defines a 301 redirect /support.html -> /support,
 *     keeps all four static SEO landing page rewrites intact, and preserves
 *     script-src 'self' in Content-Security-Policy
 *   - Assert Express production SPA routes return HTTP 301 with preserved
 *     query parameters for /support.html and HTTP 200 SPA HTML for /support
 *   - Assert registerSupportHtmlRedirectRoute works standalone (dev branch)
 *     and is mounted in both dev and prod branches of server.ts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`src/**\/*.test.ts`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs/promises, node:path
 *   - express
 *   - ./productionSpaRoutes.ts
 *
 * RUN:
 *   npx tsx --test src/server/routes/supportRouteGuard.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import {
  registerProductionSpaRoutes,
  registerSupportHtmlRedirectRoute,
} from './productionSpaRoutes.ts';

const REPO_ROOT = path.resolve(new URL(import.meta.url).pathname, '..', '..', '..', '..');

const SAMPLE_SPA_HTML =
  '<!doctype html><html><head><title>CapeWise</title></head><body><div id="root"></div></body></html>';

interface FirebaseRedirect {
  source: string;
  destination: string;
  type: number;
}

interface FirebaseRewrite {
  source: string;
  destination: string;
}

interface FirebaseHeaderEntry {
  key: string;
  value: string;
}

interface FirebaseHeaderRule {
  source: string;
  headers: FirebaseHeaderEntry[];
}

interface FirebaseConfig {
  hosting?: {
    redirects?: FirebaseRedirect[];
    rewrites?: FirebaseRewrite[];
    headers?: FirebaseHeaderRule[];
  };
}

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

describe('Support route static-file absence and hosting guardrails', () => {
  it('public/support.html must not exist in the repository', async () => {
    const orphanedPath = path.join(REPO_ROOT, 'public', 'support.html');
    await assert.rejects(
      () => fsp.access(orphanedPath),
      (err: unknown) => {
        const code = (err as NodeJS.ErrnoException)?.code;
        return code === 'ENOENT';
      },
      'public/support.html must remain deleted so Vite does not emit dist/support.html',
    );
  });

  it('firebase.json redirects /support.html -> /support (301), preserves SEO rewrites, and keeps strict CSP', async () => {
    const raw = await fsp.readFile(path.join(REPO_ROOT, 'firebase.json'), 'utf8');
    const config = JSON.parse(raw) as FirebaseConfig;

    const redirects = config.hosting?.redirects ?? [];
    const supportRedirect = redirects.find(
      (r) => r.source === '/support.html' && r.destination === '/support',
    );
    assert.ok(
      supportRedirect,
      'firebase.json must define a redirect from /support.html to /support under hosting.redirects',
    );
    assert.equal(supportRedirect.type, 301, 'firebase.json /support.html redirect must use HTTP 301');

    const rewrites = config.hosting?.rewrites ?? [];
    const expectedSeoRewrites: FirebaseRewrite[] = [
      { source: '/cadastral-mapping-cape-town', destination: '/cadastral-mapping-cape-town.html' },
      { source: '/zoning-screening-cape-town', destination: '/zoning-screening-cape-town.html' },
      {
        source: '/municipal-rates-modelling-cape-town',
        destination: '/municipal-rates-modelling-cape-town.html',
      },
      {
        source: '/property-intelligence-cape-town',
        destination: '/property-intelligence-cape-town.html',
      },
    ];
    for (const expected of expectedSeoRewrites) {
      assert.ok(
        rewrites.some(
          (r) => r.source === expected.source && r.destination === expected.destination,
        ),
        `firebase.json must keep SEO rewrite ${expected.source} -> ${expected.destination}`,
      );
    }

    const globalHeaders = (config.hosting?.headers ?? []).find((h) => h.source === '/**');
    const cspHeader = globalHeaders?.headers.find((h) => h.key === 'Content-Security-Policy');
    assert.ok(cspHeader, 'firebase.json must preserve global Content-Security-Policy header');
    assert.ok(
      cspHeader.value.includes("script-src 'self'"),
      "firebase.json Content-Security-Policy must retain script-src 'self'",
    );
    assert.equal(
      cspHeader.value.includes("script-src 'unsafe-inline'"),
      false,
      'firebase.json Content-Security-Policy must not relax script-src with unsafe-inline',
    );
  });

  it('server.ts mounts registerSupportHtmlRedirectRoute in both dev and production branches', async () => {
    const serverSrc = await fsp.readFile(path.join(REPO_ROOT, 'server.ts'), 'utf8');

    const devBranchStart = serverSrc.indexOf('if (process.env.NODE_ENV !== "production")');
    const prodBranchStart = serverSrc.indexOf("const distPath = path.resolve(process.cwd(), 'dist')");
    const errorHandlerIdx = serverSrc.indexOf('setupServerErrorHandler(app)', prodBranchStart);

    assert.notEqual(devBranchStart, -1, 'server.ts must contain dev branch');
    assert.notEqual(prodBranchStart, -1, 'server.ts must contain production branch');
    assert.notEqual(errorHandlerIdx, -1, 'server.ts must contain setupServerErrorHandler');

    const devBlock = serverSrc.slice(devBranchStart, prodBranchStart);
    const devRedirectIdx = devBlock.indexOf('registerSupportHtmlRedirectRoute(app)');
    const viteMiddlewareIdx = devBlock.indexOf('app.use(vite.middlewares)');
    assert.notEqual(
      devRedirectIdx,
      -1,
      'server.ts dev branch must mount registerSupportHtmlRedirectRoute(app)',
    );
    assert.ok(
      devRedirectIdx < viteMiddlewareIdx,
      'server.ts dev branch must register /support.html redirect before vite.middlewares',
    );

    const prodBlock = serverSrc.slice(prodBranchStart, errorHandlerIdx);
    const prodRedirectIdx = prodBlock.indexOf('registerSupportHtmlRedirectRoute(app)');
    const staticDistIdx = prodBlock.indexOf('express.static(distPath');
    assert.notEqual(
      prodRedirectIdx,
      -1,
      'server.ts production branch must mount registerSupportHtmlRedirectRoute(app)',
    );
    assert.ok(
      prodRedirectIdx < staticDistIdx,
      'server.ts production branch must register /support.html redirect before express.static(distPath)',
    );
  });
});

describe('Express /support.html 301 redirect and /support SPA fallback', () => {
  it('redirects /support.html with HTTP 301 preserving query strings and serves SPA shell on /support', async () => {
    const app = express();
    registerProductionSpaRoutes(app, {
      distPath: path.join(REPO_ROOT, 'dist'),
      cachedIndexHtml: Buffer.from(SAMPLE_SPA_HTML, 'utf8'),
    });

    await withServer(app, async (baseUrl) => {
      const bareRedirect = await fetch(`${baseUrl}/support.html`, { redirect: 'manual' });
      assert.equal(bareRedirect.status, 301);
      assert.equal(bareRedirect.headers.get('location'), '/support');

      const queryRedirect = await fetch(
        `${baseUrl}/support.html?category=popia_paia_request`,
        { redirect: 'manual' },
      );
      assert.equal(queryRedirect.status, 301);
      assert.equal(
        queryRedirect.headers.get('location'),
        '/support?category=popia_paia_request',
      );

      const multiParamRedirect = await fetch(
        `${baseUrl}/support.html?category=parcel_discrepancy&erf=1234&suburb=Sea%20Point`,
        { redirect: 'manual' },
      );
      assert.equal(multiParamRedirect.status, 301);
      assert.equal(
        multiParamRedirect.headers.get('location'),
        '/support?category=parcel_discrepancy&erf=1234&suburb=Sea%20Point',
      );

      const emptyQueryRedirect = await fetch(`${baseUrl}/support.html?`, { redirect: 'manual' });
      assert.equal(emptyQueryRedirect.status, 301);
      assert.equal(emptyQueryRedirect.headers.get('location'), '/support');

      const supportPageRes = await fetch(`${baseUrl}/support`);
      assert.equal(supportPageRes.status, 200);
      assert.match(supportPageRes.headers.get('content-type') ?? '', /text\/html; charset=utf-8/i);
      assert.equal(await supportPageRes.text(), SAMPLE_SPA_HTML);

      const prefilledSupportRes = await fetch(
        `${baseUrl}/support?category=popia_paia_request`,
      );
      assert.equal(prefilledSupportRes.status, 200);
      assert.match(
        prefilledSupportRes.headers.get('content-type') ?? '',
        /text\/html; charset=utf-8/i,
      );
      assert.equal(await prefilledSupportRes.text(), SAMPLE_SPA_HTML);
    });
  });

  it('redirects /support.html before downstream dev middleware without intercepting /support', async () => {
    const app = express();
    registerSupportHtmlRedirectRoute(app);
    app.use((req, res) => {
      res.status(200).set('Content-Type', 'text/plain; charset=utf-8').send(`dev-next:${req.originalUrl}`);
    });

    await withServer(app, async (baseUrl) => {
      const redirectRes = await fetch(
        `${baseUrl}/support.html?category=popia_paia_request`,
        { redirect: 'manual' },
      );
      assert.equal(redirectRes.status, 301);
      assert.equal(
        redirectRes.headers.get('location'),
        '/support?category=popia_paia_request',
      );

      const passthroughRes = await fetch(`${baseUrl}/support?category=popia_paia_request`);
      assert.equal(passthroughRes.status, 200);
      assert.equal(await passthroughRes.text(), 'dev-next:/support?category=popia_paia_request');
    });
  });
});
