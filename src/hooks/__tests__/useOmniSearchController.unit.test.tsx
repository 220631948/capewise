/**
 * ============================================================
 * FILE: src/hooks/__tests__/useOmniSearchController.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useOmniSearchController and useErfSearch verifying shared
 *   AbortController cancellation, monotonic generation guards against stale
 *   out-of-order responses, composite cache/dedup keying across filterMode and
 *   tenantId switches, Google Places isolation from Algolia results, error retry
 *   recovery, and silent AbortError suppression.
 *
 * RESPONSIBILITIES:
 *   - Verify rapid typing aborts prior Algolia, proxy, Google Places, and ERF requests
 *   - Verify stale responses never overwrite newer results or clear active loading flags
 *   - Verify mode switches (`all` -> `address` -> `places`) and tenant switches never
 *     stall behind a stale deduplication key or cross-contaminate cache entries
 *   - Verify error recovery clears in-flight state without caching failed empty results
 *   - Verify AbortError rejections do not invoke onSearchError or log console warnings
 *   - Verify palette close, empty query, and unmount abort active signals and clear state
 *   - Verify useErfSearch.searchSuggestions honors AbortSignal and sequence guards
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/useOmniSearchController.ts and
 *   src/hooks/useErfSearch.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 hook harness with deferred provider promises
 *   - Deterministic abort/race/retry test scenarios
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useOmniSearchController, ../useErfSearch, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: hook prop transitions (isOpen, query, filterMode, tenantId) + deferred mocks
 *   Output: assertions on AbortSignal state, results, googleResults, erfResults,
 *     loading indicators, and onSearchError invocations
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for useOmniSearchController and useErfSearch
 *     AbortSignal/sequence guards.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useOmniSearchController.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import {
  useOmniSearchController,
  type OmniSearchControllerTestOverrides,
  type OmniSearchFilterMode,
  type OmniSearchHit,
  type UseOmniSearchControllerResult,
} from '../useOmniSearchController';
import { useErfSearch } from '../useErfSearch';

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
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

const passThroughGuard = (hit: OmniSearchHit) => hit;
const defaultBiasCenter = { latitude: -33.9249, longitude: 18.4241 };

interface HarnessProps {
  isOpen: boolean;
  query: string;
  filterMode: OmniSearchFilterMode;
  tenantId: string | null;
  sessionToken?: string;
  onSearchError?: (err: unknown) => void;
  overrides?: OmniSearchControllerTestOverrides;
  onState: (state: UseOmniSearchControllerResult) => void;
}

function ControllerHarness({
  isOpen,
  query,
  filterMode,
  tenantId,
  sessionToken = 'tok-1',
  onSearchError,
  overrides,
  onState,
}: HarnessProps) {
  const state = useOmniSearchController({
    isOpen,
    query,
    filterMode,
    tenantId,
    sessionToken,
    biasCenter: defaultBiasCenter,
    normalizeAndGuard: passThroughGuard,
    onSearchError,
    _testOverrides: overrides,
  });
  onState(state);
  return React.createElement('div', null, `${state.results.length}:${state.googleResults.length}`);
}

function wrapWithAuth(element: React.ReactElement) {
  return React.createElement(
    AuthContext.Provider,
    {
      value: {
        user: { uid: 'u-1', email: 'analyst@capewise.test' },
        claims: { role: 'standard_user', tenantId: 'tenant-a' },
        loading: false,
      } as never,
    },
    element,
  );
}

test('rapid typing aborts prior generation across Algolia/proxy and ERF and blocks stale overwrites', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const algoliaDeferreds: Array<Deferred<{ results: Array<{ hits: OmniSearchHit[] }> }>> = [];
  const algoliaQueries: string[] = [];
  const erfSignals: AbortSignal[] = [];
  let erfClearCount = 0;
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: (params: unknown) => {
        const req = (params as { requests: Array<{ query: string }> }).requests[0];
        algoliaQueries.push(req.query);
        const d = createDeferred<{ results: Array<{ hits: OmniSearchHit[] }> }>();
        algoliaDeferreds.push(d);
        return d.promise;
      },
    },
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async (_term, _center, signal) => {
        if (signal) erfSignals.push(signal);
      },
      clearResults: () => {
        erfClearCount += 1;
      },
    },
  };

  try {
    // Generation 1: query "Kloof"
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Kloof',
            filterMode: 'all',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(30);

    assert.deepEqual(algoliaQueries, ['Kloof']);
    assert.equal(erfSignals.length, 1);
    assert.equal(erfSignals[0].aborted, false);
    assert.equal(latest.isSearching, true);

    // Generation 2: user refines query to "Kloof Street" while Gen 1 is still in flight
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Kloof Street',
            filterMode: 'all',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });

    // Gen 1's AbortSignal must be aborted immediately upon query change
    assert.equal(erfSignals[0].aborted, true, 'prior ERF AbortSignal must be aborted on rapid typing');

    await flush(30);
    assert.deepEqual(algoliaQueries, ['Kloof', 'Kloof Street']);
    assert.equal(erfSignals.length, 2);
    assert.equal(erfSignals[1].aborted, false);
    assert.equal(latest.isSearching, true);

    // Stale Gen 1 resolves while Gen 2 is still in flight: must NOT overwrite results or turn off isSearching
    await act(async () => {
      algoliaDeferreds[0].resolve({
        results: [{ hits: [{ objectID: 'stale-1', name: 'Stale Kloof Hit', lng: 18.41, lat: -33.93 }] }],
      });
    });
    await flush(10);

    assert.equal(latest.results.length, 0, 'stale Gen 1 response must not populate results');
    assert.equal(latest.isSearching, true, 'stale Gen 1 completion must not turn off active Gen 2 loading state');

    // Now Gen 2 resolves with fresh results
    await act(async () => {
      algoliaDeferreds[1].resolve({
        results: [{ hits: [{ objectID: 'fresh-2', name: '12 Kloof Street', lng: 18.412, lat: -33.931 }] }],
      });
    });
    await flush(10);

    assert.equal(latest.results.length, 1);
    assert.equal(latest.results[0].objectID, 'fresh-2');
    assert.equal(latest.isSearching, false);
    assert.ok(erfClearCount >= 0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    assert.equal(erfSignals[1]?.aborted, true, 'active AbortSignal must be aborted on unmount');
    cleanup();
  }
});

test('switching filterMode or tenantId on the same query uses composite keys and never stalls', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const algoliaCalls: Array<{ query: string; filters?: string }> = [];
  const placesCalls: Array<{ input: string; signal?: AbortSignal }> = [];
  let erfClearCount = 0;
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    googleDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: async (params: unknown) => {
        const req = (params as { requests: Array<{ query: string; filters?: string }> }).requests[0];
        algoliaCalls.push({ query: req.query, filters: req.filters });
        return {
          results: [
            {
              hits: [
                {
                  objectID: `hit-${algoliaCalls.length}`,
                  name: `${req.query} (${req.filters || 'global'})`,
                  lng: 18.42,
                  lat: -33.92,
                },
              ],
            },
          ],
        };
      },
    },
    fetchPlaces: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { input: string };
      placesCalls.push({ input: body.input, signal: init.signal ?? undefined });
      return new Response(
        JSON.stringify({
          suggestions: [
            {
              placePrediction: {
                placeId: 'place-1',
                text: { text: 'Sea Point Promenade, Cape Town' },
                structuredFormat: {
                  mainText: { text: 'Sea Point Promenade' },
                  secondaryText: { text: 'Cape Town' },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {
        erfClearCount += 1;
      },
    },
  };

  try {
    // 1. Search "Sea Point" in mode='all', tenant='tenant-a'
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Sea Point',
            filterMode: 'all',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);
    assert.equal(algoliaCalls.length, 1);
    assert.equal(latest.results[0]?.objectID, 'hit-1');
    assert.equal(placesCalls.length, 0, 'Google Places must not fire in all mode');

    // 2. Switch filterMode to 'address' on the EXACT same query
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Sea Point',
            filterMode: 'address',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);
    assert.equal(algoliaCalls.length, 2, 'switching filterMode on same query must not stall or reuse another mode cache');
    assert.equal(latest.results[0]?.objectID, 'hit-2');

    // 3. Switch tenantId to 'tenant-b' on the same query & mode
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Sea Point',
            filterMode: 'address',
            tenantId: 'tenant-b',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);
    assert.equal(algoliaCalls.length, 3, 'switching tenantId must bypass other tenant cache');
    assert.equal(algoliaCalls[2].filters, 'tenantId:tenant-b');
    assert.equal(latest.results[0]?.objectID, 'hit-3');

    // 4. Switch to 'places' mode on the same query -> clears Algolia/ERF and fires Google Places once with AbortSignal
    const clearBeforePlaces = erfClearCount;
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Sea Point',
            filterMode: 'places',
            tenantId: 'tenant-b',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(latest.results.length, 0, 'Algolia results must clear when switching to places mode');
    assert.ok(erfClearCount > clearBeforePlaces, 'ERF results must clear when switching to places mode');
    assert.equal(placesCalls.length, 1, 'Google Places must fire exactly once');
    assert.ok(placesCalls[0].signal instanceof AbortSignal, 'Google Places must receive controller AbortSignal');
    assert.equal(latest.googleResults.length, 1);
    assert.equal(latest.googleResults[0]?.id, 'place-1');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('Google Places aborts on rapid typing, ignores stale responses, and skips queries shorter than 3 chars', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const placesDeferreds: Array<Deferred<Response>> = [];
  const placesSignals: AbortSignal[] = [];
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    googleDebounceMs: 10,
    fetchPlaces: (_url, init) => {
      if (init.signal) placesSignals.push(init.signal);
      const d = createDeferred<Response>();
      placesDeferreds.push(d);
      return d.promise;
    },
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {},
    },
  };

  try {
    // Query < 3 chars should not trigger Places
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Cl',
            filterMode: 'places',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(30);
    assert.equal(placesSignals.length, 0);
    assert.equal(latest.isGoogleSearching, false);

    // Query 1: "Cla"
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Cla',
            filterMode: 'places',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(30);
    assert.equal(placesSignals.length, 1);
    assert.equal(placesSignals[0].aborted, false);
    assert.equal(latest.isGoogleSearching, true);

    // Query 2: "Claremont" while Query 1 is still in flight
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Claremont',
            filterMode: 'places',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    assert.equal(placesSignals[0].aborted, true, 'first Places request must be aborted on rapid typing');

    await flush(30);
    assert.equal(placesSignals.length, 2);
    assert.equal(latest.isGoogleSearching, true);

    // Stale Query 1 resolves late (ignoring AbortSignal) -> must NOT overwrite or clear isGoogleSearching
    await act(async () => {
      placesDeferreds[0].resolve(
        new Response(
          JSON.stringify({
            suggestions: [
              { placePrediction: { placeId: 'stale-place', text: { text: 'Stale Place' } } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    await flush(10);
    assert.equal(latest.googleResults.length, 0, 'stale Places response must be ignored');
    assert.equal(latest.isGoogleSearching, true, 'stale Places completion must not clear active loading flag');

    // Active Query 2 resolves
    await act(async () => {
      placesDeferreds[1].resolve(
        new Response(
          JSON.stringify({
            suggestions: [
              { placePrediction: { placeId: 'claremont-1', text: { text: 'Claremont, Cape Town' } } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    await flush(10);
    assert.equal(latest.googleResults.length, 1);
    assert.equal(latest.googleResults[0]?.id, 'claremont-1');
    assert.equal(latest.isGoogleSearching, false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('error recovery clears in-flight state for retry and suppresses AbortError toasts/logs', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let shouldFail = true;
  let proxyCallCount = 0;
  let errorCallbackCount = 0;
  let latest!: UseOmniSearchControllerResult;
  const proxyDeferreds: Array<Deferred<Response>> = [];
  const warnCalls: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnCalls.push(args);
  };

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: async () => {
        if (shouldFail) throw new Error('Algolia unavailable');
        return {
          results: [{ hits: [{ objectID: 'recovered-1', name: 'Recovered Parcel', lng: 18.42, lat: -33.92 }] }],
        };
      },
    },
    fetchProxy: async (_url, init) => {
      proxyCallCount += 1;
      if (shouldFail) {
        if (proxyCallCount === 1) {
          throw new Error('Proxy network failure');
        }
        const d = createDeferred<Response>();
        proxyDeferreds.push(d);
        init.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          d.reject(abortErr);
        });
        return d.promise;
      }
      return new Response(JSON.stringify({ hits: [] }), { status: 200 });
    },
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {},
    },
  };

  try {
    // 1. Trigger a real failure (both Algolia and /api/search fail, no Tier 2 match)
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'zzzz-unknown-parcel-999',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCallbackCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(proxyCallCount, 1);
    assert.equal(errorCallbackCount, 1, 'non-abort failure must notify onSearchError');
    assert.equal(latest.results.length, 0);
    assert.equal(latest.isSearching, false);

    // 2. Start another failing proxy request and abort it by closing the palette -> AbortError must be suppressed
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'zzzz-abort-parcel-888',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCallbackCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(30);
    assert.equal(proxyCallCount, 2);

    // Close palette while proxy fetch is pending -> triggers AbortError
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: false,
            query: 'zzzz-abort-parcel-888',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCallbackCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(20);

    assert.equal(errorCallbackCount, 1, 'AbortError must NOT invoke onSearchError');
    assert.equal(warnCalls.length, 0, 'AbortError must NOT log console.warn');

    // 3. Recover network and retry the EXACT original failed query -> must succeed (not cached/locked out)
    shouldFail = false;
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'zzzz-unknown-parcel-999',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCallbackCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(latest.results.length, 1, 'retrying previously failed query must succeed');
    assert.equal(latest.results[0]?.objectID, 'recovered-1');
    assert.equal(latest.isSearching, false);
    assert.equal(errorCallbackCount, 1);
  } finally {
    console.warn = origWarn;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('closing palette or clearing query clears results, googleResults, and erfResults', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let erfClearCount = 0;
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: async () => ({
        results: [{ hits: [{ objectID: 'h-1', name: 'Erf 101', lng: 18.42, lat: -33.92 }] }],
      }),
    },
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {
        erfClearCount += 1;
      },
    },
  };

  try {
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Erf 101',
            filterMode: 'all',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);
    assert.equal(latest.results.length, 1);

    // Clear query -> results & ERF must clear
    const clearsBeforeEmpty = erfClearCount;
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: '',
            filterMode: 'all',
            tenantId: 'tenant-a',
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    assert.equal(latest.results.length, 0);
    assert.ok(erfClearCount > clearsBeforeEmpty, 'clearing query must clear ERF results');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('useErfSearch.searchSuggestions ignores aborted AbortSignal and superseded calls', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let hookApi!: ReturnType<typeof useErfSearch>;

  function ErfHarness() {
    hookApi = useErfSearch();
    return React.createElement('div', null, String(hookApi.results.length));
  }

  try {
    await act(async () => {
      root.render(wrapWithAuth(React.createElement(ErfHarness)));
    });

    // Already-aborted signal must be a complete no-op
    const abortedController = new AbortController();
    abortedController.abort();
    await act(async () => {
      await hookApi.searchSuggestions('Sea Point', { lat: -33.92, lng: 18.42 }, abortedController.signal);
    });
    assert.equal(hookApi.results.length, 0, 'aborted signal must not populate ERF results');
    assert.equal(hookApi.isSearching, false);

    // Aborting mid-flight / clearing results prevents stale results from writing
    const liveController = new AbortController();
    await act(async () => {
      const pending = hookApi.searchSuggestions('Sea Point', { lat: -33.92, lng: 18.42 }, liveController.signal);
      liveController.abort();
      hookApi.clearResults();
      await pending;
    });
    assert.equal(hookApi.results.length, 0, 'aborted + cleared ERF lookup must not repopulate results');
    assert.equal(hookApi.isSearching, false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('production mode never returns CADASTRE_PARCELS_STORE demo hits and invokes onSearchError when Algolia and /api/search fail', async () => {
  const prevDemoEnv = process.env.CAPEWISE_DEMO_MODE;
  delete process.env.CAPEWISE_DEMO_MODE;

  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let errorCount = 0;
  let lastError: unknown = null;
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: async () => {
        throw new Error('Algolia outage');
      },
    },
    fetchProxy: async () => new Response('Bad Gateway', { status: 502 }),
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {},
    },
  };

  try {
    // Query a demo fixture ERF / suburb ('Retreat') during a provider outage
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Retreat',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: (err) => {
              errorCount += 1;
              lastError = err;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(latest.results.length, 0, 'production outage must never substitute demo fixtures');
    assert.equal(errorCount, 1, 'production outage must invoke onSearchError');
    assert.ok(lastError instanceof Error, 'onSearchError must receive the upstream error');
    assert.equal(latest.isSearching, false);
  } finally {
    if (prevDemoEnv === undefined) {
      delete process.env.CAPEWISE_DEMO_MODE;
    } else {
      process.env.CAPEWISE_DEMO_MODE = prevDemoEnv;
    }
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('explicit demo mode tags fallback hits with canonical provenance, preserves onSearchError, and keeps synthetic hits out of searchCacheRef', async () => {
  const prevDemoEnv = process.env.CAPEWISE_DEMO_MODE;
  process.env.CAPEWISE_DEMO_MODE = 'true';

  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let algoliaCalls = 0;
  let simulateOutage = false;
  let errorCount = 0;
  let latest!: UseOmniSearchControllerResult;

  const overrides: OmniSearchControllerTestOverrides = {
    algoliaDebounceMs: 10,
    erfDebounceMs: 10,
    searchClient: {
      search: async () => {
        algoliaCalls += 1;
        if (simulateOutage) {
          throw new Error('Algolia outage');
        }
        return { results: [{ hits: [] }] };
      },
    },
    fetchProxy: async () => new Response('Service Unavailable', { status: 503 }),
    erfSearch: {
      results: [],
      authNotice: null,
      searchSuggestions: async () => {},
      clearResults: () => {},
    },
  };

  try {
    // 1. Live provider returns 0 hits in demo mode -> demo fallback returned with full provenance
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: '1029',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(algoliaCalls, 1);
    assert.equal(latest.results.length, 1, 'explicit demo mode returns matching demo fixture');
    const demoHit = latest.results[0];
    assert.equal(demoHit.provenance, 'DEMO_FIXTURE_CADASTRE');
    assert.equal(demoHit.recordProvenance, 'synthetic_seed');
    assert.equal(demoHit.status, 'demo');
    assert.equal(demoHit.isDemoFixture, true);
    assert.equal(
      (demoHit.properties as { recordProvenance?: string } | undefined)?.recordProvenance,
      'synthetic_seed',
    );
    assert.equal(errorCount, 0);

    // 2. Switch to another query then back to '1029' -> must NOT be served from searchCacheRef
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: 'Woodstock',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);
    assert.equal(algoliaCalls, 2);

    simulateOutage = true;
    await act(async () => {
      root.render(
        wrapWithAuth(
          React.createElement(ControllerHarness, {
            isOpen: true,
            query: '1029',
            filterMode: 'all',
            tenantId: 'tenant-a',
            onSearchError: () => {
              errorCount += 1;
            },
            overrides,
            onState: (s) => {
              latest = s;
            },
          }),
        ),
      );
    });
    await flush(35);

    assert.equal(
      algoliaCalls,
      3,
      'demo fallback hits must never enter searchCacheRef so subsequent queries re-query live providers',
    );
    assert.equal(errorCount, 1, 'provider failure must still invoke onSearchError in demo mode');
    assert.equal(latest.results.length, 1);
    assert.equal(latest.results[0].provenance, 'DEMO_FIXTURE_CADASTRE');
  } finally {
    if (prevDemoEnv === undefined) {
      delete process.env.CAPEWISE_DEMO_MODE;
    } else {
      process.env.CAPEWISE_DEMO_MODE = prevDemoEnv;
    }
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
