/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapWorkspacePanels.unit.test.ts
 * PURPOSE:
 *   Unit tests for MapWorkspacePanels component.
 *   Verifies collapsed vs expanded layout modes, pruned Layers & Cadastre
 *   drawer (Open Data, Active Layers & Stylers with Price Valuation Heatmap,
 *   conditional SAPS Crime Category), and removal of duplicate filter,
 *   system, drawing, and table controls.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MapWorkspacePanels, type MapWorkspacePanelsProps } from '../MapWorkspacePanels';

const BASE_PROPS: MapWorkspacePanelsProps = {
  isExpanded: true,
  accordionOpen: {
    layers: true,
    algoliaSearch: false,
    crime: false,
  },
  setAccordionOpen: () => {},
  activeLayers: ['cadastre', 'zoning'],
  selectedLayerId: null,
  onSelectLayer: () => {},
  onToggleLayer: () => {},
  onReorderActiveLayers: () => {},
  baseMap: 'osm-bright',
  setBaseMap: () => {},
  is3DMap: false,
  setIs3DMap: () => {},
  mapTheme: 'system',
  setMapTheme: () => {},
  showHillshade: false,
  setShowHillshade: () => {},
  showProjectPulse: false,
  setShowProjectPulse: () => {},
  historicalYear: null,
  setHistoricalYear: () => {},
  layerOpacities: {},
  onOpacityChange: () => {},
  crimeCategory: 'burglary',
  setCrimeCategory: () => {},
  showPriceHeatmap: false,
  onTogglePriceHeatmap: () => {},
  setIsOpenDataModalOpen: () => {},
  setIsPanelExpanded: () => {},
  setFilterPanelOpen: () => {},
  setFilterAccordion: () => {},
  onZoomToFitFilters: () => {},
  drawMode: 'select',
  projects: [],
  annotations: [],
  selectedDrawingId: null,
  editingNote: null,
  drawingAnnotations: [],
  setEditingNote: (() => {}) as any,
  setShowAnnotationEditor: () => {},
  onSaveAnnotation: () => {},
};

test('MapWorkspacePanels renders collapsed quick action rail when isExpanded is false', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapWorkspacePanels, { ...BASE_PROPS, isExpanded: false })
  );

  assert.ok(html.includes('Active Layers &amp; Stylers'));
  assert.ok(html.includes('Algolia Parcel Search'));
  assert.ok(html.includes('Municipal Valuation Filters'));
  // Should NOT render the full expanded header
  assert.strictEqual(html.includes('Universal GIS Lookup'), false);
});

test('MapWorkspacePanels renders pruned Layers & Cadastre drawer without duplicate tool accordions', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapWorkspacePanels, { ...BASE_PROPS, isExpanded: true })
  );

  assert.ok(html.includes('Universal GIS Lookup'));
  assert.ok(html.includes('Open Data'));
  assert.ok(html.includes('Active Layers &amp; Stylers'));
  assert.ok(html.includes('Price Valuation Heatmap'));
  // Pruned duplicates must not mount inside Layers & Cadastre
  assert.strictEqual(html.includes('Table View'), false);
  assert.strictEqual(html.includes('Search addresses, erven, layers'), false);
  assert.strictEqual(html.includes('Advanced GIS Filters'), false);
  assert.strictEqual(html.includes('System &amp; Intelligence'), false);
  assert.strictEqual(html.includes('Drawing &amp; Measurement'), false);
  // Crime accordion is conditional on crime_heatmap being active
  assert.strictEqual(html.includes('SAPS Crime Category'), false);
});

test('MapWorkspacePanels renders conditional SAPS Crime Category when crime_heatmap layer is active', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapWorkspacePanels, {
      ...BASE_PROPS,
      isExpanded: true,
      activeLayers: ['cadastre', 'crime_heatmap'],
    })
  );

  assert.ok(html.includes('SAPS Crime Category'));
});
