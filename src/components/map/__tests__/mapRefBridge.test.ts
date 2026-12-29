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
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  clampPitch,
  createMapRefBridge,
  normalizeBearing,
} from "../mapRefBridge";

test("keeps the latest absolute target and replays camera modifiers in order", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    getMap: () => ({ ready: true }),
    flyTo: (...args: unknown[]) => calls.push(["flyTo", args]),
    jumpTo: (...args: unknown[]) => calls.push(["jumpTo", args]),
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
    ["jumpTo", [{ center: [18.6, -33.95], zoom: 17, duration: 700 }]],
    ["easeTo", [{ pitch: 45, duration: 200 }]],
    ["easeTo", [{ bearing: 25, duration: 100 }]],
  ]);
  assert.deepEqual(bridge.getMap(), { ready: true });
});

test("settles a queued recenter before replaying a later 3D camera modifier", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    flyTo: (...args: unknown[]) => calls.push(["flyTo", args]),
    jumpTo: (...args: unknown[]) => calls.push(["jumpTo", args]),
  };
  const bridge = createMapRefBridge();
  const orientation = { pitch: 55, bearing: 30, duration: 1500, essential: true };
  const recenter = { center: [18.6294, -33.8943], zoom: 15, duration: 1600, essential: true };

  bridge.flyTo(orientation);
  bridge.flyTo(recenter);
  bridge.attach(mapRef);
  bridge.markReady();

  assert.deepEqual(calls, [
    ["jumpTo", [recenter]],
    ["flyTo", [orientation]],
  ]);
});

test("settles queued fitBounds targets before replaying camera modifiers", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    fitBounds: (...args: unknown[]) => calls.push(["fitBounds", args]),
    flyTo: (...args: unknown[]) => calls.push(["flyTo", args]),
  };
  const bounds = [[18.3, -34], [18.5, -33.8]];
  const orientation = { pitch: 55, bearing: 30, duration: 1500, essential: true };

  const bridge = createMapRefBridge();
  bridge.fitBounds(bounds, { padding: 40, duration: 700 });
  bridge.flyTo(orientation);
  bridge.attach(mapRef);
  bridge.markReady();

  assert.deepEqual(calls, [
    ["fitBounds", [bounds, { padding: 40, duration: 0 }]],
    ["flyTo", [orientation]],
  ]);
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

test("pauses readiness via markNotReady during WebGL context loss and replays intents on restore", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    getMap: () => ({ ready: true }),
    flyTo: (...args: unknown[]) => calls.push(["flyTo", args]),
    zoomIn: (...args: unknown[]) => calls.push(["zoomIn", args]),
    resize: () => calls.push(["resize", []]),
  };
  const bridge = createMapRefBridge();

  bridge.attach(mapRef);
  bridge.markReady();
  assert.deepEqual(bridge.getMap(), { ready: true });

  // Simulate WebGL context loss
  bridge.markNotReady();
  assert.equal(bridge.getMap(), null);

  bridge.resize();
  bridge.flyTo({ center: [18.42, -33.92], zoom: 16 });
  assert.deepEqual(calls, []);

  // Simulate WebGL context restore
  bridge.markReady();
  assert.deepEqual(bridge.getMap(), { ready: true });
  assert.deepEqual(calls, [
    ["resize", []],
    ["flyTo", [{ center: [18.42, -33.92], zoom: 16 }]],
  ]);
});

test("queues pre-load panBy and easeTo bearing/pitch modifiers in order and exposes getBearing", () => {
  const calls: Array<[string, unknown[]]> = [];
  const mapRef = {
    getBearing: () => 45,
    getPitch: () => 30,
    jumpTo: (...args: unknown[]) => calls.push(["jumpTo", args]),
    easeTo: (...args: unknown[]) => calls.push(["easeTo", args]),
    panBy: (...args: unknown[]) => calls.push(["panBy", args]),
  };
  const bridge = createMapRefBridge();

  assert.equal(bridge.getBearing(), 0);
  assert.equal(bridge.getPitch(), 0);

  bridge.flyTo({ center: [18.4241, -33.9249], zoom: 15 });
  bridge.panBy([0, -120], { duration: 250 });
  bridge.easeTo({ bearing: 15, duration: 250 });
  bridge.easeTo({ pitch: 10, duration: 250 });
  bridge.panBy([120, 0]);
  bridge.attach(mapRef);

  assert.equal(bridge.getBearing(), 0);
  assert.deepEqual(calls, []);

  bridge.markReady();

  assert.equal(bridge.getBearing(), 45);
  assert.equal(bridge.getPitch(), 30);
  assert.deepEqual(calls, [
    ["jumpTo", [{ center: [18.4241, -33.9249], zoom: 15 }]],
    ["panBy", [[0, -120], { duration: 250 }]],
    ["easeTo", [{ bearing: 15, duration: 250 }]],
    ["easeTo", [{ pitch: 10, duration: 250 }]],
    ["panBy", [[120, 0]]],
  ]);

  bridge.panBy([-120, 0], { duration: 0 });
  assert.deepEqual(calls[calls.length - 1], ["panBy", [[-120, 0], { duration: 0 }]]);
});

test("normalizes bearing to 0..359 and clamps pitch to 0..60", () => {
  assert.equal(normalizeBearing(0), 0);
  assert.equal(normalizeBearing(-15), 345);
  assert.equal(normalizeBearing(360), 0);
  assert.equal(normalizeBearing(375), 15);
  assert.equal(normalizeBearing(-360), 0);

  assert.equal(clampPitch(-10), 0);
  assert.equal(clampPitch(0), 0);
  assert.equal(clampPitch(30), 30);
  assert.equal(clampPitch(60), 60);
  assert.equal(clampPitch(85), 60);
});

test("mapRefBridge.ts contains zero MapLibre or React runtime imports", () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/map/mapRefBridge.ts"),
    "utf8"
  );
  const codeWithoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");

  assert.doesNotMatch(
    codeWithoutComments,
    /\bfrom\s+['"](?:maplibre-gl|react-map-gl|react)['"]/,
    "mapRefBridge.ts must stay free of MapLibre and React runtime imports"
  );
});
