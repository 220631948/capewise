/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapWorkbenchActions.unit.test.ts
 * PURPOSE:
 *   Unit tests for relocated map workbench controls:
 *   - MapSearchZone AI Command trigger
 *   - MapWorkbenchActions top-level Export hub, Right-Rail toggle, and Utilities menu
 *   - Design token and 44px touch-target compliance
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MapSearchZone } from '../MapSearchZone';
import { MapWorkbenchActions } from '../MapWorkbenchActions';

test('MapSearchZone renders AI Command trigger at idle with mobile left-inset alignment, right-bounded desktop clearance, and 44px touch target', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapSearchZone, {
      showSpatialBuilder: false,
      setShowSpatialBuilder: () => {},
      onSpatialFiltersApplied: () => {},
    })
  );

  assert.ok(html.includes('data-zone="map-search"'));
  assert.ok(html.includes('left-[var(--hud-side-inset,0.75rem)]'));
  assert.ok(html.includes('right-[calc(var(--hud-side-inset,0.75rem)+9.75rem)]'));
  assert.ok(html.includes('lg:right-[calc(var(--hud-side-inset,0.75rem)+13.75rem)]'));
  assert.ok(html.includes('xl:right-[calc(var(--hud-side-inset,0.75rem)+20rem)]'));
  assert.ok(html.includes('items-start'));
  assert.ok(html.includes('px-0'));
  assert.ok(html.includes('sm:items-center'));
  assert.ok(html.includes('lg:items-end'));
  assert.equal(html.includes('sm:left-1/2'), false);
  assert.equal(html.includes('sm:-translate-x-1/2'), false);
  assert.ok(html.includes('pointer-events-none'));
  assert.ok(html.includes('pointer-events-auto'));
  assert.ok(html.includes('max-w-full'));
  assert.ok(html.includes('AI Command'));
  assert.ok(html.includes('aria-label="AI Command"'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('focus-visible:ring-focus-ring'));
  assert.strictEqual(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(html), false);
});

test('MapWorkbenchActions renders Export hub, Agent Studio rail toggle, and Utilities menu', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapWorkbenchActions, {
      onOpenExportData: () => {},
      onCaptureView: () => {},
      onOpenParcelTableExport: () => {},
      showGisAgent: false,
      onToggleGisAgent: () => {},
      showMarketChat: false,
      onToggleMarketChat: () => {},
      showCollaborationPanel: false,
      onToggleCollaborationPanel: () => {},
      onOpenRatesCalculator: () => {},
    })
  );

  assert.ok(html.includes('data-zone="map-workbench-actions"'));
  assert.ok(html.includes('aria-label="Export map data, image, or parcel table"'));
  assert.ok(html.includes('aria-label="Open Agent Studio and Market Chat rail"'));
  assert.ok(html.includes('aria-label="Map utilities — Spatial Meet and Rates Calculator"'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('focus-visible:ring-focus-ring'));
  assert.strictEqual(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(html), false);
});
