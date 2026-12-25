/**
 * ============================================================
 * FILE: src/hooks/__tests__/useParcelAsyncFetch.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useParcelAsyncFetch covering AbortController cancellation,
 *   synchronous reset to null before every request and on empty/error/disabled
 *   states, and sequence-number protection against slow out-of-order responses.
 *
 * RESPONSIBILITIES:
 *   - Verify AbortSignal is passed to fetcher and aborted on parcelKey switch
 *     and component unmount.
 *   - Verify data resets to null immediately on parcel switch, empty/null
 *     response, rejected fetch, and enabled=false transitions.
 *   - Verify slow Parcel A responses cannot overwrite Parcel B even if a mock
 *     ignores AbortSignal.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared parcel-scoped async fetch lifecycle hook.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 test harness for useParcelAsyncFetch
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../useParcelAsyncFetch
 *
 * DATA FLOW:
 *   Input: parcelKey, enabled, deferred/failing fetchers
 *   Output: assertions on AbortSignal state, data, isLoading, and error
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit tests for useParcelAsyncFetch.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { useParcelAsyncFetch } from '../useParcelAsyncFetch';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as unknown as { window: unknown }).window = dom.window;
  (globalThis as unknown as { document: unknown }).document = dom.window.document;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { document: unknown }).document = prevDocument;
    },
  };
}

test('useParcelAsyncFetch resets data to null on parcel switch, aborts prior request, and blocks slow Parcel A', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const signals: AbortSignal[] = [];
  const resolvers: Array<(val: number | null) => void> = [];
  let latest: { data: number | null; isLoading: boolean; error: Error | null } = {
    data: null,
    isLoading: false,
    error: null,
  };

  function Harness({ parcelKey }: { parcelKey: string }) {
    const state = useParcelAsyncFetch<number>({
      parcelKey,
      fetcher: (signal) => {
        signals.push(signal);
        return new Promise<number | null>((resolve) => {
          resolvers.push(resolve);
        });
      },
    });
    latest = { data: state.data, isLoading: state.isLoading, error: state.error };
    return React.createElement('div', null, String(state.data));
  }

  try {
    // Mount Parcel A and resolve with 42
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-A' }));
    });
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, false);
    assert.equal(latest.isLoading, true);
    assert.equal(latest.data, null);

    await act(async () => {
      resolvers[0](42);
    });
    assert.equal(latest.data, 42);
    assert.equal(latest.isLoading, false);

    // Switch to Parcel B — Parcel A's value must clear immediately
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-B' }));
    });
    assert.equal(signals.length, 2);
    assert.equal(signals[0].aborted, true, 'Parcel A signal must be aborted on switch');
    assert.equal(signals[1].aborted, false);
    assert.equal(latest.data, null, 'data must reset to null immediately before Parcel B resolves');
    assert.equal(latest.isLoading, true);

    // Switch quickly to Parcel C before Parcel B resolves
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-C' }));
    });
    assert.equal(signals.length, 3);
    assert.equal(signals[1].aborted, true, 'Parcel B signal must be aborted on switch to C');

    // Resolve Parcel C first, then let stale Parcel B resolve late (ignoring AbortSignal)
    await act(async () => {
      resolvers[2](115);
    });
    assert.equal(latest.data, 115);
    assert.equal(latest.isLoading, false);

    await act(async () => {
      resolvers[1](999);
    });
    assert.equal(latest.data, 115, 'stale Parcel B response must never overwrite Parcel C');
  } finally {
    await act(async () => {
      root.unmount();
    });
    assert.equal(signals[2]?.aborted, true, 'active request must be aborted on unmount');
    cleanup();
  }
});

test('useParcelAsyncFetch resets data to null on error, empty response, and enabled=false', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let mode: 'ok' | 'empty' | 'error' = 'ok';
  let latest: { data: string | null; isLoading: boolean; error: Error | null } = {
    data: null,
    isLoading: false,
    error: null,
  };

  function Harness({ parcelKey, enabled }: { parcelKey: string; enabled: boolean }) {
    const state = useParcelAsyncFetch<string>({
      parcelKey,
      enabled,
      fetcher: async () => {
        if (mode === 'error') throw new Error('Network failure');
        if (mode === 'empty') return null;
        return 'HIGH';
      },
    });
    latest = { data: state.data, isLoading: state.isLoading, error: state.error };
    return React.createElement('div', null, state.data ?? 'none');
  }

  try {
    // Parcel A succeeds
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-A', enabled: true }));
    });
    assert.equal(latest.data, 'HIGH');
    assert.equal(latest.error, null);

    // Parcel B returns empty/null -> must not retain 'HIGH'
    mode = 'empty';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-B', enabled: true }));
    });
    assert.equal(latest.data, null);
    assert.equal(latest.error, null);

    // Parcel C succeeds, then Parcel D throws -> must clear to null and record error
    mode = 'ok';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-C', enabled: true }));
    });
    assert.equal(latest.data, 'HIGH');

    mode = 'error';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-D', enabled: true }));
    });
    assert.equal(latest.data, null);
    assert.equal(latest.error?.message, 'Network failure');

    // Parcel E succeeds, then enabled=false -> must clear to null immediately
    mode = 'ok';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-E', enabled: true }));
    });
    assert.equal(latest.data, 'HIGH');

    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-F', enabled: false }));
    });
    assert.equal(latest.data, null);
    assert.equal(latest.isLoading, false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
