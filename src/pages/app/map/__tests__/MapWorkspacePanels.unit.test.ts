/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapWorkspacePanels.unit.test.ts
 * PURPOSE:
 *   Unit tests for MapWorkspacePanels component (Phase 3).
 *   Verifies collapsed vs expanded layout modes, Universal GIS Lookup header,
 *   accordion headers, and quick canvas tool buttons.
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
    filters: false,
    crime: false,
    system: false,
    drawing: false,
    controls: false,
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
  onToggleSpatialBuilder: () => {},
  showSpatialBuilder: false,
  onToggleGisAgent: () => {},
  showGisAgent: false,
  onCaptureView: () => {},
  onToggleExportDialog: () => {},
  onToggleCollaborationPanel: () => {},
  showCollaborationPanel: false,
  showMarketChat: false,
  onToggleMarketChat: () => {},
  showPriceHeatmap: false,
  onTogglePriceHeatmap: () => {},
  setIsOpenDataModalOpen: () => {},
  setIsSpreadsheetOpen: () => {},
  setBookmarkDialogOpen: () => {},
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
  onDeleteAnnotation: () => {},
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

test('MapWorkspacePanels renders expanded GIS Lookup header and accordions when isExpanded is true', () => {
  const html = renderToStaticMarkup(
    React.createElement(MapWorkspacePanels, { ...BASE_PROPS, isExpanded: true })
  );

  assert.ok(html.includes('Universal GIS Lookup'));
  assert.ok(html.includes('Open Data'));
  assert.ok(html.includes('Table View'));
  assert.strictEqual(html.includes('Search addresses, erven, layers'), false);
  assert.ok(html.includes('Active Layers &amp; Stylers'));
  assert.ok(html.includes('Advanced GIS Filters'));
  assert.ok(html.includes('System &amp; Intelligence'));
  assert.ok(html.includes('Drawing &amp; Measurement'));
});
