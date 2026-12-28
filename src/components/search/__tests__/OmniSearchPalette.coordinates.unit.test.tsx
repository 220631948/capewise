/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.coordinates.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying OmniSearchPalette coordinate lookup UI:
 *   formatted WGS84 and Lo19 metadata rendering, CoCT parcel prepending,
 *   inline validation hints for Null-Island/out-of-range inputs, and
 *   zero auth prompts or Algolia/Places calls for coordinate queries.
 *
 * RESPONSIBILITIES:
 *   - Verify decimal-degree coordinate renders Coordinate Pin with WGS84 and Lo19 metadata
 *     and displays prepended CoCT parcel above the pin without auth prompts
 *   - Verify Null-Island (0, 0) and out-of-range (-95.0, 18.4) display inline warning
 *     hints with zero network requests and zero auth notices
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/search/OmniSearchPalette.tsx coordinate UX.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext (guest user = null) + ProfileContext harness
 *   - Mock fetch for CoCT point-in-parcel lookup
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: Guest user typing coordinate strings into OmniSearchPalette
 *   Output: Assertions on rendered DOM text, option order, and network request URLs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial coordinate UI tests for OmniSearchPalette.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.coordinates.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function mountPalette(container: HTMLElement) {
  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] =
    await Promise.all([
      import('react-dom/client'),
      import('../OmniSearchPalette'),
      import('@/contexts/AuthContext'),
      import('@/contexts/useProfile'),
    ]);

  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/app/map'] },
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, claims: null, loading: false } as never },
          React.createElement(
            ProfileContext.Provider,
            {
              value: {
                profile: null,
                loading: false,
                isSuperAdmin: false,
                isTenantAdmin: false,
              } as never,
            },
            React.createElement(OmniSearchPalette),
          ),
        ),
      ),
    );
  });

  // Open the command palette
  const trigger = container.querySelector('button[aria-label*="Search"]') as HTMLButtonElement;
  assert.ok(trigger, 'expected OmniSearchPalette trigger button');
  await act(async () => {
    trigger.click();
    await new Promise((r) => setTimeout(r, 60));
  });

  const input = document.querySelector('input[role="combobox"]') as HTMLInputElement;
  assert.ok(input, 'expected combobox input inside open palette');

  return {
    input,
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

test('OmniSearchPalette renders CoCT parcel above Coordinate Pin with WGS84 and Lo19 metadata for guest user', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    requestedUrls.push(url);
    if (url.includes('esriGeometryPoint')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 4401,
                PRTY_NMBR: '2026',
                OFC_SBRB_NAME: 'Cape Town City Centre',
                STR_NAME: 'ST GEORGES',
                LU_STR_NAME_TYPE: 'MALL',
                ADR_NO: '1',
                ZONING: 'MU3',
                Shape__Area: 610,
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.423, -33.925],
                    [18.425, -33.925],
                    [18.425, -33.924],
                    [18.423, -33.924],
                    [18.423, -33.925],
                  ],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { input, unmount } = await mountPalette(container);
  try {
    await act(async () => {
      setInputValue(input, '-33.9249, 18.4241');
      await new Promise((r) => setTimeout(r, 80));
    });

    const options = Array.from(document.querySelectorAll('[role="option"]'));
    assert.equal(options.length, 2, 'expected resolved CoCT parcel + Coordinate Pin');
    assert.ok(options[0].textContent?.includes('Erf 2026'), 'CoCT parcel should appear first');
    assert.ok(options[1].textContent?.includes('Coordinate Pin'), 'Coordinate Pin should appear second');
    assert.ok(options[1].textContent?.includes('WGS84 [-33.92490, 18.42410]'));
    assert.ok(options[1].textContent?.includes('(Lo19)'));

    assert.equal(
      document.body.textContent?.includes('Sign in to search addresses'),
      false,
      'guest coordinate lookup must not display sign-in notice',
    );
    assert.equal(
      requestedUrls.some((u) => u.includes('/api/geocode') || u.includes('/api/maps/autocomplete') || u.includes('/api/suburbs')),
      false,
      'must not call geocode, places, or suburbs APIs for coordinate queries',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette displays inline validation hint for 0, 0 and -95.0, 18.4 with zero network calls', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;

  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const { input, unmount } = await mountPalette(container);
  try {
    await act(async () => {
      setInputValue(input, '0, 0');
      await new Promise((r) => setTimeout(r, 60));
    });

    assert.equal(document.querySelectorAll('[role="option"]').length, 0);
    assert.ok(document.body.textContent?.includes('(0, 0)'));
    assert.equal(document.body.textContent?.includes('Sign in to search addresses'), false);
    assert.equal(fetchCount, 0);

    await act(async () => {
      setInputValue(input, '-95.0, 18.4');
      await new Promise((r) => setTimeout(r, 60));
    });

    assert.equal(document.querySelectorAll('[role="option"]').length, 0);
    assert.ok(document.body.textContent?.includes('out of range'));
    assert.equal(fetchCount, 0);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
