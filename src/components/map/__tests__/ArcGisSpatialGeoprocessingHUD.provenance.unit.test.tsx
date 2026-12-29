/**
 * ============================================================
 * FILE: src/components/map/__tests__/ArcGisSpatialGeoprocessingHUD.provenance.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying DEMO_FIXTURE_CADASTRE provenance gating in
 *   ArcGisSpatialGeoprocessingHUD: persistent warning banner, GeoJSON/CSV
 *   provenance metadata, and disabled CRM deal creation for synthetic fixtures.
 *
 * RESPONSIBILITIES:
 *   - Verify buildGeoprocessingGeoJson tags every feature (buffer + parcels) with dataProvenance
 *   - Verify buildGeoprocessingCsv includes Data Provenance column on header and every row
 *   - Verify ArcGisSpatialGeoprocessingHUD renders persistent DEMO_FIXTURE_CADASTRE banner
 *   - Verify Create Deal button is disabled for synthetic demo fixtures and never invokes onCreateDeal
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/map/ArcGisSpatialGeoprocessingHUD.tsx.
 *
 * KEY ELEMENTS:
 *   - buildGeoprocessingGeoJson, buildGeoprocessingCsv, ArcGisSpatialGeoprocessingHUD
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/ArcGisSpatialGeoprocessingHUD
 *   - @/source_connectors/cctOpenDataClient
 *
 * DATA FLOW:
 *   Input: synthetic CADASTRE_PARCELS_STORE records and mock callbacks
 *   Output: assertions on GeoJSON, CSV, DOM banner, and disabled deal button
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit tests for demo provenance banner, exports, and deal gating.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or MapLibre runtime.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
} from '@/source_connectors/cctOpenDataClient';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Document: g.Document,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Document = dom.window.Document;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.SVGElement = prev.SVGElement;
      g.Document = prev.Document;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

describe('ArcGisSpatialGeoprocessingHUD provenance gating', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('tags every GeoJSON feature (buffer and parcels) with DEMO_FIXTURE_CADASTRE dataProvenance', async () => {
    env = setupDom();
    const { buildGeoprocessingGeoJson } = await import('../ArcGisSpatialGeoprocessingHUD');
    const sampleParcels = CADASTRE_PARCELS_STORE.slice(0, 2);
    const bufferPolygon = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.47, -34.05], [18.48, -34.05], [18.48, -34.06], [18.47, -34.06], [18.47, -34.05]]],
      },
      properties: {},
    };

    const geojson = buildGeoprocessingGeoJson({
      parcels: sampleParcels,
      effectiveQueryPolygon: bufferPolygon,
      bufferRadiusMeters: 500,
      amenityScore: 78,
    });

    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features.length, 3);
    for (const feature of geojson.features) {
      assert.equal(feature.properties.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
      assert.equal(feature.properties.dataProvenance, 'DEMO_FIXTURE_CADASTRE');
    }
  });

  it('adds Data Provenance column set to DEMO_FIXTURE_CADASTRE on every exported CSV row', async () => {
    env = setupDom();
    const { buildGeoprocessingCsv } = await import('../ArcGisSpatialGeoprocessingHUD');
    const sampleParcels = CADASTRE_PARCELS_STORE.slice(0, 2);
    const csv = buildGeoprocessingCsv(sampleParcels);
    const lines = csv.split('\r\n');

    assert.equal(lines.length, 3);
    assert.ok(lines[0].endsWith(',Data Provenance'), `Expected Data Provenance header, got: ${lines[0]}`);
    for (const row of lines.slice(1)) {
      assert.ok(
        row.endsWith(`,"${CADASTRE_PARCELS_STORE_PROVENANCE}"`),
        `Expected row to end with DEMO_FIXTURE_CADASTRE, got: ${row}`,
      );
    }
  });

  it('renders persistent DEMO_FIXTURE_CADASTRE warning banner and disables deal creation for synthetic fixtures', async () => {
    env = setupDom();
    const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');
    let dealCreated = false;
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    // Center directly on wcgp-1029 (5 Retreat Road, Cafda Village) so at least 1 fixture parcel intersects
    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.4720, -34.0580]}
          onClose={() => {}}
          onCreateDeal={() => {
            dealCreated = true;
          }}
        />,
      );
    });

    const banner = env.container.querySelector('[data-provenance="DEMO_FIXTURE_CADASTRE"]');
    assert.ok(banner, 'Expected persistent DEMO_FIXTURE_CADASTRE warning banner to render');
    assert.match(banner.textContent ?? '', /DEMO_FIXTURE_CADASTRE/);
    assert.match(banner.textContent ?? '', /static metro benchmark/i);

    const buttons = Array.from(env.container.querySelectorAll('button'));
    const createDealBtn = buttons.find(b => (b.textContent ?? '').includes('Create Deal'));
    assert.ok(createDealBtn, 'Expected Create Deal button to be present');
    assert.equal(createDealBtn.disabled, true, 'Create Deal button must be disabled for synthetic demo fixtures');

    await act(async () => {
      createDealBtn.click();
    });
    assert.equal(dealCreated, false, 'onCreateDeal must not be invoked for synthetic demo fixtures');
  });
});
