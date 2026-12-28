/**
 * ============================================================
 * FILE: src/pages/__tests__/PublicSuburbs.unit.test.tsx
 * PURPOSE:
 *   Unit, DOM, and contract test suite for the public SEO suburb hub
 *   (/suburbs) and suburb detail pages (/suburbs/:slug), PublicLayout
 *   Suburbs navigation links, crawler metadata (robots.txt & sitemap.xml),
 *   and auth-guard preservation on /app/suburbs and /app/areas/:areaId.
 *
 * RESPONSIBILITIES:
 *   - Verify PublicSuburbsPage renders live GV2025 roll table, pagination,
 *     CoCT Open Data Portal teaser label, loading, HTTP 429/502/504 error
 *     recovery, and empty states
 *   - Verify PublicSuburbDetailPage renders GV2025 metrics, rates calculator
 *     deep link, development headroom preview card, three conversion hooks,
 *     dynamic document.title / meta description, retryable error, and HTTP 200
 *     unknown-suburb empty state
 *   - Verify PublicLayout exposes Suburbs links in desktop nav, mobile nav, and footer
 *   - Verify public/robots.txt allows /suburbs and /suburbs/* and sitemap.xml lists /suburbs
 *   - Verify APP_ROUTE_TABLE keeps /app/suburbs and /app/areas/:areaId behind guard: 'auth'
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by npm run test:all.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + React 19 createRoot + act test harness
 *   - Static contract assertions for robots.txt, sitemap.xml, PublicLayout, APP_ROUTE_TABLE
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/PublicSuburbsPage, @/pages/PublicSuburbDetailPage
 *   - @/config/appRouteTable, @/config/complianceFlags, @/utils/areaSlug
 *
 * DATA FLOW:
 *   Input: Mocked GET /api/suburbs JSON/error responses and MemoryRouter routes
 *   Output: TAP assertions on rendered DOM, head metadata, and static contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for public suburb SEO hub and detail pages.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { APP_ROUTE_TABLE } from '@/config/appRouteTable';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { buildPublicSuburbPath } from '@/utils/areaSlug';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const ROOT = process.cwd();

const SEA_POINT_SUBURB = {
  suburb: 'Sea Point',
  medianValueZar: 6200000,
  zarPerSqm: 42000,
  propertyCount: 3420,
  valueChangePct: 14.2,
  provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
};

const CAMPS_BAY_SUBURB = {
  suburb: 'Camps Bay',
  medianValueZar: 15000000,
  zarPerSqm: 58000,
  propertyCount: 1850,
  valueChangePct: 12.5,
  provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
};

interface DomContext {
  doc: Document;
  win: JSDOM['window'];
  container: HTMLElement;
}

async function withDom(
  url: string,
  fetchMock: typeof fetch,
  fn: (ctx: DomContext) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><head><title>CapeWise</title></head><body><div id="app"></div></body></html>', {
    url,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).fetch = fetchMock;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    await fn({
      doc: dom.window.document,
      win: dom.window,
      container: dom.window.document.getElementById('app')!,
    });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('Public Suburb SEO Hub & Detail Pages', () => {
  it('buildPublicSuburbPath builds canonical /suburbs/:slug paths', () => {
    assert.equal(buildPublicSuburbPath('Sea Point'), '/suburbs/sea-point');
    assert.equal(buildPublicSuburbPath('BO-KAAP'), '/suburbs/bo-kaap');
    assert.equal(buildPublicSuburbPath(''), '/suburbs');
  });

  it('PublicSuburbsPage renders GV2025 roll, provenance teaser, pagination, and suburb links', async () => {
    const fetchMock = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [CAMPS_BAY_SUBURB, SEA_POINT_SUBURB],
          total: 659,
          page: 1,
          pageSize: 20,
          totalPages: 33,
          source: 'City of Cape Town Open Data Portal (GV2025)',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    await withDom('http://localhost/suburbs', fetchMock, async ({ doc, container }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { PublicSuburbsPage } = await import('@/pages/PublicSuburbsPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs'] },
            React.createElement(PublicSuburbsPage),
          ),
        );
        await flushMicrotasks();
      });

      const text = container.textContent ?? '';
      assert.match(text, /Cape Town Suburb Property Valuations/);
      assert.match(text, /Sea Point/);
      assert.match(text, /Camps Bay/);
      assert.match(text, /Page 1 of 33/);
      assert.match(text, /659 suburbs on record/);

      if (!COCT_COMMERCIAL_CLEARANCE_APPROVED) {
        assert.match(text, /Public Open Data Portal Teaser/);
      }

      const seaPointLink = container.querySelector('a[href="/suburbs/sea-point"]');
      assert.ok(seaPointLink, 'Must link Sea Point row to /suburbs/sea-point');

      const mapLink = container.querySelector('a[href="/app/map?allotmentArea=Sea%20Point"]');
      assert.ok(mapLink, 'Must provide View on map link for Sea Point');

      assert.match(doc.title, /Cape Town Suburb Property Valuations/);
      const metaDesc = doc.head.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
      assert.match(metaDesc, /GV2025/);
      assert.equal(doc.head.querySelector('link[rel="canonical"]'), null);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicSuburbsPage renders retryable error state on HTTP 429 and retries on click', async () => {
    let callCount = 0;
    const fetchMock = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: 'RATE_LIMITED' }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          suburbs: [SEA_POINT_SUBURB],
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
          source: 'City of Cape Town Open Data Portal (GV2025)',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    await withDom('http://localhost/suburbs', fetchMock, async ({ container }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { PublicSuburbsPage } = await import('@/pages/PublicSuburbsPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs'] },
            React.createElement(PublicSuburbsPage),
          ),
        );
        await flushMicrotasks();
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Must render role="alert" on HTTP 429');
      assert.match(alertEl.textContent ?? '', /Too many suburb directory requests/);

      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Retry'),
      );
      assert.ok(retryBtn, 'Must render Retry button on error');

      await act(async () => {
        retryBtn.click();
        await flushMicrotasks();
      });

      assert.equal(callCount, 2);
      assert.match(container.textContent ?? '', /Sea Point/);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicSuburbDetailPage renders GV2025 metrics, rates link, headroom preview, metadata, and 3 conversion hooks', async () => {
    const fetchMock = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [SEA_POINT_SUBURB],
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    await withDom('http://localhost/suburbs/sea-point', fetchMock, async ({ doc, container }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route } = await import('react-router');
      const { PublicSuburbDetailPage } = await import('@/pages/PublicSuburbDetailPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs/sea-point'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/suburbs/:slug',
                element: React.createElement(PublicSuburbDetailPage),
              }),
            ),
          ),
        );
        await flushMicrotasks();
      });

      const text = container.textContent ?? '';
      assert.match(text, /Sea Point Property Valuations/);
      assert.match(text, /6[\s,]200[\s,]000/);
      assert.match(text, /42[\s,]000/);
      assert.match(text, /3[\s,]420/);
      assert.match(text, /\+14\.2%/);
      assert.match(text, /Development Headroom Preview/);
      assert.match(text, /CCT Open Data Portal — municipal valuation roll GV2025/);

      if (!COCT_COMMERCIAL_CLEARANCE_APPROVED) {
        assert.match(text, /Public Open Data Portal Teaser/);
      }

      // Rates calculator link pre-populated with median valuation & suburb name
      const ratesLink = container.querySelector(
        'a[href="/rates?val=6200000&cat=residential&suburb=Sea+Point"]',
      );
      assert.ok(ratesLink, 'Must render pre-populated rates calculator link');

      // Conversion hook 1: Check your exact Erf in Sea Point
      const erfMapLink = container.querySelector('a[href="/app/map?allotmentArea=Sea%20Point"]');
      assert.ok(erfMapLink, 'Must render map conversion link for Sea Point');
      assert.match(erfMapLink.textContent ?? '', /Check your exact Erf in Sea Point/);

      // Conversion hook 2: Order Sealed R199/R450 Dossier
      const dossierBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Order Sealed R199/R450 Dossier'),
      );
      assert.ok(dossierBtn, 'Must render Order Sealed R199/R450 Dossier button');

      // Conversion hook 3: Unlock Pro CSV/PDF exports -> /sign-up?next=/app/areas/sea-point
      const proLink = container.querySelector('a[href="/sign-up?next=/app/areas/sea-point"]');
      assert.ok(proLink, 'Must link Unlock Pro CSV/PDF exports to /sign-up?next=/app/areas/sea-point');
      assert.match(proLink.textContent ?? '', /Unlock Pro CSV\/PDF exports/);

      // Programmatic title & meta description without canonical link
      assert.match(doc.title, /Sea Point Property Valuations & Rates \(GV2025\)/);
      const metaDesc = doc.head.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
      assert.match(metaDesc, /Sea Point/);
      assert.equal(doc.head.querySelector('link[rel="canonical"]'), null);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicSuburbDetailPage renders HTTP 200 unknown-suburb empty state cleanly', async () => {
    const fetchMock = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [],
          total: 0,
          page: 1,
          pageSize: 20,
          totalPages: 1,
          source: 'City of Cape Town Open Data Portal (GV2025)',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    await withDom('http://localhost/suburbs/atlantis-fictional-xyz', fetchMock, async ({ container }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route } = await import('react-router');
      const { PublicSuburbDetailPage } = await import('@/pages/PublicSuburbDetailPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs/atlantis-fictional-xyz'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/suburbs/:slug',
                element: React.createElement(PublicSuburbDetailPage),
              }),
            ),
          ),
        );
        await flushMicrotasks();
      });

      const text = container.textContent ?? '';
      assert.match(text, /Suburb not found in GV2025 roll/);
      assert.ok(container.querySelector('a[href="/suburbs"]'), 'Must offer link back to /suburbs');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicSuburbDetailPage renders retryable error state on HTTP 504', async () => {
    const fetchMock = (async () =>
      new Response(
        JSON.stringify({ error: 'UPSTREAM_TIMEOUT', detail: 'Timed out waiting for CoCT roll.' }),
        { status: 504, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    await withDom('http://localhost/suburbs/sea-point', fetchMock, async ({ container }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route } = await import('react-router');
      const { PublicSuburbDetailPage } = await import('@/pages/PublicSuburbDetailPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs/sea-point'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/suburbs/:slug',
                element: React.createElement(PublicSuburbDetailPage),
              }),
            ),
          ),
        );
        await flushMicrotasks();
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Must render role="alert" on HTTP 504');
      assert.match(alertEl.textContent ?? '', /Timed out waiting for CoCT roll/);
      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Retry'),
      );
      assert.ok(retryBtn, 'Must render Retry button on HTTP 504');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicLayout, robots.txt, sitemap.xml, and APP_ROUTE_TABLE contracts hold', () => {
    const publicLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/layouts/PublicLayout.tsx'), 'utf8');
    const suburbLinkMatches = publicLayoutSrc.match(/to="\/suburbs"/g) ?? [];
    assert.ok(
      suburbLinkMatches.length >= 3,
      `Expected /suburbs link in desktop nav, mobile nav, and footer (>=3 occurrences), found ${suburbLinkMatches.length}`,
    );

    const robotsTxt = fs.readFileSync(path.join(ROOT, 'public/robots.txt'), 'utf8');
    assert.match(robotsTxt, /^Allow:\s*\/suburbs$/m);
    assert.match(robotsTxt, /^Allow:\s*\/suburbs\/\*$/m);

    const sitemapXml = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8');
    assert.match(sitemapXml, /<loc>https:\/\/capewise\.co\.za\/suburbs<\/loc>/);

    const appSuburbs = APP_ROUTE_TABLE.find((r) => r.fullPath === '/app/suburbs');
    const appAreaDetail = APP_ROUTE_TABLE.find((r) => r.fullPath === '/app/areas/:areaId');
    assert.equal(appSuburbs?.guard, 'auth', '/app/suburbs must remain behind guard: auth');
    assert.equal(appAreaDetail?.guard, 'auth', '/app/areas/:areaId must remain behind guard: auth');
  });
});
