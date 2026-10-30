/**
 * ============================================================
 * FILE: src/components/map/__tests__/mapRefBridge.test.ts
 * PURPOSE: Verify queued map camera intents survive asynchronous map loading.
 * RESPONSIBILITIES: Assert target coalescing, modifier ordering, and passthrough.
 * ARCHITECTURE ROLE: Focused unit tests for the MapPage-to-MapLibre ref bridge.
 * KEY ELEMENTS: node:test cases for createMapRefBridge().
 * DEPENDENCIES: node:assert, node:test, ../mapRefBridge.
 * DATA FLOW: Simulated camera calls -> fake map ref -> asserted call sequence.
 * CHANGE NOTES: Covers the selected latest-target plus ordered-modifier policy.
 * AI AGENT NOTES: Keep tests deterministic; no browser or MapLibre runtime needed.
 * ============================================================
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createMapRefBridge } from "../mapRefBridge";

test("keeps the latest absolute target and replays camera modifiers in order", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    getMap: () => ({ ready: true }),
    flyTo: (...args: unknown[]) => calls.push(["flyTo", args]),
    easeTo: (...args: unknown[]) => calls.push(["easeTo", args]),
    fitBounds: (...args: unknown[]) => calls.push(["fitBounds", args]),
    resize: (...args: unknown[]) => calls.push(["resize", args]),
  };
  const bridge = createMapRefBridge();

  bridge.flyTo({ center: [18.4, -33.9], zoom: 14 });
  bridge.easeTo({ pitch: 45, duration: 200 });
  bridge.fitBounds([[18.3, -34], [18.5, -33.8]], { padding: 40 });
  bridge.flyTo({ center: [18.6, -33.95], zoom: 17, duration: 700 });
  bridge.easeTo({ bearing: 25, duration: 100 });
  bridge.attach(mapRef);

  assert.equal(bridge.getMap(), null);
  assert.deepEqual(calls, []);

  bridge.markReady();

  assert.deepEqual(calls, [
    ["flyTo", [{ center: [18.6, -33.95], zoom: 17, duration: 700 }]],
    ["easeTo", [{ pitch: 45, duration: 200 }]],
    ["easeTo", [{ bearing: 25, duration: 100 }]],
  ]);
  assert.deepEqual(bridge.getMap(), { ready: true });
});

test("coalesces pre-load resize and passes later commands through immediately", () => {
  const calls: string[] = [];
  const mapRef = {
    getMap: () => ({ ready: true }),
    resize: () => calls.push("resize"),
    zoomIn: () => calls.push("zoomIn"),
    jumpTo: (options: unknown) => calls.push(`jumpTo:${JSON.stringify(options)}`),
  };
  const bridge = createMapRefBridge();

  bridge.resize();
  bridge.resize();
  bridge.jumpTo({ zoom: 15 });
  bridge.attach(mapRef);
  bridge.markReady();
  bridge.zoomIn({ duration: 250 });

  assert.deepEqual(calls, ["resize", 'jumpTo:{"zoom":15}', "zoomIn"]);
});
