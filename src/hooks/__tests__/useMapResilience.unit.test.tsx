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
 *   - Verify style, worker, WebGL, and corrupt-tile errors are classified critical
 *     and rate-limited before `captureException`
 *   - Verify `useMapResilience.ts` contains no `maplibre-gl` imports and both
 *     `MapViewportModule.tsx` and `CinematicMapCanvas.tsx` delegate to it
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

test('useMapResilience has zero maplibre-gl imports and is reused by MapViewportModule and CinematicMapCanvas', () => {
  const hookSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useMapResilience.ts'),
    'utf8',
  );
  assert.doesNotMatch(
    hookSource,
    /from\s+['"]maplibre-gl['"]/,
    'useMapResilience.ts must not import maplibre-gl to protect lazy chunk boundaries',
  );

  const viewportSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/MapViewportModule.tsx'),
    'utf8',
  );
  assert.match(viewportSource, /useMapResilience/, 'MapViewportModule.tsx must use useMapResilience');

  const cinematicSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/landing/cinematic/CinematicMapCanvas.tsx'),
    'utf8',
  );
  assert.match(cinematicSource, /useMapResilience/, 'CinematicMapCanvas.tsx must use useMapResilience');
  assert.doesNotMatch(
    cinematicSource,
    /addEventListener\s*\(\s*['"]webglcontextlost['"]/,
    'CinematicMapCanvas.tsx must not duplicate webglcontextlost listener boilerplate',
  );
});
