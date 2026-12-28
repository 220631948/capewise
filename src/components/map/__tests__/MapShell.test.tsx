/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapShell.test.tsx
 * PURPOSE: Verify MapShell renders SSR-safe markup without browser
 *   APIs, maplibre-gl, or client-only hooks. Tests deterministic
 *   output of renderToString-compatible JSX.
 * RESPONSIBILITIES:
 *   - Assert shell renders page title (sr-only)
 *   - Assert map placeholder div exists
 *   - Assert LCP text content is present
 *   - Assert no maplibre or browser globals referenced
 * ARCHITECTURE ROLE:
 *   Focused unit tests for the SSR shell component. Run via node:test
 *   with no browser or MapLibre runtime needed.
 * KEY ELEMENTS:
 *   - node:test cases for MapShell rendering
 * DEPENDENCIES:
 *   - react, react-dom/server, node:assert, node:test, ../MapShell
 * DATA FLOW:
 *   Input: none. Output: asserted rendered HTML string.
 * CHANGE NOTES:
 *   - 2026-10-30: Created for SSR implementation tests.
 * AI AGENT NOTES:
 *   - Keep tests deterministic; no browser or MapLibre runtime.
 *   - Verify renderToString compatibility (no window/document).
 * ============================================================
 */
import React from "react";
import { renderToString } from "react-dom/server";
import assert from "node:assert/strict";
import test from "node:test";
import MapShell from "../MapShell";

test("MapShell renders page title (sr-only)", () => {
  const html = renderToString(React.createElement(MapShell));
  assert.ok(html.includes("sr-only"), "should render sr-only title class");
  assert.ok(html.includes("CapeWise Interactive Spatial Intelligence Map"), "should render page title");
});

test("MapShell renders map placeholder div", () => {
  const html = renderToString(React.createElement(MapShell));
  assert.ok(html.includes("map-canvas-placeholder"), "should render map placeholder");
  assert.ok(
    html.includes('id="map-canvas-placeholder" role="region"'),
    "map-canvas-placeholder should expose role=\"region\"",
  );
  assert.ok(
    html.includes('aria-label="Map canvas placeholder"'),
    "map-canvas-placeholder should expose aria-label",
  );
  assert.ok(html.includes("Initializing GIS canvas"), "should render initializing text");
});

test("MapShell renders LCP-critical text content", () => {
  const html = renderToString(React.createElement(MapShell));
  assert.ok(html.includes("15-minute accessibility isochrones"), "should render LCP text");
  assert.ok(html.includes("statutory catchment floodlines"), "should render floodlines text");
  assert.ok(html.includes("municipal C3 maintenance hotspots"), "should render hotspots text");
});

test("MapShell does not reference browser globals or maplibre", () => {
  const source = React.createElement(MapShell).type.toString();
  assert.ok(!source.includes("window"), "should not reference window");
  assert.ok(!source.includes("document"), "should not reference document");
  assert.ok(!source.includes("localStorage"), "should not reference localStorage");
  assert.ok(!source.includes("maplibre"), "should not reference maplibre");
  assert.ok(!source.includes("react-map-gl"), "should not reference react-map-gl");
});

test("MapShell renderToString produces valid HTML structure", () => {
  const html = renderToString(React.createElement(MapShell));
  assert.ok(html.startsWith("<div"), "should start with div element");
  assert.ok(html.includes("id=\"app-root-container\""), "should have root container id");
  assert.ok(html.includes("role=\"region\""), "should have region role");
  assert.ok(
    html.includes('aria-label="Spatial intelligence rail loading"'),
    "left discovery rail aside should expose accessible aria-label",
  );
});
