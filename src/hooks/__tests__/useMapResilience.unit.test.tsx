/**
 * ============================================================
 * FILE: src/hooks/__tests__/useMapResilience.unit.test.tsx
 * PURPOSE:
 *   Unit tests for `useMapResilience` and `maplibreErrorClassifier`,
 *   verifying WebGL context-loss recovery, cleanup on unmount, stalled
 *   restore remounting, deduplicated/rate-limited Sentry reporting, and
 *   zero eager `maplibre-gl` imports.
 *
 * RESPONSIBILITIES:
 *   - Verify `webglcontextlost` calls `preventDefault()`, sets degraded state,
 *     and reports to Sentry with deduplication
 *   - Verify `webglcontextrestored` clears degraded state and calls `onContextRestored`
 *   - Verify unmount removes WebGL listeners cleanly
 *   - Verify manual `triggerRemount()` and stalled restore timer increment `remountKey`
 *   - Verify banner dismissal (`clearDegradedState()`) cancels pending auto-remount timers
 *   - Verify single-reporter deduplication and rate limiting across `webglcontextlost`
 *     and `reportMapError` (`handleViewportError` path)
 *   - Verify `CinematicMapCanvas` `map.on('error')`/`map.off('error')` wiring and
 *     degraded fallback handoff
 *   - Verify `OverviewMiniMap` resilience (WebGL `preventDefault()`, transient tile
 *     warnings ignored, critical Sentry reporting, and Retry tiles remount)
 *   - Verify `useMapResilience.ts` and `maplibreErrorClassifier.ts` contain zero
 *     `maplibre-gl` imports
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict, node:fs, node:path
 *   - ../useMapResilience, @/utils/maplibreErrorClassifier
 *
 * DATA FLOW:
 *   Input:  synthetic WebGL canvas events and MapLibre error payloads
 *   Output: assertions on hook state, listener lifecycle, and Sentry calls
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { useMapResilience, type UseMapResilienceResult } from '../useMapResilience';
import {
  classifyMapLibreError,
  createMapLibreErrorReporter,
} from '@/utils/maplibreErrorClassifier';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevEvent = globalThis.Event;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
      (globalThis as unknown as Record<string, unknown>).Event = prevEvent;
    },
  };
}

class MockCanvasTarget {
  private listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: Partial<Event> = {}): Event {
    const evt = {
      type,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...event,
    } as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(evt);
    }
    return evt;
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

test('useMapResilience handles webglcontextlost, webglcontextrestored, and cleanup on unmount', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let restoredCount = 0;
  let latest!: UseMapResilienceResult;

  function Harness() {
    latest = useMapResilience({
      surface: 'app-map',
      canvas: canvas as unknown as EventTarget,
      restoreTimeoutMs: 0,
      onContextRestored: () => {
        restoredCount += 1;
      },
      reportException: (error, context) => {
        sentryCalls.push({ error, context });
      },
    });
    return React.createElement('div', { 'data-status': latest.status }, latest.status);
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    assert.equal(latest.status, 'healthy');
    assert.equal(latest.isDegraded, false);
    assert.equal(canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(canvas.listenerCount('webglcontextrestored'), 1);

    let lostEvent!: Event;
    await act(async () => {
      lostEvent = canvas.dispatch('webglcontextlost');
    });

    assert.equal(lostEvent.defaultPrevented, true, 'webglcontextlost must call preventDefault()');
    assert.equal(latest.status, 'context-lost');
    assert.equal(latest.isContextLost, true);
    assert.equal(latest.isDegraded, true);
    assert.equal(latest.lastError?.category, 'webgl');
    assert.equal(sentryCalls.length, 1, 'context loss must be reported to Sentry');

    // Duplicate context loss within dedupe window must not spam Sentry
    await act(async () => {
      canvas.dispatch('webglcontextlost');
    });
    assert.equal(sentryCalls.length, 1, 'duplicate context loss must be deduplicated');

    await act(async () => {
      canvas.dispatch('webglcontextrestored');
    });

    assert.equal(latest.status, 'healthy');
    assert.equal(latest.isDegraded, false);
    assert.equal(latest.lastError, null);
    assert.equal(restoredCount, 1, 'onContextRestored callback must fire');

    await act(async () => {
      root.unmount();
    });

    assert.equal(canvas.listenerCount('webglcontextlost'), 0, 'webglcontextlost listener must be removed on unmount');
    assert.equal(canvas.listenerCount('webglcontextrestored'), 0, 'webglcontextrestored listener must be removed on unmount');
  } finally {
    cleanup();
  }
});

test('useMapResilience remounts on manual trigger and when context restore stalls', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  let latest!: UseMapResilienceResult;

  function Harness() {
    latest = useMapResilience({
      surface: 'app-map',
      restoreTimeoutMs: 30,
      reportException: () => {},
    });
    return React.createElement('div', null, String(latest.remountKey));
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    await act(async () => {
      latest.attachCanvas(canvas as unknown as EventTarget);
    });

    assert.equal(latest.remountKey, 0);

    // Trigger manual remount from degraded state
    await act(async () => {
      latest.reportMapError(new Error('Failed to load map style JSON'));
    });
    assert.equal(latest.status, 'degraded');

    await act(async () => {
      latest.triggerRemount();
    });
    assert.equal(latest.remountKey, 1);
    assert.equal(latest.status, 'healthy');

    // Trigger stalled context loss and verify auto-remount fires
    await act(async () => {
      canvas.dispatch('webglcontextlost');
    });
    assert.equal(latest.status, 'context-lost');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    assert.equal(latest.remountKey, 2, 'stalled WebGL restore must increment remountKey');
    assert.equal(latest.status, 'healthy');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('classifyMapLibreError and reporter deduplicate and rate-limit critical Sentry reports', () => {
  const captured: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let fakeNow = 1_000;
  const reporter = createMapLibreErrorReporter({
    dedupeWindowMs: 60_000,
    rateWindowMs: 60_000,
    maxReportsPerWindow: 3,
    capture: (error, context) => {
      captured.push({ error, context });
    },
    now: () => fakeNow,
  });

  // Critical categories: style, worker, webgl, corrupt-tile
  assert.equal(classifyMapLibreError({ error: new Error('Invalid style layers[0]') }).category, 'style');
  assert.equal(classifyMapLibreError({ error: new Error('maplibre-gl-worker deserialization failed') }).category, 'worker');
  assert.equal(classifyMapLibreError({ error: new Error('WebGL shader link failure') }).category, 'webgl');
  assert.equal(classifyMapLibreError({ error: new Error('Unimplemented type: 7 in vector tile pbf') }).category, 'corrupt-tile');

  // Non-critical network/404 warning must not report to Sentry
  const netResult = reporter.report('app-map', { error: new Error('AjaxError: 404 Not Found') });
  assert.equal(netResult.classification.category, 'network');
  assert.equal(netResult.classification.critical, false);
  assert.equal(netResult.reported, false);
  assert.equal(captured.length, 0);

  // Deduplication across volatile tile coordinates
  const firstCorrupt = reporter.report('app-map', {
    error: new Error('Corrupt vector tile at 14/9012/9831'),
  });
  const secondCorrupt = reporter.report('app-map', {
    error: new Error('Corrupt vector tile at 15/18024/19662'),
  });
  assert.equal(firstCorrupt.reported, true);
  assert.equal(secondCorrupt.reported, false);
  assert.equal(secondCorrupt.suppressedReason, 'deduplicated');
  assert.equal(captured.length, 1);

  // Distinct critical errors up to maxReportsPerWindow (3)
  assert.equal(reporter.report('app-map', new Error('Invalid style specification')).reported, true);
  assert.equal(reporter.report('app-map', new Error('Worker postMessage failure')).reported, true);
  assert.equal(captured.length, 3);

  // 4th distinct critical error in same window is rate-limited
  const rateLimited = reporter.report('app-map', new Error('WebGL framebuffer incomplete'));
  assert.equal(rateLimited.reported, false);
  assert.equal(rateLimited.suppressedReason, 'rate-limited');
  assert.equal(captured.length, 3);

  // After window elapses, reporting resumes
  fakeNow += 61_000;
  const afterWindow = reporter.report('app-map', new Error('WebGL framebuffer incomplete'));
  assert.equal(afterWindow.reported, true);
  assert.equal(captured.length, 4);
});

test('hoisted app-map banner dismissal cancels pending auto-remount timer and resets hook state', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let latest!: UseMapResilienceResult;
  let canvasMountCount = 0;

  function SimulatedViewport({
    onCanvasChange,
  }: {
    onCanvasChange: (next: EventTarget | null) => void;
  }) {
    React.useEffect(() => {
      canvasMountCount += 1;
      onCanvasChange(canvas as unknown as EventTarget);
      return () => {
        onCanvasChange(null);
      };
    }, [onCanvasChange]);
    return React.createElement('div', { 'data-testid': 'simulated-map-canvas' });
  }

  function MapPageHarness() {
    latest = useMapResilience({
      surface: 'app-map',
      restoreTimeoutMs: 40,
      reportException: (error, context) => {
        sentryCalls.push({ error, context });
      },
    });
    return React.createElement(
      'div',
      null,
      latest.isDegraded
        ? React.createElement(
            'div',
            { 'data-testid': 'map-degraded-banner', role: 'alert' },
            React.createElement(
              'button',
              { type: 'button', 'data-testid': 'dismiss-btn', onClick: latest.clearDegradedState },
              'Dismiss',
            ),
          )
        : null,
      React.createElement(SimulatedViewport, {
        key: latest.remountKey,
        onCanvasChange: latest.attachCanvas,
      }),
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(MapPageHarness));
    });

    assert.equal(canvasMountCount, 1);
    assert.equal(container.querySelector('[data-testid="map-degraded-banner"]'), null);

    let lostEvent!: Event;
    await act(async () => {
      lostEvent = canvas.dispatch('webglcontextlost');
    });

    assert.equal(lostEvent.defaultPrevented, true);
    assert.equal(latest.status, 'context-lost');
    assert.notEqual(latest.lastError, null);
    assert.notEqual(container.querySelector('[data-testid="map-degraded-banner"]'), null);
    assert.equal(sentryCalls.length, 1);

    // Click Dismiss -> clears status, lastError, hides banner, and cancels pending auto-remount timer
    const dismissBtn = container.querySelector('[data-testid="dismiss-btn"]') as HTMLButtonElement;
    await act(async () => {
      dismissBtn.click();
    });

    assert.equal(latest.status, 'healthy');
    assert.equal(latest.isDegraded, false);
    assert.equal(latest.lastError, null);
    assert.equal(container.querySelector('[data-testid="map-degraded-banner"]'), null);

    // Wait past restoreTimeoutMs (40ms) to prove no unexpected auto-remount fires
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 75));
    });
    assert.equal(latest.remountKey, 0, 'dismissal must cancel the pending auto-remount timer');
    assert.equal(canvasMountCount, 1, 'canvas must not remount unexpectedly after banner dismissal');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('hoisted app-map manual Reload map calls triggerRemount, resets state, and remounts canvas cleanly', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvases: MockCanvasTarget[] = [];
  let latest!: UseMapResilienceResult;
  let mapReady = true;

  function SimulatedViewport({
    onCanvasChange,
  }: {
    onCanvasChange: (next: EventTarget | null) => void;
  }) {
    React.useEffect(() => {
      const nextCanvas = new MockCanvasTarget();
      canvases.push(nextCanvas);
      onCanvasChange(nextCanvas as unknown as EventTarget);
      return () => {
        onCanvasChange(null);
      };
    }, [onCanvasChange]);
    return React.createElement('div', { 'data-testid': 'simulated-map-canvas' });
  }

  function MapPageHarness() {
    const [, setReady] = React.useState(true);
    latest = useMapResilience({
      surface: 'app-map',
      restoreTimeoutMs: 40,
      reportException: () => {},
    });

    const handleReload = () => {
      latest.triggerRemount();
      mapReady = false;
      setReady(false);
    };

    return React.createElement(
      'div',
      null,
      latest.isDegraded
        ? React.createElement(
            'div',
            { 'data-testid': 'map-degraded-banner', role: 'alert' },
            React.createElement(
              'button',
              { type: 'button', 'data-testid': 'reload-btn', onClick: handleReload },
              'Reload map',
            ),
          )
        : null,
      React.createElement(SimulatedViewport, {
        key: latest.remountKey,
        onCanvasChange: latest.attachCanvas,
      }),
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(MapPageHarness));
    });

    assert.equal(canvases.length, 1);
    assert.equal(canvases[0].listenerCount('webglcontextlost'), 1);

    await act(async () => {
      canvases[0].dispatch('webglcontextlost');
    });

    assert.equal(latest.status, 'context-lost');
    assert.notEqual(container.querySelector('[data-testid="map-degraded-banner"]'), null);

    const reloadBtn = container.querySelector('[data-testid="reload-btn"]') as HTMLButtonElement;
    await act(async () => {
      reloadBtn.click();
    });

    assert.equal(latest.status, 'healthy');
    assert.equal(latest.lastError, null);
    assert.equal(latest.remountKey, 1);
    assert.equal(mapReady, false);
    assert.equal(container.querySelector('[data-testid="map-degraded-banner"]'), null);
    assert.equal(canvases.length, 2, 'incrementing remountKey must mount a fresh viewport canvas');
    assert.equal(canvases[0].listenerCount('webglcontextlost'), 0, 'old canvas listeners must be detached');
    assert.equal(canvases[1].listenerCount('webglcontextlost'), 1, 'new canvas listeners must be attached');

    // Wait past restoreTimeoutMs to confirm manual reload cancelled the stalled-restore timer
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 75));
    });
    assert.equal(latest.remountKey, 1, 'manual reload must cancel pending auto-remount timer');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('app-map handleViewportError and webglcontextlost share one deduplicated and rate-limited reporter', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let latest!: UseMapResilienceResult;

  function Harness() {
    latest = useMapResilience({
      surface: 'app-map',
      canvas: canvas as unknown as EventTarget,
      restoreTimeoutMs: 0,
      maxReportsPerWindow: 2,
      reportException: (error, context) => {
        sentryCalls.push({ error, context });
      },
    });
    return React.createElement('div', null, latest.status);
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    // 1st critical event: webglcontextlost
    await act(async () => {
      canvas.dispatch('webglcontextlost');
    });
    assert.equal(sentryCalls.length, 1);
    assert.equal((sentryCalls[0].context?.tags as Record<string, string>)?.mapSurface, 'app-map');

    // Duplicate WebGL context-lost error through reportMapError shares the same dedupe cache
    let dupResult!: ReturnType<UseMapResilienceResult['reportMapError']>;
    await act(async () => {
      dupResult = latest.reportMapError(new Error('WebGL context lost on app-map'));
    });
    assert.equal(dupResult.reported, false);
    assert.equal(dupResult.suppressedReason, 'deduplicated');
    assert.equal(sentryCalls.length, 1);

    // 2nd distinct critical error hits maxReportsPerWindow (2)
    let styleResult!: ReturnType<UseMapResilienceResult['reportMapError']>;
    await act(async () => {
      styleResult = latest.reportMapError({ error: new Error('Invalid style specification') });
    });
    assert.equal(styleResult.reported, true);
    assert.equal(sentryCalls.length, 2);

    // 3rd distinct critical error is rate-limited by the same shared reporter instance
    let workerResult!: ReturnType<UseMapResilienceResult['reportMapError']>;
    await act(async () => {
      workerResult = latest.reportMapError({
        error: new Error('maplibre-gl-worker deserialization failed'),
      });
    });
    assert.equal(workerResult.reported, false);
    assert.equal(workerResult.suppressedReason, 'rate-limited');
    assert.equal(sentryCalls.length, 2);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('CinematicMapCanvas error listener forwards critical errors, cleans up on unmount, and signals degraded fallback', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  const mapErrorListeners = new Set<(event: unknown) => void>();

  const mockMap = {
    on(event: string, listener: (e: unknown) => void) {
      if (event === 'error') mapErrorListeners.add(listener);
    },
    off(event: string, listener: (e: unknown) => void) {
      if (event === 'error') mapErrorListeners.delete(listener);
    },
    emitError(payload: unknown) {
      for (const listener of mapErrorListeners) {
        listener(payload);
      }
    },
  };

  function CinematicCanvasHarness({
    onDegradedChange,
  }: {
    onDegradedChange: (degraded: boolean) => void;
  }) {
    const { attachCanvas, reportMapError, isDegraded, isContextLost } = useMapResilience({
      surface: 'cinematic-map',
      restoreTimeoutMs: 0,
      reportException: (error, context) => {
        sentryCalls.push({ error, context });
      },
    });

    React.useEffect(() => {
      onDegradedChange(isDegraded);
    }, [isDegraded, onDegradedChange]);

    React.useEffect(() => {
      const handleMapError = (event: unknown) => {
        reportMapError(event);
      };
      mockMap.on('error', handleMapError);
      attachCanvas(canvas as unknown as EventTarget);
      return () => {
        mockMap.off('error', handleMapError);
        attachCanvas(null);
      };
    }, [attachCanvas, reportMapError]);

    return React.createElement('div', {
      'aria-hidden': 'true',
      'data-testid': 'cinematic-canvas',
      'data-map-degraded': isDegraded ? 'true' : undefined,
      'data-map-context-lost': isContextLost ? 'true' : undefined,
    });
  }

  function LandingHarness() {
    const [isCanvasDegraded, setIsCanvasDegraded] = React.useState(false);
    return React.createElement(
      'div',
      null,
      isCanvasDegraded
        ? React.createElement('div', { 'data-testid': 'reduced-motion-fallback' }, 'Fallback')
        : null,
      React.createElement(CinematicCanvasHarness, { onDegradedChange: setIsCanvasDegraded }),
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(LandingHarness));
    });

    assert.equal(mapErrorListeners.size, 1, 'map.on("error") listener must be registered');
    assert.equal(container.querySelector('[data-testid="reduced-motion-fallback"]'), null);

    // Transient 404 tile warning must not degrade the landing backdrop or spam Sentry
    await act(async () => {
      mockMap.emitError({ error: new Error('AjaxError: 404 Not Found') });
    });
    assert.equal(sentryCalls.length, 0);
    assert.equal(container.querySelector('[data-testid="reduced-motion-fallback"]'), null);

    // Critical style error reports once to Sentry and activates ReducedMotionFallback
    await act(async () => {
      mockMap.emitError({ error: new Error('Invalid style layers[0]') });
    });
    assert.equal(sentryCalls.length, 1);
    assert.equal(
      (sentryCalls[0].context?.tags as Record<string, string>)?.mapSurface,
      'cinematic-map',
    );
    assert.notEqual(container.querySelector('[data-testid="reduced-motion-fallback"]'), null);
    assert.equal(
      container.querySelector('[data-testid="cinematic-canvas"]')?.getAttribute('aria-hidden'),
      'true',
    );

    // WebGL context restore clears degraded state and hides fallback
    await act(async () => {
      canvas.dispatch('webglcontextrestored');
    });
    assert.equal(container.querySelector('[data-testid="reduced-motion-fallback"]'), null);

    // Unmount cleans up both map.off('error') and canvas WebGL listeners
    await act(async () => {
      root.unmount();
    });
    assert.equal(mapErrorListeners.size, 0, 'map.off("error") must remove listener on unmount');
    assert.equal(canvas.listenerCount('webglcontextlost'), 0);
    assert.equal(canvas.listenerCount('webglcontextrestored'), 0);
  } finally {
    cleanup();
  }
});

test('OverviewMiniMap protects WebGL context loss, ignores transient 404 warnings, and remounts on Retry tiles', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvases: MockCanvasTarget[] = [];
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let triggerMiniMapError: ((err: unknown) => void) | null = null;

  function MockMiniMapCanvas({
    onAttach,
    onError,
  }: {
    onAttach: (canvas: EventTarget | null) => void;
    onError: (err: unknown) => void;
  }) {
    React.useEffect(() => {
      const nextCanvas = new MockCanvasTarget();
      canvases.push(nextCanvas);
      onAttach(nextCanvas as unknown as EventTarget);
      triggerMiniMapError = onError;
      return () => {
        onAttach(null);
      };
    }, [onAttach, onError]);
    return React.createElement('div', { 'data-testid': 'overview-mini-canvas' });
  }

  function OverviewMiniMapHarness() {
    const { isDegraded, remountKey, attachCanvas, reportMapError, triggerRemount } =
      useMapResilience({
        surface: 'overview-mini-map',
        restoreTimeoutMs: 0,
        reportException: (error, context) => {
          sentryCalls.push({ error, context });
        },
      });

    return React.createElement(
      'div',
      null,
      React.createElement(MockMiniMapCanvas, {
        key: remountKey,
        onAttach: attachCanvas,
        onError: reportMapError,
      }),
      isDegraded
        ? React.createElement(
            'div',
            { 'data-testid': 'minimap-tile-error', role: 'status' },
            React.createElement(
              'button',
              { type: 'button', 'data-testid': 'retry-tiles-btn', onClick: triggerRemount },
              'Retry tiles',
            ),
          )
        : null,
    );
  }

  try {
    await act(async () => {
      root.render(React.createElement(OverviewMiniMapHarness));
    });

    assert.equal(canvases.length, 1);
    assert.equal(container.querySelector('[data-testid="minimap-tile-error"]'), null);

    // Transient 404 / network tile warning must not show overlay, unmount canvas, or report to Sentry
    await act(async () => {
      triggerMiniMapError?.({ error: new Error('AjaxError: 404 Not Found') });
    });
    assert.equal(container.querySelector('[data-testid="minimap-tile-error"]'), null);
    assert.notEqual(container.querySelector('[data-testid="overview-mini-canvas"]'), null);
    assert.equal(canvases.length, 1);
    assert.equal(sentryCalls.length, 0);

    // WebGL context loss calls preventDefault(), reports under overview-mini-map, and shows overlay
    let lostEvent!: Event;
    await act(async () => {
      lostEvent = canvases[0].dispatch('webglcontextlost');
    });
    assert.equal(lostEvent.defaultPrevented, true, 'OverviewMiniMap must preventDefault on webglcontextlost');
    assert.notEqual(container.querySelector('[data-testid="minimap-tile-error"]'), null);
    assert.equal(sentryCalls.length, 1);
    assert.equal(
      (sentryCalls[0].context?.tags as Record<string, string>)?.mapSurface,
      'overview-mini-map',
    );

    // Clicking Retry tiles calls triggerRemount(), hides overlay, and remounts the mini-map canvas
    const retryBtn = container.querySelector('[data-testid="retry-tiles-btn"]') as HTMLButtonElement;
    await act(async () => {
      retryBtn.click();
    });
    assert.equal(container.querySelector('[data-testid="minimap-tile-error"]'), null);
    assert.equal(canvases.length, 2, 'Retry tiles must remount the mini-map canvas');
    assert.equal(canvases[0].listenerCount('webglcontextlost'), 0);
    assert.equal(canvases[1].listenerCount('webglcontextlost'), 1);

    // Critical tile corruption error reports to Sentry under overview-mini-map and shows overlay
    await act(async () => {
      triggerMiniMapError?.({ error: new Error('Unimplemented type: 7 in vector tile pbf') });
    });
    assert.equal(sentryCalls.length, 2);
    assert.equal(
      (sentryCalls[1].context?.tags as Record<string, string>)?.mapSurface,
      'overview-mini-map',
    );
    assert.notEqual(container.querySelector('[data-testid="minimap-tile-error"]'), null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('useMapResilience and maplibreErrorClassifier have zero maplibre-gl imports', () => {
  const hookSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useMapResilience.ts'),
    'utf8',
  );
  assert.doesNotMatch(
    hookSource,
    /from\s+['"]maplibre-gl['"]/,
    'useMapResilience.ts must not import maplibre-gl to protect lazy chunk boundaries',
  );

  const classifierSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/maplibreErrorClassifier.ts'),
    'utf8',
  );
  assert.doesNotMatch(
    classifierSource,
    /from\s+['"]maplibre-gl['"]/,
    'maplibreErrorClassifier.ts must not import maplibre-gl to protect lazy chunk boundaries',
  );
});
