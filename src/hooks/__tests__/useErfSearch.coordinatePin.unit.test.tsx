/**
 * ============================================================
 * FILE: src/hooks/__tests__/useErfSearch.coordinatePin.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying lightweight client-side WGS84 coordinate pin lookup
 *   in useErfSearch.searchSuggestions for guest and signed-in users.
 *
 * RESPONSIBILITIES:
 *   - Verify decimal-degree and DMS coordinate strings return a
 *     coordinate-pin ParcelRecord locally without calling /api/geocode/forward
 *   - Verify guest users see authNotice === null (and any prior authNotice is cleared)
 *   - Verify Null-Island (0, 0) and out-of-bounds (-120, 18.4) inputs never
 *     emit a coordinate-pin suggestion
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for coordinate pin jump in src/hooks/useErfSearch.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 hook harness mounted inside AuthContext.Provider
 *   - Fetch spy asserting zero /api/geocode/forward requests on valid coordinates
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useErfSearch, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: coordinate queries passed to searchSuggestions()
 *   Output: assertions on results, authNotice, isSearching, and fetch call count
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Updated assertions for PR #1513 instant CoCT point-in-parcel
 *     lookup (status 'coordinate', zero /api/geocode/forward calls).
 *   - 2026-12-28: Created coordinate pin unit tests for useErfSearch.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useErfSearch.coordinatePin.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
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
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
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
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

async function mountErfHook(container: HTMLElement, user: unknown = null) {
  const [{ createRoot }, { useErfSearch }, { AuthContext }] = await Promise.all([
    import('react-dom/client'),
    import('../useErfSearch'),
    import('@/contexts/AuthContext'),
  ]);

  let latest!: ReturnType<typeof useErfSearch>;
  function Harness() {
    latest = useErfSearch();
    return null;
  }

  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        AuthContext.Provider,
        { value: { user, claims: null, loading: false } as never },
        React.createElement(Harness),
      ),
    );
  });

  return {
    getCurrent: () => latest,
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

test('useErfSearch.searchSuggestions returns a coordinate-pin ParcelRecord locally for decimal-degree input as a guest with zero network calls', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const fetchUrls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    fetchUrls.push(String(inputUrl));
    return new Response(JSON.stringify({ features: [], results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    const start = performance.now();
    await act(async () => {
      await getCurrent().searchSuggestions('-33.9249, 18.4241');
    });
    const elapsedMs = performance.now() - start;

    assert.equal(
      fetchUrls.some((u) => u.includes('/api/geocode')),
      false,
      'coordinate lookup must not call /api/geocode/forward',
    );
    assert.equal(getCurrent().authNotice, null, 'guest coordinate lookup must not set authNotice');
    assert.equal(getCurrent().isSearching, false);
    assert.equal(getCurrent().results.length, 1);

    const pin = getCurrent().results[0];
    assert.equal(pin.status, 'coordinate');
    assert.ok(pin.id.startsWith('coord-pin-'));
    assert.equal(pin.center.lat, -33.9249);
    assert.equal(pin.center.lng, 18.4241);
    assert.deepEqual(pin.geometry, {
      type: 'Point',
      coordinates: [18.4241, -33.9249],
    });
    assert.ok(elapsedMs < 200, `expected fast local resolution, took ${elapsedMs.toFixed(1)}ms`);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions parses DMS coordinates locally and clears any prior guest authNotice', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const fetchUrls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    fetchUrls.push(String(inputUrl));
    return new Response(JSON.stringify({ features: [], results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    // First trigger a non-coordinate query so guest authNotice gets set
    await act(async () => {
      await getCurrent().searchSuggestions('nonexistent street name xyz');
    });
    assert.ok(getCurrent().authNotice, 'expected guest authNotice on sparse text search');

    const callsBeforeDms = fetchUrls.length;
    await act(async () => {
      await getCurrent().searchSuggestions(`33°55'29"S 18°25'27"E`);
    });

    const dmsUrls = fetchUrls.slice(callsBeforeDms);
    assert.equal(
      dmsUrls.some((u) => u.includes('/api/geocode')),
      false,
      'DMS lookup must not call /api/geocode/forward',
    );
    assert.equal(getCurrent().authNotice, null, 'valid DMS lookup must clear prior authNotice');
    assert.equal(getCurrent().results.length, 1);

    const pin = getCurrent().results[0];
    assert.equal(pin.status, 'coordinate');
    assert.ok(Math.abs(pin.center.lat - -(33 + 55 / 60 + 29 / 3600)) < 1e-6);
    assert.ok(Math.abs(pin.center.lng - (18 + 25 / 60 + 27 / 3600)) < 1e-6);
    assert.equal((pin.geometry as GeoJSON.Point).type, 'Point');
    assert.deepEqual((pin.geometry as GeoJSON.Point).coordinates, [pin.center.lng, pin.center.lat]);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions rejects Null-Island and out-of-range coordinates without emitting a coordinate pin', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ features: [], results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    await act(async () => {
      await getCurrent().searchSuggestions('0, 0');
    });
    assert.equal(
      getCurrent().results.some((r) => r.status === 'coordinate_pin' || r.id.startsWith('coord-pin-')),
      false,
      '0, 0 must never emit a coordinate-pin suggestion',
    );

    await act(async () => {
      await getCurrent().searchSuggestions('-120, 18.4');
    });
    assert.equal(
      getCurrent().results.some((r) => r.status === 'coordinate_pin' || r.id.startsWith('coord-pin-')),
      false,
      'out-of-range latitude must never emit a coordinate-pin suggestion',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
