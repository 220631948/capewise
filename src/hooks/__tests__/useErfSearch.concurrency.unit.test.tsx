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
 *   - 2026-12-28: Added unit tests verifying AbortSignal forwarding and cancellation
 *     on superseded queries and clearResults for both CCT and geocode fetches, early
 *     local match publishing before delayed remote responses settle, live-over-local
 *     deduplication/ranking precedence, and geocode suppression when >= 3 live parcels arrive.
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
    const parcelUrls = cctUrls.filter((u) => !u.includes('ODP_SPLIT_6'));
    const streetAddressUrls = cctUrls.filter((u) => u.includes('ODP_SPLIT_6'));
    assert.ok(parcelUrls.length >= 2, 'expected outbound CCT parcel search URLs');
    assert.ok(streetAddressUrls.length >= 2, 'expected outbound CCT street address search URLs');
    for (const cctUrl of cctUrls) {
      const where = extractQueryWhereParam(cctUrl);
      assert.equal(where.includes('TAG_VALUE'), false, `must not query nonexistent TAG_VALUE: ${where}`);
      assert.equal(where.includes('Town_name'), false, `must not query nonexistent Town_name: ${where}`);
      assert.equal(where.includes('MUNICNAME'), false, `must not query nonexistent MUNICNAME: ${where}`);
    }
    for (const cctUrl of parcelUrls) {
      const where = extractQueryWhereParam(cctUrl);
      assert.ok(where.includes('OFC_SBRB_NAME'), `expected OFC_SBRB_NAME in text search where clause: ${where}`);
      assert.ok(where.includes('ALT_NAME'), `expected ALT_NAME in text search where clause: ${where}`);
    }
    for (const streetUrl of streetAddressUrls) {
      const where = extractQueryWhereParam(streetUrl);
      assert.ok(where.includes('STR_NAME'), `expected STR_NAME in street address where clause: ${where}`);
      assert.ok(where.includes('FULL_ADR'), `expected FULL_ADR in street address where clause: ${where}`);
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

test('useErfSearch.searchSuggestions passes AbortSignal to both CCT and geocode fetches and aborts them on superseded query', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const capturedCalls: Array<{
    url: string;
    kind: 'cct' | 'geocode';
    signal?: AbortSignal;
    deferred: Deferred<Response>;
  }> = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL, init?: RequestInit) => {
    const url = String(inputUrl);
    const kind: 'cct' | 'geocode' =
      url.includes('geocode') || url.includes('nominatim') ? 'geocode' : 'cct';
    const deferred = createDeferred<Response>();
    const signal = init?.signal ?? undefined;
    capturedCalls.push({ url, kind, signal, deferred });

    if (signal) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener(
        'abort',
        () => {
          deferred.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    }

    return await deferred.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, { uid: 'user-abort-1' });
  try {
    let p1!: Promise<void>;
    let p2!: Promise<void>;

    await act(async () => {
      p1 = getCurrent().searchSuggestions('zzz-supersede-alpha');
      await new Promise((r) => setTimeout(r, 25));
    });

    const firstCct = capturedCalls.find((c) => c.kind === 'cct');
    const firstGeocode = capturedCalls.find((c) => c.kind === 'geocode');
    assert.ok(firstCct, 'expected first CCT fetch to start');
    assert.ok(firstGeocode, 'expected first geocode fetch to start concurrently with CCT');
    assert.ok(firstCct.signal, 'expected AbortSignal on CCT fetch');
    assert.ok(firstGeocode.signal, 'expected AbortSignal on geocode fetch');
    assert.equal(firstCct.signal.aborted, false);
    assert.equal(firstGeocode.signal.aborted, false);

    // Trigger superseding query
    const priorCount = capturedCalls.length;
    await act(async () => {
      p2 = getCurrent().searchSuggestions('zzz-supersede-beta');
      await new Promise((r) => setTimeout(r, 25));
    });

    assert.equal(firstCct.signal.aborted, true, 'superseded CCT fetch signal must abort immediately');
    assert.equal(firstGeocode.signal.aborted, true, 'superseded geocode fetch signal must abort immediately');

    await act(async () => {
      await p1;
    });

    // Resolve second query cleanly
    const secondCalls = capturedCalls.slice(priorCount);
    assert.ok(secondCalls.some((c) => c.kind === 'cct'), 'expected second CCT fetch');
    await act(async () => {
      for (const call of secondCalls) {
        if (call.kind === 'cct') {
          call.deferred.resolve(makeCctFeatureResponse(505, '55555', 'Beta Road'));
        } else {
          call.deferred.resolve(
            new Response(JSON.stringify({ results: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
      }
      await p2;
    });

    assert.equal(getCurrent().isSearching, false);
    assert.ok(getCurrent().results.some((r) => r.erfNumber === '55555'));
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.clearResults aborts in-flight CCT and geocode fetch signals', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const capturedCalls: Array<{
    kind: 'cct' | 'geocode';
    signal?: AbortSignal;
    deferred: Deferred<Response>;
  }> = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL, init?: RequestInit) => {
    const url = String(inputUrl);
    const kind: 'cct' | 'geocode' =
      url.includes('geocode') || url.includes('nominatim') ? 'geocode' : 'cct';
    const deferred = createDeferred<Response>();
    const signal = init?.signal ?? undefined;
    capturedCalls.push({ kind, signal, deferred });

    if (signal) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      }
      signal.addEventListener(
        'abort',
        () => {
          deferred.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    }

    return await deferred.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, { uid: 'user-clear-1' });
  try {
    let reqPromise!: Promise<void>;

    await act(async () => {
      reqPromise = getCurrent().searchSuggestions('zzz-clear-abort-signals');
      await new Promise((r) => setTimeout(r, 25));
    });

    const cctCall = capturedCalls.find((c) => c.kind === 'cct');
    const geocodeCall = capturedCalls.find((c) => c.kind === 'geocode');
    assert.ok(cctCall?.signal, 'expected AbortSignal on CCT fetch');
    assert.ok(geocodeCall?.signal, 'expected AbortSignal on geocode fetch');
    assert.equal(cctCall.signal.aborted, false);
    assert.equal(geocodeCall.signal.aborted, false);

    await act(async () => {
      getCurrent().clearResults();
      await reqPromise;
    });

    assert.equal(cctCall.signal.aborted, true, 'clearResults must abort in-flight CCT fetch');
    assert.equal(geocodeCall.signal.aborted, true, 'clearResults must abort in-flight geocode fetch');
    assert.equal(getCurrent().results.length, 0);
    assert.equal(getCurrent().isSearching, false);
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions publishes local matches before remote fetches settle and ranks live records above local records', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const cctDeferreds: Deferred<Response>[] = [];
  const geocodeDeferreds: Deferred<Response>[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    const d = createDeferred<Response>();
    if (url.includes('geocode') || url.includes('nominatim')) {
      geocodeDeferreds.push(d);
    } else {
      cctDeferreds.push(d);
    }
    return await d.promise;
  }) as typeof fetch;

  const { getCurrent, unmount } = await mountErfHook(container, { uid: 'user-stream-1' });
  try {
    let reqPromise!: Promise<void>;

    // "Erf 77123" yields a synchronous local synthetic ERF match immediately
    await act(async () => {
      reqPromise = getCurrent().searchSuggestions('Erf 77123', { lat: -33.918, lng: 18.388 });
      await new Promise((r) => setTimeout(r, 25));
    });

    // Local match must already be published while remote fetches are still pending
    assert.equal(getCurrent().isSearching, true, 'isSearching must remain true until remote fetches settle');
    assert.ok(getCurrent().results.length >= 1, 'expected local matches to render before remote resolution');
    assert.equal(getCurrent().results[0].erfNumber, '77123');
    assert.notEqual(getCurrent().results[0].status, 'live', 'early match should be local before CCT resolves');
    assert.ok(cctDeferreds.length >= 1, 'expected CCT fetch to be in flight');
    assert.ok(geocodeDeferreds.length >= 1, 'expected geocode fetch to be in flight concurrently');

    // Now resolve remote CCT with a live parcel for the same ERF plus a second live parcel
    await act(async () => {
      for (const d of cctDeferreds) {
        d.resolve(
          new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  properties: {
                    OBJECTID: 77123,
                    PRTY_NMBR: '77123',
                    STR_NAME: 'Live Ocean View Drive',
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
          ),
        );
      }
      for (const d of geocodeDeferreds) {
        d.resolve(
          new Response(
            JSON.stringify({
              results: [
                {
                  address: '77123 Geocode Match, Cape Town',
                  lat: -33.92,
                  lng: 18.42,
                  source: 'opencage',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      await reqPromise;
    });

    assert.equal(getCurrent().isSearching, false);
    const matching77123 = getCurrent().results.filter((r) => r.erfNumber === '77123');
    assert.equal(matching77123.length, 1, 'duplicate ERF 77123 should be deduplicated');
    assert.equal(matching77123[0].status, 'live', 'live CCT parcel must win deduplication over local match');
    assert.equal(getCurrent().results[0].status, 'live', 'live record must outrank non-live records');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch.searchSuggestions drops geocode results and skips guest authNotice when CCT returns 3+ live parcels', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const cctDeferreds: Deferred<Response>[] = [];
  const geocodeDeferreds: Deferred<Response>[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    const d = createDeferred<Response>();
    if (url.includes('geocode') || url.includes('nominatim')) {
      geocodeDeferreds.push(d);
    } else {
      cctDeferreds.push(d);
    }
    return await d.promise;
  }) as typeof fetch;

  // Mount as guest (user = null)
  const { getCurrent, unmount } = await mountErfHook(container, null);
  try {
    let reqPromise!: Promise<void>;

    await act(async () => {
      reqPromise = getCurrent().searchSuggestions('zzz-three-live-parcels');
      await new Promise((r) => setTimeout(r, 25));
    });

    assert.ok(cctDeferreds.length >= 1, 'expected CCT fetch');
    assert.ok(geocodeDeferreds.length >= 1, 'expected concurrent geocode fetch when local matches < 3');

    await act(async () => {
      for (const d of cctDeferreds) {
        d.resolve(
          new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [1, 2, 3].map((n) => ({
                type: 'Feature',
                properties: {
                  OBJECTID: 900 + n,
                  PRTY_NMBR: `9000${n}`,
                  STR_NAME: `Live Street ${n}`,
                  OFC_SBRB_NAME: 'Claremont',
                  ZONING: 'SR1',
                },
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.46 + n * 0.001, -33.98],
                      [18.461 + n * 0.001, -33.98],
                      [18.461 + n * 0.001, -33.979],
                      [18.46 + n * 0.001, -33.979],
                      [18.46 + n * 0.001, -33.98],
                    ],
                  ],
                },
              })),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      for (const d of geocodeDeferreds) {
        d.resolve(
          new Response(
            JSON.stringify({
              results: [
                {
                  address: 'Should Be Dropped Address',
                  lat: -33.98,
                  lng: 18.46,
                  source: 'opencage',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      await reqPromise;
    });

    assert.equal(getCurrent().isSearching, false);
    assert.equal(getCurrent().results.length, 3);
    assert.equal(
      getCurrent().results.some((r) => r.status === 'geocode'),
      false,
      'geocode entries must be dropped when live + local matches >= 3',
    );
    assert.equal(getCurrent().authNotice, null, 'guest authNotice must not be set when live + local matches >= 3');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
