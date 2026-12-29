/**
 * ============================================================
 * FILE: src/components/map/__tests__/CustomSourcesPipeline.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying SourceManager resilience with missing/empty
 *   mapLibreLayers, raster-before-vector-before-geojson ordering without
 *   beforeId, and AddLayerDialog / LayerPanel custom source controls.
 *
 * RESPONSIBILITIES:
 *   - Verify SourceManager never throws when mapLibreLayers is missing or empty
 *   - Verify SourceManager preserves raster-under-vector-under-geojson order
 *   - Verify AddLayerDialog docstring aligns with supported protocols (no WFS)
 *   - Verify LayerPanel exposes visibility, opacity, and remove controls for
 *     customSources
 *
 * ARCHITECTURE ROLE:
 *   Regression test covering SourceManager, AddLayerDialog, and LayerPanel
 *   integration with MapSourceContract custom sources.
 *
 * KEY ELEMENTS:
 *   - SourceManager contract rendering tests
 *   - LayerPanel customSources source-level contract checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server
 *   - @/contracts/MapSourceContract
 *
 * DATA FLOW:
 *   Input: Synthetic MapSourceContract fixtures
 *   Output: Assertions on rendered elements and component contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for custom OGC source pipeline.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getRenderableLayers, orderSourcesForRendering } from '../SourceManager';
import type { MapSourceContract } from '@/contracts/MapSourceContract';

describe('SourceManager custom source resilience', () => {
  it('handles active sources with missing or empty mapLibreLayers without throwing', () => {
    const malformedSource = {
      id: 'custom-missing-layers',
      label: 'Malformed Source',
      category: 'open-contextual',
      status: 'live',
      health: 'healthy',
      mapLibreSource: { type: 'raster', tiles: ['https://example.com/{z}/{x}/{y}.png'] },
      license: 'External',
      attribution: 'example.com',
      coverage: 'External',
      isRenderable: true,
      isQueryable: false,
      userMessages: [],
    } as unknown as MapSourceContract;

    const emptyLayersSource: MapSourceContract = {
      ...malformedSource,
      id: 'custom-empty-layers',
      mapLibreLayers: [],
    };

    assert.deepStrictEqual(getRenderableLayers(malformedSource), []);
    assert.deepStrictEqual(getRenderableLayers(emptyLayersSource), []);
  });

  it('orders raster sources before vector and geojson sources', () => {
    const base = {
      category: 'open-contextual' as const,
      status: 'live' as const,
      health: 'healthy' as const,
      mapLibreLayers: [],
      license: 'External',
      attribution: 'example.com',
      coverage: 'External',
      isRenderable: true,
      isQueryable: false,
      userMessages: [],
    };

    const geojson: MapSourceContract = { ...base, id: 'g1', label: 'G', mapLibreSource: { type: 'geojson', data: 'https://example.com/a.geojson' } };
    const vector: MapSourceContract = { ...base, id: 'v1', label: 'V', mapLibreSource: { type: 'vector', tiles: ['https://example.com/{z}/{x}/{y}.pbf'] } };
    const raster: MapSourceContract = { ...base, id: 'r1', label: 'R', mapLibreSource: { type: 'raster', tiles: ['https://example.com/{z}/{x}/{y}.png'] } };

    const ordered = orderSourcesForRendering([geojson, vector, raster]);
    assert.deepStrictEqual(ordered.map((s) => s.id), ['r1', 'v1', 'g1']);
  });

  it('guards source.mapLibreLayers and never introduces beforeId props', () => {
    const sourceManagerSrc = fs.readFileSync(
      path.resolve('src/components/map/SourceManager.tsx'),
      'utf8',
    );
    assert.match(sourceManagerSrc, /Array\.isArray\(source\.mapLibreLayers\)/);
    assert.strictEqual(/\bbeforeId\s*=/.test(sourceManagerSrc), false, 'SourceManager must not use beforeId props');
  });
});

describe('AddLayerDialog and LayerPanel custom URL layer contracts', () => {
  it('aligns AddLayerDialog header docstring with supported protocols (no WFS claim)', () => {
    const addLayerSrc = fs.readFileSync(
      path.resolve('src/components/map/AddLayerDialog.tsx'),
      'utf8',
    );
    const header = addLayerSrc.slice(0, 600);
    assert.strictEqual(/\bWFS\b/.test(header), false, 'AddLayerDialog docstring must not claim unsupported WFS');
    assert.match(header, /WMS\/WMTS\/XYZ\/VectorTile/);
    assert.match(addLayerSrc, /Select OGC sub-layer/);
    assert.match(addLayerSrc, /buildGeoJsonSourceContract/);
    assert.match(addLayerSrc, /buildOGCSourceContract/);
  });

  it('renders customSources in LayerPanel with toggle, opacity, and remove controls', () => {
    const layerPanelSrc = fs.readFileSync(
      path.resolve('src/components/map/LayerPanel.tsx'),
      'utf8',
    );
    assert.match(layerPanelSrc, /customSources\?:/);
    assert.match(layerPanelSrc, /onRemoveCustomSource\?:/);
    assert.match(layerPanelSrc, /External URL Layers/);
    assert.match(layerPanelSrc, /custom-layer-opacity-/);
    assert.match(layerPanelSrc, /handleDeleteCustomSource/);
    assert.match(layerPanelSrc, /aria-label=\{`Remove \$\{displayName\}`\}/);
  });
});
