/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.guestHandoff.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying guest CoCT street-address resolution without 401
 *   geocoding calls, Places sign-in CTA banner without 401 autocomplete calls,
 *   query + mode preservation across `/sign-in`, and automatic post-login
 *   search restoration on `/app/map`.
 *
 * RESPONSIBILITIES:
 *   - Verify guest `useErfSearch.searchSuggestions` resolves live CoCT street
 *     addresses via `/api/proxy` without calling `/api/geocode/forward`
 *   - Verify guest `OmniSearchPalette` in `places` mode renders a dedicated
 *     sign-in banner instead of "No results found" and skips `/api/maps/autocomplete`
 *   - Verify clicking the sign-in CTA navigates to `/sign-in` with a validated
 *     return destination carrying `searchQuery` and `searchMode=places`
 *   - Verify returning to `/app/map?searchQuery=...&searchMode=places` as an
 *     authenticated user reopens the palette, restores query & mode, strips
 *     handoff query params, and executes `/api/maps/autocomplete`
 *
 * ARCHITECTURE ROLE:
 *   End-to-end component & hook regression suite for guest street search and
 *   Places sign-in handoff.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext + ProfileContext test harness
 *   - Mocked fetch tracking `/api/proxy`, `/api/geocode/forward`, and `/api/maps/autocomplete`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/hooks/useErfSearch, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: guest search interactions, sign-in CTA click, authenticated `/app/map` return
 *   Output: assertions on network requests, rendered banners, router state, and restored Places results
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created guest street search & Places sign-in handoff unit test suite.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.guestHandoff.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { STREET_ADDRESS_NUMBERS_ENDPOINT } from '@/source_connectors/cctOpenDataClient';
import { resolveInternalReturnDestination } from '@/utils/returnPath';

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
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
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

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const proto = (input.ownerDocument.defaultView as Window & typeof globalThis).HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('guest useErfSearch resolves live CoCT street addresses without firing /api/geocode/forward', async () => {
  const { container, cleanup } = setupDom();
  const prevFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    if (url.includes('/api/proxy')) {
      const upstream = new URL(url, 'http://localhost').searchParams.get('url') ?? '';
      if (upstream.startsWith(STREET_ADDRESS_NUMBERS_ENDPOINT)) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4174, -33.9258] },
              properties: {
                OBJECTID: 901,
                ADR_NO: 55,
                STR_NAME: 'BREE',
                FULL_ADR: '55 BREE STREET',
                OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
              },
            },
          ],
        });
      }
      return jsonResponse({ type: 'FeatureCollection', features: [] });
    }
    return jsonResponse({}, 401);
  }) as typeof fetch;

  const [{ createRoot }, { useErfSearch }, { AuthContext }] = await Promise.all([
    import('react-dom/client'),
    import('@/hooks/useErfSearch'),
    import('@/contexts/AuthContext'),
  ]);

  let latest!: ReturnType<typeof useErfSearch>;
  function Harness() {
    latest = useErfSearch();
    return null;
  }

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, claims: null, loading: false } as never },
          React.createElement(Harness),
        ),
      );
    });

    await act(async () => {
      await latest.searchSuggestions('55 Bree Street');
    });

    assert.ok(
      requestedUrls.some((u) => u.includes('/api/proxy') && u.includes('ODP_SPLIT_6')),
      'expected live CoCT street address lookup via /api/proxy',
    );
    assert.equal(
      requestedUrls.some((u) => u.includes('/api/geocode/forward')),
      false,
      'guest search must not fire /api/geocode/forward',
    );
    assert.ok(
      latest.results.some((r) => r.address === '55 BREE STREET, CAPE TOWN CITY CENTRE' && r.status === 'live'),
      'expected live street address record in useErfSearch results',
    );
    assert.ok(
      typeof latest.authNotice === 'string' && latest.authNotice.toLowerCase().includes('sign in'),
      'expected authNotice when fewer than 3 matches exist for a guest',
    );
  } finally {
    act(() => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});

test('guest Places mode shows sign-in CTA banner, skips /api/maps/autocomplete, and hands off query + mode to /sign-in', async () => {
  const { dom, container, cleanup } = setupDom();
  const prevFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    return jsonResponse({ hits: [], suburbs: [] });
  }) as typeof fetch;

  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  let capturedSignInLocation: { pathname: string; state: unknown } | null = null;
  function SignInProbe() {
    const loc = useLocation();
    capturedSignInLocation = { pathname: loc.pathname, state: loc.state };
    return React.createElement('div', { 'data-testid': 'sign-in-probe' }, 'Sign In');
  }

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map?layer=zoning'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: null, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: null, isSuperAdmin: false, isTenantAdmin: false } as never },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(OmniSearchPalette),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(SignInProbe),
                }),
              ),
            ),
          ),
        ),
      );
    });

    // Open palette
    const trigger = dom.window.document.querySelector('button[aria-label*="Search pages"]') as HTMLButtonElement;
    assert.ok(trigger, 'expected search trigger button');
    await act(async () => {
      trigger.click();
    });

    // Switch to Places mode
    const placesBtn = Array.from<HTMLButtonElement>(dom.window.document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    ) as HTMLButtonElement;
    assert.ok(placesBtn, 'expected Places (Google) chip');
    await act(async () => {
      placesBtn.click();
    });

    // Type a landmark query
    const input = dom.window.document.querySelector('input[role="combobox"]') as HTMLInputElement;
    assert.ok(input, 'expected combobox input');
    await act(async () => {
      setNativeInputValue(input, 'V&A Waterfront');
    });

    await flush(350);

    // Must NOT call /api/maps/autocomplete
    assert.equal(
      requestedUrls.some((u) => u.includes('/api/maps/autocomplete')),
      false,
      'guest Places search must not fire /api/maps/autocomplete',
    );

    // Must render dedicated sign-in banner and NOT render "No results found"
    const banner = dom.window.document.querySelector('[data-testid="places-signin-banner"]');
    assert.ok(banner, 'expected dedicated places-signin-banner');
    assert.ok(banner.textContent?.includes('V&A Waterfront'), 'banner should reference the typed query');
    assert.equal(
      dom.window.document.body.textContent?.includes('No results found'),
      false,
      'must not render silent No results found in guest Places mode',
    );

    // Click sign-in CTA
    const signInCta = banner.querySelector('button') as HTMLButtonElement;
    assert.ok(signInCta, 'expected Sign in CTA button inside banner');
    await act(async () => {
      signInCta.click();
    });

    assert.ok(capturedSignInLocation, 'expected navigation to /sign-in');
    assert.equal((capturedSignInLocation as { pathname: string }).pathname, '/sign-in');
    const state = (capturedSignInLocation as { state: { from?: unknown } }).state;
    const resolved = resolveInternalReturnDestination(state?.from);
    assert.equal(typeof resolved, 'object');
    const dest = resolved as { pathname: string; search: string; hash: string };
    assert.equal(dest.pathname, '/app/map');
    const destParams = new URLSearchParams(dest.search);
    assert.equal(destParams.get('layer'), 'zoning');
    assert.equal(destParams.get('searchQuery'), 'V&A Waterfront');
    assert.equal(destParams.get('searchMode'), 'places');
  } finally {
    act(() => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});

test('returning to /app/map with search handoff params as authenticated user reopens palette and runs Places search', async () => {
  const { dom, container, cleanup } = setupDom();
  const prevFetch = globalThis.fetch;
  const autocompleteBodies: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/api/maps/autocomplete')) {
      autocompleteBodies.push(String(init?.body ?? ''));
      return jsonResponse({
        suggestions: [
          {
            placePrediction: {
              placeId: 'place-va-waterfront',
              structuredFormat: {
                mainText: { text: 'V&A Waterfront' },
                secondaryText: { text: 'Victoria & Alfred Waterfront, Cape Town' },
              },
              text: { text: 'V&A Waterfront, Cape Town, South Africa' },
            },
          },
        ],
      });
    }
    return jsonResponse({ hits: [], suburbs: [] });
  }) as typeof fetch;

  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  let currentSearch = '';
  function LocationWatcher() {
    const loc = useLocation();
    currentSearch = loc.search;
    return null;
  }

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map?layer=zoning&searchQuery=V%26A+Waterfront&searchMode=places'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: { uid: 'auth-u1', email: 'analyst@capewise.test' },
                claims: { role: 'standard_user', tenantId: 'tenant-a' },
                loading: false,
              } as never,
            },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: { tenantId: 'tenant-a' }, isSuperAdmin: false, isTenantAdmin: false } as never },
              React.createElement(LocationWatcher),
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    await flush(380);

    // Palette should be open with restored query and Places mode active
    const input = dom.window.document.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input, 'expected palette to auto-open after login handoff');
    assert.equal(input.value, 'V&A Waterfront');

    const placesBtn = Array.from<HTMLButtonElement>(dom.window.document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    );
    assert.equal(placesBtn?.getAttribute('aria-pressed'), 'true');

    // Handoff params stripped while preserving existing map params
    const remainingParams = new URLSearchParams(currentSearch);
    assert.equal(remainingParams.get('layer'), 'zoning');
    assert.equal(remainingParams.get('searchQuery'), null);
    assert.equal(remainingParams.get('searchMode'), null);

    // Autocomplete should have fired and rendered the Google Place result
    assert.equal(autocompleteBodies.length, 1);
    assert.ok(autocompleteBodies[0].includes('V&A Waterfront'));
    assert.ok(
      dom.window.document.body.textContent?.includes('V&A Waterfront'),
      'expected restored Google Places result in palette',
    );
    assert.equal(
      dom.window.document.querySelector('[data-testid="places-signin-banner"]'),
      null,
      'authenticated user must not see Places sign-in banner',
    );
  } finally {
    act(() => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});
