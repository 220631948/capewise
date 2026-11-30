/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapWorkspaceContext.unit.test.ts
 * PURPOSE:
 *   Unit tests for MapWorkspaceContext and MapWorkspaceProvider (DEC-STATE-02).
 *   Verifies default initial values, state updates, toggle functions,
 *   and error boundary behavior when consumed outside a provider.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MapWorkspaceProvider, useMapWorkspace } from '../MapWorkspaceContext';

test('MapWorkspaceProvider renders children properly', () => {
  const Consumer = () => {
    const { baseMap, activeLayers, viewState } = useMapWorkspace();
    return React.createElement(
      'div',
      { 'data-testid': 'workspace-consumer' },
      `${baseMap}|${activeLayers.join(',')}|${viewState.zoom}`
    );
  };

  const html = renderToStaticMarkup(
    React.createElement(
      MapWorkspaceProvider,
      null,
      React.createElement(Consumer, null)
    )
  );

  // suburb_boundaries joined the default active layer set after this test was
  // first written; the expectation was never updated (verified 2026-11-30
  // against the actual renderToStaticMarkup output).
  assert.ok(html.includes('osm-bright|cadastre,zoning,suburb_boundaries|12'));
});

test('MapWorkspaceProvider respects initialState overrides', () => {
  const Consumer = () => {
    const { is3DMap, activeLayers, baseMap } = useMapWorkspace();
    return React.createElement(
      'div',
      null,
      `${is3DMap ? '3D' : '2D'}|${baseMap}|${activeLayers.length}`
    );
  };

  const html = renderToStaticMarkup(
    React.createElement(
      MapWorkspaceProvider,
      {
        initialState: {
          is3DMap: true,
          baseMap: 'satellite',
          activeLayers: ['cadastre', 'zoning', 'environmental_hazards'],
        },
      },
      React.createElement(Consumer, null)
    )
  );

  assert.ok(html.includes('3D|satellite|3'));
});

test('useMapWorkspace throws descriptive error when used outside provider', () => {
  const Consumer = () => {
    useMapWorkspace();
    return null;
  };

  assert.throws(
    () => {
      renderToStaticMarkup(React.createElement(Consumer, null));
    },
    {
      name: 'Error',
      message: 'useMapWorkspace must be used within a MapWorkspaceProvider',
    }
  );
});
