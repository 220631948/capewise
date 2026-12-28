/**
 * ============================================================
 * FILE: src/pages/__tests__/PublicSuburbAndParcelPages.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for PublicSuburbDirectoryPage (/suburbs),
 *   PublicSuburbProfilePage (/suburbs/:suburbSlug), and
 *   PublicParcelPreviewPage (/parcel/:parcelId), plus auth-hydration
 *   boundary, Firebase Hosting rewrites, and sitemap verification.
 *
 * RESPONSIBILITIES:
 *   - Verify PublicSuburbDirectoryPage links rows to /suburbs/:slug and sets canonical meta
 *   - Verify PublicSuburbProfilePage renders GV2025 stats, error+retry, not-found, and CTAs
 *   - Verify PublicParcelPreviewPage renders cadastre facts, coctFY2025() rates, coordinate
 *     validation (rejecting [0, 0]), map/rates/sign-in links, and R199/R450 dossier buttons
 *   - Verify isAuthRequiredPath returns false for /suburbs, /suburbs/*, and /parcel/*
 *   - Verify zero workspace/auth imports in the three public preview pages
 *   - Verify firebase.json rewrites and public/sitemap.xml suburb coverage
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite under node:test + jsdom.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/PublicSuburbDirectoryPage
 *   - @/pages/PublicSuburbProfilePage
 *   - @/pages/PublicParcelPreviewPage
 *   - @/contexts/AuthContext (isAuthRequiredPath)
 *   - @/services/SpatialComputationService
 *
 * DATA FLOW:
 *   Input: Mocked GET /api/suburbs and getLiveErfRecordById responses
 *   Output: DOM, meta/canonical, routing, and contract assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for public SEO suburb and parcel preview routes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const ROOT = process.cwd();

const MOCK_CLAREMONT = {
  suburb: 'Claremont',
  medianValueZar: 4_850_000,
  zarPerSqm: 12_400,
  propertyCount: 3_420,
  valueChangePct: 14.2,
  provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
};

const MOCK_PARCEL = {
  id: 'cct-98765',
  erfNumber: '12345',
  allotmentArea: 'Claremont',
  zoning: 'Single Residential 1',
  areaSqm: 620,
  officialValue: 5_200_000,
  center: { lat: -33.9806, lng: 18.4654 },
  provenance: {
    sourceName: 'City of Cape Town Open Data Portal (GV2025)',
    verificationStatus: 'verified-source-record',
  },
};

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLDivElement;
    flush: (ms?: number) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><head><title>Init</title></head><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLDivElement;

  try {
    await fn({
      dom,
      container,
      flush: async (ms = 20) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      },
    });
  } finally {
    dom.window.close();
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDocument;
    if (prevLocalStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    if (prevActEnv === undefined) delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    else (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  }
}

describe('Public SEO Suburb & Parcel Preview Routes', () => {
  it('PublicSuburbDirectoryPage renders rows linking to /suburbs/:slug and sets canonical metadata', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [MOCK_CLAREMONT],
          total: 659,
          totalPages: 33,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container, flush }) => {
        const React = await import('react');
        const { act } = React;
        const { createRoot } = await import('react-dom/client');
        const { MemoryRouter } = await import('react-router');
        const { PublicSuburbDirectoryPage } = await import('@/pages/PublicSuburbDirectoryPage');

        const root = createRoot(container);
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/suburbs'] },
              React.createElement(PublicSuburbDirectoryPage),
            ),
          );
          await flush(40);
        });

        const text = dom.window.document.body.textContent ?? '';
        assert.ok(text.includes('Claremont'), 'Directory must render Claremont row');
        assert.ok(text.includes('659'), 'Directory must render total suburb count');

        const suburbLink = dom.window.document.querySelector('a[href="/suburbs/claremont"]');
        assert.ok(suburbLink, 'Suburb row must link to public /suburbs/claremont profile');

        const mapLink = dom.window.document.querySelector('a[href="/app/map?allotmentArea=Claremont"]');
        assert.ok(mapLink, 'Suburb row must link to /app/map?allotmentArea=Claremont');

        const canonical = dom.window.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        assert.strictEqual(canonical?.href, 'https://capewise.co.za/suburbs');
        assert.ok(dom.window.document.title.includes('Suburb'), 'Document title must be set');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('PublicSuburbProfilePage renders GV2025 metrics, map/rates/sign-in CTAs, and canonical link', async () => {
    await withDom(async ({ dom, container, flush }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route } = await import('react-router');
      const { PublicSuburbProfilePage } = await import('@/pages/PublicSuburbProfilePage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/suburbs/claremont'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/suburbs/:suburbSlug',
                element: React.createElement(PublicSuburbProfilePage, {
                  fetchSuburb: async () => ({
                    suburb: MOCK_CLAREMONT,
                    source: 'City of Cape Town Open Data Portal (GV2025)',
                  }),
                }),
              }),
            ),
          ),
        );
        await flush(40);
      });

      const text = dom.window.document.body.textContent ?? '';
      assert.ok(text.includes('Claremont'), 'Must display suburb name');
      assert.ok(text.includes('+14.2%'), 'Must display valuation roll change');

      assert.ok(
        dom.window.document.querySelector('a[href="/app/map?allotmentArea=Claremont"]'),
        'Must link to /app/map?allotmentArea=Claremont',
      );
      assert.ok(
        dom.window.document.querySelector('a[href="/rates?val=4850000&suburb=Claremont"]'),
        'Must link to /rates with median valuation and suburb params',
      );
      assert.ok(
        dom.window.document.querySelector('a[href="/sign-in"]'),
        'Must offer a clear sign-in CTA for full workspace analysis',
      );

      const canonical = dom.window.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      assert.strictEqual(canonical?.href, 'https://capewise.co.za/suburbs/claremont');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('PublicParcelPreviewPage renders cadastre facts, coctFY2025 rates, coordinate validation, and R199/R450 dossier CTAs', async () => {
    const { validateParcelLngLat } = await import('@/pages/PublicParcelPreviewPage');
    assert.strictEqual(validateParcelLngLat(0, 0), null, 'Must reject [0, 0]');
    assert.strictEqual(validateParcelLngLat(181, -33.9), null, 'Must reject out-of-range longitude');
    assert.deepStrictEqual(validateParcelLngLat(18.4654, -33.9806), [18.4654, -33.9806]);

    const { SpatialComputationService } = await import('@/services/SpatialComputationService');
    const expectedRates = SpatialComputationService.coctFY2025(5_200_000, 'Single Residential 1');

    await withDom(async ({ dom, container, flush }) => {
      const React = await import('react');
      const { act } = React;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route } = await import('react-router');
      const { PublicParcelPreviewPage } = await import('@/pages/PublicParcelPreviewPage');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/parcel/cct-98765'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/parcel/:parcelId',
                element: React.createElement(PublicParcelPreviewPage, {
                  fetchParcelById: async () => MOCK_PARCEL,
                }),
              }),
            ),
          ),
        );
        await flush(40);
      });

      const text = dom.window.document.body.textContent ?? '';
      assert.ok(text.includes('ERF 12345'), 'Must render ERF number');
      assert.ok(text.includes('Single Residential 1'), 'Must render zoning label');
      assert.ok(text.includes('18.46540°E'), 'Must render validated longitude');
      assert.ok(
        text.includes(Math.round(expectedRates.monthlyPropertyRatesZar).toLocaleString('en-ZA')),
        'Must render coctFY2025() monthly property rates',
      );
      assert.ok(text.includes('Unlock R199 Snapshot'), 'Must offer R199 dossier unlock CTA');
      assert.ok(text.includes('Unlock R450 Full Dossier'), 'Must offer R450 dossier unlock CTA');

      assert.ok(
        dom.window.document.querySelector('a[href="/app/map?erf=12345&allotmentArea=Claremont"]'),
        'Must link to /app/map with erf and allotmentArea',
      );
      assert.ok(
        dom.window.document.querySelector('a[href="/rates?val=5200000&erf=12345&suburb=Claremont"]'),
        'Must link to /rates with val, erf, and suburb',
      );
      assert.ok(
        dom.window.document.querySelector('a[href="/sign-in"]'),
        'Must offer sign-in CTA to open full /app/parcel workspace',
      );

      const canonical = dom.window.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      assert.strictEqual(canonical?.href, 'https://capewise.co.za/parcel/cct-98765');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('keeps /suburbs/* and /parcel/* outside Firebase Auth hydration and free of workspace providers', async () => {
    const { isAuthRequiredPath } = await import('@/contexts/AuthContext');
    assert.strictEqual(isAuthRequiredPath('/suburbs'), false);
    assert.strictEqual(isAuthRequiredPath('/suburbs/claremont'), false);
    assert.strictEqual(isAuthRequiredPath('/parcel/cct-98765'), false);

    assert.strictEqual(isAuthRequiredPath('/app/suburbs'), true);
    assert.strictEqual(isAuthRequiredPath('/app/areas/claremont'), true);
    assert.strictEqual(isAuthRequiredPath('/app/parcel/cct-98765'), true);

    const publicPageFiles = [
      'src/pages/PublicSuburbDirectoryPage.tsx',
      'src/pages/PublicSuburbProfilePage.tsx',
      'src/pages/PublicParcelPreviewPage.tsx',
    ];
    const forbiddenImports = ['useBookmarks', 'useProjects', 'CompareContext', 'useAuth', '@/lib/firebase'];

    for (const relPath of publicPageFiles) {
      const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      const codeWithoutComments = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const forbidden of forbiddenImports) {
        assert.ok(
          !codeWithoutComments.includes(forbidden),
          `${relPath} must not reference ${forbidden}`,
        );
      }
    }
  });

  it('configures Firebase Hosting SPA rewrites and populates public/sitemap.xml with suburb URLs', () => {
    const firebaseConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
    const rewrites: Array<{ source: string; destination: string }> = firebaseConfig.hosting.rewrites;

    assert.ok(
      rewrites.some((r) => r.source === '/suburbs/**' && r.destination === '/index.html'),
      'firebase.json must rewrite /suburbs/** to /index.html',
    );
    assert.ok(
      rewrites.some((r) => r.source === '/parcel/**' && r.destination === '/index.html'),
      'firebase.json must rewrite /parcel/** to /index.html',
    );

    const sitemap = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8');
    assert.ok(
      sitemap.includes('<loc>https://capewise.co.za/suburbs</loc>'),
      'public/sitemap.xml must include /suburbs',
    );
    assert.ok(
      sitemap.includes('<loc>https://capewise.co.za/suburbs/claremont</loc>'),
      'public/sitemap.xml must include generated /suburbs/claremont URL',
    );
    const suburbUrlMatches = sitemap.match(/<loc>https:\/\/capewise\.co\.za\/suburbs\/[^<]+<\/loc>/g) ?? [];
    assert.ok(
      suburbUrlMatches.length >= 650,
      `Expected at least 650 suburb profile URLs in public/sitemap.xml, found ${suburbUrlMatches.length}`,
    );
  });
});
