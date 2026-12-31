/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.wiring.unit.test.tsx
 * PURPOSE:
 *   End-to-end unit tests verifying global search wiring in OmniSearchPalette:
 *   - AI spatial queries write mapped filters directly to mapFilterStore and
 *     URL search params without dispatching dead omni:apply-spatial-filters
 *     events or unread location.state.spatialFilters payloads
 *   - GIS layer toggles reflect shared mapLayerStore state, update immediately,
 *     offer Open Map navigation from non-map routes, and never dispatch dead
 *     omni:toggle-layer events
 *   - Google Place Details non-2xx responses show recovery errors, keep the
 *     palette open, and do not dispatch omni:focus-erf
 *   - Google Place and partial address selections never inject hardcoded SR1,
 *     2500000, or 500 statutory defaults and trigger live parcel lookup
 *
 * RESPONSIBILITIES:
 *   - Exercise OmniSearchPalette with JSDOM + MemoryRouter + live external stores
 *   - Exercise needsLiveParcelLookup and executeMapParcelLookup partial fallback
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for global search filter, layer, and live parcel wiring.
 *
 * KEY ELEMENTS:
 *   - OmniSearchPalette, needsLiveParcelLookup
 *   - mapFilterStore, mapLayerStore, executeMapParcelLookup
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/store/mapFilterStore, @/store/mapLayerStore
 *   - @/pages/app/map/MapParcelLookupErrorBanner
 *
 * DATA FLOW:
 *   Input:  Simulated AI query, layer click, Place Details 500/200, partial hit
 *   Output: Assertions on stores, router navigation, DOM state, and events
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to verify global search end-to-end wiring acceptance
 *     criteria.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import type { ParcelRecord } from '@/types/domain';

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

function setupDom(url = 'http://localhost/app/map') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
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
    'DocumentFragment',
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
  g.DocumentFragment = dom.window.DocumentFragment;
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
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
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

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  proto?.set?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

test('AI spatial query from non-map route updates mapFilterStore, navigates with filter params, and emits no dead events', async () => {
  const { container, cleanup } = setupDom('http://localhost/app/dashboard');
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/gemini')) {
      return new Response(
        JSON.stringify({
          text: JSON.stringify({
            municipality: 'Claremont',
            zoning: ['GB1'],
            priceMax: 8_000_000,
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: [], suburbs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const [
    { createRoot },
    { OmniSearchPalette },
    { mapFilterStore },
    { AuthContext },
    { ProfileContext },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/store/mapFilterStore'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  mapFilterStore.clearFilters();

  let deadEventCount = 0;
  const onDeadEvent = () => {
    deadEventCount += 1;
  };
  window.addEventListener('omni:apply-spatial-filters', onDeadEvent);

  let latestPath = '';
  let latestSearch = '';
  let latestState: unknown = null;

  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    latestPath = loc.pathname;
    latestSearch = loc.search;
    latestState = loc.state;
    return null;
  };

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/dashboard'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: { uid: 'u1' }, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: null, isSuperAdmin: false, isTenantAdmin: false, loading: false } as never },
              React.createElement(LocationSpy),
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    const triggerBtn = container.querySelector('button');
    assert.ok(triggerBtn);
    await act(async () => {
      triggerBtn.click();
    });

    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'expected open search dialog');
    const aiChip = Array.from(dialog.querySelectorAll('button[aria-pressed]')).find((b) =>
      b.textContent?.includes('AI spatial query'),
    );
    assert.ok(aiChip, 'expected AI spatial query mode chip');
    await act(async () => {
      (aiChip as HTMLButtonElement).click();
    });

    const input = document.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input);
    await act(async () => {
      setNativeInputValue(input, 'Show GB1 commercial plots in Claremont under R8M');
    });

    const execBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Execute Query'),
    );
    assert.ok(execBtn, 'expected Execute Query button');
    await act(async () => {
      execBtn.click();
    });
    await flush(60);

    const storeState = mapFilterStore.getState();
    assert.deepEqual(storeState.filters.locations, ['Claremont']);
    assert.deepEqual(storeState.filters.zoning, ['Commercial']);
    assert.equal(storeState.filters.priceMax, 8_000_000);
    assert.equal(deadEventCount, 0, 'must not dispatch dead omni:apply-spatial-filters event');
    assert.equal(latestPath, '/app/map');
    assert.ok(latestSearch.includes('location=Claremont'));
    assert.ok(latestSearch.includes('zoning=Commercial'));
    assert.ok(latestSearch.includes('priceMax=8000000'));
    assert.equal(latestState, null, 'must not pass unread location.state.spatialFilters');
  } finally {
    window.removeEventListener('omni:apply-spatial-filters', onDeadEvent);
    mapFilterStore.clearFilters();
    act(() => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('GIS layer toggles read shared mapLayerStore state, toggle immediately, show Open Map on non-map routes, and emit no dead omni:toggle-layer events', async () => {
  const { container, cleanup } = setupDom('http://localhost/app/dashboard');

  const [
    { createRoot },
    { OmniSearchPalette },
    { mapLayerStore },
    { AuthContext },
    { ProfileContext },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/store/mapLayerStore'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  mapLayerStore.resetForTesting(['erf_boundaries', 'zoning_dms']);

  let deadToggleCount = 0;
  const onDeadToggle = () => {
    deadToggleCount += 1;
  };
  window.addEventListener('omni:toggle-layer', onDeadToggle);

  let latestPath = '/app/dashboard';
  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    latestPath = loc.pathname;
    return null;
  };

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/dashboard'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: { uid: 'u1' }, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: null, isSuperAdmin: false, isTenantAdmin: false, loading: false } as never },
              React.createElement(LocationSpy),
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    const triggerBtn = container.querySelector('button');
    assert.ok(triggerBtn);
    await act(async () => {
      triggerBtn.click();
    });

    const layersChip = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Layer & Styler Filter'),
    );
    assert.ok(layersChip, 'expected Layer & Styler Filter mode chip');
    await act(async () => {
      layersChip.click();
    });

    const zoningBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('zoning_dms'),
    );
    assert.ok(zoningBtn, 'expected zoning_dms layer button');
    assert.equal(zoningBtn.getAttribute('aria-pressed'), 'true');

    await act(async () => {
      zoningBtn.click();
    });

    assert.equal(
      mapLayerStore.getState().activeLayers.includes('zoning_dms'),
      false,
      'zoning_dms should be toggled off in mapLayerStore',
    );
    assert.equal(zoningBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(deadToggleCount, 0, 'must not dispatch dead omni:toggle-layer event');

    const openMapBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open Map'),
    );
    assert.ok(openMapBtn, 'expected Open Map navigation button on non-map route');
    await act(async () => {
      openMapBtn.click();
    });
    assert.equal(latestPath, '/app/map');
  } finally {
    window.removeEventListener('omni:toggle-layer', onDeadToggle);
    mapLayerStore.resetForTesting();
    act(() => {
      root.unmount();
    });
    cleanup();
  }
});

test('Google Place Details non-2xx response shows error, keeps palette open, and does not dispatch omni:focus-erf', async () => {
  const { container, cleanup } = setupDom('http://localhost/app/map');
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/maps/autocomplete')) {
      return new Response(
        JSON.stringify({
          suggestions: [
            {
              placePrediction: {
                placeId: 'place-fail-500',
                text: { text: '12 Kloof Street, Gardens, Cape Town' },
                structuredFormat: {
                  mainText: { text: '12 Kloof Street' },
                  secondaryText: { text: 'Gardens, Cape Town' },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/maps/places/place-fail-500')) {
      return new Response(JSON.stringify({ error: 'Upstream places gateway unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ hits: [], suburbs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] =
    await Promise.all([
      import('react-dom/client'),
      import('../OmniSearchPalette'),
      import('@/contexts/AuthContext'),
      import('@/contexts/useProfile'),
    ]);

  const focusEvents: ParcelRecord[] = [];
  const onFocus = (e: Event) => {
    focusEvents.push((e as CustomEvent<ParcelRecord>).detail);
  };
  window.addEventListener('omni:focus-erf', onFocus);

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: { uid: 'u1' }, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: null, isSuperAdmin: false, isTenantAdmin: false, loading: false } as never },
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    const triggerBtn = container.querySelector('button');
    assert.ok(triggerBtn);
    await act(async () => {
      triggerBtn.click();
    });

    const placesChip = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    );
    assert.ok(placesChip);
    await act(async () => {
      placesChip.click();
    });

    const input = document.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input);
    await act(async () => {
      setNativeInputValue(input, '12 Kloof Street');
    });

    await flush(400);

    const placeOption = Array.from(document.querySelectorAll('button[role="option"]')).find((el) =>
      el.textContent?.includes('12 Kloof Street'),
    ) as HTMLButtonElement | undefined;
    assert.ok(placeOption, 'expected Google Place option in listbox');

    await act(async () => {
      placeOption.click();
    });
    await flush(60);

    assert.equal(focusEvents.length, 0, 'failed Place Details must not dispatch omni:focus-erf');
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'palette must remain open after non-2xx Place Details failure');
    assert.ok(
      dialog.textContent?.includes('Upstream places gateway unavailable'),
      'expected inline recovery error message inside open palette',
    );
  } finally {
    window.removeEventListener('omni:focus-erf', onFocus);
    act(() => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('Google Place selection on 200 omits hardcoded SR1/2500000/500 defaults and flags needsLiveParcelLookup', async () => {
  const { container, cleanup } = setupDom('http://localhost/app/map');
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/maps/autocomplete')) {
      return new Response(
        JSON.stringify({
          suggestions: [
            {
              placePrediction: {
                placeId: 'place-ok-200',
                text: { text: '15 Long Street, Cape Town' },
                structuredFormat: {
                  mainText: { text: '15 Long Street' },
                  secondaryText: { text: 'Cape Town' },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/maps/places/place-ok-200')) {
      return new Response(
        JSON.stringify({
          location: { latitude: -33.9212, longitude: 18.4201 },
          formattedAddress: '15 Long Street, Cape Town City Centre, 8000',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: [], suburbs: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const [
    { createRoot },
    { OmniSearchPalette, needsLiveParcelLookup },
    { executeMapParcelLookup },
    { AuthContext },
    { ProfileContext },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/pages/app/map/MapParcelLookupErrorBanner'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  const focusEvents: ParcelRecord[] = [];
  const onFocus = (e: Event) => {
    focusEvents.push((e as CustomEvent<ParcelRecord>).detail);
  };
  window.addEventListener('omni:focus-erf', onFocus);

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: { uid: 'u1' }, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              { value: { profile: null, isSuperAdmin: false, isTenantAdmin: false, loading: false } as never },
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    const triggerBtn = container.querySelector('button');
    assert.ok(triggerBtn);
    await act(async () => {
      triggerBtn.click();
    });

    const placesChip = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    );
    assert.ok(placesChip);
    await act(async () => {
      placesChip.click();
    });

    const input = document.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input);
    await act(async () => {
      setNativeInputValue(input, '15 Long Street');
    });

    await flush(400);

    const placeOption = Array.from(document.querySelectorAll('button[role="option"]')).find((el) =>
      el.textContent?.includes('15 Long Street'),
    ) as HTMLButtonElement | undefined;
    assert.ok(placeOption, 'expected Google Place option in listbox');

    await act(async () => {
      placeOption.click();
    });
    await flush(60);

    assert.equal(focusEvents.length, 1, 'expected one omni:focus-erf payload');
    const dispatched = focusEvents[0];
    assert.equal(dispatched.zoning, undefined, 'must not fabricate SR1 zoning');
    assert.equal(dispatched.lastValuation, undefined, 'must not fabricate 2500000 valuation');
    assert.equal(dispatched.areaSqm, undefined, 'must not fabricate 500 areaSqm');
    assert.deepEqual(dispatched.center, { lng: 18.4201, lat: -33.9212 });
    assert.equal(needsLiveParcelLookup(dispatched), true);

    // Verify executeMapParcelLookup falls back to honest partial state when live lookup finds no municipal parcel
    let selected: ParcelRecord | null = null;
    let drawerOpen = false;
    const ok = await executeMapParcelLookup({
      lng: 18.4201,
      lat: -33.9212,
      fetchParcel: async () => null,
      isFetchingRef: { current: false },
      isMountedRef: { current: true },
      setIsFetchingFeature: () => {},
      setParcelLookupError: () => {},
      setSelectedErf: (erf) => {
        selected = erf;
      },
      setDrawerOpen: (open) => {
        drawerOpen = open;
      },
      fallbackParcel: dispatched,
    });
    assert.equal(ok, true);
    assert.equal(drawerOpen, true);
    assert.ok(selected);
    assert.equal((selected as ParcelRecord).zoning, undefined);
    assert.equal((selected as ParcelRecord).lastValuation, undefined);
    assert.equal((selected as ParcelRecord).areaSqm, undefined);
    assert.equal((selected as ParcelRecord).status, 'partial');
  } finally {
    window.removeEventListener('omni:focus-erf', onFocus);
    act(() => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
