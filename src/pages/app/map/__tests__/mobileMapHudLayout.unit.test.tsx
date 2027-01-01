/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mobileMapHudLayout.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying mobile and desktop map HUD layout constraints:
 *   - SpatialActionPill caps toolbar width with max-w-full, scrolls buttons
 *     inside an overflow-x-auto strip, hides the Select text label below sm
 *     while preserving an accessible aria-label and 44px touch targets, and
 *     keeps selected-count controls reachable without overflowing.
 *   - MapToolsZone reserves right control-stack clearance on map-top-hud-band
 *     below xl while preserving symmetric desktop alignment at >=1280px.
 *   - MapViewportModule omits hardcoded compact={false} on AttributionControl
 *     so MapLibre auto-collapses attribution on narrow viewports.
 *   - Desktop (--hud-bottom-left-clearance at >=1024px) leaves breathing room
 *     above MapLibre ScaleControl.
 *
 * RESPONSIBILITIES:
 *   - Guard against mobile map HUD clipping, quota-pill overlap, and
 *     attribution/scale-control collisions.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test and discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - SpatialActionPill SSR markup assertions
 *   - MapToolsZone map-top-hud-band class assertions
 *   - MapViewportModule AttributionControl prop contract assertion
 *   - src/index.css desktop bottom-left clearance token assertion
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server
 *   - @/components/map/toolbars/SpatialActionPill
 *   - ../MapToolsZone
 *
 * DATA FLOW:
 *   Input: Component props and source files
 *   Output: Pass/fail layout regression assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to lock mobile map HUD containment, right clearance,
 *     responsive AttributionControl, and desktop ScaleControl breathing room.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpatialActionPill } from '@/components/map/toolbars/SpatialActionPill';
import { MapToolsZone } from '../MapToolsZone';

test('SpatialActionPill constrains width, scrolls buttons horizontally, and hides Select label below sm with aria-label', () => {
  const html = renderToStaticMarkup(
    React.createElement(SpatialActionPill, {
      selectionMode: 'single',
      onSelectionModeChange: () => {},
      selectedCount: 3,
      onClearSelection: () => {},
      drawMode: 'select',
      onDrawModeChange: () => {},
      isBufferActive: false,
      onToggleBuffer: () => {},
      isCorridorActive: false,
      onToggleCorridor: () => {},
      isMeasuring: false,
      onToggleMeasure: () => {},
      onShareLinkClick: () => {},
    })
  );

  // Outer toolbar caps width to parent container
  assert.match(
    html,
    /role="toolbar"[^>]*aria-label="Spatial Action Bar"[^>]*class="[^"]*\bmax-w-full\b[^"]*"/,
    'SpatialActionPill toolbar wrapper must include max-w-full'
  );

  // Inner button strip provides horizontal scroll on narrow mobile screens
  assert.match(
    html,
    /<div class="[^"]*\boverflow-x-auto\b[^"]*"/,
    'SpatialActionPill must wrap tool buttons in an overflow-x-auto strip'
  );

  // Select button preserves accessibility via aria-label and hides text below sm
  assert.match(
    html,
    /aria-label="Active selection: Select"[^>]*class="[^"]*\bmin-h-\[44px\][^"]*\bmin-w-\[44px\][^"]*"/,
    'Select button must expose aria-label and 44px minimum touch target dimensions'
  );
  assert.ok(
    html.includes('<span class="hidden sm:inline">Select</span>'),
    'Select text label must hide below sm breakpoint'
  );

  // Selected count badge and clear button render inside the toolbar with 44px target
  assert.ok(
    html.includes('aria-label="Clear spatial selection"'),
    'Clear spatial selection button must render when selectedCount > 0'
  );
});

test('MapToolsZone reserves right control-stack clearance on map-top-hud-band below xl', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapToolsZone, {
      spatialSelection: {
        mode: 'single',
        selectedCount: 0,
        selectedIds: new Set<string>(),
        selectedFeatures: [],
        clear: () => {},
        toggleOne: () => {},
        applySelectionAction: () => {},
      },
      handleSelectionModeChange: () => {},
      drawMode: 'select',
      setDrawMode: () => {},
      showBuffer: false,
      setShowBuffer: () => {},
      isMeasuringMode: false,
      setIsMeasuringMode: () => {},
      lassoFeedback: null,
      isBufferPicking: false,
      setIsBufferPicking: () => {},
      isBufferPanelOpen: false,
      setIsBufferPanelOpen: () => {},
      parametricBuffer: {
        bufferFeature: null,
        intersectingFlat: [],
        intersectingGrouped: {},
        error: null,
        center: null,
        distance: 250,
        unit: 'meters',
        setCenter: () => {},
        generate: async () => null,
        clear: () => {},
      },
      selectedParcelCenter: null,
      intersectionError: null,
      setIntersectionError: () => {},
      toast: () => {},
      mapRef: { current: null },
      setIsSpreadsheetOpen: () => {},
      similarParcelsState: null,
      setSimilarParcelsState: () => {},
      liveMeasurement: null,
      setLiveMeasurement: () => {},
      selectedErf: null,
      showGeoprocessing: false,
      setShowGeoprocessing: () => {},
    })
  );

  const match = html.match(/data-overlay-id="map-top-hud-band"[^>]*class="([^"]+)"/);
  assert.ok(match, 'map-top-hud-band element must render');
  const classList = match[1].split(/\s+/);

  assert.ok(
    classList.includes('left-[var(--hud-side-inset)]'),
    'map-top-hud-band must anchor left edge to --hud-side-inset'
  );
  assert.ok(
    classList.includes('right-[var(--hud-control-stack-clearance)]'),
    'map-top-hud-band must reserve right --hud-control-stack-clearance below xl'
  );
  assert.ok(
    classList.includes('xl:inset-x-[var(--hud-side-inset)]'),
    'map-top-hud-band must restore symmetric inset-x at xl (>=1280px)'
  );
  assert.strictEqual(
    classList.includes('inset-x-[var(--hud-side-inset)]'),
    false,
    'map-top-hud-band must not apply bare inset-x-[var(--hud-side-inset)] below xl'
  );
});

test('MapViewportModule lets AttributionControl auto-collapse on narrow screens without hardcoded compact={false}', () => {
  const filePath = path.resolve(process.cwd(), 'src/components/map/MapViewportModule.tsx');
  const source = fs.readFileSync(filePath, 'utf8');

  const attributionBlock = source.match(/<AttributionControl[\s\S]*?\/>/);
  assert.ok(attributionBlock, 'MapViewportModule must mount <AttributionControl />');
  assert.ok(
    attributionBlock[0].includes('position="bottom-right"'),
    'AttributionControl must stay positioned at bottom-right'
  );
  assert.strictEqual(
    /compact\s*=\s*\{\s*false\s*\}/.test(attributionBlock[0]),
    false,
    'AttributionControl must not hardcode compact={false}'
  );
});

test('src/index.css desktop media query gives hud-bottom-left-stack breathing room above ScaleControl', () => {
  const cssPath = path.resolve(process.cwd(), 'src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  const desktopMediaBlock = css.match(/@media\s*\(min-width:\s*1024px\)\s*\{[\s\S]*?\n\}/);
  assert.ok(desktopMediaBlock, 'src/index.css must define @media (min-width: 1024px) HUD tokens');
  assert.ok(
    desktopMediaBlock[0].includes('--hud-bottom-left-clearance: calc(var(--hud-bottom-inset) + 4rem);'),
    'Desktop --hud-bottom-left-clearance must be calc(var(--hud-bottom-inset) + 4rem)'
  );
});
