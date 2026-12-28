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

test('NdviVegetationCard renders explicit unavailable state with zero hardcoded 0.42 or 2026-10-28 defaults', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      sceneDate: null,
      cloudCoverPct: null,
      onToggleLayer: () => {},
    })
  );

  assert.ok(html.includes('Parcel NDVI Data Unavailable'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(html.includes('Toggle Sentinel-2 NDVI Overlay on Map'));
  assert.equal(html.includes('0.42'), false, 'Must not render hardcoded 0.42 default');
  assert.equal(html.includes('0.38'), false, 'Must not render hardcoded 0.38 fallback');
  assert.equal(html.includes('2026-10-28'), false, 'Must not render hardcoded 2026-10-28 date');
  assert.equal(html.includes('2.4%'), false, 'Must not render hardcoded 2.4% cloud cover');
});

test('NdviVegetationCard formats negative NDVI and ISO timestamps cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: -0.12,
      sceneDate: '2026-11-04T08:15:00Z',
      cloudCoverPct: 6.36,
    })
  );

  assert.ok(html.includes('-0.12'));
  assert.equal(html.includes('+-0.12'), false);
  assert.ok(html.includes('2026-11-04'));
  assert.ok(html.includes('6.4%'));
});

test('NdviVegetationCard displays plain-language offline notice when tileStatus is unavailable', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: 0.51,
      sceneDate: '2026-11-03',
      cloudCoverPct: 3.1,
      isLayerActive: true,
      onToggleLayer: () => {},
      tileStatus: 'unavailable',
      tileStatusMessage: 'NDVI tile rendering is unavailable because TiTiler is not configured.',
    })
  );

  assert.ok(html.includes('ndvi-tile-unavailable-notice'));
  assert.ok(html.includes('TiTiler is not configured'));
});
