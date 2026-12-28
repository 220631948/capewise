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

test('NdviVegetationCard renders explicit unavailable state when mounted with zero props', () => {
  const html = renderToStaticMarkup(React.createElement(NdviVegetationCard));

  assert.ok(html.includes('ndvi-unavailable-state'));
  assert.ok(html.includes('NDVI Unavailable'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(!html.includes('0.42'), 'Must not render hardcoded 0.42 default');
  assert.ok(!html.includes('0.38'), 'Must not render hardcoded 0.38 fallback');
  assert.ok(!html.includes('2026-10-28'), 'Must not render hardcoded 2026-10-28 date');
  assert.ok(!html.includes('2.4%'), 'Must not render hardcoded 2.4% cloud cover');
});

test('NdviVegetationCard shows verified STAC scene metadata when ndviScore is null', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      sceneDate: '2026-12-20T08:15:00Z',
      cloudCoverPct: 4.5,
      unavailableReason: 'TiTiler is not configured.',
    })
  );

  assert.ok(html.includes('ndvi-unavailable-state'));
  assert.ok(html.includes('2026-12-20'));
  assert.ok(html.includes('4.5%'));
  assert.ok(html.includes('TiTiler is not configured.'));
});

test('NdviVegetationCard formats negative NDVI scores with a single minus sign', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: -0.15,
      sceneDate: '2026-12-20',
      cloudCoverPct: 1.2,
    })
  );

  assert.ok(html.includes('-0.15'), 'Must format negative NDVI as -0.15');
  assert.ok(!html.includes('+-0.15'), 'Must never prepend + to negative NDVI');
});
