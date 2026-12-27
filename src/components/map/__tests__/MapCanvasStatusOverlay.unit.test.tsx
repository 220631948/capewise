/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapCanvasStatusOverlay.unit.test.tsx
 * PURPOSE:
 *   Regression tests for MapCanvasStatusOverlay stuck-load timer gating,
 *   no-op state identity preservation, hidden-tab throttling with
 *   visibilitychange recheck, and cleanup semantics.
 *
 * RESPONSIBILITIES:
 *   - Verify zero setInterval registrations and zero extra renders during idle sessions
 *   - Verify loading layers produce zero intermediate re-renders under STUCK_LOAD_MS,
 *     transition to the timeout error banner after STUCK_LOAD_MS, and clear the interval
 *   - Verify terminal vector-layer-status events clear the interval immediately
 *   - Verify hidden-tab ticks are skipped and returning via visibilitychange triggers
 *     an immediate timeout check
 *   - Verify removing an active layer mid-load still times out and stops the interval
 *   - Verify unmount clears active intervals and visibilitychange listeners
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite in src/components/map/__tests__/ covering MapCanvasStatusOverlay
 *   exported by src/components/map/MapCanvas.tsx.
 *
 * KEY ELEMENTS:
 *   - MapCanvasStatusOverlay (React.memo component under test)
 *   - Deterministic fake interval + Date.now harness for sub-second test execution
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/MapCanvas
 *
 * DATA FLOW:
 *   Input: synthetic vector-layer-status CustomEvents, visibilitychange events, fake clock ticks
 *   Output: render count, active interval count, and DOM state assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for MapCanvasStatusOverlay stuck-load timer gating regressions.
 *
 * AI AGENT NOTES:
 *   - Uses a deterministic fake setInterval/clearInterval/Date.now harness so tests never
 *     sleep for real wall-clock seconds and do not interfere with React 19 act() scheduling.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MapCanvasStatusOverlay, type MapCanvasStatusOverlayProps } from '../MapCanvas';

interface FakeIntervalEntry {
  id: number;
  callback: () => void;
  delay: number;
}

interface TestHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
  getRenderCount: () => number;
  resetRenderCount: () => void;
  getSetIntervalCalls: () => number;
  getActiveIntervalCount: () => number;
  advanceTime: (ms: number) => void;
  tickIntervals: () => Promise<void>;
  flushInitialLoad: () => Promise<void>;
  setDocumentHidden: (hidden: boolean) => void;
  dispatchLayerStatus: (detail: Record<string, unknown>) => Promise<void>;
}

async function withOverlayHarness(
  fn: (harness: TestHarness) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevNavigator = g.navigator;
  const prevHTMLElement = g.HTMLElement;
  const prevCustomEvent = g.CustomEvent;
  const prevEvent = g.Event;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
  const prevSetInterval = globalThis.setInterval;
  const prevClearInterval = globalThis.clearInterval;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevDateNow = Date.now;

  let isHidden = false;
  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => isHidden,
  });

  let nowMs = 1_700_000_000_000;
  let nextIntervalId = 1;
  let nextTimeoutId = 10_000;
  let setIntervalCalls = 0;
  const activeIntervals = new Map<number, FakeIntervalEntry>();
  const deferredTimeouts = new Map<number, () => void>();

  Date.now = () => nowMs;
  (globalThis as unknown as { setInterval: typeof setInterval }).setInterval = ((
    cb: TimerHandler,
    delay?: number
  ) => {
    setIntervalCalls += 1;
    const id = nextIntervalId++;
    const callback = typeof cb === 'function' ? (cb as () => void) : () => {};
    activeIntervals.set(id, { id, callback, delay: delay ?? 0 });
    return id as unknown as ReturnType<typeof setInterval>;
  }) as typeof setInterval;

  (globalThis as unknown as { clearInterval: typeof clearInterval }).clearInterval = ((
    id: ReturnType<typeof setInterval> | undefined
  ) => {
    if (typeof id === 'number') {
      activeIntervals.delete(id);
    }
  }) as typeof clearInterval;

  (globalThis as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((
    cb: TimerHandler,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (typeof delay === 'number' && delay >= 500 && typeof cb === 'function') {
      const id = nextTimeoutId++;
      deferredTimeouts.set(id, () => (cb as (...a: unknown[]) => void)(...args));
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return prevSetTimeout(cb, delay, ...args);
  }) as typeof setTimeout;

  (globalThis as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout = ((
    id: ReturnType<typeof setTimeout> | undefined
  ) => {
    if (typeof id === 'number' && deferredTimeouts.has(id)) {
      deferredTimeouts.delete(id);
      return;
    }
    prevClearTimeout(id);
  }) as typeof clearTimeout;

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.CustomEvent = dom.window.CustomEvent;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  type MemoComponent<P> = React.MemoExoticComponent<React.ComponentType<P>> & {
    type: React.ComponentType<P>;
  };
  const memoOverlay = MapCanvasStatusOverlay as unknown as MemoComponent<MapCanvasStatusOverlayProps>;
  const origOverlayType = memoOverlay.type;
  let renderCount = 0;
  memoOverlay.type = (props: MapCanvasStatusOverlayProps) => {
    renderCount += 1;
    return (origOverlayType as (p: MapCanvasStatusOverlayProps) => React.ReactNode)(props);
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);
  let unmounted = false;

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const unmount = async () => {
    if (unmounted) return;
    unmounted = true;
    await act(async () => {
      root.unmount();
    });
  };

  const tickIntervals = async () => {
    const callbacks = Array.from(activeIntervals.values()).map((entry) => entry.callback);
    await act(async () => {
      for (const callback of callbacks) {
        callback();
      }
    });
  };

  const flushInitialLoad = async () => {
    const callbacks = Array.from(deferredTimeouts.values());
    deferredTimeouts.clear();
    await act(async () => {
      for (const callback of callbacks) {
        callback();
      }
    });
  };

  const dispatchLayerStatus = async (detail: Record<string, unknown>) => {
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent('vector-layer-status', { detail }));
    });
  };

  try {
    await fn({
      dom,
      container,
      mount,
      unmount,
      getRenderCount: () => renderCount,
      resetRenderCount: () => {
        renderCount = 0;
      },
      getSetIntervalCalls: () => setIntervalCalls,
      getActiveIntervalCount: () => activeIntervals.size,
      advanceTime: (ms: number) => {
        nowMs += ms;
      },
      tickIntervals,
      flushInitialLoad,
      setDocumentHidden: (hidden: boolean) => {
        isHidden = hidden;
      },
      dispatchLayerStatus,
    });
  } finally {
    await unmount();
    memoOverlay.type = origOverlayType;
    Date.now = prevDateNow;
    globalThis.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    g.window = prevWindow;
    g.document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    g.HTMLElement = prevHTMLElement;
    g.CustomEvent = prevCustomEvent;
    g.Event = prevEvent;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('MapCanvasStatusOverlay stuck-load timer gating', () => {
  it('registers zero intervals and performs zero extra renders during an idle 10-second window', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['cadastre'] }));
      assert.strictEqual(h.getSetIntervalCalls(), 0, 'idle mount must not register setInterval');
      assert.strictEqual(h.getActiveIntervalCount(), 0, 'no active intervals while idle');

      h.resetRenderCount();
      for (let sec = 1; sec <= 10; sec++) {
        h.advanceTime(1000);
        await h.tickIntervals();
      }

      assert.strictEqual(h.getSetIntervalCalls(), 0, 'still zero setInterval calls across 10s idle window');
      assert.strictEqual(h.getRenderCount(), 0, 'zero idle re-renders across 10s window');
    });
  });

  it('produces zero intermediate re-renders before 10s, times out after STUCK_LOAD_MS, and clears the interval', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['cadastre'] }));
      await h.flushInitialLoad();
      assert.strictEqual(h.getActiveIntervalCount(), 0);

      // Start loading a layer
      await h.dispatchLayerStatus({ id: 'cadastre', loading: true, error: null });
      assert.strictEqual(h.getActiveIntervalCount(), 1, 'starts one stuck-load interval while loading');
      assert.match(h.container.textContent ?? '', /Loading 1 layer/);

      // 10 ticks up to exactly 10_000ms must preserve statusByLayer identity -> 0 extra renders
      h.resetRenderCount();
      for (let sec = 1; sec <= 10; sec++) {
        h.advanceTime(1000);
        await h.tickIntervals();
      }
      assert.strictEqual(h.getRenderCount(), 0, 'zero intermediate re-renders before STUCK_LOAD_MS elapses');
      assert.strictEqual(h.getActiveIntervalCount(), 1, 'interval remains active while still loading');

      // Advance past 10_000ms -> transitions to timeout error banner and stops interval
      h.advanceTime(1000);
      await h.tickIntervals();

      assert.strictEqual(h.getRenderCount(), 1, 'renders once on timeout transition');
      assert.strictEqual(h.getActiveIntervalCount(), 0, 'clears interval immediately after timeout');
      assert.match(
        h.container.textContent ?? '',
        /Layer load timed out\. Tiles may be blocked by CSP or the source is unreachable\./
      );
      assert.match(h.container.textContent ?? '', /Retry/);
    });
  });

  it('clears the interval immediately when a loading layer completes normally', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['cadastre'] }));

      await h.dispatchLayerStatus({ id: 'cadastre', loading: true, error: null });
      assert.strictEqual(h.getActiveIntervalCount(), 1);

      await h.dispatchLayerStatus({ id: 'cadastre', loading: false, error: null, loaded: 42, total: 42 });
      assert.strictEqual(h.getActiveIntervalCount(), 0, 'clears interval once all layers finish loading');
    });
  });

  it('skips ticks while tab is hidden and runs stuck-load check immediately on visibilitychange return', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['zoning'] }));
      await h.flushInitialLoad();

      await h.dispatchLayerStatus({ id: 'zoning', loading: true, error: null });
      assert.strictEqual(h.getActiveIntervalCount(), 1);

      // Hide tab and advance past STUCK_LOAD_MS
      h.setDocumentHidden(true);
      h.resetRenderCount();
      h.advanceTime(12_000);
      await h.tickIntervals();

      assert.strictEqual(h.getRenderCount(), 0, 'skips timeout state update while document.hidden is true');
      assert.strictEqual(h.getActiveIntervalCount(), 1, 'interval stays registered until visible recheck');
      assert.doesNotMatch(h.container.textContent ?? '', /Layer load timed out/);

      // Return to tab -> visibilitychange triggers immediate stuck-load check without waiting for interval
      h.setDocumentHidden(false);
      await act(async () => {
        h.dom.window.document.dispatchEvent(new h.dom.window.Event('visibilitychange'));
      });

      assert.strictEqual(h.getRenderCount(), 1, 'immediately updates state on tab return');
      assert.strictEqual(h.getActiveIntervalCount(), 0, 'clears interval after visibilitychange timeout');
      assert.match(h.container.textContent ?? '', /Layer load timed out/);
    });
  });

  it('still times out and stops the interval if an active layer is removed mid-load without a terminal event', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['cadastre'] }));
      await h.dispatchLayerStatus({ id: 'cadastre', loading: true, error: null });
      assert.strictEqual(h.getActiveIntervalCount(), 1);

      // Layer removed from activeLayers without emitting loading: false
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: [] }));
      assert.strictEqual(h.getActiveIntervalCount(), 1);

      h.advanceTime(11_000);
      await h.tickIntervals();

      assert.strictEqual(h.getActiveIntervalCount(), 0, 'stops interval after STUCK_LOAD_MS for removed layer');
    });
  });

  it('clears the active interval on unmount while a layer is loading', async () => {
    await withOverlayHarness(async (h) => {
      await h.mount(React.createElement(MapCanvasStatusOverlay, { activeLayers: ['cadastre'] }));
      await h.dispatchLayerStatus({ id: 'cadastre', loading: true, error: null });
      assert.strictEqual(h.getActiveIntervalCount(), 1);

      await h.unmount();
      assert.strictEqual(h.getActiveIntervalCount(), 0, 'unmount clears active stuck-load interval');
    });
  });
});
