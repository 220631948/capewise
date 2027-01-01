/**
 * ============================================================
 * FILE: src/hooks/__tests__/useParcelIntelligenceQuery.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useParcelIntelligenceQuery covering the 6000ms
 *   slow-network transition, stale runId suppression, AbortController
 *   cancellation on dependency change and unmount, retry re-execution,
 *   and outcome-to-state mapping (including unmeasured and unavailable).
 *
 * RESPONSIBILITIES:
 *   - Verify loading -> slow transition occurs at 6000ms.
 *   - Verify stale responses from superseded requests cannot overwrite
 *     newer parcel state even if a mock ignores AbortSignal.
 *   - Verify AbortSignal is aborted on dependency change and unmount.
 *   - Verify retry() re-executes the fetcher and updates state.
 *   - Verify ok, unmeasured, and unavailable map to ready; enabled=false
 *     maps to empty; unauthorized/forbidden/offline/error map directly;
 *     and unexpected rejections use fallbackErrorMessage.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the shared 7-state parcel intelligence query hook.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 test harness for useParcelIntelligenceQuery
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../useParcelIntelligenceQuery
 *
 * DATA FLOW:
 *   Input:  enabled, deps, deferred/stubbed fetchers, mock timers
 *   Output: assertions on ParcelSectionState, AbortSignal, and retry behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for useParcelIntelligenceQuery.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SLOW_NETWORK_MS,
  useParcelIntelligenceQuery,
  type ParcelIntelligenceOutcome,
  type ParcelSectionState,
} from '../useParcelIntelligenceQuery';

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

test('useParcelIntelligenceQuery transitions loading to slow at 6000ms and clears on resolve', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let resolver: ((outcome: ParcelIntelligenceOutcome<string>) => void) | null = null;
  let latest: ParcelSectionState<string> = { kind: 'empty' };

  function Harness({ parcelKey }: { parcelKey: string }) {
    const { state } = useParcelIntelligenceQuery<string>({
      enabled: true,
      deps: [parcelKey],
      fetcher: () =>
        new Promise<ParcelIntelligenceOutcome<string>>((resolve) => {
          resolver = resolve;
        }),
      fallbackErrorMessage: 'Failed to load.',
    });
    latest = state;
    return React.createElement('div', null, state.kind);
  }

  try {
    assert.equal(DEFAULT_SLOW_NETWORK_MS, 6000);

    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-1' }));
    });
    assert.deepEqual(latest, { kind: 'loading', slow: false });

    // Before 6000ms, still not slow
    await act(async () => {
      t.mock.timers.tick(5999);
    });
    assert.deepEqual(latest, { kind: 'loading', slow: false });

    // At 6000ms, transitions to slow
    await act(async () => {
      t.mock.timers.tick(1);
    });
    assert.deepEqual(latest, { kind: 'loading', slow: true });

    // Resolving transitions cleanly to ready
    await act(async () => {
      resolver?.({ kind: 'ok', result: 'LIVE_RESULT' });
    });
    assert.deepEqual(latest, { kind: 'ready', result: 'LIVE_RESULT' });
  } finally {
    await act(async () => {
      root.unmount();
    });
    t.mock.timers.reset();
    cleanup();
  }
});

test('useParcelIntelligenceQuery aborts on dependency change and unmount, and suppresses stale runId responses', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const signals: AbortSignal[] = [];
  const resolvers: Array<(outcome: ParcelIntelligenceOutcome<string>) => void> = [];
  let latest: ParcelSectionState<string> = { kind: 'empty' };

  function Harness({ parcelKey }: { parcelKey: string }) {
    const { state } = useParcelIntelligenceQuery<string>({
      enabled: true,
      deps: [parcelKey],
      fetcher: (signal) => {
        signals.push(signal);
        return new Promise<ParcelIntelligenceOutcome<string>>((resolve) => {
          resolvers.push(resolve);
        });
      },
      fallbackErrorMessage: 'Failed to load.',
    });
    latest = state;
    return React.createElement('div', null, state.kind);
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-A' }));
    });
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, false);

    // Switch to Parcel B -> Parcel A signal must be aborted
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-B' }));
    });
    assert.equal(signals.length, 2);
    assert.equal(signals[0].aborted, true, 'prior request must abort on dependency change');
    assert.equal(signals[1].aborted, false);

    // Resolve Parcel B first
    await act(async () => {
      resolvers[1]({ kind: 'ok', result: 'RESULT_B' });
    });
    assert.deepEqual(latest, { kind: 'ready', result: 'RESULT_B' });

    // Stale Parcel A resolves late -> must be suppressed by runIdRef
    await act(async () => {
      resolvers[0]({ kind: 'ok', result: 'STALE_A' });
    });
    assert.deepEqual(latest, { kind: 'ready', result: 'RESULT_B' });

    // Start Parcel C and unmount while in-flight -> must abort
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-C' }));
    });
    assert.equal(signals.length, 3);
    assert.equal(signals[2].aborted, false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    assert.equal(signals[2]?.aborted, true, 'in-flight request must abort on unmount');
    cleanup();
  }
});

test('useParcelIntelligenceQuery maps ok, unmeasured, unavailable, auth/offline/error outcomes, rejections, empty, and retry', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let mode:
    | 'ok'
    | 'unmeasured'
    | 'unavailable'
    | 'unauthorized'
    | 'forbidden'
    | 'offline'
    | 'error'
    | 'reject' = 'ok';
  let fetchCount = 0;
  let latest: ParcelSectionState<string> = { kind: 'empty' };
  let triggerRetry: () => void = () => {};

  function Harness({ parcelKey, enabled }: { parcelKey: string; enabled: boolean }) {
    const { state, retry } = useParcelIntelligenceQuery<string>({
      enabled,
      deps: [parcelKey],
      fetcher: async () => {
        fetchCount += 1;
        switch (mode) {
          case 'ok':
            return { kind: 'ok', result: `ok-${fetchCount}` };
          case 'unmeasured':
            return { kind: 'unmeasured', result: 'unmeasured-result' };
          case 'unavailable':
            return { kind: 'unavailable', result: 'unavailable-result' };
          case 'unauthorized':
            return { kind: 'unauthorized' };
          case 'forbidden':
            return { kind: 'forbidden' };
          case 'offline':
            return { kind: 'offline' };
          case 'error':
            return { kind: 'error', message: 'Upstream 500 error' };
          case 'reject':
            throw new Error('Unexpected rejection');
        }
      },
      fallbackErrorMessage: 'Fallback error message.',
    });
    latest = state;
    triggerRetry = retry;
    return React.createElement('div', null, state.kind);
  }

  try {
    // enabled=false -> empty without fetching
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p0', enabled: false }));
    });
    assert.deepEqual(latest, { kind: 'empty' });
    assert.equal(fetchCount, 0);

    // unmeasured -> ready
    mode = 'unmeasured';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p1', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'ready', result: 'unmeasured-result' });

    // unavailable -> ready
    mode = 'unavailable';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p2', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'ready', result: 'unavailable-result' });

    // unauthorized
    mode = 'unauthorized';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p3', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'unauthorized' });

    // forbidden
    mode = 'forbidden';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p4', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'forbidden' });

    // offline
    mode = 'offline';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p5', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'offline' });

    // error
    mode = 'error';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p6', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'error', message: 'Upstream 500 error' });

    // unexpected rejection -> fallbackErrorMessage
    mode = 'reject';
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'p7', enabled: true }));
    });
    assert.deepEqual(latest, { kind: 'error', message: 'Fallback error message.' });

    // retry re-executes fetcher and recovers
    const countBeforeRetry = fetchCount;
    mode = 'ok';
    await act(async () => {
      triggerRetry();
    });
    assert.equal(fetchCount, countBeforeRetry + 1);
    assert.deepEqual(latest, { kind: 'ready', result: `ok-${fetchCount}` });
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('useParcelIntelligenceQuery maps preview outcome to preview state when TPreview is provided', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  interface SamplePreview {
    band: string;
  }

  let latest: ParcelSectionState<string, SamplePreview> = { kind: 'empty' };

  function Harness({ parcelKey }: { parcelKey: string }) {
    const { state } = useParcelIntelligenceQuery<string, SamplePreview>({
      enabled: true,
      deps: [parcelKey],
      fetcher: async () => ({ kind: 'preview', summary: { band: '3-5' } }),
      fallbackErrorMessage: 'Failed to load.',
    });
    latest = state;
    return React.createElement('div', null, state.kind);
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness, { parcelKey: 'parcel-preview' }));
    });
    assert.deepEqual(latest, { kind: 'preview', summary: { band: '3-5' } });
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
