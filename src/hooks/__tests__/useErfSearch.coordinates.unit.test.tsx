/**
 * ============================================================
 * FILE: src/hooks/__tests__/useErfSearch.coordinates.unit.test.tsx
 * PURPOSE:
 *   Unit and integration tests for client-side coordinate parsing and
 *   instant CoCT point-in-parcel lookup in src/hooks/useErfSearch.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify guest decimal-degree and DMS searches immediately produce a
 *     coordinate pin result with zero /api/geocode/forward requests and null authNotice
 *   - Verify online coordinate search prepends live CoCT parcel returned by
 *     queryCCTParcelsByCoords above the coordinate pin
 *   - Verify Lo19 Y/X coordinates convert via reprojectLoToWgs84 and query CoCT
 *   - Verify Null-Island (0, 0) and out-of-range (-95.0, 18.4) return empty results,
 *     set coordinateError, and make zero network requests
 *   - Verify AbortSignal cancels in-flight queryCCTParcelsByCoords without stale writes
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/useErfSearch.ts coordinate workflows.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 hook harness mounted inside AuthContext.Provider (guest user = null)
 *   - Deferred fetch spy inspecting URLs and AbortSignal state
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useErfSearch, @/contexts/AuthContext, @/utils/lo19Projection
 *
 * DATA FLOW:
 *   Input: Coordinate search queries, deferred mock CoCT responses, AbortController
 *   Output: Assertions on results, authNotice, coordinateError, and fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created coordinate search and cancellation tests for useErfSearch.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useErfSearch.coordinates.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { reprojectLoToWgs84 } from '@/utils/lo19Projection';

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

function makeCctPointParcelResponse(objectId: number, erfNumber: string, suburb: string) {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            OBJECTID: objectId,
            PRTY_NMBR: erfNumber,
            OFC_SBRB_NAME: suburb,
            STR_NAME: 'ADDERLEY',
            LU_STR_NAME_TYPE: 'ST',
            ADR_NO: '12',
            ZONING: 'MU3',
            Shape__Area: 842,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.4235, -33.9255],
                [18.4245, -33.9255],
                [18.4245, -33.9245],
                [18.4235, -33.9245],
                [18.4235, -33.9255],
              ],
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

test('guest decimal-degree query emits immediate coordinate pin, prepends CoCT parcel, and skips /api/geocode/forward', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  const cctDeferred = createDeferred<Response>();

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    requestedUrls.push(url);
    return await cctDeferred.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    let pending!: Promise<void>;
    await act(async () => {
      pending = getCurrent().searchSuggestions('-33.9249, 18.4241');
      await new Promise((r) => setTimeout(r, 10));
    });

    // Coordinate pin is immediately available before CoCT parcel lookup resolves
    assert.equal(getCurrent().authNotice, null, 'guest coordinate search must not set authNotice');
    assert.equal(getCurrent().coordinateError, null);
    assert.equal(getCurrent().results.length, 1);
    assert.equal(getCurrent().results[0].status, 'coordinate');
    assert.deepEqual(
      [getCurrent().results[0].center.lng, getCurrent().results[0].center.lat],
      [18.4241, -33.9249],
    );

    // Resolve CoCT point-in-parcel lookup
    await act(async () => {
      cctDeferred.resolve(makeCctPointParcelResponse(9901, '4812', 'Cape Town City Centre'));
      await pending;
    });

    assert.equal(getCurrent().isSearching, false);
    assert.equal(getCurrent().authNotice, null);
    assert.equal(getCurrent().results.length, 2);
    assert.equal(getCurrent().results[0].id, 'cct-9901', 'resolved CoCT parcel must be prepended above pin');
    assert.equal(getCurrent().results[0].status, 'live');
    assert.equal(getCurrent().results[1].status, 'coordinate');

    assert.equal(
      requestedUrls.some((u) => u.includes('/api/geocode')),
      false,
      'must never call /api/geocode/forward for coordinates',
    );
    assert.ok(
      requestedUrls.some((u) => u.includes('esriGeometryPoint')),
      'expected CoCT point-in-parcel query via queryCCTParcelsByCoords',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('guest DMS and Lo19 coordinates resolve accurately without calling /api/geocode/forward', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    requestedUrls.push(String(inputUrl));
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    await act(async () => {
      await getCurrent().searchSuggestions(`33°55'29"S 18°25'27"E`);
    });
    assert.equal(getCurrent().authNotice, null);
    assert.equal(getCurrent().results.length, 1);
    assert.equal(getCurrent().results[0].status, 'coordinate');
    assert.ok(Math.abs(getCurrent().results[0].center.lat - -33.9247222) < 1e-4);
    assert.ok(Math.abs(getCurrent().results[0].center.lng - 18.4241667) < 1e-4);

    // Lo19 conversion test
    const expectedLo = reprojectLoToWgs84(45803.28, 3742119.36, 19);
    assert.ok(expectedLo !== null);
    await act(async () => {
      await getCurrent().searchSuggestions('Lo19 Y +45803.28 X +3742119.36');
    });
    assert.equal(getCurrent().authNotice, null);
    assert.equal(getCurrent().results.length, 1);
    assert.equal(getCurrent().results[0].status, 'coordinate');
    assert.ok(Math.abs(getCurrent().results[0].center.lng - expectedLo[0]) < 1e-6);
    assert.ok(Math.abs(getCurrent().results[0].center.lat - expectedLo[1]) < 1e-6);
    assert.equal(requestedUrls.some((u) => u.includes('/api/geocode')), false);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('Null-Island (0, 0) and out-of-range (-95.0, 18.4) reject with validation error and zero network requests', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    await act(async () => {
      await getCurrent().searchSuggestions('0, 0');
    });
    assert.equal(getCurrent().results.length, 0);
    assert.equal(getCurrent().authNotice, null);
    assert.ok(getCurrent().coordinateError?.includes('(0, 0)'));
    assert.equal(fetchCalls, 0);

    await act(async () => {
      await getCurrent().searchSuggestions('-95.0, 18.4');
    });
    assert.equal(getCurrent().results.length, 0);
    assert.equal(getCurrent().authNotice, null);
    assert.ok(getCurrent().coordinateError?.includes('out of range'));
    assert.equal(fetchCalls, 0);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('AbortSignal cancels in-flight queryCCTParcelsByCoords without stale state overwrites', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const capturedSignals: Array<AbortSignal | null | undefined> = [];
  const cctDeferred = createDeferred<Response>();

  globalThis.fetch = (async (_inputUrl: RequestInfo | URL, init?: RequestInit) => {
    capturedSignals.push(init?.signal);
    if (init?.signal) {
      return await new Promise<Response>((resolve, reject) => {
        init.signal!.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        cctDeferred.promise.then(resolve, reject);
      });
    }
    return await cctDeferred.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    const controller = new AbortController();
    let pending!: Promise<void>;

    await act(async () => {
      pending = getCurrent().searchSuggestions('-33.9182, 18.3885', undefined, controller.signal);
      await new Promise((r) => setTimeout(r, 10));
    });

    assert.equal(capturedSignals.length, 1);
    assert.equal(capturedSignals[0]?.aborted, false);

    // Abort mid-flight
    await act(async () => {
      controller.abort();
      cctDeferred.resolve(makeCctPointParcelResponse(7777, '7777', 'Sea Point'));
      await pending;
    });

    assert.equal(capturedSignals[0]?.aborted, true);
    assert.equal(
      getCurrent().results.some((r) => r.id === 'cct-7777'),
      false,
      'aborted coordinate parcel lookup must not write stale parcel result',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
