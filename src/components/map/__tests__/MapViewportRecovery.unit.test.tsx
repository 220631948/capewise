/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapViewportRecovery.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WebGL context-loss / context-restore listener
 *   attachment, default-blanking prevention, MapRefBridge readiness pause,
 *   repaint on restore, timeout-backed manual remount overlay, and
 *   MapViewportModule wiring.
 *
 * RESPONSIBILITIES:
 *   - Assert attachWebGLContextRecovery calls e.preventDefault() on webglcontextlost
 *   - Assert bridge readiness pauses on loss and flushes queued camera intents on restore
 *   - Assert map.triggerRepaint() runs on webglcontextrestored
 *   - Assert cleanup removes both listeners and cancels pending timeout
 *   - Assert WebGLRecoveryOverlay renders accessible status / timeout reload UI
 *   - Assert MapViewportModule wires attachWebGLContextRecovery and WebGLRecoveryOverlay
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for /app/map WebGL resilience.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - ../mapRefBridge, ../webglContextRecovery, ../WebGLRecoveryOverlay
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import { createMapRefBridge } from "../mapRefBridge";
import { attachWebGLContextRecovery } from "../webglContextRecovery";
import { WebGLRecoveryOverlay } from "../WebGLRecoveryOverlay";

class FakeCanvasTarget {
  listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
    if (!listener || typeof listener !== "function") return;
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
    if (!listener || typeof listener !== "function") return;
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string) {
    let defaultPrevented = false;
    const event = {
      type,
      preventDefault: () => {
        defaultPrevented = true;
      },
      get defaultPrevented() {
        return defaultPrevented;
      },
    } as unknown as Event;

    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
    return event;
  }
}

describe("attachWebGLContextRecovery", () => {
  test("prevents default blanking on webglcontextlost, pauses bridge, and repaints + flushes on webglcontextrestored", () => {
    const canvas = new FakeCanvasTarget();
    const calls: string[] = [];
    const map = {
      resize: () => calls.push("map.resize"),
      triggerRepaint: () => calls.push("map.triggerRepaint"),
    };
    const bridge = createMapRefBridge();
    bridge.attach({
      getMap: () => map,
      flyTo: (opts: unknown) => calls.push(`flyTo:${JSON.stringify(opts)}`),
      resize: () => calls.push("bridge.resize"),
    });
    bridge.markReady();

    let lostCount = 0;
    let restoredCount = 0;
    let timeoutCount = 0;

    const cleanup = attachWebGLContextRecovery({
      canvas,
      map,
      bridge,
      timeoutMs: 5000,
      onContextLost: () => {
        lostCount += 1;
      },
      onContextRestored: () => {
        restoredCount += 1;
      },
      onRecoveryTimeout: () => {
        timeoutCount += 1;
      },
    });

    assert.equal(canvas.listeners.get("webglcontextlost")?.size, 1);
    assert.equal(canvas.listeners.get("webglcontextrestored")?.size, 1);

    const lostEvent = canvas.dispatch("webglcontextlost");
    assert.equal(lostEvent.defaultPrevented, true, "webglcontextlost must call e.preventDefault()");
    assert.equal(lostCount, 1);
    assert.equal(bridge.getMap(), null, "bridge readiness must be paused while context is lost");

    // Camera intent issued during loss must be queued, not invoked immediately
    bridge.flyTo({ center: [18.42, -33.92], zoom: 15 });
    assert.deepEqual(calls, []);

    // Context restores
    canvas.dispatch("webglcontextrestored");
    assert.equal(restoredCount, 1);
    assert.equal(timeoutCount, 0);
    assert.equal(bridge.getMap(), map);
    assert.deepEqual(calls, [
      "map.resize",
      "map.triggerRepaint",
      'flyTo:{"center":[18.42,-33.92],"zoom":15}',
    ]);

    cleanup();
    assert.equal(canvas.listeners.get("webglcontextlost")?.size, 0);
    assert.equal(canvas.listeners.get("webglcontextrestored")?.size, 0);
  });

  test("triggers onRecoveryTimeout when webglcontextrestored does not fire in time, and cancels timer on cleanup", async () => {
    const canvas = new FakeCanvasTarget();
    const bridge = createMapRefBridge();
    let timeoutFired = 0;

    const cleanup = attachWebGLContextRecovery({
      canvas,
      bridge,
      timeoutMs: 25,
      onRecoveryTimeout: () => {
        timeoutFired += 1;
      },
    });

    canvas.dispatch("webglcontextlost");
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(timeoutFired, 1, "timeout callback must fire when restore never arrives");
    cleanup();

    // Verify cleanup cancels pending timer before it fires
    const canvas2 = new FakeCanvasTarget();
    let cancelledTimeoutFired = 0;
    const cleanup2 = attachWebGLContextRecovery({
      canvas: canvas2,
      bridge,
      timeoutMs: 40,
      onRecoveryTimeout: () => {
        cancelledTimeoutFired += 1;
      },
    });
    canvas2.dispatch("webglcontextlost");
    cleanup2();
    await new Promise((resolve) => setTimeout(resolve, 70));
    assert.equal(cancelledTimeoutFired, 0, "cleanup must clear pending recovery timer");
  });
});

describe("WebGLRecoveryOverlay", () => {
  let dom: JSDOM;
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
    (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as unknown as Record<string, unknown>).window = dom.window;
    (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
    (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
    (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
    (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
    (globalThis as unknown as Record<string, unknown>).SVGElement = dom.window.SVGElement;
    container = dom.window.document.getElementById("root")!;
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  test("renders nothing when ok, polite notice when lost, and manual reload button when timed out", () => {
    let remountClicks = 0;
    const onRemount = () => {
      remountClicks += 1;
    };

    act(() => {
      root.render(React.createElement(WebGLRecoveryOverlay, { status: "ok", onRemount }));
    });
    assert.equal(container.innerHTML, "");

    act(() => {
      root.render(React.createElement(WebGLRecoveryOverlay, { status: "lost", onRemount }));
    });
    const statusEl = container.querySelector('[role="status"]');
    assert.ok(statusEl, "lost state must render a role=status recovery overlay");
    assert.equal(container.querySelector("button"), null, "lost state should not show manual reload button before timeout");

    act(() => {
      root.render(React.createElement(WebGLRecoveryOverlay, { status: "timeout", onRemount }));
    });
    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, "timeout state must render a role=alert recovery overlay");
    const reloadButton = container.querySelector("button");
    assert.ok(reloadButton, "timeout state must render a manual reload button");
    assert.match(reloadButton.textContent || "", /Reload map/i);

    act(() => {
      reloadButton.click();
    });
    assert.equal(remountClicks, 1);
  });
});

describe("MapViewportModule wiring contract", () => {
  test("wires attachWebGLContextRecovery, WebGLRecoveryOverlay, and Vite-bundled workerUrl", () => {
    const viewportSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/map/MapViewportModule.tsx"),
      "utf8",
    );
    assert.match(viewportSource, /attachWebGLContextRecovery/);
    assert.match(viewportSource, /WebGLRecoveryOverlay/);
    assert.match(viewportSource, /workerUrl=\{maplibreWorkerUrl\}/);
    assert.match(viewportSource, /const\s+MapViewportModule\s*=\s*React\.memo\(/);

    const configSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/utils/maplibreConfig.ts"),
      "utf8",
    );
    assert.match(
      configSource,
      /maplibre-gl\/dist\/maplibre-gl-worker\.mjs/,
      "maplibreConfig.ts must resolve the MapLibre worker from node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
    );
    assert.doesNotMatch(
      configSource,
      /const\s+maplibreWorkerUrl\s*=\s*['"]\/maplibre-gl-worker\.mjs['"]/,
      "maplibreConfig.ts must not hardcode static /maplibre-gl-worker.mjs",
    );
  });
});
