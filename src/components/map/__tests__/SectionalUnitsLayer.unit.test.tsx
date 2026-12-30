/**
 * ============================================================
 * FILE: src/components/map/__tests__/SectionalUnitsLayer.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SectionalUnitsLayer verifying MapLibre zoom-layer
 *   contracts (no ['zoom'] inside filter, seamless cluster->marker handoff
 *   at zoom 15), Western Cape / Null-Island coordinate validation, and
 *   error-state preservation when all unit coordinates are invalid.
 *
 * RESPONSIBILITIES:
 *   - Pin CLUSTER_MAX_ZOOM === UNIT_MARKER_MIN_ZOOM === 15
 *   - Pin markerLayer.filter === ['!', ['has', 'point_count']] (no ['zoom'])
 *   - Pin markerLayer.minzoom === 15 === clusterLayer.maxzoom
 *   - Verify Null-Island [0, 0] and out-of-bounds coordinates are rejected
 *   - Verify SectionalUnitsLayer retains its bounds error state instead of
 *     clearing it to null
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  buildSectionalUnitsLayers,
  CAPEWISE_UNIT_SELECTED,
  CLUSTER_MAX_ZOOM,
  isValidSectionalUnitCoordinate,
  SECTIONAL_UNITS_LAYER_IDS,
  SectionalUnitsLayer,
  UNIT_MARKER_MIN_ZOOM,
  unitToFeature,
} from '../SectionalUnitsLayer';
import { readMapPaintTokens } from '../maplibreTokens';
import type { SectionalUnitRecord } from '@/types/sectionalTitle';

function makeUnit(id: string, center: [number, number]): SectionalUnitRecord {
  return {
    id,
    schemeId: 'scheme-1',
    sectionNumber: 1,
    doorNumber: '101',
    floorAreaM2: 80,
    participationQuota: 0.05,
    floorLevel: '1',
    useType: 'residential',
    exclusiveUseAreas: [],
    metadata: { center },
  };
}

function containsZoomExpression(expr: unknown): boolean {
  if (!Array.isArray(expr)) return false;
  if (expr[0] === 'zoom') return true;
  return expr.some((item) => containsZoomExpression(item));
}

describe('SectionalUnitsLayer', () => {
  it('aligns CLUSTER_MAX_ZOOM and UNIT_MARKER_MIN_ZOOM at 15 with no zoom gap', () => {
    assert.strictEqual(CLUSTER_MAX_ZOOM, 15);
    assert.strictEqual(UNIT_MARKER_MIN_ZOOM, 15);
    assert.strictEqual(UNIT_MARKER_MIN_ZOOM, CLUSTER_MAX_ZOOM);
  });

  it('builds markerLayer without any ["zoom"] expression in filter and with minzoom matching clusterLayer.maxzoom', () => {
    const { clusterLayer, clusterBadgeLayer, markerLayer } = buildSectionalUnitsLayers(
      readMapPaintTokens(),
    );

    assert.strictEqual(markerLayer.id, SECTIONAL_UNITS_LAYER_IDS.markers);
    assert.deepStrictEqual(markerLayer.filter, ['!', ['has', 'point_count']]);
    assert.strictEqual(
      containsZoomExpression(markerLayer.filter),
      false,
      'markerLayer.filter must not contain a MapLibre ["zoom"] expression',
    );
    assert.strictEqual(markerLayer.minzoom, 15);
    assert.strictEqual(clusterLayer.maxzoom, 15);
    assert.strictEqual(clusterBadgeLayer.maxzoom, 15);

    // Verify seamless zoom handoff across zooms 14, 15, and 16:
    // MapLibre layer visibility is minzoom <= zoom < maxzoom (maxzoom exclusive).
    const isVisibleAt = (layer: { minzoom?: number; maxzoom?: number }, zoom: number) => {
      const min = layer.minzoom ?? 0;
      const max = layer.maxzoom ?? 24;
      return zoom >= min && zoom < max;
    };

    assert.strictEqual(isVisibleAt(clusterLayer, 14), true, 'clusters visible at zoom 14');
    assert.strictEqual(isVisibleAt(markerLayer, 14), false, 'markers hidden at zoom 14');

    assert.strictEqual(isVisibleAt(clusterLayer, 15), false, 'clusters hidden at zoom 15');
    assert.strictEqual(isVisibleAt(markerLayer, 15), true, 'markers visible at zoom 15');

    assert.strictEqual(isVisibleAt(clusterLayer, 16), false, 'clusters hidden at zoom 16');
    assert.strictEqual(isVisibleAt(markerLayer, 16), true, 'markers visible at zoom 16');
  });

  it('rejects Null-Island [0, 0] and out-of-bounds coordinates while accepting Western Cape points', () => {
    assert.strictEqual(isValidSectionalUnitCoordinate([0, 0]), false);
    assert.strictEqual(isValidSectionalUnitCoordinate([0, 51.5]), false);
    assert.strictEqual(isValidSectionalUnitCoordinate([28.0473, -26.2041]), false); // Johannesburg
    assert.strictEqual(isValidSectionalUnitCoordinate([Number.NaN, -33.92]), false);
    assert.strictEqual(isValidSectionalUnitCoordinate([18.4241, -33.9249]), true); // Cape Town

    assert.strictEqual(unitToFeature(makeUnit('bad-0', [0, 0]), 0), null);
    assert.strictEqual(unitToFeature(makeUnit('bad-oob', [28.0, -26.2]), 1), null);

    const valid = unitToFeature(makeUnit('good-1', [18.4241, -33.9249]), 0);
    assert.ok(valid, 'valid Cape Town coordinate must produce a GeoJSON Point feature');
    assert.strictEqual(valid.id, 'good-1');
    assert.deepStrictEqual(valid.geometry.coordinates, [18.4241, -33.9249]);
  });

  it('preserves bounds/Null-Island error state instead of overwriting it with setError(null)', async () => {
    // Structural guard: ensure setError(null) is only in the else branch (not unconditionally after if)
    const sourcePath = path.resolve(process.cwd(), 'src/components/map/SectionalUnitsLayer.tsx');
    const source = fs.readFileSync(sourcePath, 'utf8');
    assert.match(
      source,
      /if\s*\(\s*built\.length\s*===\s*0\s*&&\s*units\.length\s*>\s*0\s*\)\s*\{[\s\S]*?setError\([\s\S]*?\);[\s\S]*?\}\s*else\s*\{[\s\S]*?setError\(null\);\s*\}/,
      'setError(null) must be inside the else branch so the bounds/Null-Island error state is preserved',
    );
    assert.match(
      source,
      /new CustomEvent\(CAPEWISE_UNIT_SELECTED,\s*\{\s*bubbles:\s*true/,
      'CAPEWISE_UNIT_SELECTED CustomEvent must bubble to window',
    );
    assert.strictEqual(CAPEWISE_UNIT_SELECTED, 'capewise:unit-selected');

    // Behavioral render test in JSDOM: mounting with invalid/Null-Island units renders cleanly without throwing
    // and produces no rendered children.
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const prevGetComputedStyle = g.getComputedStyle;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SectionalUnitsLayer, {
            visible: true,
            units: [makeUnit('null-island', [0, 0]), makeUnit('oob', [10, 10])],
            parentErfId: 'erf-1029',
          }),
        );
      });

      assert.strictEqual(container.innerHTML, '', 'invalid units must not render any DOM markers');
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      g.getComputedStyle = prevGetComputedStyle;
      dom.window.close();
    }
  });
});
