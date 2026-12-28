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

test('NdviVegetationCard renders explicit unavailable state with no hardcoded defaults when props are omitted', () => {
  const html = renderToStaticMarkup(React.createElement(NdviVegetationCard, {}));

  assert.ok(html.includes('Parcel NDVI Unavailable'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(!html.includes('0.42'));
  assert.ok(!html.includes('0.38'));
  assert.ok(!html.includes('2026-10-28'));
  assert.ok(!html.includes('2.4%'));
});

test('NdviVegetationCard displays verified STAC scene metadata when NDVI is unavailable', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: null,
      indexComputed: false,
      sceneId: 'S2A_VERIFIED_SCENE',
      sceneDate: '2026-12-20T08:15:00Z',
      cloudCoverPct: 6.5,
    })
  );

  assert.ok(html.includes('Parcel NDVI Unavailable'));
  assert.ok(html.includes('2026-12-20'));
  assert.ok(html.includes('6.5%'));
  assert.ok(!html.includes('0.42'));
  assert.ok(!html.includes('0.38'));
});

test('NdviVegetationCard formats negative and zero NDVI scores without +- prefix', () => {
  const negHtml = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: -0.24,
      indexComputed: true,
      sceneDate: '2026-12-20',
      cloudCoverPct: 3.1,
    })
  );

  assert.ok(negHtml.includes('-0.24'));
  assert.ok(!negHtml.includes('+-'));

  const zeroHtml = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: 0,
      indexComputed: true,
    })
  );

  assert.ok(zeroHtml.includes('0.00'));
  assert.ok(!zeroHtml.includes('+-'));
});
