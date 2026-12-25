/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SuburbIndexPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SuburbIndexPage and SuburbTermsOfUseBanner
 *   covering terms-of-use persistence, synchronous first-render
 *   initialization, cancel navigation, Escape dismissal, gated
 *   /api/suburbs fetching, and localStorage error resilience.
 *
 * RESPONSIBILITIES:
 *   - Verify returning users with suburb-terms-acknowledged bypass the modal
 *   - Verify first-time users see the modal and /api/suburbs is not fetched
 *   - Verify accepting writes suburb-terms-acknowledged and unlocks SuburbTable
 *   - Verify clicking Not now navigates back or falls back to /app/map
 *   - Verify pressing Escape closes the modal and navigates away
 *   - Verify localStorage read/write exceptions fail safely
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting /app/suburbs terms-of-use gating UX.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + React 19 createRoot/act harness
 *   - SuburbIndexPage, SUBURB_TERMS_ACKNOWLEDGED_KEY
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/SuburbIndexPage, @/components/suburb
 *
 * DATA FLOW:
 *   Input: localStorage state, MemoryRouter history, mocked fetch, DOM events
 *   Output: Verified DOM state, route transitions, localStorage payload, fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial unit test suite for unified terms storage key and cancel navigation.
 *
 * AI AGENT NOTES:
 *   - Self-contained test harness; mocks global fetch and localStorage without network calls.
 * ============================================================
 */

import { register } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';

// Stub CSS module imports (e.g. maplibre-gl/dist/maplibre-gl.css via suburb barrel) under Node ESM.
const CSS_STUB_LOADER =
  'data:text/javascript,' +
  encodeURIComponent(
    'export async function load(url, context, nextLoad) {' +
      '  if (url.endsWith(".css")) {' +
      '    return { format: "module", shortCircuit: true, source: "export default {};" };' +
      '  }' +
      '  return nextLoad(url, context);' +
      '}'
  );

register(CSS_STUB_LOADER);

const [{ SuburbIndexPage }, { SUBURB_TERMS_ACKNOWLEDGED_KEY }] = await Promise.all([
  import('../SuburbIndexPage'),
  import('@/components/suburb'),
]);

const SAMPLE_RESPONSE = {
  suburbs: [
    {
      suburb: 'Camps Bay',
      medianValueZar: 15000000,
      zarPerSqm: 30000,
      propertyCount: 50,
      valueChangePct: 12.5,
      provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    },
  ],
  total: 1,
  totalPages: 1,
};

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="current-route">{location.pathname + location.search}</div>;
}

interface TestHarness {
  dom: JSDOM;
  doc: Document;
  fetchCalls: string[];
  mount: (initialEntries?: string[]) => Promise<void>;
  unmount: () => Promise<void>;
  getCurrentRoute: () => string;
  findButtonByText: (label: string) => HTMLButtonElement | null;
  click: (el: Element | null) => Promise<void>;
  pressEscape: () => Promise<void>;
  flush: () => Promise<void>;
}

async function withDom(
  fn: (h: TestHarness) => Promise<void>,
  options?: { storage?: Storage }
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    PointerEvent: g.PointerEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    fetch: g.fetch,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  const fetchCalls: string[] = [];

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = options?.storage ?? dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.fetch = async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    fetchCalls.push(url);
    return new Response(JSON.stringify(SAMPLE_RESPONSE), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  let root: Root | null = null;
  const container = dom.window.document.getElementById('root')!;

  const flush = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  };

  const harness: TestHarness = {
    dom,
    doc: dom.window.document,
    fetchCalls,
    async mount(initialEntries = ['/app/suburbs']) {
      root = createRoot(container);
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={initialEntries}>
            <LocationDisplay />
            <Routes>
              <Route path="/app/suburbs" element={<SuburbIndexPage />} />
              <Route path="/app/map" element={<div data-testid="map-page">Map Workspace</div>} />
              <Route
                path="/app/parcels/:id"
                element={<div data-testid="parcel-page">Parcel Detail</div>}
              />
              <Route
                path="/app/areas/:slug"
                element={<div data-testid="area-page">Area Detail</div>}
              />
            </Routes>
          </MemoryRouter>
        );
      });
      await flush();
    },
    async unmount() {
      if (root) {
        await act(async () => {
          root!.unmount();
        });
        root = null;
      }
    },
    getCurrentRoute() {
      return dom.window.document.querySelector('[data-testid="current-route"]')?.textContent ?? '';
    },
    findButtonByText(label: string) {
      const buttons = Array.from<HTMLButtonElement>(dom.window.document.querySelectorAll('button'));
      return buttons.find((btn) => btn.textContent?.trim() === label) ?? null;
    },
    async click(el: Element | null) {
      assert.ok(el, 'Expected clickable element to exist');
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await flush();
    },
    async pressEscape() {
      await act(async () => {
        const target =
          dom.window.document.querySelector('[role="alertdialog"]') ??
          dom.window.document.activeElement ??
          dom.window.document.body;
        target.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            bubbles: true,
            cancelable: true,
          })
        );
      });
      await flush();
    },
    flush,
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.PointerEvent = prev.PointerEvent;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

describe('SuburbIndexPage terms-of-use gate', () => {
  it('renders SuburbTable immediately for returning users with suburb-terms-acknowledged', async () => {
    await withDom(async (h) => {
      localStorage.setItem(
        SUBURB_TERMS_ACKNOWLEDGED_KEY,
        JSON.stringify({ acknowledged: true, acknowledgedAt: '2026-12-20T10:00:00.000Z' })
      );

      await h.mount(['/app/suburbs?search=Camps%20Bay']);

      assert.equal(
        h.doc.querySelector('[role="alertdialog"]'),
        null,
        'Modal must not render for returning users'
      );
      assert.equal(
        h.doc.getElementById('data-status-banner'),
        null,
        'Empty #data-status-banner must not exist'
      );
      assert.ok(
        h.doc.body.textContent?.includes('Camps Bay'),
        'SuburbTable should display fetched suburb'
      );
      assert.equal(h.fetchCalls.length, 1, 'Expected one /api/suburbs fetch');
      assert.ok(
        h.fetchCalls[0].includes('search=Camps+Bay'),
        'Expected search query parameter forwarded'
      );
    });
  });

  it('gates /api/suburbs until first-time user accepts and persists suburb-terms-acknowledged', async () => {
    await withDom(async (h) => {
      await h.mount(['/app/suburbs']);

      assert.ok(
        h.doc.querySelector('[role="alertdialog"]'),
        'Terms modal should be open on first visit'
      );
      assert.equal(h.fetchCalls.length, 0, '/api/suburbs must not be called while gated');

      const acceptBtn = h.findButtonByText('I understand & accept');
      await h.click(acceptBtn);

      assert.equal(
        h.doc.querySelector('[role="alertdialog"]'),
        null,
        'Modal should close after accept'
      );
      assert.equal(h.getCurrentRoute(), '/app/suburbs', 'Accepting must stay on /app/suburbs');
      assert.equal(h.fetchCalls.length, 1, '/api/suburbs should be fetched after accept');
      assert.ok(
        h.doc.body.textContent?.includes('Camps Bay'),
        'SuburbTable should render after accept'
      );

      const stored = localStorage.getItem(SUBURB_TERMS_ACKNOWLEDGED_KEY);
      assert.ok(stored, 'Expected suburb-terms-acknowledged to be persisted');
      const parsed = JSON.parse(stored) as { acknowledged: boolean; acknowledgedAt: string };
      assert.equal(parsed.acknowledged, true);
      assert.equal(typeof parsed.acknowledgedAt, 'string');
      assert.ok(parsed.acknowledgedAt.length > 0);
    });
  });

  it('navigates back to the previous route when clicking Not now with prior history', async () => {
    await withDom(async (h) => {
      await h.mount(['/app/parcels/123', '/app/suburbs']);

      assert.ok(h.doc.querySelector('[role="alertdialog"]'), 'Terms modal should be open');
      const cancelBtn = h.findButtonByText('Not now');
      await h.click(cancelBtn);

      assert.equal(
        h.doc.querySelector('[role="alertdialog"]'),
        null,
        'Modal should close on Not now'
      );
      assert.equal(
        h.getCurrentRoute(),
        '/app/parcels/123',
        'Should navigate back to previous route'
      );
      assert.equal(h.fetchCalls.length, 0, '/api/suburbs must not be called when declined');
    });
  });

  it('falls back to /app/map when clicking Not now without prior history', async () => {
    await withDom(async (h) => {
      await h.mount(['/app/suburbs']);

      const cancelBtn = h.findButtonByText('Not now');
      await h.click(cancelBtn);

      assert.equal(
        h.doc.querySelector('[role="alertdialog"]'),
        null,
        'Modal should close on Not now'
      );
      assert.equal(h.getCurrentRoute(), '/app/map', 'Should fall back to /app/map');
      assert.equal(h.fetchCalls.length, 0, '/api/suburbs must not be called when declined');
    });
  });

  it('closes the modal and navigates away when pressing Escape', async () => {
    await withDom(async (h) => {
      await h.mount(['/app/areas/camps-bay', '/app/suburbs']);

      assert.ok(h.doc.querySelector('[role="alertdialog"]'), 'Terms modal should be open');
      await h.pressEscape();

      assert.equal(
        h.doc.querySelector('[role="alertdialog"]'),
        null,
        'Modal should close on Escape'
      );
      assert.equal(h.getCurrentRoute(), '/app/areas/camps-bay', 'Should navigate back on Escape');
      assert.equal(h.fetchCalls.length, 0, '/api/suburbs must not be called when dismissed');
    });
  });

  it('handles localStorage read and write errors gracefully without crashing', async () => {
    const throwingStorage: Storage = {
      length: 0,
      clear() {
        throw new Error('Storage unavailable');
      },
      getItem() {
        throw new Error('Storage read blocked');
      },
      key() {
        return null;
      },
      removeItem() {
        throw new Error('Storage unavailable');
      },
      setItem() {
        throw new Error('Storage write blocked');
      },
    };

    await withDom(
      async (h) => {
        await h.mount(['/app/suburbs']);

        assert.ok(
          h.doc.querySelector('[role="alertdialog"]'),
          'Modal should still render when read throws'
        );
        assert.equal(h.fetchCalls.length, 0, '/api/suburbs must stay gated when read throws');

        const acceptBtn = h.findButtonByText('I understand & accept');
        await h.click(acceptBtn);

        assert.equal(
          h.doc.querySelector('[role="alertdialog"]'),
          null,
          'Modal should close even if setItem throws'
        );
        assert.equal(
          h.fetchCalls.length,
          1,
          '/api/suburbs should load for the session after accept'
        );
        assert.ok(
          h.doc.body.textContent?.includes('Camps Bay'),
          'SuburbTable should render even if setItem throws'
        );
      },
      { storage: throwingStorage }
    );
  });
});
