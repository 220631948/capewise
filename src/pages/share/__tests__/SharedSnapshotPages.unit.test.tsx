/**
 * ============================================================
 * FILE: src/pages/share/__tests__/SharedSnapshotPages.unit.test.tsx
 * PURPOSE:
 *   Unit tests for public read-only SharedComparePage (/share/compare/:token)
 *   and SharedMapPage (/share/map/:token), verifying read-only rendering,
 *   white-label branding, noindex/nofollow meta tag, fail-closed expired/invalid
 *   states without tenant data leakage, and layer visibility toggles.
 *
 * HARNESS: node:test + node:assert/strict + jsdom + React 19.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import { JSDOM } from 'jsdom';
import type { PublicSnapshotResolution } from '@/services/share/snapshotShareClient';

if (typeof (module as unknown as { registerHooks?: unknown }).registerHooks === 'function') {
  (
    module as unknown as {
      registerHooks: (hooks: {
        load: (
          url: string,
          context: unknown,
          nextLoad: (url: string, context: unknown) => unknown
        ) => unknown;
      }) => void;
    }
  ).registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', source: 'export default {};', shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

interface DomHarness {
  doc: Document;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
}

async function withDom(initialUrl: string, fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div></body></html>', {
    url: initialUrl,
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    MutationObserver: g.MutationObserver,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected clickable element');
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.MutationObserver = prev.MutationObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('SharedComparePage and SharedMapPage read-only snapshot views', () => {
  it('renders SharedComparePage with frozen parcels, weights, branding, disclaimer, noindex meta, and zero mutators', async () => {
    await withDom('http://localhost/share/compare/sample-token', async (h) => {
      const React = await import('react');
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { SharedComparePage } = await import('../SharedComparePage');

      const mockResolve = async (): Promise<PublicSnapshotResolution> => ({
        ok: true,
        snapshot: {
          kind: 'compare',
          title: 'Atlantic Seaboard Shortlist',
          createdAt: '2026-12-28T10:00:00.000Z',
          expiresAt: '2027-01-04T10:00:00.000Z',
          branding: {
            agencyName: 'Table Bay Property Advisors',
            primaryColorHex: '#0d9488',
            secondaryColorHex: '#0f172a',
            logoUrl: null,
            customDisclaimer: 'Advisory: Confirm all zoning controls with the City of Cape Town.',
            isWhiteLabeled: true,
          },
          payload: {
            parcelIds: ['101', '202'],
            areaIds: ['camps-bay'],
            weights: { extent: 5, affordability: 2, evidence: 4 },
            entries: [],
          },
        },
      });

      await h.mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/share/compare/sample-token'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/share/compare/:token',
              element: React.createElement(SharedComparePage, {
                resolveSnapshotFn: mockResolve,
              }),
            })
          )
        )
      );

      const text = h.doc.body.textContent ?? '';
      assert.ok(text.includes('Table Bay Property Advisors'));
      assert.ok(text.includes('Atlantic Seaboard Shortlist'));
      assert.ok(text.includes('Extent: 5/5'));
      assert.ok(text.includes('Affordability: 2/5'));
      assert.ok(text.includes('Evidence: 4/5'));
      assert.ok(text.includes('Erf 101'));
      assert.ok(text.includes('Erf 202'));
      assert.ok(text.includes('Camps Bay'));
      assert.ok(text.includes('Advisory: Confirm all zoning controls with the City of Cape Town.'));

      // Strictly read-only: no remove buttons, no Clear All, no Add Item
      assert.strictEqual(h.doc.querySelector('button[aria-label="Remove from comparison"]'), null);
      assert.ok(!text.includes('Clear All'));
      assert.ok(!text.includes('Add Item'));

      // Robots meta tag set to noindex, nofollow
      const robotsMeta = h.doc.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
      assert.strictEqual(robotsMeta?.content, 'noindex, nofollow');
    });
  });

  it('fails closed on expired snapshot links with zero tenant branding or payload data', async () => {
    await withDom('http://localhost/share/compare/expired-token', async (h) => {
      const React = await import('react');
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { SharedComparePage } = await import('../SharedComparePage');

      const mockResolve = async (): Promise<PublicSnapshotResolution> => ({
        ok: false,
        status: 410,
        code: 'SNAPSHOT_EXPIRED',
        message: 'This shared snapshot link has expired.',
      });

      await h.mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/share/compare/expired-token'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/share/compare/:token',
              element: React.createElement(SharedComparePage, {
                resolveSnapshotFn: mockResolve,
              }),
            })
          )
        )
      );

      const text = h.doc.body.textContent ?? '';
      assert.ok(text.includes('Snapshot link expired or revoked'));
      assert.ok(text.includes('This shared snapshot link has expired.'));
      assert.ok(!text.includes('Table Bay Property Advisors'));
      assert.ok(!text.includes('Scenario weighting'));
    });
  });

  it('renders SharedMapPage with saved viewport, basemap, branding, and interactive layer toggles', async () => {
    await withDom('http://localhost/share/map/sample-map-token', async (h) => {
      const React = await import('react');
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { SharedMapPage } = await import('../SharedMapPage');

      const mockResolve = async (): Promise<PublicSnapshotResolution> => ({
        ok: true,
        snapshot: {
          kind: 'map',
          title: 'Cape Flats Flood Study',
          createdAt: '2026-12-28T10:00:00.000Z',
          expiresAt: '2027-01-04T10:00:00.000Z',
          branding: {
            agencyName: 'Peninsula Urban Planners',
            primaryColorHex: '#0284c7',
            secondaryColorHex: '#0f172a',
            logoUrl: null,
            customDisclaimer: 'Statutory planning notice for external review.',
            isWhiteLabeled: true,
          },
          payload: {
            savedMapId: 'map-1',
            title: 'Cape Flats Flood Study',
            description: '1:100 year floodline overlay',
            viewport: {
              longitude: 18.51234,
              latitude: -34.01234,
              zoom: 13.5,
              pitch: 0,
              bearing: 0,
            },
            activeLayers: ['erf_boundaries', 'flood_risk'],
            baseMap: 'satellite',
          },
        },
      });

      await h.mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/share/map/sample-map-token'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/share/map/:token',
              element: React.createElement(SharedMapPage, {
                resolveSnapshotFn: mockResolve,
                disableWebGlCanvas: true,
              }),
            })
          )
        )
      );

      const text = h.doc.body.textContent ?? '';
      assert.ok(text.includes('Peninsula Urban Planners'));
      assert.ok(text.includes('Cape Flats Flood Study'));
      assert.ok(text.includes('18.51234'));
      assert.ok(text.includes('-34.01234'));
      assert.ok(text.includes('Satellite'));
      assert.ok(text.includes('Shared Layers (2/2)'));
      assert.ok(text.includes('Statutory planning notice for external review.'));

      // Toggle a layer visibility button
      const layerButtons = Array.from(h.doc.querySelectorAll('button[aria-pressed]'));
      assert.strictEqual(layerButtons.length, 2);
      assert.strictEqual(layerButtons[0].getAttribute('aria-pressed'), 'true');
      await h.click(layerButtons[0]);
      assert.strictEqual(layerButtons[0].getAttribute('aria-pressed'), 'false');
      assert.ok((h.doc.body.textContent ?? '').includes('Shared Layers (1/2)'));

      const robotsMeta = h.doc.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
      assert.strictEqual(robotsMeta?.content, 'noindex, nofollow');
    });
  });

  it('filters out non-vector or unknown layer IDs before mounting ActiveVectorLayer', async () => {
    const { filterRenderableVectorLayerIds } = await import('../SharedMapPage');
    const filtered = filterRenderableVectorLayerIds([
      'erf_boundaries',
      'flood_risk',
      'unknown_legacy_layer',
    ]);
    assert.deepStrictEqual(filtered, ['erf_boundaries']);
  });
});
