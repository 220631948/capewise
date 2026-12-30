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

import React, { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  useMapResilience,
  type MapResilienceSnapshot,
  type UseMapResilienceResult,
} from '../useMapResilience';
import {
  MapResilienceShell,
  type MapResilienceHandle,
  type MapResilienceRenderProps,
} from '@/components/map/MapResilienceShell';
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

test('MapResilienceShell (app-map / none) exposes controller handle and cancels auto-remount timers on clear and manual remount', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const handleRef = createRef<MapResilienceHandle>();
  const snapshots: MapResilienceSnapshot[] = [];
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let latestRenderProps!: MapResilienceRenderProps;

  try {
    await act(async () => {
      root.render(
        <MapResilienceShell
          ref={handleRef}
          surface="app-map"
          fallbackMode="none"
          restoreTimeoutMs={40}
          onStateChange={(snap) => {
            snapshots.push(snap);
          }}
          reportException={(error, context) => {
            sentryCalls.push({ error, context });
          }}
        >
          {(ctx) => {
            latestRenderProps = ctx;
            return (
              <div data-testid="app-map-child" data-remount-key={String(ctx.remountKey)}>
                {ctx.snapshot.status}
              </div>
            );
          }}
        </MapResilienceShell>,
      );
    });

    assert.ok(handleRef.current, 'MapResilienceShell must populate imperative handle ref');

    await act(async () => {
      latestRenderProps.attachCanvas(canvas as unknown as EventTarget);
    });

    // Non-critical tile warning via controller handle must not degrade or report to Sentry
    await act(async () => {
      const result = handleRef.current!.reportMapError({ error: new Error('AjaxError: 404 Not Found') });
      assert.equal(result.classification.critical, false);
      assert.equal(result.reported, false);
    });
    assert.equal(latestRenderProps.snapshot.status, 'healthy');
    assert.equal(sentryCalls.length, 0);

    // Critical error via controller handle degrades state without rendering shell overlay in 'none' mode
    await act(async () => {
      const result = handleRef.current!.reportMapError({
        error: new Error('Invalid style layers[0]'),
      });
      assert.equal(result.classification.critical, true);
      assert.equal(result.reported, true);
    });
    assert.equal(latestRenderProps.snapshot.status, 'degraded');
    assert.equal(latestRenderProps.snapshot.lastError?.category, 'style');
    assert.equal(container.querySelector('[data-testid="map-resilience-backdrop"]'), null);
    assert.equal(container.querySelector('[data-testid="map-resilience-compact-fallback"]'), null);
    assert.equal(snapshots[snapshots.length - 1]?.isDegraded, true);
    assert.equal(sentryCalls.length, 1);

    // WebGL context loss starts the auto-remount timer; clearDegradedState() must cancel it
    await act(async () => {
      canvas.dispatch('webglcontextlost');
    });
    assert.equal(latestRenderProps.snapshot.status, 'context-lost');

    await act(async () => {
      handleRef.current!.clearDegradedState();
    });
    assert.equal(latestRenderProps.snapshot.status, 'healthy');
    assert.equal(latestRenderProps.snapshot.lastError, null);
    assert.equal(latestRenderProps.remountKey, 0);

    // Wait past restoreTimeoutMs to prove auto-remount timer was canceled by clearDegradedState()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    assert.equal(
      latestRenderProps.remountKey,
      0,
      'clearDegradedState() must cancel pending auto-remount timer',
    );

    // Trigger context loss again, then invoke triggerRemount() to verify single remount + timer cancellation
    await act(async () => {
      canvas.dispatch('webglcontextlost');
    });
    assert.equal(latestRenderProps.snapshot.status, 'context-lost');

    await act(async () => {
      handleRef.current!.triggerRemount();
    });
    assert.equal(latestRenderProps.snapshot.status, 'healthy');
    assert.equal(latestRenderProps.snapshot.lastError, null);
    assert.equal(latestRenderProps.remountKey, 1);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    assert.equal(
      latestRenderProps.remountKey,
      1,
      'triggerRemount() must cancel pending auto-remount timer so no double remount occurs',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('MapResilienceShell (cinematic-map / backdrop) renders non-interactive aria-hidden backdrop on critical errors and clears on restore', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let latestRenderProps!: MapResilienceRenderProps;

  try {
    await act(async () => {
      root.render(
        <MapResilienceShell
          surface="cinematic-map"
          fallbackMode="backdrop"
          aria-hidden="true"
          restoreTimeoutMs={0}
          reportException={(error, context) => {
            sentryCalls.push({ error, context });
          }}
        >
          {(ctx) => {
            latestRenderProps = ctx;
            return <div data-testid="cinematic-canvas-mock" />;
          }}
        </MapResilienceShell>,
      );
    });

    await act(async () => {
      latestRenderProps.attachCanvas(canvas as unknown as EventTarget);
    });

    assert.equal(
      container.querySelector('[data-testid="map-resilience-backdrop"]'),
      null,
      'backdrop must not render while healthy',
    );

    // Critical worker error routed through reportMapError displays backdrop and reports to Sentry
    await act(async () => {
      latestRenderProps.reportMapError({ error: new Error('maplibre-gl-worker deserialization failed') });
    });

    const backdrop = container.querySelector('[data-testid="map-resilience-backdrop"]');
    assert.ok(backdrop, 'backdrop fallback must render when cinematic map degrades');
    assert.equal(backdrop.getAttribute('aria-hidden'), 'true');
    assert.match(backdrop.className, /\bpointer-events-none\b/);
    assert.equal(sentryCalls.length, 1);
    assert.equal(
      (sentryCalls[0].context?.tags as Record<string, unknown> | undefined)?.mapSurface,
      'cinematic-map',
    );

    // Context restore clears degraded state and removes backdrop
    await act(async () => {
      canvas.dispatch('webglcontextrestored');
    });
    assert.equal(
      container.querySelector('[data-testid="map-resilience-backdrop"]'),
      null,
      'backdrop must disappear after recovery',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('MapResilienceShell (overview-mini-map / compact) ignores transient tile 404s, protects webglcontextlost, and recovers via compact retry', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const canvas = new MockCanvasTarget();
  const sentryCalls: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  let retryCount = 0;
  let latestRenderProps!: MapResilienceRenderProps;

  try {
    await act(async () => {
      root.render(
        <MapResilienceShell
          surface="overview-mini-map"
          fallbackMode="compact"
          restoreTimeoutMs={0}
          onRetry={() => {
            retryCount += 1;
          }}
          reportException={(error, context) => {
            sentryCalls.push({ error, context });
          }}
        >
          {(ctx) => {
            latestRenderProps = ctx;
            return (
              <div
                data-testid="minimap-canvas-mock"
                data-remount-key={String(ctx.remountKey)}
              />
            );
          }}
        </MapResilienceShell>,
      );
    });

    await act(async () => {
      latestRenderProps.attachCanvas(canvas as unknown as EventTarget);
    });

    // Transient network/404 tile warning must NOT show compact overlay or report to Sentry
    await act(async () => {
      latestRenderProps.reportMapError({ error: new Error('Failed to fetch tile: 404 timeout') });
    });
    assert.equal(latestRenderProps.snapshot.isDegraded, false);
    assert.equal(
      container.querySelector('[data-testid="map-resilience-compact-fallback"]'),
      null,
      'transient tile warnings must not trigger compact overlay',
    );
    assert.equal(sentryCalls.length, 0);

    // WebGL context loss must call preventDefault(), report under overview-mini-map, and show compact retry overlay
    let lostEvent!: Event;
    await act(async () => {
      lostEvent = canvas.dispatch('webglcontextlost');
    });
    assert.equal(lostEvent.defaultPrevented, true, 'overview-mini-map must preventDefault on webglcontextlost');
    assert.equal(sentryCalls.length, 1);
    assert.equal(
      (sentryCalls[0].context?.tags as Record<string, unknown> | undefined)?.mapSurface,
      'overview-mini-map',
    );

    const compactOverlay = container.querySelector('[data-testid="map-resilience-compact-fallback"]');
    assert.ok(compactOverlay, 'compact fallback overlay must render on critical degradation');

    const retryButton = container.querySelector(
      '[data-testid="map-resilience-retry-button"]',
    ) as HTMLButtonElement | null;
    assert.ok(retryButton, 'compact fallback overlay must expose a Retry button');

    // Clicking Retry remounts the canvas, calls onRetry, and restores healthy state
    await act(async () => {
      retryButton.click();
    });
    assert.equal(retryCount, 1);
    assert.equal(latestRenderProps.remountKey, 1);
    assert.equal(latestRenderProps.snapshot.status, 'healthy');
    assert.equal(container.querySelector('[data-testid="map-resilience-compact-fallback"]'), null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('MapResilienceShell and useMapResilience have zero maplibre-gl imports and all map surfaces delegate to the shell', () => {
  const hookSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useMapResilience.ts'),
    'utf8',
  );
  assert.doesNotMatch(
    hookSource,
    /from\s+['"]maplibre-gl['"]/,
    'useMapResilience.ts must not import maplibre-gl to protect lazy chunk boundaries',
  );

  const shellSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/MapResilienceShell.tsx'),
    'utf8',
  );
  assert.doesNotMatch(
    shellSource,
    /from\s+['"]maplibre-gl['"]/,
    'MapResilienceShell.tsx must not import maplibre-gl to protect lazy chunk boundaries',
  );

  const mapPageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8',
  );
  assert.doesNotMatch(
    mapPageSource,
    /\breportMapLibreError\b/,
    'MapPage.tsx must delegate error reporting via MapResilienceHandle rather than calling reportMapLibreError directly',
  );

  const viewportSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/MapViewportModule.tsx'),
    'utf8',
  );
  assert.match(viewportSource, /MapResilienceShell/, 'MapViewportModule.tsx must wrap with MapResilienceShell');
  assert.doesNotMatch(
    viewportSource,
    /\bexternalRemountKey\b/,
    'MapViewportModule.tsx must not keep dual externalRemountKey state',
  );

  const cinematicSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/landing/cinematic/CinematicMapCanvas.tsx'),
    'utf8',
  );
  assert.match(cinematicSource, /MapResilienceShell/, 'CinematicMapCanvas.tsx must wrap with MapResilienceShell');
  assert.match(cinematicSource, /map\.on\('error'/, 'CinematicMapCanvas.tsx must bind map.on("error")');
  assert.match(cinematicSource, /map\.off\('error'/, 'CinematicMapCanvas.tsx must clean up map.off("error")');
  assert.doesNotMatch(
    cinematicSource,
    /addEventListener\s*\(\s*['"]webglcontextlost['"]/,
    'CinematicMapCanvas.tsx must not duplicate webglcontextlost listener boilerplate',
  );

  const miniMapSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/OverviewMiniMap.tsx'),
    'utf8',
  );
  assert.match(miniMapSource, /MapResilienceShell/, 'OverviewMiniMap.tsx must wrap with MapResilienceShell');
  assert.doesNotMatch(
    miniMapSource,
    /\bsetTileError\b/,
    'OverviewMiniMap.tsx must replace local tileError state with MapResilienceShell compact fallback',
  );
});
