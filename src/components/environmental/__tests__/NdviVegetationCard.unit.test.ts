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
