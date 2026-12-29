/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapViewportErrorHandler.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying MapLibre runtime error classification,
 *   openaerialmap.org fallback preservation, Sentry captureException
 *   reporting with deduplication and rate limiting, throttled 404
 *   tile warnings, and the MapDegradedBanner recovery UI.
 *
 * RESPONSIBILITIES:
 *   - Assert openaerialmap.org errors trigger onOamOffline only
 *   - Assert worker, style, WebGL, and corrupt-tile errors report to Sentry
 *     via captureException and trigger onDegraded
 *   - Assert 404 tile misses stay throttled console.warn calls without Sentry
 *   - Assert deduplication and sliding-window rate limiting cap Sentry calls
 *   - Assert MapDegradedBanner renders accessible retry and dismiss controls
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for /app/map runtime error observability.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - ../mapViewportErrorHandler, ../MapDegradedBanner
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import {
  createViewportErrorHandler,
  type MapDegradedState,
} from "../mapViewportErrorHandler";
import { MapDegradedBanner } from "../MapDegradedBanner";

describe("createViewportErrorHandler", () => {
  test("preserves openaerialmap.org fallback without calling captureException or onDegraded", () => {
    const reported: unknown[] = [];
    const degraded: MapDegradedState[] = [];
    let oamOfflineCalls = 0;

    const handler = createViewportErrorHandler({
      reportError: (err, ctx) => reported.push({ err, ctx }),
      onOamOffline: () => {
        oamOfflineCalls += 1;
      },
      onDegraded: (state) => degraded.push(state),
      warn: () => {},
    });

    handler({ error: new Error("Failed to fetch https://tiles.openaerialmap.org/12/3/4.png") });
    handler({ error: new Error("Failed to fetch https://openaerialmap.org/12/3/4.png") });
    handler({ error: Object.assign(new Error("AJAXError: 503"), { url: "https://tiles.openaerialmap.org/12/3/4.png" }) });
    handler({ error: new Error("Failed to fetch tile"), sourceId: "openaerialmap" });

    assert.equal(oamOfflineCalls, 4);
    assert.equal(reported.length, 0);
    assert.equal(degraded.length, 0);
  });

  test("does not misclassify spoofed or unrelated URLs containing openaerialmap.org as OAM", () => {
    const reported: unknown[] = [];
    const degraded: MapDegradedState[] = [];
    let oamOfflineCalls = 0;

    const handler = createViewportErrorHandler({
      reportError: (err, ctx) => reported.push({ err, ctx }),
      onOamOffline: () => {
        oamOfflineCalls += 1;
      },
      onDegraded: (state) => degraded.push(state),
      warn: () => {},
    });

    handler({ error: new Error("Failed to fetch https://evil.example/?ref=openaerialmap.org") });
    handler({ error: new Error("Failed to fetch https://openaerialmap.org.evil.example/12/3/4.png") });
    handler({ error: new Error("Failed to fetch https://notopenaerialmap.org/12/3/4.png") });

    assert.equal(oamOfflineCalls, 0);
    assert.equal(reported.length, 3);
    assert.equal(degraded.length, 3);
  });

  test("reports worker, style, WebGL, and corrupt-tile errors to Sentry and surfaces degraded state", () => {
    const reported: Array<{ err: unknown; ctx: { tags?: Record<string, string>; extra?: Record<string, unknown> } | undefined }> = [];
    const degraded: MapDegradedState[] = [];

    const handler = createViewportErrorHandler({
      reportError: (err, ctx) => reported.push({ err, ctx }),
      onOamOffline: () => {},
      onDegraded: (state) => degraded.push(state),
      warn: () => {},
    });

    handler({ error: new Error("Failed to construct 'Worker': Script cannot be accessed") });
    handler({ error: new Error("Failed to load style glyphs from /assets/glyphs") });
    handler({ error: new Error("WebGL context lost during framebuffer draw") });
    handler({ error: new Error("Unimplemented type: 7 while decoding protobuf tile"), sourceId: "cadastre" });

    assert.equal(reported.length, 4);
    assert.deepEqual(
      reported.map((r) => r.ctx?.tags?.category),
      ["worker", "style", "webgl", "corrupt-tile"],
    );
    assert.equal(degraded.length, 4);
    assert.deepEqual(
      degraded.map((d) => d.category),
      ["worker", "style", "webgl", "corrupt-tile"],
    );
  });

  test("keeps 404 tile misses as throttled warnings without calling captureException or onDegraded", () => {
    const reported: unknown[] = [];
    const degraded: MapDegradedState[] = [];
    const warnings: Array<[string, unknown]> = [];
    let currentTime = 1_000;

    const handler = createViewportErrorHandler({
      reportError: (err, ctx) => reported.push({ err, ctx }),
      onOamOffline: () => {},
      onDegraded: (state) => degraded.push(state),
      warn: (prefix, detail) => warnings.push([prefix, detail]),
      now: () => currentTime,
      warnThrottleMs: 30_000,
    });

    handler({ error: Object.assign(new Error("AJAXError: Not Found (404): 15/18061/19685"), { status: 404 }), sourceId: "cadastre" });
    handler({ error: Object.assign(new Error("AJAXError: Not Found (404): 15/18062/19685"), { status: 404 }), sourceId: "cadastre" });

    assert.equal(reported.length, 0);
    assert.equal(degraded.length, 0);
    assert.equal(warnings.length, 1, "repeated 404 tile warnings within throttle window must be throttled");

    currentTime += 31_000;
    handler({ error: Object.assign(new Error("AJAXError: Not Found (404): 15/18063/19685"), { status: 404 }), sourceId: "cadastre" });
    assert.equal(warnings.length, 2, "404 tile warning should log again after throttle window elapses");
  });

  test("deduplicates identical errors and enforces sliding-window rate limit on Sentry reports", () => {
    const reported: unknown[] = [];
    let currentTime = 10_000;

    const handler = createViewportErrorHandler({
      reportError: (err, ctx) => reported.push({ err, ctx }),
      onOamOffline: () => {},
      onDegraded: () => {},
      warn: () => {},
      now: () => currentTime,
      dedupeWindowMs: 60_000,
      rateLimitWindowMs: 60_000,
      maxReportsPerWindow: 2,
    });

    // Identical worker errors within dedupe window -> 1 report
    handler({ error: new Error("Worker deserialization failed") });
    handler({ error: new Error("Worker deserialization failed") });
    assert.equal(reported.length, 1);

    // Distinct error #2 -> allowed
    handler({ error: new Error("WebGL shader compilation error") });
    assert.equal(reported.length, 2);

    // Distinct error #3 within same rate-limit window -> suppressed
    handler({ error: new Error("Failed to load style sprite sheet") });
    assert.equal(reported.length, 2);

    // After rate-limit window passes -> allowed again
    currentTime += 61_000;
    handler({ error: new Error("Failed to load style sprite sheet") });
    assert.equal(reported.length, 3);
  });
});

describe("MapDegradedBanner", () => {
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

  test("renders accessible alert banner and wires retry and dismiss actions", () => {
    let retries = 0;
    let dismissals = 0;

    act(() => {
      root.render(
        React.createElement(MapDegradedBanner, {
          degraded: {
            category: "worker",
            message: "Some map layers could not be rendered cleanly. Reload the map to restore normal view.",
          },
          onRetry: () => {
            retries += 1;
          },
          onDismiss: () => {
            dismissals += 1;
          },
        }),
      );
    });

    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert);
    assert.match(alert.textContent || "", /Map display issue/);

    const buttons = Array.from(container.querySelectorAll("button"));
    const reloadBtn = buttons.find((b) => /Reload map/i.test(b.textContent || ""));
    const dismissBtn = buttons.find((b) => /Dismiss/i.test(b.getAttribute("aria-label") || ""));
    assert.ok(reloadBtn);
    assert.ok(dismissBtn);

    act(() => {
      reloadBtn.click();
      dismissBtn.click();
    });
    assert.equal(retries, 1);
    assert.equal(dismissals, 1);
  });
});
