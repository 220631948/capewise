/**
 * ============================================================
 * FILE: src/components/environmental/__tests__/NdviVegetationCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for NdviVegetationCard (real Sentinel-2 COG spectral metrics).
 *   Verifies measured NDVI/NDWI/NBR rendering, negative sign formatting,
 *   zero hardcoded fake defaults when unmeasured, clean attribution copy,
 *   and layer toggle button availability in both measured and unmeasured states.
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
      ndwiScore: -0.22,
      nbrScore: 0.31,
      validPixels: 14,
      totalPixels: 16,
      sceneId: 'S2B_34HBH_20261025_0_L2A',
    }),
  );

  assert.ok(html.includes('+0.54'));
  assert.ok(html.includes('-0.22'));
  assert.ok(!html.includes('+-0.22'), 'negative indices must not render +- prefix');
  assert.ok(html.includes('+0.31'));
  assert.ok(html.includes('14 / 16'));
  assert.ok(html.includes('Dense Canopy / Lush Garden'));
  assert.ok(html.includes('STAC L2A'));
  assert.ok(html.includes('2026-10-25'));
  assert.ok(html.includes('1.8%'));
  assert.ok(html.includes('Sentinel-2'));
  assert.ok(!html.includes('PBI-054'), 'must not leak internal governance markers into UI copy');
});

test('NdviVegetationCard aligns classification tiers with StacSentinelProvider (>0.5, >=0.3, >=0.1, <0.1)', () => {
  const moderateAtHalf = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, { ndviScore: 0.5 }),
  );
  assert.ok(moderateAtHalf.includes('Moderate Greenery / Lawn'));

  const denseAboveHalf = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, { ndviScore: 0.51 }),
  );
  assert.ok(denseAboveHalf.includes('Dense Canopy / Lush Garden'));

  const sparse = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, { ndviScore: 0.15 }),
  );
  assert.ok(sparse.includes('Sparse Fynbos / Shrubland'));

  const bare = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, { ndviScore: 0.05 }),
  );
  assert.ok(bare.includes('Built Surface / Bare Ground'));
});

test('NdviVegetationCard formats negative NDVI without +- prefix', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      ndviScore: -0.15,
      sceneDate: '2026-12-25',
      cloudCoverPct: 0.1,
    }),
  );

  assert.ok(html.includes('-0.15'));
  assert.ok(!html.includes('+-0.15'));
});

test('NdviVegetationCard never fabricates defaults when unmeasured', () => {
  const html = renderToStaticMarkup(React.createElement(NdviVegetationCard, {}));

  assert.ok(!html.includes('+0.42'));
  assert.ok(!html.includes('0.38'));
  assert.ok(!html.includes('2026-10-28'));
  assert.ok(!html.includes('2.4%'));
  assert.ok(!html.includes('PBI-054'));
  assert.ok(!html.includes('Planetary Computer'));
  assert.ok(html.includes('unavailable'));
});

test('NdviVegetationCard renders layer toggle button when onToggleLayer is provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      isLayerActive: false,
      onToggleLayer: () => {},
    }),
  );

  assert.ok(html.includes('Toggle Sentinel-2 NDVI Overlay on Map'));
});

test('NdviVegetationCard indicates active layer state', () => {
  const html = renderToStaticMarkup(
    React.createElement(NdviVegetationCard, {
      isLayerActive: true,
      onToggleLayer: () => {},
    }),
  );

  assert.ok(html.includes('NDVI Dynamic Tile Layer Active'));
});

test('NdviVegetationCard renders explicit unavailable state when called with no props', () => {
  const html = renderToStaticMarkup(React.createElement(NdviVegetationCard, {}));

  assert.ok(html.includes('Spectral measurement unavailable'));
  assert.ok(html.includes('No cloud-free Sentinel-2 L2A pixel sample is available for this parcel yet.'));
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

  assert.ok(html.includes('Spectral measurement unavailable'));
  assert.ok(!html.includes('+0.42'), 'must not render fabricated default +0.42');
  assert.ok(!html.includes('+0.38'), 'must not render fabricated fallback +0.38');
  assert.ok(!html.includes('2026-10-28'), 'must not render fabricated default date');
  assert.ok(!html.includes('2.4%'), 'must not render fabricated cloud cover');
  assert.ok(!html.includes('STAC L2A'), 'must not render STAC L2A badge when ndviScore is null');
});
