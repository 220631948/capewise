/**
 * ============================================================
 * FILE: src/hooks/__tests__/useErfSearch.concurrency.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying monotonic request sequence guards, optional
 *   AbortSignal cancellation, and clearResults invalidation in useErfSearch.
 *
 * RESPONSIBILITIES:
 *   - Verify out-of-order searchSuggestions resolutions never overwrite newer
 *     results or clear isSearching early
 *   - Verify an aborted AbortSignal prevents results, authNotice, and
 *     isSearching updates after async lookups settle
 *   - Verify clearResults invalidates in-flight searchSuggestions calls
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for src/hooks/useErfSearch.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 hook harness mounted inside AuthContext.Provider
 *   - Deferred fetch mocks for CCT parcel and geocoding requests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useErfSearch, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: concurrent searchSuggestions calls, AbortController signals, clearResults
 *   Output: assertions on results, isSearching, and authNotice state
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created concurrency and AbortSignal unit tests for useErfSearch.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useErfSearch.concurrency.unit.test.tsx`.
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

function extractQueryWhereParam(rawUrl: string): string {
  const parsed = new URL(rawUrl, 'http://localhost');
  const innerUrl = parsed.searchParams.get('url');
  const target = innerUrl ? new URL(innerUrl, 'http://localhost') : parsed;
  return target.searchParams.get('where') ?? '';
}

function makeCctFeatureResponse(objectId: number, erfNumber: string, streetName: string) {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            OBJECTID: objectId,
            PRTY_NMBR: erfNumber,
            STR_NAME: streetName,
            OFC_SBRB_NAME: 'Sea Point',
            ZONING: 'SR1',
          },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.388, -33.918],
                [18.389, -33.918],
                [18.389, -33.917],
                [18.388, -33.917],
                [18.388, -33.918],
              ],
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

test('useErfSearch.searchSuggestions ignores out-of-order responses and preserves loading until latest finishes', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const cctDeferreds: Deferred<Response>[] = [];
  const cctUrls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('geocode') || url.includes('nominatim')) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    cctUrls.push(url);
    const d = createDeferred<Response>();
    cctDeferreds.push(d);
    return await d.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, { uid: 'user-1' });
  try {
    let p1!: Promise<void>;
    let p2!: Promise<void>;

    await act(async () => {
      p1 = getCurrent().searchSuggestions('zzz-erf-first');
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(getCurrent().isSearching, true);
    assert.ok(cctDeferreds.length >= 1, 'expected first CCT fetch');
    const firstBatch = cctDeferreds.splice(0, cctDeferreds.length);

    await act(async () => {
      p2 = getCurrent().searchSuggestions('zzz-erf-second');
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(getCurrent().isSearching, true);
    assert.ok(cctDeferreds.length >= 1, 'expected second CCT fetch');
    const secondBatch = cctDeferreds.splice(0, cctDeferreds.length);

    // Resolve first (stale) request while second is still pending
    await act(async () => {
      for (const d of firstBatch) {
        d.resolve(makeCctFeatureResponse(101, '11111', 'Stale First Street'));
      }
      await p1;
    });

    assert.equal(getCurrent().isSearching, true, 'stale request must not clear isSearching while newer request is pending');
    assert.equal(
      getCurrent().results.some((r) => r.erfNumber === '11111'),
      false,
      'stale request must not write results',
    );

    // Resolve second (latest) request
    await act(async () => {
      for (const d of secondBatch) {
        d.resolve(makeCctFeatureResponse(202, '22222', 'Fresh Second Street'));
      }
      await p2;
    });

    assert.equal(getCurrent().isSearching, false);
    assert.ok(
      getCurrent().results.some((r) => r.erfNumber === '22222'),
      'expected latest request results to be written',
    );
    assert.equal(
      getCurrent().results.some((r) => r.erfNumber === '11111'),
      false,
      'stale request results must not appear',
    );
    assert.ok(cctUrls.length >= 2, 'expected outbound CCT search URLs');
    for (const cctUrl of cctUrls) {
      const where = extractQueryWhereParam(cctUrl);
      assert.ok(where.includes('OFC_SBRB_NAME'), `expected OFC_SBRB_NAME in text search where clause: ${where}`);
      assert.ok(where.includes('ALT_NAME'), `expected ALT_NAME in text search where clause: ${where}`);
      assert.equal(where.includes('TAG_VALUE'), false, `must not query nonexistent TAG_VALUE: ${where}`);
      assert.equal(where.includes('Town_name'), false, `must not query nonexistent Town_name: ${where}`);
      assert.equal(where.includes('MUNICNAME'), false, `must not query nonexistent MUNICNAME: ${where}`);
    }
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions respects AbortSignal and skips results and authNotice updates when aborted', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const pending: Deferred<Response>[] = [];
  globalThis.fetch = (async () => {
    const d = createDeferred<Response>();
    pending.push(d);
    return await d.promise;
  }) as typeof fetch;

  // Mount as guest (user = null) so authNotice would normally be set if not aborted
  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    const controller = new AbortController();
    let reqPromise!: Promise<void>;

    await act(async () => {
      reqPromise = getCurrent().searchSuggestions('zzz-aborted-query', undefined, { signal: controller.signal });
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.ok(pending.length >= 1, 'expected in-flight CCT fetch');

    // Abort before resolving
    controller.abort();

    await act(async () => {
      for (const d of pending) {
        d.resolve(makeCctFeatureResponse(303, '33333', 'Aborted Street'));
      }
      await reqPromise;
    });

    assert.equal(getCurrent().results.length, 0, 'aborted request must not write results');
    assert.equal(getCurrent().authNotice, null, 'aborted request must not set authNotice');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.clearResults invalidates in-flight searchSuggestions so late responses do not repopulate state', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const pending: Deferred<Response>[] = [];
  globalThis.fetch = (async () => {
    const d = createDeferred<Response>();
    pending.push(d);
    return await d.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    let reqPromise!: Promise<void>;

    await act(async () => {
      reqPromise = getCurrent().searchSuggestions('zzz-cleared-query');
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.ok(pending.length >= 1, 'expected in-flight fetch');

    await act(async () => {
      getCurrent().clearResults();
    });
    assert.equal(getCurrent().results.length, 0);
    assert.equal(getCurrent().isSearching, false);

    await act(async () => {
      for (const d of pending) {
        d.resolve(makeCctFeatureResponse(404, '44444', 'Cleared Street'));
      }
      await reqPromise;
    });

    assert.equal(getCurrent().results.length, 0, 'late response after clearResults must not repopulate results');
    assert.equal(getCurrent().authNotice, null, 'late response after clearResults must not set authNotice');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions sends PRTY_NMBR where clause for numeric erf queries', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const cctUrls: string[] = [];
  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('geocode') || url.includes('nominatim')) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    cctUrls.push(url);
    return makeCctFeatureResponse(505, '987654', 'Main Road');
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, { uid: 'user-1' });
  try {
    await act(async () => {
      await getCurrent().searchSuggestions('987654');
    });

    assert.ok(cctUrls.length >= 1, 'expected outbound CCT numeric search URL');
    const where = extractQueryWhereParam(cctUrls[0]);
    assert.equal(where, "PRTY_NMBR = '987654'");
    assert.equal(where.includes('TAG_VALUE'), false, 'must not query nonexistent TAG_VALUE');
    assert.ok(
      getCurrent().results.some((r) => r.erfNumber === '987654'),
      'expected numeric erf result to be parsed from PRTY_NMBR',
    );
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
