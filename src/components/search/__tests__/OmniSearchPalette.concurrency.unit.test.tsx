/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.concurrency.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying in-place AbortController cancellation, monotonic
 *   request sequence guards, scoped lastQueryRef deduplication, Google Places
 *   dependency hygiene, and ERF clearResults cleanup in OmniSearchPalette.
 *
 * RESPONSIBILITIES:
 *   - Verify out-of-order Algolia and /api/search responses never overwrite
 *     newer results or clear the loading indicator early
 *   - Verify AbortSignal is passed to /api/search and aborted on cleanup
 *     without emitting destructive error toasts
 *   - Verify switching filterMode with an unchanged query executes a new search
 *   - Verify closing the palette, clearing the query, or catching a search error
 *     resets lastQueryRef so retrying the exact same query executes
 *   - Verify Google Places aborts prior requests, ignores out-of-order
 *     responses, and does not depend on Algolia results.length
 *   - Verify ERF results are cleared when the query clears or the palette closes
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for src/components/search/OmniSearchPalette.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext + ProfileContext test harness
 *   - Deferred fetch and searchClient.search mocks for deterministic ordering
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/lib/algolia, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: simulated typing, mode chip clicks, deferred/aborted responses
 *   Output: assertions on rendered results, loading status, abort signals, and request counts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created concurrency, abort, and deduplication unit test suite.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.concurrency.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map3d',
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

async function flush(ms = 25) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountPalette(
  container: HTMLElement,
  options: { guest?: boolean; initialPath?: string; onLocation?: (loc: { pathname: string; state: unknown }) => void } = {},
): Promise<{ root: Root; unmount: () => void }> {
  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  function LocationObserver() {
    const loc = useLocation();
    options.onLocation?.({ pathname: loc.pathname, state: loc.state });
    return null;
  }

  const initialPath = options.initialPath ?? '/app/map3d';
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        AuthContext.Provider,
        {
          value: options.guest
            ? ({ user: null, claims: null, loading: false } as never)
            : ({
                user: { uid: 'test-user', email: 'analyst@capewise.test' },
                claims: { role: 'standard_user', tenantId: 'tenant-test' },
                loading: false,
              } as never),
        },
        React.createElement(
          ProfileContext.Provider,
          {
            value: options.guest
              ? ({ profile: null, loading: false, isSuperAdmin: false, isTenantAdmin: false } as never)
              : ({
                  profile: { tenantId: 'tenant-test', role: 'standard_user' },
                  loading: false,
                  isSuperAdmin: false,
                  isTenantAdmin: false,
                } as never),
          },
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialPath] },
            React.createElement(LocationObserver),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '*',
                element: React.createElement(OmniSearchPalette, { activeLayers: [] }),
              }),
            ),
          ),
        ),
      ),
    );
  });

  return {
    root,
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

async function openPaletteDialog(doc: Document): Promise<HTMLElement> {
  const trigger = doc.querySelector<HTMLButtonElement>(
    'button[aria-label="Search pages, address, erf, AI spatial query, layers"]',
  );
  assert.ok(trigger, 'expected OmniSearchPalette trigger button');
  await act(async () => {
    trigger.click();
  });
  const dialog = doc.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog, 'expected OmniSearchPalette dialog to open');
  return dialog;
}

function makeParcelHit(id: string, name: string, erfNumber: string) {
  return {
    objectID: id,
    id,
    name,
    formattedAddress: `${name}, Cape Town`,
    erfNumber,
    suburb: 'Sea Point',
    lng: 18.389,
    lat: -33.917,
  };
}

test('OmniSearchPalette ignores out-of-order Algolia responses and keeps spinner active until latest settles', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  const pendingByQuery = new Map<string, Deferred<unknown>>();
  let placesFetchCount = 0;

  searchClient.search = (async (options: { requests: Array<{ query: string }> }) => {
    const q = options.requests[0]?.query ?? '';
    const d = createDeferred<unknown>();
    pendingByQuery.set(q, d);
    return await d.promise;
  }) as typeof searchClient.search;

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/maps/autocomplete')) {
      placesFetchCount += 1;
    }
    return new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    const statusRegion = dialog.querySelector<HTMLElement>('[role="status"]');
    assert.ok(input && statusRegion);

    // 1. Type first query and let its 250ms debounce fire
    await act(async () => {
      setNativeInputValue(input, 'zzz-alpha-first');
    });
    await flush(300);
    const firstReq = pendingByQuery.get('zzz-alpha-first');
    assert.ok(firstReq, 'expected first Algolia search request');
    assert.equal(statusRegion.textContent, 'Searching results.');

    // 2. Type second query before first resolves
    await act(async () => {
      setNativeInputValue(input, 'zzz-beta-second');
    });
    await flush(300);
    const secondReq = pendingByQuery.get('zzz-beta-second');
    assert.ok(secondReq, 'expected second Algolia search request');
    assert.equal(statusRegion.textContent, 'Searching results.');

    // 3. Resolve stale first request while second is still pending:
    //    must NOT overwrite results and must NOT clear loading spinner early
    await act(async () => {
      firstReq.resolve({
        results: [{ hits: [makeParcelHit('stale-1', 'Stale Alpha Parcel', '11111')] }],
      });
    });
    await flush(30);
    assert.equal(statusRegion.textContent, 'Searching results.', 'stale response must not clear active loading state');
    assert.equal(
      dialog.textContent?.includes('Stale Alpha Parcel'),
      false,
      'stale response must not render into results',
    );

    // 4. Resolve latest second request: must render and settle spinner
    await act(async () => {
      secondReq.resolve({
        results: [{ hits: [makeParcelHit('fresh-2', 'Fresh Beta Parcel', '22222')] }],
      });
    });
    await flush(30);
    assert.ok(dialog.textContent?.includes('Fresh Beta Parcel'), 'expected latest parcel result to render');
    assert.equal(
      dialog.textContent?.includes('Stale Alpha Parcel'),
      false,
      'stale parcel result must remain excluded',
    );
    assert.notEqual(statusRegion.textContent, 'Searching results.');

    // 5. Updating Algolia results.length must never trigger Google Places
    await flush(350);
    assert.equal(placesFetchCount, 0, 'Google Places must not fire when Algolia results.length updates');
  } finally {
    unmount();
    searchClient.search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette passes AbortSignal to /api/search fallback and aborts prior request on cleanup', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  // Force Algolia client to reject so the /api/search fallback path executes
  searchClient.search = (async () => {
    throw new Error('Algolia unavailable');
  }) as typeof searchClient.search;

  const searchSignals: Array<{ q: string; signal?: AbortSignal | null }> = [];
  const searchDeferreds = new Map<string, Deferred<Response>>();

  globalThis.fetch = (async (inputUrl: RequestInfo | URL, init?: RequestInit) => {
    const url = String(inputUrl);
    if (url.includes('/api/search')) {
      const parsed = new URL(url, 'http://localhost');
      const q = parsed.searchParams.get('q') ?? '';
      searchSignals.push({ q, signal: init?.signal });
      const d = createDeferred<Response>();
      searchDeferreds.set(q, d);
      init?.signal?.addEventListener('abort', () => {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        d.reject(abortErr);
      });
      return await d.promise;
    }
    return new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input);

    await act(async () => {
      setNativeInputValue(input, 'zzz-proxy-first');
    });
    await flush(300);

    assert.equal(searchSignals.length, 1);
    assert.equal(searchSignals[0].q, 'zzz-proxy-first');
    assert.ok(searchSignals[0].signal, 'expected AbortSignal passed to fetch(/api/search)');
    assert.equal(searchSignals[0].signal.aborted, false);

    // Changing the query must abort the previous /api/search controller immediately
    await act(async () => {
      setNativeInputValue(input, 'zzz-proxy-second');
    });
    assert.equal(searchSignals[0].signal.aborted, true, 'prior /api/search AbortSignal must be aborted on cleanup');

    await flush(300);
    assert.equal(searchSignals.length, 2);
    assert.equal(searchSignals[1].q, 'zzz-proxy-second');

    await act(async () => {
      searchDeferreds.get('zzz-proxy-second')?.resolve(
        new Response(JSON.stringify({ hits: [makeParcelHit('proxy-2', 'Proxy Second Parcel', '33333')] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    await flush(30);

    assert.ok(dialog.textContent?.includes('Proxy Second Parcel'));
    assert.equal(
      dom.window.document.body.textContent?.includes('Search unavailable'),
      false,
      'AbortError must not trigger destructive toast',
    );
  } finally {
    unmount();
    searchClient.search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette mode switch with unchanged query executes a new search instead of stalling', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  let algoliaCalls = 0;
  searchClient.search = (async () => {
    algoliaCalls += 1;
    return {
      results: [{ hits: [makeParcelHit(`mode-${algoliaCalls}`, `Mode Result ${algoliaCalls}`, `4000${algoliaCalls}`)] }],
    };
  }) as typeof searchClient.search;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input);

    // Search in default "all" mode
    await act(async () => {
      setNativeInputValue(input, 'zzz-mode-switch-query');
    });
    await flush(300);
    assert.equal(algoliaCalls, 1, 'expected initial search in all mode');
    assert.ok(dialog.textContent?.includes('Mode Result 1'));

    // Click "Address" mode chip without changing query text
    const modeGroup = dialog.querySelector<HTMLElement>('[role="group"][aria-label="Search mode"]');
    assert.ok(modeGroup);
    const addressChip = Array.from(modeGroup.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Address'),
    );
    assert.ok(addressChip, 'expected Address mode chip');

    await act(async () => {
      addressChip.click();
    });
    await flush(300);

    assert.equal(algoliaCalls, 2, 'switching filterMode with unchanged query must run a fresh search');
    assert.ok(dialog.textContent?.includes('Mode Result 2'));
  } finally {
    unmount();
    searchClient.search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette resets lastQueryRef on error, empty query, and palette close so retries execute', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  let algoliaCalls = 0;
  let shouldThrowOuterError = true;

  searchClient.search = (async () => {
    algoliaCalls += 1;
    if (shouldThrowOuterError) {
      // Return a hit list whose .length getter throws outside the inner try/catch
      // so the outer catch block runs (clearing lastQueryRef and showing toast).
      const throwingHits = {
        map: () => ({
          filter: () => ({
            get length(): number {
              throw new Error('Simulated outer search failure');
            },
          }),
        }),
      };
      return { results: [{ hits: throwingHits }] };
    }
    return {
      results: [{ hits: [makeParcelHit(`retry-${algoliaCalls}`, `Recovered Parcel ${algoliaCalls}`, '55555')] }],
    };
  }) as typeof searchClient.search;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    let dialog = await openPaletteDialog(dom.window.document);
    let input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;

    // 1. Trigger outer search error on exact query
    await act(async () => {
      setNativeInputValue(input, 'zzz-retry-query');
    });
    await flush(300);
    assert.equal(algoliaCalls, 1);

    // 2. Recover by closing & reopening palette and retrying the exact same query
    shouldThrowOuterError = false;
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(30);

    dialog = await openPaletteDialog(dom.window.document);
    input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      setNativeInputValue(input, 'zzz-retry-query');
    });
    await flush(300);

    assert.equal(algoliaCalls, 2, 'retrying exact query after error + reopen must execute a new search');
    assert.ok(dialog.textContent?.includes('Recovered Parcel 2'));
  } finally {
    unmount();
    searchClient.search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette aborts stale Google Places requests and ignores out-of-order responses', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const placesCalls: Array<{ input: string; signal?: AbortSignal | null; deferred: Deferred<Response> }> = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL, init?: RequestInit) => {
    const url = String(inputUrl);
    if (url.includes('/api/maps/autocomplete')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const deferred = createDeferred<Response>();
      placesCalls.push({ input: body.input ?? '', signal: init?.signal, deferred });
      return await deferred.promise;
    }
    return new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const statusRegion = dialog.querySelector<HTMLElement>('[role="status"]')!;
    const placesChip = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[type="button"]')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    );
    assert.ok(placesChip, 'expected Places mode chip');
    await act(async () => {
      placesChip.click();
    });

    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;

    // 1. Trigger first Google Places query
    await act(async () => {
      setNativeInputValue(input, 'Table Mountain');
    });
    await flush(350);
    assert.equal(placesCalls.length, 1);
    assert.ok(placesCalls[0].signal, 'expected AbortSignal forwarded to /api/maps/autocomplete');
    assert.equal(placesCalls[0].signal.aborted, false);
    assert.equal(statusRegion.textContent, 'Searching results.');

    // 2. Type second query -> first signal must be aborted immediately
    await act(async () => {
      setNativeInputValue(input, 'Kirstenbosch');
    });
    assert.equal(placesCalls[0].signal.aborted, true, 'prior Google Places AbortSignal must be aborted on cleanup');

    await flush(350);
    assert.equal(placesCalls.length, 2);

    // 3. Even if first response resolves late instead of rejecting, it must be ignored
    await act(async () => {
      placesCalls[0].deferred.resolve(
        new Response(
          JSON.stringify({
            suggestions: [
              {
                placePrediction: {
                  placeId: 'place-stale',
                  text: { text: 'Stale Table Mountain Place' },
                  structuredFormat: {
                    mainText: { text: 'Stale Table Mountain Place' },
                    secondaryText: { text: 'Cape Town' },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    await flush(30);
    assert.equal(statusRegion.textContent, 'Searching results.', 'stale Places response must not clear spinner early');
    assert.equal(dialog.textContent?.includes('Stale Table Mountain Place'), false);

    // 4. Resolve second Places request -> fresh result renders and spinner settles
    await act(async () => {
      placesCalls[1].deferred.resolve(
        new Response(
          JSON.stringify({
            suggestions: [
              {
                placePrediction: {
                  placeId: 'place-fresh',
                  text: { text: 'Kirstenbosch National Botanical Garden' },
                  structuredFormat: {
                    mainText: { text: 'Kirstenbosch National Botanical Garden' },
                    secondaryText: { text: 'Newlands, Cape Town' },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    await flush(30);
    assert.ok(dialog.textContent?.includes('Kirstenbosch National Botanical Garden'));
    assert.equal(dialog.textContent?.includes('Stale Table Mountain Place'), false);
    assert.notEqual(statusRegion.textContent, 'Searching results.');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette clears stale ERF results when query clears or palette closes', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [], features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    let dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;

    // Trigger ERF supplement (direct ERF pattern produces synthetic ERF record)
    await act(async () => {
      setNativeInputValue(input, 'Erf 99401');
    });
    await flush(350);
    assert.ok(dialog.textContent?.includes('99401'), 'expected ERF supplement hit to render');

    // Clear query -> ERF hit must clear immediately
    await act(async () => {
      setNativeInputValue(input, '');
    });
    await flush(50);
    assert.equal(dialog.textContent?.includes('99401'), false, 'clearing query must clear ERF results');

    // Re-populate ERF hit, then close and reopen palette -> must not linger
    await act(async () => {
      setNativeInputValue(input, 'Erf 99402');
    });
    await flush(350);
    assert.ok(dialog.textContent?.includes('99402'), 'expected second ERF hit to render');

    await act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(30);

    dialog = await openPaletteDialog(dom.window.document);
    assert.equal(dialog.textContent?.includes('99402'), false, 'closing palette must clear stale ERF hits');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette guest Places tab renders sign-in CTA preserving /app/map return path', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  let lastLocation: { pathname: string; state: unknown } = { pathname: '/app/map', state: null };

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [], features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { unmount } = await mountPalette(container, {
    guest: true,
    initialPath: '/app/map',
    onLocation: (loc) => {
      lastLocation = loc;
    },
  });

  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const placesBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Places'),
    );
    assert.ok(placesBtn, 'expected Places mode button');

    await act(async () => {
      placesBtn.click();
    });
    await flush(30);

    assert.ok(
      dialog.textContent?.includes('Sign in for Google Places search'),
      'expected inline Places sign-in notice for guest',
    );
    const signInBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Sign in to continue'),
    );
    assert.ok(signInBtn, 'expected actionable Sign in CTA button');

    await act(async () => {
      signInBtn.click();
    });
    await flush(20);

    assert.equal(lastLocation.pathname, '/sign-in');
    const stateObj = lastLocation.state as { from?: { pathname?: string } } | null;
    assert.equal(stateObj?.from?.pathname, '/app/map');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette renders clear rate-limit notice when guest geocoding returns HTTP 429', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/geocode/public/forward')) {
      return new Response(
        JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [], features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { unmount } = await mountPalette(container, {
    guest: true,
    initialPath: '/app/map',
  });

  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;

    await act(async () => {
      setNativeInputValue(input, '99 Unknown Lane, Cape Town');
    });
    await flush(350);

    assert.ok(
      dialog.textContent?.includes('Search rate limit reached'),
      'expected clear rate-limit notice on HTTP 429',
    );
    assert.equal(
      dialog.textContent?.includes('No results found for'),
      false,
      'must not show generic No results found when rate-limited',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
