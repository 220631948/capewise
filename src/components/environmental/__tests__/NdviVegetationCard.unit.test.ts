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

test('NdviVegetationCard renders explicit unavailable state with no synthetic defaults when props are omitted', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {})
  );

  assert.ok(html.includes('Unavailable'));
  assert.ok(html.includes('Satellite vegetation data unavailable'));
  assert.ok(!html.includes('STAC L2A'), 'must hide STAC L2A badge when no scene loaded');
  assert.ok(!html.includes('+0.42'), 'must not render hardcoded +0.42 NDVI');
  assert.ok(!html.includes('+0.38'), 'must not render hardcoded +0.38 NDVI fallback');
  assert.ok(!html.includes('2026-10-28'), 'must not render hardcoded 2026-10-28 scene date');
  assert.ok(!html.includes('2.4%'), 'must not render hardcoded 2.4% cloud cover');
});

test('NdviVegetationCard renders explicit unavailable state and backend reason when props are null', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      sceneDate: null,
      cloudCoverPct: null,
      unavailableReason: 'STAC search is temporarily unavailable.',
    })
  );

  assert.ok(html.includes('STAC search is temporarily unavailable.'));
  assert.ok(!html.includes('STAC L2A'));
  assert.ok(!html.includes('+0.42'));
  assert.ok(!html.includes('+0.38'));
  assert.ok(!html.includes('2026-10-28'));
  assert.ok(!html.includes('2.4%'));
});

test('NdviVegetationCard renders live STAC scene metadata while marking Mean NDVI unavailable when zonal score is null', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      sceneDate: '2026-12-15',
      cloudCoverPct: 4.5,
    })
  );

  assert.ok(html.includes('STAC L2A'));
  assert.ok(html.includes('2026-12-15'));
  assert.ok(html.includes('4.5%'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(!html.includes('+0.42'));
  assert.ok(!html.includes('+0.38'));
});

test('NdviVegetationCard renders loading skeleton when isLoading is true', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, { isLoading: true })
  );

  assert.ok(html.includes('animate-pulse'));
});
