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
 *   - @/fixtures/cadastreDemoFixtures
 *   - @/services/cadastreProvenance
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
} from '@/fixtures/cadastreDemoFixtures';
import { isSyntheticFeatureOrRecord } from '@/services/cadastreProvenance';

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
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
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
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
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
      g.CustomEvent = prev.CustomEvent;
      g.EventTarget = prev.EventTarget;
      g.MouseEvent = prev.MouseEvent;
      g.PointerEvent = prev.PointerEvent;
      g.NodeFilter = prev.NodeFilter;
      g.DocumentFragment = prev.DocumentFragment;
      g.MutationObserver = prev.MutationObserver;
      g.ResizeObserver = prev.ResizeObserver;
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

    // Explicitly pass DEMO_FIXTURE_CADASTRE to verify the demo-fixture deal gate contract
    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.4720, -34.0580]}
          dataProvenance={CADASTRE_PARCELS_STORE_PROVENANCE}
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

  it('queries live CoCT parcels via /api/spatial/buffer + /api/cct-cadastre/query, hides demo banner, and enables + Create Deal', async () => {
    env = setupDom();
    const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');

    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(`${init?.method ?? 'GET'} ${url}`);

      if (url.includes('/api/spatial/buffer')) {
        return new Response(
          JSON.stringify({
            feature: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[
                  [18.380, -33.916],
                  [18.394, -33.916],
                  [18.394, -33.928],
                  [18.380, -33.928],
                  [18.380, -33.916],
                ]],
              },
              properties: {},
            },
            center: [18.387, -33.922],
            radiusMeters: 500,
            crs: 'EPSG:4326',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.includes('/api/cct-cadastre/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 88101,
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.3865, -33.9215],
                    [18.3875, -33.9215],
                    [18.3875, -33.9225],
                    [18.3865, -33.9225],
                    [18.3865, -33.9215],
                  ]],
                },
                properties: {
                  OBJECTID: 88101,
                  PRTY_NMBR: '1452',
                  STR_NAME: 'MAIN',
                  ADR_NO: '120',
                  LU_STR_NAME_TYPE: 'RD',
                  OFC_SBRB_NAME: 'SEA POINT',
                  ZONING: 'GR4',
                  LU_LGL_STS_DSCR: 'General Residential 4',
                  Shape__Area: 640,
                  MARKET_VALUATION: 8500000,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    };

    let createdPayload: { parcelId: string; projectName: string; address: string; value: number; notes: string } | null = null;
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.387, -33.922]}
          debounceMs={0}
          apiBaseUrl="http://localhost"
          fetcher={mockFetch}
          getIdToken={async () => 'mock-bearer-value'}
          onClose={() => {}}
          onCreateDeal={(payload) => {
            createdPayload = payload;
          }}
        />,
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(calledUrls.some((u) => u.includes('POST http://localhost/api/spatial/buffer')));
    assert.ok(calledUrls.some((u) => u.includes('GET http://localhost/api/cct-cadastre/query?')));
    assert.equal(
      env.container.querySelector('[data-provenance="DEMO_FIXTURE_CADASTRE"]'),
      null,
      'Demo fixture warning banner must be hidden when live CoCT parcels succeed',
    );
    assert.ok(
      env.container.querySelector('[data-provenance-badge="live-cadastre"]'),
      'Header badge must indicate live-cadastre provenance',
    );

    const buttons = Array.from(env.container.querySelectorAll('button'));
    const createDealBtn = buttons.find((b) => (b.textContent ?? '').includes('Create Deal'));
    assert.ok(createDealBtn, 'Expected Create Deal button');
    assert.equal(createDealBtn.disabled, false, 'Create Deal button must be enabled for live parcels');

    await act(async () => {
      createDealBtn.click();
    });

    assert.ok(createdPayload, 'onCreateDeal must be invoked for live parcels');
    assert.equal((createdPayload as { parcelId: string }).parcelId, 'cct-88101');
    assert.equal((createdPayload as { value: number }).value, 8500000);
    assert.match((createdPayload as { address: string }).address, /120 MAIN RD, SEA POINT/);
  });

  it('fails closed on HTTP 500 from /api/cct-cadastre/query with 0 parcels, Retry button, and disabled + Create Deal', async () => {
    env = setupDom();
    const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');

    let attempt = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/cct-cadastre/query')) {
        attempt += 1;
        if (attempt === 1) {
          return new Response(JSON.stringify({ error: 'Upstream 500', features: [], fallback: true }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 88202,
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.4715, -34.0575],
                    [18.4725, -34.0575],
                    [18.4725, -34.0585],
                    [18.4715, -34.0585],
                    [18.4715, -34.0575],
                  ]],
                },
                properties: {
                  OBJECTID: 88202,
                  PRTY_NMBR: '4401',
                  STR_NAME: 'RETREAT',
                  ADR_NO: '14',
                  LU_STR_NAME_TYPE: 'RD',
                  OFC_SBRB_NAME: 'RETREAT',
                  ZONING: 'SR1',
                  Shape__Area: 520,
                  MARKET_VALUATION: 1650000,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.472, -34.058]}
          debounceMs={0}
          apiBaseUrl="http://localhost"
          fetcher={mockFetch}
          getIdToken={async () => null}
          onClose={() => {}}
          onCreateDeal={() => {}}
        />,
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const errorBanner = env.container.querySelector('[data-geoprocessing-status="error"]');
    assert.ok(errorBanner, 'Expected retryable error banner on HTTP 500');
    assert.match(errorBanner.textContent ?? '', /Live cadastre query failed/i);

    const buttons = Array.from(env.container.querySelectorAll('button'));
    const createDealBtn = buttons.find((b) => (b.textContent ?? '').includes('Create Deal'));
    assert.ok(createDealBtn);
    assert.equal(createDealBtn.disabled, true, 'Create Deal must stay disabled on error');
    assert.match(createDealBtn.textContent ?? '', /\(0\)/, 'Must show 0 selectable parcels on error');

    const retryBtn = buttons.find((b) => (b.textContent ?? '').includes('Retry'));
    assert.ok(retryBtn, 'Expected Retry button in error banner');
    await act(async () => {
      retryBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(env.container.querySelector('[data-geoprocessing-status="error"]'), null);
    const updatedCreateDealBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Create Deal'),
    );
    assert.ok(updatedCreateDealBtn);
    assert.equal(updatedCreateDealBtn.disabled, false, 'Create Deal should re-enable after Retry succeeds');
  });

  it('aborts in-flight requests on radius change, surfaces truncation notice, and confirms drawn polygon overlap via /api/spatial/intersect', async () => {
    env = setupDom();
    const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');

    let abortedCount = 0;
    let intersectCalled = false;
    let queryCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/spatial/intersect')) {
        intersectCalled = true;
        return new Response(JSON.stringify({ intersects: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes('/api/cct-cadastre/query')) {
        queryCount += 1;
        const current = queryCount;
        if (current === 1 && init?.signal) {
          return await new Promise<Response>((_, reject) => {
            init.signal!.addEventListener('abort', () => {
              abortedCount += 1;
              const abortErr = new Error('Aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          });
        }
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              {
                type: 'Feature',
                id: 88303,
                geometry: {
                  type: 'Polygon',
                  coordinates: [[
                    [18.3865, -33.9215],
                    [18.3875, -33.9215],
                    [18.3875, -33.9225],
                    [18.3865, -33.9225],
                    [18.3865, -33.9215],
                  ]],
                },
                properties: {
                  OBJECTID: 88303,
                  PRTY_NMBR: '2209',
                  STR_NAME: 'BEACH',
                  ADR_NO: '88',
                  LU_STR_NAME_TYPE: 'RD',
                  OFC_SBRB_NAME: 'SEA POINT',
                  ZONING: 'GB5',
                  Shape__Area: 810,
                  MARKET_VALUATION: 12000000,
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const drawnPolygon = {
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [18.384, -33.919],
          [18.390, -33.919],
          [18.390, -33.925],
          [18.384, -33.925],
          [18.384, -33.919],
        ]],
      },
    };

    let dealCreated = false;
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    // First render with radial buffer (will hang until aborted by switching to activePolygon)
    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.387, -33.922]}
          debounceMs={0}
          maxRecords={50}
          apiBaseUrl="http://localhost"
          fetcher={mockFetch}
          getIdToken={async () => null}
          onClose={() => {}}
          onCreateDeal={() => {
            dealCreated = true;
          }}
        />,
      );
    });

    // Switch to drawn activePolygon while first request is still in-flight
    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.387, -33.922]}
          activePolygon={drawnPolygon}
          debounceMs={0}
          maxRecords={50}
          apiBaseUrl="http://localhost"
          fetcher={mockFetch}
          getIdToken={async () => 'mock-bearer-value'}
          onClose={() => {}}
          onCreateDeal={() => {
            dealCreated = true;
          }}
        />,
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(abortedCount, 1, 'Previous in-flight request must be aborted on geometry change');

    const truncatedBanner = env.container.querySelector('[data-geoprocessing-status="truncated"]');
    assert.ok(truncatedBanner, 'Expected truncation notice when exceededTransferLimit is true');
    assert.match(truncatedBanner.textContent ?? '', /Result cap reached/i);

    const createDealBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Create Deal'),
    );
    assert.ok(createDealBtn);
    await act(async () => {
      createDealBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(intersectCalled, true, 'POST /api/spatial/intersect should confirm drawn polygon overlap');
    assert.equal(dealCreated, true, 'onCreateDeal should succeed after server intersection confirmation');
  });

  it('tags live GeoJSON and CSV exports with live-cadastre provenance, truncation metadata, and passes isSyntheticFeatureOrRecord as non-synthetic', async () => {
    env = setupDom();
    const { buildGeoprocessingGeoJson, buildGeoprocessingCsv } = await import('../ArcGisSpatialGeoprocessingHUD');

    const liveParcels = [
      {
        id: 'cct-88101',
        objectId: 88101,
        erfNumber: '1452',
        suburb: 'SEA POINT',
        allotmentArea: 'SEA POINT',
        municipality: 'City of Cape Town',
        address: '120 MAIN RD, SEA POINT',
        zoningCode: 'GR4',
        zoningDescription: 'General Residential 4',
        zoningScheme: 'DMS 2015',
        valuationZar: 8500000,
        extentM2: 640,
        center: { lng: 18.387, lat: -33.922 },
        coordinates: [[[18.3865, -33.9215], [18.3875, -33.9215], [18.3875, -33.9225], [18.3865, -33.9225], [18.3865, -33.9215]]] as [number, number][][],
      },
    ];
    const bufferPolygon = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.38, -33.91], [18.39, -33.91], [18.39, -33.93], [18.38, -33.93], [18.38, -33.91]]],
      },
      properties: {},
    };

    const geojson = buildGeoprocessingGeoJson({
      parcels: liveParcels,
      effectiveQueryPolygon: bufferPolygon,
      bufferRadiusMeters: 500,
      amenityScore: 84,
      dataProvenance: 'live-cadastre',
      truncated: true,
      maxRecords: 200,
      totalFetched: 200,
    });

    assert.equal(geojson.features.length, 2);
    for (const feature of geojson.features) {
      assert.equal(feature.properties.dataProvenance, 'live-cadastre');
      assert.equal(feature.properties.queryTruncated, true);
      assert.equal(isSyntheticFeatureOrRecord(feature), false);
    }

    const csv = buildGeoprocessingCsv(liveParcels, 'live-cadastre', { truncated: true, maxRecords: 200 });
    const lines = csv.split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].includes('Query Status,Data Provenance'));
    assert.ok(lines[1].endsWith(',"truncated (cap 200)","live-cadastre"'));
  });

  it('preserves the static 27-point benchmark disclaimer on the Amenity Scoring Matrix tab in live mode', async () => {
    env = setupDom();
    const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');

    const emptyLiveFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });

    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <ArcGisSpatialGeoprocessingHUD
          isOpen={true}
          center={[18.4241, -33.9249]}
          debounceMs={0}
          apiBaseUrl="http://localhost"
          fetcher={emptyLiveFetch}
          getIdToken={async () => null}
          onClose={() => {}}
        />,
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const amenityTab = Array.from(env.container.querySelectorAll('[role="tab"]')).find((el) =>
      (el.textContent ?? '').includes('Amenity Scoring Matrix'),
    ) as HTMLElement | undefined;
    assert.ok(amenityTab, 'Expected Amenity Scoring Matrix tab trigger');

    await act(async () => {
      amenityTab.dispatchEvent(new env!.dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      amenityTab.click();
    });

    assert.match(
      env.container.textContent ?? '',
      /Static Amenity Benchmarks:.*27 static metro reference points across 5 suburbs/i,
      'Amenity Scoring Matrix tab must retain the static 27-point benchmark disclaimer',
    );
  });
});
