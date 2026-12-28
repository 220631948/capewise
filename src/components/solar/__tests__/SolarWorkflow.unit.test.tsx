/**
 * ============================================================
 * FILE: src/components/solar/__tests__/SolarWorkflow.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ScreenTab, SitesTab, and SolarPage verifying:
 *   - ScreenTab fetches /api/solar/screening, clears loading, renders suburbs,
 *     opens ParcelPopup with real metric + citation, and recovers via Retry.
 *   - SitesTab loads from GET /api/solar/sites, renders empty state without
 *     DEMO_SOLAR_SITE/tenant_companya, and creates a roof site via POST /api/solar/sites.
 *   - SolarPage omits internal IDs (FEAT-SOL-001, D-10, PBI-046, D-22/D-23, D-24, OQ4)
 *     and contradictory "Free, Public, No Login" copy.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';

async function withSolarDom(
  fetchImpl: typeof fetch,
  renderElement: () => React.ReactElement,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevGlobals: Record<string, unknown> = {
    window: globalThis.window,
    document: globalThis.document,
    EventTarget: globalThis.EventTarget,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    NodeFilter: globalThis.NodeFilter,
    HTMLElement: globalThis.HTMLElement,
    HTMLFormElement: globalThis.HTMLFormElement,
    SVGElement: globalThis.SVGElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    getComputedStyle: globalThis.getComputedStyle,
    MutationObserver: globalThis.MutationObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    EventTarget: dom.window.EventTarget,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    NodeFilter: dom.window.NodeFilter,
    HTMLElement: dom.window.HTMLElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    SVGElement: dom.window.SVGElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    fetch: fetchImpl,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  const { createRoot } = await import('react-dom/client');
  const { AuthProvider } = await import('@/contexts/AuthContext');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/solar'] },
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/solar',
                element: renderElement(),
              })
            )
          )
        )
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(globalThis, prevGlobals);
    dom.window.close();
  }
}

const SAMPLE_SCREENING_RESPONSE = {
  status: 'ok',
  tileVersion: '2026-11-12-v1',
  generatedAt: '2026-12-25T10:00:00.000Z',
  suburbCount: 2,
  metrics: [
    {
      suburbId: 'cape_town_cbd',
      suburbName: 'Cape Town CBD',
      centroid: [18.4182, -33.9234],
      metric: 'roi',
      value: 1450000,
      unit: 'ZAR/yr',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: '2026-11-12-v1',
    },
    {
      suburbId: 'cape_town_cbd',
      suburbName: 'Cape Town CBD',
      centroid: [18.4182, -33.9234],
      metric: 'capacity',
      value: 280.4,
      unit: 'kWp',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: '2026-11-12-v1',
    },
    {
      suburbId: 'sea_point',
      suburbName: 'Sea Point',
      centroid: [18.3897, -33.915],
      metric: 'roi',
      value: 820000,
      unit: 'ZAR/yr',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: '2026-11-12-v1',
    },
  ],
};

describe('ScreenTab', () => {
  it('fetches /api/solar/screening, clears loading skeleton, and opens ParcelPopup on suburb selection', async () => {
    const { ScreenTab } = await import('@/components/solar/ScreenTab');
    const mockFetch: typeof fetch = (async () =>
      new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withSolarDom(mockFetch, () => React.createElement(ScreenTab), async ({ dom, container }) => {
      const text = container.textContent ?? '';
      assert.ok(!text.includes('Loading Cape Town solar screening metrics'), 'Loading skeleton must clear');
      assert.ok(text.includes('Cape Town CBD'), 'Must render Cape Town CBD suburb');
      assert.ok(text.includes('Sea Point'), 'Must render Sea Point suburb');

      const cbdBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Cape Town CBD')
      );
      assert.ok(cbdBtn, 'Cape Town CBD button must be clickable');

      await act(async () => {
        cbdBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const dialog = container.querySelector('[role="dialog"]');
      assert.ok(dialog, 'Clicking a suburb must open ParcelPopup');
      const popupText = dialog.textContent ?? '';
      assert.ok(popupText.includes('Cape Town CBD'), 'Popup must display suburb name');
      assert.ok(popupText.includes('PVGIS TMY v6'), 'Popup must display real source citation');
      assert.ok(popupText.includes('1,450,000'), 'Popup must display real metric value');
      assert.ok(!popupText.includes('84 / 100'), 'Popup must not display hardcoded 84 / 100');
    });
  });

  it('shows Retry state on network error and recovers when Retry is clicked', async () => {
    const { ScreenTab } = await import('@/components/solar/ScreenTab');
    let attempt = 0;
    const mockFetch: typeof fetch = (async () => {
      attempt++;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'Screening service unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withSolarDom(mockFetch, () => React.createElement(ScreenTab), async ({ dom, container }) => {
      assert.ok(container.textContent?.includes('Unable to load solar screening data'), 'Must show error state');
      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry')
      );
      assert.ok(retryBtn, 'Retry button must render on error');

      await act(async () => {
        retryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(container.textContent?.includes('Cape Town CBD'), 'Must recover and render suburbs after Retry');
    });
  });
});

describe('SitesTab', () => {
  it('enforces empty-geometry validation, uses plain copy, saves via Advanced: Paste Coordinates, and renders roof footprint preview', async () => {
    const { SitesTab } = await import('@/components/solar/SitesTab');
    let postBody: {
      name: string;
      address?: string;
      erfNumber?: string;
      centerCoordinate: [number, number];
      roofCaptures: Array<{
        name: string;
        coordinates: Array<Array<[number, number]>>;
        pitchDegrees: number;
        azimuthDegrees: number;
      }>;
    } | null = null;
    let postCount = 0;

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/sites') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ sites: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/sites') && init?.method === 'POST') {
        postCount += 1;
        postBody = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            site: {
              id: 'solar_site_created_1',
              tenantId: 'tenant_live_user',
              name: postBody.name,
              address: postBody.address,
              erfNumber: postBody.erfNumber,
              primaryCrs: 'EPSG:32734',
              centerCoordinate: postBody.centerCoordinate,
              totalRoofAreaM2: 615.4,
              createdAt: '2026-12-25T10:00:00Z',
              updatedAt: '2026-12-25T10:00:00Z',
              roofCaptures: [
                {
                  id: 'roof_created_1',
                  name: postBody.roofCaptures[0].name,
                  coordinates: postBody.roofCaptures[0].coordinates,
                  estimatedAreaM2: 615.4,
                  pitchDegrees: postBody.roofCaptures[0].pitchDegrees,
                  azimuthDegrees: postBody.roofCaptures[0].azimuthDegrees,
                  crs: 'EPSG:32734',
                  provenance: 'USER_AUTHORED',
                  createdAt: '2026-12-25T10:00:00Z',
                },
              ],
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withSolarDom(mockFetch, () => React.createElement(SitesTab), async ({ dom, container }) => {
      const emptyText = container.textContent ?? '';
      assert.ok(emptyText.includes('No saved solar sites yet'), 'Must render clear empty state');
      assert.ok(!emptyText.includes('Bree Street Commercial Rooftop Array'), 'Must not render DEMO_SOLAR_SITE');
      assert.ok(!emptyText.includes('tenant_companya'), 'Must not leak tenant_companya');
      assert.ok(!emptyText.includes('PBI-046'), 'Must not expose PBI-046');
      assert.ok(!emptyText.includes('Cape Town Bounds Validated'), 'Bounds badge must be hidden when no sites exist');
      for (const jargon of ['EPSG:4326', 'EPSG:32734', 'UTM Zone 34S', 'USER_AUTHORED']) {
        assert.ok(!emptyText.includes(jargon), `Empty workspace must not expose GIS jargon "${jargon}"`);
      }

      const captureBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Capture Roof Site')
      );
      assert.ok(captureBtn, 'Capture Roof Site button must render');

      await act(async () => {
        captureBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const dialogText = dom.window.document.body.textContent ?? '';
      assert.ok(!dialogText.includes('vertex overlay not yet available'), 'Unready photo overlay must be hidden');
      for (const jargon of ['EPSG:4326', 'EPSG:32734', 'UTM Zone 34S', 'USER_AUTHORED']) {
        assert.ok(!dialogText.includes(jargon), `RoofCaptureDialog must not expose GIS jargon "${jargon}"`);
      }

      const parcelSearchInput = dom.window.document.getElementById('solar-parcel-search') as HTMLInputElement | null;
      assert.ok(parcelSearchInput, 'Parcel search input must exist in RoofCaptureDialog');

      const webglFallback = dom.window.document.querySelector('[data-testid="map-webgl-fallback"]');
      assert.ok(webglFallback, 'Headless environment without WebGL must render graceful map fallback');

      assert.equal(
        dom.window.document.getElementById('solar-polygon-vertices'),
        null,
        'Raw coordinates textarea must start collapsed inside Advanced: Paste Coordinates'
      );

      const nameInput = dom.window.document.getElementById('solar-site-name') as HTMLInputElement | null;
      assert.ok(nameInput, 'Site Name input must exist in RoofCaptureDialog');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(nameInput, 'Claremont Solar Warehouse');
        nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const form = nameInput.closest('form');
      assert.ok(form, 'RoofCaptureDialog must contain a form');

      // Submitting with no parcel polygon, drawn roof, or pasted coordinates must be blocked
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      assert.equal(postCount, 0, 'Submitting without geometry must not POST /api/solar/sites');
      const alertEl = form.querySelector('[role="alert"]');
      assert.ok(alertEl?.textContent?.includes('No roof outline captured yet'), 'Must display inline empty-geometry validation error');

      // Expand Advanced: Paste Coordinates and verify no prefilled CBD default
      const advancedBtn = Array.from(form.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Advanced: Paste Coordinates')
      );
      assert.ok(advancedBtn, 'Advanced: Paste Coordinates disclosure button must render');

      await act(async () => {
        advancedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const verticesTextarea = dom.window.document.getElementById('solar-polygon-vertices') as HTMLTextAreaElement | null;
      assert.ok(verticesTextarea, 'Coordinates textarea must appear after expanding Advanced: Paste Coordinates');
      assert.equal(verticesTextarea.value, '', 'Coordinates textarea must have no prefilled default');

      const claremontCoords = [
        '18.4612, -33.9801',
        '18.4616, -33.9801',
        '18.4616, -33.9804',
        '18.4612, -33.9804',
      ].join('\n');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set;
        setter?.call(verticesTextarea, claremontCoords);
        verticesTextarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.equal(postCount, 1, 'Submitting valid coordinates must POST /api/solar/sites once');
      assert.ok(postBody, 'Submitting roof capture form must send payload');
      assert.equal(postBody.name, 'Claremont Solar Warehouse');
      assert.deepEqual(postBody.roofCaptures[0].coordinates[0][0], [18.4612, -33.9801]);
      assert.equal(postBody.roofCaptures[0].coordinates[0].length, 5, 'Submitted ring must be auto-closed');

      const savedText = container.textContent ?? '';
      assert.ok(savedText.includes('Claremont Solar Warehouse'), 'Inspector must display newly saved site');
      assert.ok(savedText.includes('615.4 m²'), 'Inspector must display calculated metric area');
      assert.ok(savedText.includes('Cape Town Bounds Validated'), 'Bounds badge must appear once a site exists');
      assert.ok(!savedText.includes('New Site'), 'Sidebar trigger must use Capture Roof Site instead of New Site');
      for (const jargon of ['EPSG:4326', 'EPSG:32734', 'UTM Zone 34S', 'USER_AUTHORED']) {
        assert.ok(!savedText.includes(jargon), `Saved-site inspector must not expose GIS jargon "${jargon}"`);
      }

      const footprintPreview = container.querySelector('[data-testid="roof-footprint-preview"]');
      assert.ok(footprintPreview, 'Inspector must render visual roof footprint preview');
      assert.ok(footprintPreview.querySelector('svg[role="img"] polygon'), 'Footprint preview must render an SVG polygon');
      assert.equal(
        container.querySelector('#solar-inspector-raw-coords'),
        null,
        'Raw coordinates must be collapsed by default in inspector'
      );

      const rawToggle = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('View Raw Coordinates')
      );
      assert.ok(rawToggle, 'View Raw Coordinates toggle must render');
      await act(async () => {
        rawToggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.ok(
        container.querySelector('#solar-inspector-raw-coords')?.textContent?.includes('18.461200'),
        'Expanding View Raw Coordinates must display saved ring vertices'
      );
    });
  });

  it('extractParcelRing extracts Polygon and largest MultiPolygon ring within Cape Town bounds and rejects invalid geometry', async () => {
    const { extractParcelRing } = await import('@/components/solar/SitesTab');

    const smallPoly = [
      [18.4600, -33.9800],
      [18.4601, -33.9800],
      [18.4601, -33.9801],
      [18.4600, -33.9801],
      [18.4600, -33.9800],
    ];
    const largePoly = [
      [18.4610, -33.9800],
      [18.4618, -33.9800],
      [18.4618, -33.9808],
      [18.4610, -33.9808],
      [18.4610, -33.9800],
    ];

    const multiResult = extractParcelRing({
      id: 'cct-multi-1',
      erfNumber: '8921',
      allotmentArea: 'Claremont',
      center: { lng: 18.4614, lat: -33.9804 },
      geometry: {
        type: 'MultiPolygon',
        coordinates: [[smallPoly], [largePoly]],
      },
    });
    assert.ok(multiResult, 'MultiPolygon within Cape Town bounds must resolve');
    assert.deepEqual(multiResult.ring[0], [18.461, -33.98]);

    const nullIslandResult = extractParcelRing({
      id: 'cct-invalid-1',
      erfNumber: '0',
      allotmentArea: 'Invalid',
      center: { lng: 0, lat: 0 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[0, 0], [0.001, 0], [0.001, 0.001], [0, 0]]],
      },
    });
    assert.equal(nullIslandResult, null, 'Null Island / out-of-bounds parcel geometry must return null');

    const missingResult = extractParcelRing({
      id: 'cct-point-1',
      erfNumber: '1234',
      allotmentArea: 'Sea Point',
      center: { lng: 18.3897, lat: -33.915 },
      geometry: null,
    });
    assert.equal(missingResult, null, 'Parcel without polygon geometry must return null');
  });
});

describe('SolarPage', () => {
  it('omits all internal tags and contradictory Free, Public, No Login copy', async () => {
    const { SolarPage } = await import('@/pages/app/SolarPage');
    const mockFetch: typeof fetch = (async () =>
      new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withSolarDom(mockFetch, () => React.createElement(SolarPage), async ({ container }) => {
      const text = container.textContent ?? '';
      for (const forbidden of ['FEAT-SOL-001', 'D-10', 'PBI-046', 'D-22/D-23', 'D-24', 'OQ4', 'Free, Public, No Login', 'Public Screening — Free']) {
        assert.ok(!text.includes(forbidden), `SolarPage must not contain "${forbidden}"`);
      }
      assert.ok(text.includes('Authenticated Workspace'), 'SolarPage must reflect authenticated workspace guard');
    });
  });
});
