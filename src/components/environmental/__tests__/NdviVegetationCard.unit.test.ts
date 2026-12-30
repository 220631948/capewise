/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/NdviVegetationCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for NdviVegetationCard (PBI-054).
 *   Verifies NDVI score display, scene metadata, layer toggle button,
 *   and graceful fallback notices.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NdviVegetationCard } from '../NdviVegetationCard';

test('NdviVegetationCard renders NDVI score and STAC metadata properly', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: 0.54,
      sceneDate: '2026-10-25',
      cloudCoverPct: 1.8,
    })
  );

  assert.ok(html.includes('+0.54'));
  assert.ok(html.includes('Moderate Greenery'));
  assert.ok(html.includes('2026-10-25'));
  assert.ok(html.includes('1.8%'));
  assert.ok(html.includes('Sentinel-2'));
});

test('NdviVegetationCard renders layer toggle button when onToggleLayer is provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      isLayerActive: false,
      onToggleLayer: () => {},
    })
  );

  assert.ok(html.includes('Toggle Sentinel-2 NDVI Overlay on Map'));
});

test('NdviVegetationCard indicates active layer state', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      isLayerActive: true,
      onToggleLayer: () => {},
    })
  );

  assert.ok(html.includes('NDVI Dynamic Tile Layer Active'));
});

test('NdviVegetationCard renders explicit unavailable state when called with no props', () => {
  const html = renderToStaticMarkup(React.createElement(NdviVegetationCard, {}));

  assert.ok(html.includes('Data unavailable'));
  assert.ok(html.includes('Vegetation index data unavailable for this parcel'));
  assert.ok(!html.includes('+0.42'), 'must not render fabricated default +0.42');
  assert.ok(!html.includes('+0.38'), 'must not render fabricated fallback +0.38');
  assert.ok(!html.includes('2026-10-28'), 'must not render fabricated default date');
  assert.ok(!html.includes('2.4%'), 'must not render fabricated cloud cover');
  assert.ok(!html.includes('STAC L2A'), 'must not render STAC L2A badge without live score');
});

test('NdviVegetationCard renders explicit unavailable state when ndviScore is null', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      sceneDate: '2026-10-25',
      cloudCoverPct: 1.8,
    })
  );

  assert.ok(html.includes('Data unavailable'));
  assert.ok(!html.includes('+0.42'), 'must not render fabricated default +0.42');
  assert.ok(!html.includes('+0.38'), 'must not render fabricated fallback +0.38');
  assert.ok(!html.includes('2026-10-28'), 'must not render fabricated default date');
  assert.ok(!html.includes('2.4%'), 'must not render fabricated cloud cover');
  assert.ok(!html.includes('STAC L2A'), 'must not render STAC L2A badge when ndviScore is null');
});
