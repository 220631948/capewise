/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapToolsZone.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying MapToolsZone renders spatial selection
 *   instructions (lasso / box) inside a persistent `role="status"`
 *   element bound to `spatialSelection.mode` with no auto-clear timer
 *   (WCAG 2.2 SC 2.2.1, SC 4.1.3).
 *
 * RESPONSIBILITIES:
 *   - Verify lasso/box feedback renders with `role="status"` when mode is lasso or box
 *   - Verify feedback hides when mode returns to single/point selection
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting MapToolsZone spatial selection feedback
 *   accessibility contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/pages/app/map/MapToolsZone
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test verifying persistent role="status" mode pill.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MapToolsZone, type MapToolsZoneProps } from '@/pages/app/map/MapToolsZone';

function buildProps(mode: 'single' | 'lasso' | 'box', lassoFeedback: string | null): MapToolsZoneProps {
  return {
    spatialSelection: {
      mode,
      selectedCount: 0,
      selectedFeatures: [],
      clear: () => {},
      applySelectionAction: () => {},
    },
    handleSelectionModeChange: () => {},
    drawMode: 'select',
    setDrawMode: () => {},
    showBuffer: false,
    setShowBuffer: () => {},
    isMeasuringMode: false,
    setIsMeasuringMode: () => {},
    lassoFeedback,
    isBufferPicking: false,
    setIsBufferPicking: () => {},
    isBufferPanelOpen: false,
    setIsBufferPanelOpen: () => {},
    parametricBuffer: {
      center: null,
      radius: 500,
      unit: 'meters',
      result: null,
      setCenter: () => {},
      setRadius: () => {},
      setUnit: () => {},
      clear: () => {},
    },
    selectedParcelCenter: null,
    intersectionError: null,
    setIntersectionError: () => {},
    toast: () => {},
    mapRef: { current: null },
    setIsSpreadsheetOpen: () => {},
    similarParcelsState: null,
    setSimilarParcelsState: () => {},
    liveMeasurement: null,
    setLiveMeasurement: () => {},
    selectedErf: null,
    showGeoprocessing: false,
    setShowGeoprocessing: () => {},
  };
}

function renderZone(mode: 'single' | 'lasso' | 'box', lassoFeedback: string | null): string {
  return renderToStaticMarkup(React.createElement(MapToolsZone, buildProps(mode, lassoFeedback)));
}

describe('MapToolsZone spatial selection mode pill', () => {
  it('renders lasso and box instructions with role="status" while mode is active', () => {
    const lassoMsg = 'Draw a polygon — intersecting features will be selected.';
    const lassoHtml = renderZone('lasso', lassoMsg);
    assert.match(lassoHtml, /role="status"/, 'Lasso instruction pill must expose role="status"');
    assert.ok(lassoHtml.includes(lassoMsg), 'Lasso instruction copy must render while lasso mode is active');

    const boxMsg = 'Draw a rectangle — intersecting features will be selected.';
    const boxHtml = renderZone('box', boxMsg);
    assert.match(boxHtml, /role="status"/, 'Box instruction pill must expose role="status"');
    assert.ok(boxHtml.includes(boxMsg), 'Box instruction copy must render while box mode is active');
  });

  it('hides the instruction pill when spatialSelection.mode is not lasso or box', () => {
    const staleMsg = 'Draw a polygon — intersecting features will be selected.';
    const singleHtml = renderZone('single', staleMsg);
    assert.ok(
      !singleHtml.includes(staleMsg),
      'Instruction pill must not render when selection mode is no longer lasso or box'
    );
  });
});
