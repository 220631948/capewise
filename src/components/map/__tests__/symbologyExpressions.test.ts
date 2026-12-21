/**
 * ============================================================
 * FILE: src/components/map/__tests__/symbologyExpressions.test.ts
 * PURPOSE:
 *   Regression tests for the MapLibre symbology expression builders in
 *   ActiveVectorLayer and the legend descriptors derived from the same
 *   config, so paint and legend cannot drift apart.
 *
 * RESPONSIBILITIES:
 *   - Pin the step-expression base-colour contract for graduated colours
 *   - Pin that class boundaries reach the expression, not a constant
 *   - Pin that graduated symbols vary by value, not by loop ordinal
 *   - Pin that unique values and proportional symbols still build
 *   - Pin that legend descriptors are built from the config's own breaks
 *
 * ARCHITECTURE ROLE:
 *   Guards the symbology loop: the panel writes class boundaries into the
 *   config, these builders turn them into paint, and SymbologyLegend turns
 *   the same boundaries into a key. A silent change in any of the three
 *   shows up here rather than as a wrongly coloured map.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUniqueValuesFillExpression,
  buildGraduatedColoursFillExpression,
  buildGraduatedSymbolsCirclePaint,
  buildProportionalSymbolsCirclePaint,
  symbologyAllowedForLayer,
} from '../ActiveVectorLayer';
import { buildDescriptors } from '../SymbologyLegend';
import { rightsNoticeFor } from '../SymbologyPanel';

// classificationService returns one upper bound per class: the final entry is
// the maximum, so it is not a boundary between classes.
const BREAKS_3 = [10, 20, 30];
const COLOURS_3 = ['#a', '#b', '#c'];

test('graduated colours uses the first scheme colour as the base output', () => {
  const expr = buildGraduatedColoursFillExpression(
    {
      field: 'extent',
      method: 'natural_breaks' as never,
      classCount: 3,
      colourScheme: 'x',
      reverseColours: false,
      fillOpacity: 1,
      outlineOpacity: 1,
      outlineWidth: 1,
      outlineColour: '#fff',
      unitLabel: '',
      breaks: BREAKS_3,
    },
    COLOURS_3,
    '#fallback'
  );
  assert.deepStrictEqual(expr, ['step', ['get', 'extent'], '#a', 10, '#b', 20, '#c']);
});

test('graduated colours falls back to a flat colour without boundaries', () => {
  const expr = buildGraduatedColoursFillExpression(
    {
      field: 'extent',
      method: 'natural_breaks' as never,
      classCount: 3,
      colourScheme: 'x',
      reverseColours: false,
      fillOpacity: 1,
      outlineOpacity: 1,
      outlineWidth: 1,
      outlineColour: '#fff',
      unitLabel: '',
    },
    COLOURS_3,
    '#fallback'
  );
  assert.strictEqual(expr, '#fallback');
});

test('graduated colours still honours a manual break override', () => {
  const expr = buildGraduatedColoursFillExpression(
    {
      field: 'extent',
      method: 'natural_breaks' as never,
      classCount: 3,
      colourScheme: 'x',
      reverseColours: false,
      fillOpacity: 1,
      outlineOpacity: 1,
      outlineWidth: 1,
      outlineColour: '#fff',
      unitLabel: '',
      manualBreaks: [5, 15],
    },
    COLOURS_3,
    '#fallback'
  );
  assert.deepStrictEqual(expr, ['step', ['get', 'extent'], '#a', 5, '#b', 15, '#c']);
});

test('graduated symbols vary radius and colour by class boundary', () => {
  const paint = buildGraduatedSymbolsCirclePaint(
    {
      field: 'count',
      method: 'natural_breaks' as never,
      classCount: 3,
      baseSize: 4,
      maxSize: 10,
      symbol: 'circle',
      colourScheme: 'x',
      reverseColours: false,
      breaks: BREAKS_3,
    },
    COLOURS_3
  );
  assert.deepStrictEqual(paint['circle-radius'], ['step', ['get', 'count'], 4, 10, 7, 20, 10]);
  assert.deepStrictEqual(paint['circle-color'], [
    'step',
    ['get', 'count'],
    '#a',
    10,
    '#b',
    20,
    '#c',
  ]);
});

test('graduated symbols without boundaries render one flat symbol', () => {
  const paint = buildGraduatedSymbolsCirclePaint(
    {
      field: 'count',
      method: 'natural_breaks' as never,
      classCount: 3,
      baseSize: 4,
      maxSize: 10,
      symbol: 'circle',
      colourScheme: 'x',
      reverseColours: false,
    },
    COLOURS_3
  );
  assert.strictEqual(paint['circle-radius'], 4);
  assert.strictEqual(paint['circle-color'], '#a');
});

test('unique values builds a match with a fallback', () => {
  const expr = buildUniqueValuesFillExpression(
    {
      field: 'zoning',
      colourScheme: 'x',
      categories: [{ value: 'GR1', label: 'GR1', colour: '#r', visible: true }],
    },
    '#fallback'
  );
  assert.deepStrictEqual(expr, ['match', ['get', 'zoning'], 'GR1', '#r', '#fallback']);
});

test('proportional symbols interpolate radius between min and max', () => {
  const paint = buildProportionalSymbolsCirclePaint({
    field: 'value',
    minSize: 4,
    maxSize: 32,
    minValue: 0,
    maxValue: 100,
    symbol: 'circle',
    colour: '#p',
  });
  assert.deepStrictEqual(paint['circle-radius'], [
    'interpolate',
    ['linear'],
    ['get', 'value'],
    0,
    4,
    100,
    32,
  ]);
  assert.strictEqual(paint['circle-color'], '#p');
});

test('legend descriptors come from the same breaks the renderer uses', () => {
  const descriptors = buildDescriptors({
    rendererType: 'graduated_colours',
    valueField: 'extent',
    graduatedColoursConfig: {
      field: 'extent',
      method: 'natural_breaks' as never,
      classCount: 3,
      colourScheme: 'CapeWiseBlues',
      reverseColours: false,
      fillOpacity: 1,
      outlineOpacity: 1,
      outlineWidth: 1,
      outlineColour: '#fff',
      unitLabel: 'm2',
      breaks: BREAKS_3,
    },
  });
  assert.strictEqual(descriptors.length, 1);
  assert.strictEqual(descriptors[0].items.length, 3);
  assert.ok(descriptors[0].items.every((i) => typeof i.colour === 'string' && i.colour.length > 0));
});

test('renderers that cannot describe themselves produce no legend entry', () => {
  assert.deepStrictEqual(buildDescriptors(undefined), []);
  assert.deepStrictEqual(
    buildDescriptors({
      rendererType: 'graduated_colours',
      valueField: 'extent',
      graduatedColoursConfig: {
        field: 'extent',
        method: 'natural_breaks' as never,
        classCount: 3,
        colourScheme: 'x',
        reverseColours: false,
        fillOpacity: 1,
        outlineOpacity: 1,
        outlineWidth: 1,
        outlineColour: '#fff',
        unitLabel: '',
      },
    }),
    []
  );
});
// --- Rights gate -----------------------------------------------------------
// A restricted publisher's polygons may be shown as published, but a
// user-configured renderer re-classifies them, which the terms do not permit.

import { layerDataRights } from '../../../registry/mapLayerRegistry';

test('erf_boundaries carries a recorded, approved rights decision', () => {
  assert.strictEqual(layerDataRights('erf_boundaries'), 'approved');
});

test('a layer with no rights record fails closed to unverified, never approved', () => {
  // odp_parks is a real registry row with no rights field (mapLayerRegistry.ts:936).
  assert.strictEqual(layerDataRights('odp_parks'), 'unverified');
});

test('split_zoning is whitelisted with its publisher-terms record', () => {
  assert.strictEqual(layerDataRights('split_zoning'), 'approved');
});

test('zoning is recorded as rights-restricted', () => {
  assert.strictEqual(layerDataRights('zoning_dms'), 'restricted');
});

test('an unknown layer id defaults to unverified', () => {
  assert.strictEqual(layerDataRights('no-such-layer'), 'unverified');
});

test('aliases resolve to the canonical layer rights', () => {
  // resolveCanonicalId maps aliases onto the canonical id, so a rights check
  // through an alias must not silently return unverified.
  assert.strictEqual(layerDataRights('cadastre'), 'approved');
  assert.strictEqual(layerDataRights('zoning'), 'restricted');
});

test('the renderer gate permits exactly the approved layers (design doc §4.6)', () => {
  assert.strictEqual(symbologyAllowedForLayer('erf_boundaries'), true);
  assert.strictEqual(symbologyAllowedForLayer('split_zoning'), true);
  assert.strictEqual(symbologyAllowedForLayer('zoning_dms'), false);
  assert.strictEqual(symbologyAllowedForLayer('odp_parks'), false);
  assert.strictEqual(symbologyAllowedForLayer('no-such-layer'), false);
});

test('the rights notice is neutral, one body, and factually accurate per record (owner decision 2026-11-30 + token review)', () => {
  const restricted = rightsNoticeFor('restricted');
  const unverified = rightsNoticeFor('unverified');
  assert.strictEqual(restricted.body, unverified.body, 'one neutral body for both records');
  assert.strictEqual(restricted.tone, 'error');
  assert.strictEqual(unverified.tone, 'warning');
  // Titles are record-accurate: a restricted layer HAS a decision on file, so
  // the unverified title must not be printed for it.
  assert.strictEqual(restricted.title, 'Re-styling this layer is not permitted');
  assert.strictEqual(unverified.title, 'No rights decision is recorded for this layer');
  assert.ok(
    !/reserves reproduction/.test(restricted.body + restricted.title),
    'the unsupported reproduction claim must be gone from user-reachable copy'
  );
  assert.ok(
    !/until its terms are checked/.test(restricted.body),
    'restricted terms ARE checked — the copy must not imply otherwise'
  );
});
